//! Windows-only short dictation: 16 kHz PCM stays in memory and Whisper's stdin.
//! There is no microphone stream to the WebView or provider, or recording file.
use super::{local_origin, Job, Relay, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::Write,
    os::windows::{fs::{MetadataExt, OpenOptionsExt}, io::{AsRawHandle, FromRawHandle, OwnedHandle}, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering}, mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_BROKEN_PIPE, ERROR_PIPE_CONNECTED, INVALID_HANDLE_VALUE},
    Media::Audio::{waveInAddBuffer, waveInClose, waveInGetNumDevs, waveInOpen, waveInPrepareHeader,
        waveInReset, waveInStart, waveInUnprepareHeader, HWAVEIN, WAVEFORMATEX, WAVEHDR,
        WAVE_FORMAT_PCM, WAVE_MAPPER, WHDR_DONE},
    Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG},
    Storage::FileSystem::{ReadFile, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_FIRST_PIPE_INSTANCE,
        FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, PIPE_ACCESS_INBOUND},
    System::{IO::CancelSynchronousIo, Pipes::{ConnectNamedPipe, CreateNamedPipeW,
        GetNamedPipeClientProcessId, PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_WAIT}},
};

const SPEECH_MANIFEST: &str = include_str!("../../modules-r10/speech-manifest.json");
const CAPTURE: u8 = 0;
const FINISH: u8 = 1;
const CANCEL: u8 = 2;
const RECORD_LIMIT_MS: u64 = 20_000;
const DECODE_LIMIT: Duration = Duration::from_secs(30);
const SAMPLE_RATE: u32 = 16_000;
const SAMPLE_BYTES: usize = 2;
const MAX_PCM_BYTES: usize = SAMPLE_RATE as usize * SAMPLE_BYTES * RECORD_LIMIT_MS as usize / 1000;
const CHUNK_BYTES: usize = (SAMPLE_RATE as usize * SAMPLE_BYTES) / 10;
const NUM_BUFFERS: usize = 4;
const MAX_TRANSCRIPT: usize = 16 * 1024;
const REPARSE_POINT: u32 = 0x400;
const MISSING: &str = "Локальный модуль речи не установлен. Запусти Install-DeskVoice.ps1 из папки modules-r10.";
const DAMAGED: &str = "Файлы локального распознавания не прошли проверку. Переустанови голосовой модуль.";
const MIC_ERROR: &str = "Не удалось открыть микрофон. Проверь устройство ввода и доступ к микрофону в Windows.";
const STOPPED: &str = "Диктовка отменена.";
const NO_SPEECH: &str = "Не удалось разобрать речь. Попробуй ещё раз или напиши текстом.";
const ENGINE_ERROR: &str = "Локальное распознавание не запустилось.";

#[derive(Deserialize)]
struct Manifest {
    directory: String,
    model: String,
    files: BTreeMap<String, DigestFile>,
}
#[derive(Deserialize)]
struct DigestFile { bytes: u64, sha256: String }
fn manifest() -> Result<Manifest> {
    serde_json::from_str(SPEECH_MANIFEST).map_err(|_| ENGINE_ERROR.into())
}
fn not_reparse(m: &fs::Metadata) -> bool {
    m.file_attributes() & REPARSE_POINT == 0 && !m.file_type().is_symlink()
}
fn dir_lock(dir: &Path) -> Result<File> {
    let lock = OpenOptions::new().read(true).share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(dir).map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { MISSING } else { DAMAGED })?;
    let m = lock.metadata().map_err(|_| DAMAGED)?;
    if !m.is_dir() || !not_reparse(&m) { return Err(DAMAGED.into()); }
    Ok(lock)
}
struct Runtime {
    dir: PathBuf,
    manifest: Manifest,
    // Hold share-deny-write/delete handles throughout execution, including the
    // folder itself so directory replacement cannot race the integrity checks.
    _locks: Vec<File>,
}
impl Runtime {
    fn open(root: &Path, signal: &AtomicU8) -> Result<Self> {
        let manifest = manifest()?;
        let parent = root.join("runtime");
        let dir = parent.join(&manifest.directory);
        let mut locks = vec![dir_lock(&parent)?, dir_lock(&dir)?];
        let mut count = 0;
        for item in fs::read_dir(&dir).map_err(|_| MISSING)? {
            let item = item.map_err(|_| DAMAGED)?;
            let owned = item.file_name();
            let name = owned.to_str().ok_or(DAMAGED)?;
            if !manifest.files.contains_key(name) { return Err(DAMAGED.into()); }
            count += 1;
        }
        if count != manifest.files.len() { return Err(MISSING.into()); }
        for (name, expected) in &manifest.files {
            if signal.load(Ordering::Acquire) == CANCEL { return Err(STOPPED.into()); }
            let mut file = OpenOptions::new().read(true).share_mode(FILE_SHARE_READ)
                .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT).open(dir.join(name)).map_err(|_| DAMAGED)?;
            let m = file.metadata().map_err(|_| DAMAGED)?;
            if !m.is_file() || !not_reparse(&m) || m.len() != expected.bytes { return Err(DAMAGED.into()); }
            let mut h = Sha256::new();
            std::io::copy(&mut file, &mut h).map_err(|_| DAMAGED)?;
            if format!("{:x}", h.finalize()) != expected.sha256 { return Err(DAMAGED.into()); }
            locks.push(file);
        }
        Ok(Self { dir, manifest, _locks: locks })
    }
}

// WinMM returns packed WAVEHDR, whose flags are updated by the native driver.
// Allocate each header with pointer alignment; the address remains fixed until
// Reset / Unprepare. Copy only completed samples and never touch a queued PCM
// buffer. No OS data from outside this short mic capture enters the transcript.
#[repr(align(8))]
struct AlignedHeader(WAVEHDR);
struct CaptureBuffer {
    header: Box<AlignedHeader>,
    pcm: Box<[u8; CHUNK_BYTES]>,
    prepared: bool,
}
impl CaptureBuffer {
    fn new() -> Self {
        let mut pcm = Box::new([0u8; CHUNK_BYTES]);
        let mut header = Box::new(AlignedHeader(WAVEHDR::default()));
        header.0.lpData = pcm.as_mut_ptr();
        header.0.dwBufferLength = CHUNK_BYTES as u32;
        Self { header, pcm, prepared: false }
    }
    fn p(&mut self) -> *mut WAVEHDR { &mut self.header.0 }
    fn done(&self) -> bool {
        // dwFlags is at an aligned address in the aligned x64 outer object.
        (unsafe { std::ptr::read_volatile(std::ptr::addr_of!(self.header.0.dwFlags)) } & WHDR_DONE) != 0
    }
    fn copy_into(&self, out: &mut Vec<u8>) {
        let n = (self.header.0.dwBytesRecorded as usize).min(CHUNK_BYTES)
            .min(MAX_PCM_BYTES.saturating_sub(out.len())) & !1;
        out.extend_from_slice(&self.pcm[..n]);
    }
}
struct Microphone {
    handle: HWAVEIN,
    buffers: Vec<CaptureBuffer>,
    head: usize,
}
impl Microphone {
    fn open(signal: &AtomicU8) -> Result<Self> {
        let format = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_PCM as u16, nChannels: 1, nSamplesPerSec: SAMPLE_RATE,
            nAvgBytesPerSec: SAMPLE_RATE * SAMPLE_BYTES as u32, nBlockAlign: SAMPLE_BYTES as u16,
            wBitsPerSample: 16, cbSize: 0,
        };
        if signal.load(Ordering::Acquire) != CAPTURE { return Err(STOPPED.into()); }
        let mut handle = std::ptr::null_mut();
        if unsafe { waveInOpen(&mut handle, WAVE_MAPPER, &format, 0, 0, 0) } != 0 || handle.is_null() {
            return Err(MIC_ERROR.into());
        }
        let mut mic = Self { handle, buffers: Vec::with_capacity(NUM_BUFFERS), head: 0 };
        for _ in 0..NUM_BUFFERS {
            let mut b = CaptureBuffer::new();
            if unsafe { waveInPrepareHeader(handle, b.p(), size_header()) } != 0 { return Err(MIC_ERROR.into()); }
            b.prepared = true;
            mic.buffers.push(b);
            let b = mic.buffers.last_mut().ok_or(MIC_ERROR)?;
            if unsafe { waveInAddBuffer(handle, b.p(), size_header()) } != 0 { return Err(MIC_ERROR.into()); }
        }
        if signal.load(Ordering::Acquire) != CAPTURE { return Err(STOPPED.into()); }
        if unsafe { waveInStart(handle) } != 0 { return Err(MIC_ERROR.into()); }
        Ok(mic)
    }
    fn record(mut self, signal: &AtomicU8) -> Result<Vec<u8>> {
        let mut pcm = Vec::with_capacity(MAX_PCM_BYTES);
        let deadline = Instant::now() + Duration::from_millis(RECORD_LIMIT_MS);
        while signal.load(Ordering::Acquire) == CAPTURE && Instant::now() < deadline && pcm.len() < MAX_PCM_BYTES {
            let b = &mut self.buffers[self.head];
            if !b.done() { thread::sleep(Duration::from_millis(10)); continue; }
            b.copy_into(&mut pcm);
            b.header.0.dwBytesRecorded = 0;
            if unsafe { waveInAddBuffer(self.handle, b.p(), size_header()) } != 0 { return Err(MIC_ERROR.into()); }
            self.head = (self.head + 1) % self.buffers.len();
        }
        if unsafe { waveInReset(self.handle) } != 0 { return Err(MIC_ERROR.into()); }
        if signal.load(Ordering::Acquire) == CANCEL { pcm.fill(0); return Err(STOPPED.into()); }
        for i in 0..self.buffers.len() {
            let b = &self.buffers[(self.head + i) % self.buffers.len()];
            if b.done() { b.copy_into(&mut pcm); }
        }
        Ok(pcm) // `self` closes the device before the first inference step.
    }
}
fn size_header() -> u32 { std::mem::size_of::<WAVEHDR>() as u32 }
impl Drop for Microphone {
    fn drop(&mut self) {
        unsafe { waveInReset(self.handle) };
        for b in &mut self.buffers {
            if b.prepared && unsafe { waveInUnprepareHeader(self.handle, b.p(), size_header()) } == 0 {
                b.prepared = false;
                b.pcm.fill(0);
            }
        }
        let closed = unsafe { waveInClose(self.handle) } == 0;
        if !closed {
            // A failed driver must not retain pointers into freed allocations.
            // This only leaks queued driver buffers on a broken reset/close.
            for b in self.buffers.drain(..).filter(|x| x.prepared) { std::mem::forget(b); }
        }
    }
}
fn audible(pcm: &[u8]) -> bool {
    // Avoid sending flat silence into a model that can hallucinate captions.
    pcm.len() >= SAMPLE_RATE as usize * SAMPLE_BYTES / 5 &&
        pcm.chunks_exact(2).filter(|x| i16::from_le_bytes([x[0], x[1]]).unsigned_abs() > 120).take(80).count() >= 80
}
fn wave(mut pcm: Vec<u8>) -> Vec<u8> {
    let len = pcm.len() as u32;
    let mut out = Vec::with_capacity(44 + len as usize);
    out.extend_from_slice(b"RIFF"); out.extend_from_slice(&(36 + len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00");
    out.extend_from_slice(&SAMPLE_RATE.to_le_bytes()); out.extend_from_slice(&(SAMPLE_RATE * 2).to_le_bytes());
    out.extend_from_slice(b"\x02\x00\x10\x00data"); out.extend_from_slice(&len.to_le_bytes());
    out.extend_from_slice(&pcm); pcm.fill(0);
    out
}

fn transcript_pipe() -> Result<(OwnedHandle, String)> {
    let mut nonce = [0u8; 24];
    if unsafe { BCryptGenRandom(std::ptr::null_mut(), nonce.as_mut_ptr(), nonce.len() as u32, BCRYPT_USE_SYSTEM_PREFERRED_RNG) } != 0 {
        return Err(ENGINE_ERROR.into());
    }
    let name = format!(r"\\.\pipe\relay-voice-{}", nonce.iter().map(|b| format!("{b:02x}")).collect::<String>());
    let named: Vec<u16> = format!("{name}.txt").encode_utf16().chain([0]).collect();
    let raw = unsafe { CreateNamedPipeW(named.as_ptr(), PIPE_ACCESS_INBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE,
        PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
        1, 0, MAX_TRANSCRIPT as u32, 0, std::ptr::null()) };
    if raw == INVALID_HANDLE_VALUE || raw.is_null() { return Err(ENGINE_ERROR.into()); }
    Ok((unsafe { OwnedHandle::from_raw_handle(raw as _) }, name))
}
fn read_transcript(pipe: OwnedHandle, pid: u32, stopped: Arc<AtomicBool>) -> Result<Vec<u8>> {
    let h = pipe.as_raw_handle() as _;
    if stopped.load(Ordering::Acquire) { return Err(STOPPED.into()); }
    if unsafe { ConnectNamedPipe(h, std::ptr::null_mut()) } == 0 && unsafe { GetLastError() } != ERROR_PIPE_CONNECTED {
        return Err(ENGINE_ERROR.into());
    }
    let mut client: u32 = 0;
    if unsafe { GetNamedPipeClientProcessId(h, &mut client) } == 0 || client != pid {
        return Err(ENGINE_ERROR.into());
    }
    let mut out = Vec::new();
    let mut buf = [0u8; 4096];
    while !stopped.load(Ordering::Acquire) {
        let mut n: u32 = 0;
        let ok = unsafe { ReadFile(h, buf.as_mut_ptr(), buf.len() as u32, &mut n, std::ptr::null_mut()) };
        if ok == 0 {
            if unsafe { GetLastError() } == ERROR_BROKEN_PIPE { return Ok(out); }
            return Err(ENGINE_ERROR.into());
        }
        if n == 0 { return Ok(out); }
        if out.len() + n as usize > MAX_TRANSCRIPT { return Err(ENGINE_ERROR.into()); }
        out.extend_from_slice(&buf[..n as usize]);
    }
    Err(STOPPED.into())
}
fn clean_transcript(raw: Vec<u8>) -> Result<String> {
    let text = String::from_utf8(raw).map_err(|_| ENGINE_ERROR)?;
    let clean = text.replace('\r', "").chars().filter(|c| {
        (!c.is_control() || matches!(c,'\n'|'\t')) && !matches!(c, '\u{061c}'|'\u{200e}'|'\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
    }).collect::<String>();
    let final_text = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    if !final_text.chars().any(char::is_alphanumeric) || final_text.starts_with('[') && final_text.ends_with(']') {
        return Err(NO_SPEECH.into());
    }
    Ok(final_text.chars().take(2_000).collect())
}
fn transcribe(runtime: Runtime, audio: Vec<u8>, language: &str, signal: &AtomicU8) -> Result<String> {
    if signal.load(Ordering::Acquire) == CANCEL { return Err(STOPPED.into()); }
    let (pipe, out_name) = transcript_pipe()?;
    let system = std::env::var_os("SystemRoot").map(PathBuf::from).ok_or(ENGINE_ERROR)?;
    let mut cmd = Command::new(runtime.dir.join("whisper-cli.exe"));
    cmd.current_dir(&runtime.dir).env_clear()
        .env("SystemRoot", &system).env("WINDIR", &system).env("PATH", system.join("System32"))
        .args(["-m", &runtime.manifest.model, "-f", "-", "-l", language, "-t", "3",
            "-ng", "-nt", "-np", "-bs", "1", "-bo", "1", "-nf", "-sns", "-otxt", "-of", &out_name])
        .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null())
        .creation_flags(0x08000000 | 0x00004000); // CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS
    let mut child = cmd.spawn().map_err(|_| ENGINE_ERROR)?;
    let job = Job::new(&child).map_err(|_| { let _ = child.kill(); let _ = child.wait(); ENGINE_ERROR })?;
    let pid = child.id();
    let Some(mut input) = child.stdin.take() else { let _ = child.kill(); let _ = child.wait(); return Err(ENGINE_ERROR.into()); };
    let stopped = Arc::new(AtomicBool::new(false));
    let pipe_stop = stopped.clone();
    let output = thread::spawn(move || read_transcript(pipe, pid, pipe_stop));
    let write = thread::spawn(move || {
        let mut audio = audio;
        let result = input.write_all(&audio);
        audio.fill(0);
        result
    });
    let deadline = Instant::now() + DECODE_LIMIT;
    let success = loop {
        if signal.load(Ordering::Acquire) == CANCEL || Instant::now() >= deadline {
            let _ = child.kill(); let _ = child.wait(); break false;
        }
        match child.try_wait() {
            Ok(Some(exit)) => break exit.success(),
            Ok(None) => thread::sleep(Duration::from_millis(22)),
            Err(_) => { let _ = child.kill(); let _ = child.wait(); break false; }
        }
    };
    drop(job);
    let grace = Instant::now() + Duration::from_millis(if success { 500 } else { 0 });
    while !output.is_finished() && Instant::now() < grace { thread::sleep(Duration::from_millis(12)); }
    stopped.store(true, Ordering::Release);
    // All synchronous I/O on this one private pipe is cancellable. Rechecking
    // handles the small race between a reader's stop-check and its next read.
    let kill_at = Instant::now() + Duration::from_millis(700);
    while !output.is_finished() && Instant::now() < kill_at {
        unsafe { CancelSynchronousIo(output.as_raw_handle() as _) };
        thread::sleep(Duration::from_millis(9));
    }
    let written = write.join().ok().is_some_and(|x| x.is_ok());
    if signal.load(Ordering::Acquire) == CANCEL { return Err(STOPPED.into()); }
    if !success || !written || !output.is_finished() { return Err(ENGINE_ERROR.into()); }
    clean_transcript(output.join().map_err(|_| ENGINE_ERROR)??)
}

struct Session {
    id: u64,
    owner: usize,
    signal: AtomicU8,
    done: AtomicBool,
    answer: Mutex<Option<mpsc::Receiver<Result<String>>>>,
}
impl Session {
    fn cancel(&self) {
        self.signal.store(CANCEL, Ordering::Release);
        self.answer.lock().unwrap().take();
    }
}
#[derive(Default)]
pub(crate) struct DeskVoice {
    next: AtomicU64,
    active: Mutex<Option<Arc<Session>>>,
}
fn check(window: &WebviewWindow) -> Result<()> {
    if window.label() != "deskmate" || !window.url().ok().is_some_and(|url| {
        local_origin(&url) && url.path() == "/deskmate.html" && url.query().is_none() && url.fragment().is_none()
    }) { return Err("Голосовой ввод доступен только в DeskMate.".into()); }
    Ok(())
}
fn owner(window: &WebviewWindow) -> Result<usize> {
    window.hwnd().ok().map(|h| h.0 as usize).filter(|h| *h!=0).ok_or_else(|| STOPPED.into())
}
fn focus(window: &WebviewWindow) -> Result<()> {
    if window.is_focused().unwrap_or(false) && window.is_visible().unwrap_or(false) { Ok(()) }
    else { Err(STOPPED.into()) }
}
#[tauri::command]
pub(crate) async fn deskmate_voice_status(window: WebviewWindow, state: State<'_, Arc<Relay>>) -> Result<Value> {
    check(&window)?;
    if state.qa.is_some() { return Ok(json!({"available":false,"reason":"Диктовка выключена в тестовом профиле."})); }
    let root=state.root.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = Runtime::open(&root, &AtomicU8::new(CAPTURE)) {
            return Ok(json!({"available":false,"reason":error}));
        }
        if unsafe { waveInGetNumDevs() } == 0 {
            return Ok(json!({"available":false,"reason":"Windows не видит микрофон."}));
        }
        Ok(json!({"available":true,"recordLimitMs":RECORD_LIMIT_MS,"languages":["auto","ru","en"]}))
    }).await.map_err(|_| ENGINE_ERROR.to_owned())?
}
#[tauri::command]
pub(crate) async fn deskmate_voice_start(window: WebviewWindow, state: State<'_, Arc<Relay>>,
    voice: State<'_, DeskVoice>, language: String) -> Result<Value> {
    check(&window)?; focus(&window)?; let owner=owner(&window)?;
    if state.qa.is_some() || !matches!(language.as_str(), "auto"|"ru"|"en") { return Err(STOPPED.into()); }
    let (ready_tx, ready_rx) = mpsc::sync_channel(1);
    let (tx, rx) = mpsc::sync_channel(1);
    let id = voice.next.fetch_add(1, Ordering::Relaxed) + 1;
    let session = Arc::new(Session { id, owner, signal: AtomicU8::new(CAPTURE), done: AtomicBool::new(false), answer: Mutex::new(Some(rx)) });
    {
        let mut active = voice.active.lock().unwrap();
        if active.as_ref().is_some_and(|s| !s.done.load(Ordering::Acquire)) {
            return Err("Дождись завершения предыдущей диктовки.".into());
        }
        if let Some(old) = active.take() { old.cancel(); }
        *active = Some(session.clone());
    }
    // A blur that raced registration must not leave a newly active mic.
    if let Err(e)=focus(&window) { session.cancel(); session.done.store(true,Ordering::Release); return Err(e); }
    let root = state.root.clone();
    let work = session.clone();
    thread::spawn(move || {
        let result = (|| -> Result<String> {
            let runtime = Runtime::open(&root, &work.signal)?;
            check(&window)?; focus(&window)?;
            let mic = Microphone::open(&work.signal)?;
            let _ = ready_tx.try_send(Ok(()));
            let mut pcm = mic.record(&work.signal)?;
            if !audible(&pcm) { pcm.fill(0); return Err(NO_SPEECH.into()); }
            transcribe(runtime, wave(pcm), &language, &work.signal)
        })();
        if let Err(error) = &result { let _ = ready_tx.try_send(Err(error.clone())); }
        if work.signal.load(Ordering::Acquire) != CANCEL { let _ = tx.try_send(result); }
        work.done.store(true, Ordering::Release);
    });
    tauri::async_runtime::spawn_blocking(move || {
        match ready_rx.recv_timeout(Duration::from_secs(5)) {
            Ok(Ok(())) if session.signal.load(Ordering::Acquire) != CANCEL => Ok(json!({"id":id,"recordLimitMs":RECORD_LIMIT_MS})),
            Ok(Err(error)) => { session.cancel(); Err(error) },
            _ => { session.cancel(); Err(STOPPED.into()) },
        }
    }).await.map_err(|_| ENGINE_ERROR.to_owned())?
}
#[tauri::command]
pub(crate) async fn deskmate_voice_finish(window: WebviewWindow, voice: State<'_, DeskVoice>, id: u64) -> Result<String> {
    check(&window)?; focus(&window)?; let owner=owner(&window)?;
    let s = voice.active.lock().unwrap().as_ref().filter(|x| x.owner==owner && x.id == id).cloned().ok_or(STOPPED)?;
    s.signal.compare_exchange(CAPTURE, FINISH, Ordering::AcqRel, Ordering::Acquire).map_err(|_| STOPPED)?;
    let result = s.answer.lock().unwrap().take().ok_or(STOPPED)?;
    tauri::async_runtime::spawn_blocking(move || {
        let answer = match result.recv_timeout(DECODE_LIMIT + Duration::from_secs(3)) {
            Ok(answer) => answer,
            Err(_) => { s.cancel(); return Err(STOPPED.into()); },
        };
        if s.signal.load(Ordering::Acquire) == CANCEL { Err(STOPPED.into()) } else { answer }
    }).await.map_err(|_| ENGINE_ERROR.to_owned())?
}
#[tauri::command]
pub(crate) fn deskmate_voice_cancel(window: WebviewWindow, voice: State<'_, DeskVoice>, id: Option<u64>) -> Result<()> {
    check(&window)?; let owner=owner(&window)?;
    if let Some(s) = voice.active.lock().unwrap().as_ref().filter(|x| x.owner==owner && (id.is_none() || id == Some(x.id))) { s.cancel(); }
    Ok(())
}
pub(crate) fn shutdown_for(app: &AppHandle, owner: usize) {
    if let Some(voice) = app.try_state::<DeskVoice>() {
        if let Some(s) = voice.active.lock().unwrap().as_ref().filter(|x| x.owner==owner) { s.cancel(); }
    }
}
pub(crate) fn shutdown(app: &AppHandle) {
    if let Some(voice) = app.try_state::<DeskVoice>() {
        if let Some(s) = voice.active.lock().unwrap().as_ref() { s.cancel(); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pcm_has_canonical_16k_mono_header_and_silence_gate() {
        let silent = vec![0; SAMPLE_RATE as usize * 2];
        assert!(!audible(&silent));
        let audible_pcm = 900i16.to_le_bytes().repeat(SAMPLE_RATE as usize);
        assert!(audible(&audible_pcm));
        let wav=wave(audible_pcm);
        assert_eq!(&wav[..4], b"RIFF"); assert_eq!(&wav[8..16], b"WAVEfmt ");
        assert_eq!(u32::from_le_bytes(wav[24..28].try_into().unwrap()), SAMPLE_RATE);
        assert_eq!(u32::from_le_bytes(wav[40..44].try_into().unwrap()), SAMPLE_RATE * 2);
        assert_eq!(wav.len(), 44+(SAMPLE_RATE*2) as usize);
    }
    #[test]
    fn transcript_is_bounded_editable_plain_text() {
        assert_eq!(clean_transcript("\n Привет\u{202e}    мир\r\n".as_bytes().to_vec()).unwrap(), "Привет мир");
        assert!(clean_transcript(b"[Noise]".to_vec()).is_err());
        assert!(clean_transcript(vec![255]).is_err());
        assert_eq!(clean_transcript("я".repeat(3_000).into_bytes()).unwrap().chars().count(), 2_000);
    }
    #[test]
    #[ignore = "Requires reviewed optional Whisper runtime and a public WAV fixture; not the microphone"]
    fn actual_local_whisper_transcribes_public_audio() {
        let root=Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let runtime=Runtime::open(root,&AtomicU8::new(CAPTURE)).unwrap();
        let fixture=std::env::var_os("RELAY_TEST_VOICE_WAV").expect("public test WAV path");
        let language=std::env::var("RELAY_TEST_VOICE_LANG").unwrap_or_else(|_| "en".into());
        let expected=std::env::var("RELAY_TEST_VOICE_EXPECT").unwrap_or_else(|_| "my fellow americans".into());
        let text=transcribe(runtime,fs::read(fixture).unwrap(),&language,&AtomicU8::new(FINISH)).unwrap();
        assert!(text.to_lowercase().contains(&expected.to_lowercase()), "public fixture transcript: {text}");
    }
}
