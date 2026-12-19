#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Write},
    os::windows::{fs::MetadataExt, io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;
use windows_sys::Win32::{
    Foundation::CloseHandle,
    System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    },
};

type Result<T> = std::result::Result<T, String>;
type Pending = Arc<Mutex<HashMap<u64, mpsc::SyncSender<Result<Value>>>>>;
const MAX_LINE: usize = 8 * 1024 * 1024;
const MAX_REQUEST: usize = 1024 * 1024;
#[link(name = "kernel32")]
extern "system" {
    fn GetDriveTypeW(root: *const u16) -> u32;
}

struct Job(usize);
impl Job {
    fn new(child: &Child) -> Result<Self> {
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return Err("Cannot create isolated process group.".into());
            }
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &limits as *const _ as *const _,
                std::mem::size_of_val(&limits) as u32,
            ) == 0
                || AssignProcessToJobObject(job, child.as_raw_handle() as _) == 0
            {
                CloseHandle(job);
                return Err("Cannot isolate the engine process group.".into());
            }
            Ok(Self(job as usize))
        }
    }
}
impl Drop for Job {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0 as _);
        }
    }
}
struct Sidecar {
    generation: u64,
    job: Mutex<Option<Job>>,
    child: Mutex<Child>,
    writer: Mutex<Option<ChildStdin>>,
    pending: Pending,
    dead: Arc<AtomicBool>,
    next: AtomicU64,
}
impl Sidecar {
    fn start(
        app: tauri::AppHandle,
        root: &Path,
        data: &Path,
        generation: u64,
    ) -> Result<Arc<Self>> {
        let base = root.parent().ok_or("Relay folder is incomplete.")?;
        let node = base
            .join("tools")
            .join("node-v24.24.0-win-x64")
            .join("node.exe");
        let bridge = root.join("bridge-r5.mjs");
        let data = data.to_owned();
        let temp = data.join("temp");
        fs::create_dir_all(&temp).map_err(|_| "Cannot prepare Relay data directory.")?;
        for path in [&node, &bridge] {
            if !path.is_file() {
                return Err(
                    "Relay engine files are missing. Keep the executable with its folder.".into(),
                );
            }
        }
        let mut cmd = Command::new(&node);
        cmd.arg("--experimental-transform-types")
            .arg("--disable-warning=ExperimentalWarning")
            .arg(&bridge)
            .arg(base)
            .arg(&data)
            .current_dir(root)
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .creation_flags(0x08000000);
        for key in [
            "SystemRoot",
            "SystemDrive",
            "ComSpec",
            "WINDIR",
            "USERNAME",
            "PATHEXT",
            "PROCESSOR_ARCHITECTURE",
            "NUMBER_OF_PROCESSORS",
        ] {
            if let Some(v) = std::env::var_os(key) {
                cmd.env(key, v);
            }
        }
        let system = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let mut trusted_paths = vec![
            node.parent().unwrap().to_path_buf(),
            PathBuf::from(&system).join("System32"),
            PathBuf::from(&system),
        ];
        for p in [
            PathBuf::from(&system)
                .join("System32")
                .join("WindowsPowerShell")
                .join("v1.0"),
            PathBuf::from(r"C:\Program Files\Git\cmd"),
            PathBuf::from(r"C:\Program Files\PowerShell\7"),
        ] {
            if p.is_dir() {
                trusted_paths.push(p);
            }
        }
        let path = std::env::join_paths(trusted_paths)
            .map_err(|_| "Cannot create isolated environment.")?;
        cmd.env("PATH", path)
            .env("TEMP", &temp)
            .env("TMP", &temp)
            .env("USERPROFILE", &data)
            .env("HOME", &data)
            .env("APPDATA", data.join("roaming"))
            .env("LOCALAPPDATA", data.join("local"))
            .env("DSH_TELEMETRY_DISABLED", "1")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "NUL")
            .env("GIT_TERMINAL_PROMPT", "0");
        let mut child = cmd
            .spawn()
            .map_err(|_| "Could not start the Relay engine process.")?;
        let job = match Job::new(&child) {
            Ok(j) => j,
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e);
            }
        };
        let writer = child.stdin.take().ok_or("Engine stdin missing.")?;
        let out = child.stdout.take().ok_or("Engine stdout missing.")?;
        let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
        let dead = Arc::new(AtomicBool::new(false));
        let p = pending.clone();
        let d = dead.clone();
        thread::spawn(move || {
            let mut reader = BufReader::new(out);
            loop {
                let mut line = Vec::new();
                // Bound allocation even if an engine emits a broken line.
                let mut remaining = MAX_LINE;
                let mut complete = false;
                while remaining > 0 {
                    let available = match reader.fill_buf() {
                        Ok(x) => x,
                        Err(_) => break,
                    };
                    if available.is_empty() {
                        break;
                    }
                    let count = available
                        .iter()
                        .position(|b| *b == b'\n')
                        .map(|i| i + 1)
                        .unwrap_or(available.len())
                        .min(remaining);
                    complete = available[count - 1] == b'\n';
                    line.extend_from_slice(&available[..count]);
                    reader.consume(count);
                    remaining -= count;
                    if complete {
                        break;
                    }
                }
                if !complete {
                    break;
                }
                let msg: Value = match serde_json::from_slice(&line) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                if let Some(id) = msg.get("id").and_then(Value::as_u64) {
                    if let Some(tx) = p.lock().unwrap().remove(&id) {
                        let response = if msg.get("ok").and_then(Value::as_bool) == Some(true) {
                            Ok(msg.get("result").cloned().unwrap_or(Value::Null))
                        } else {
                            Err(msg
                                .get("error")
                                .and_then(Value::as_str)
                                .unwrap_or("Engine request failed.")
                                .chars()
                                .take(1200)
                                .collect())
                        };
                        let _ = tx.send(response);
                    }
                } else if let Some(event) = msg.get("event") {
                    if matches!(
                        event.get("engine").and_then(Value::as_str),
                        Some("opencode" | "dsh" | "local" | "freefall")
                    ) {
                        let _ = app.emit_to("main", "relay-event", event.clone());
                    }
                }
            }
            d.store(true, Ordering::Release);
            for (_, tx) in p.lock().unwrap().drain() {
                let _ = tx.send(Err("Engine process closed.".into()));
            }
        });
        Ok(Arc::new(Self {
            generation,
            job: Mutex::new(Some(job)),
            child: Mutex::new(child),
            writer: Mutex::new(Some(writer)),
            pending,
            dead,
            next: AtomicU64::new(1),
        }))
    }
    fn request(
        &self,
        engine: &str,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value> {
        if self.dead.load(Ordering::Acquire) {
            return Err("Engine process is closed.".into());
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let mut data =
            serde_json::to_vec(&json!({"id":id,"engine":engine,"method":method,"params":params}))
                .map_err(|_| "Invalid request.")?;
        if data.len() > MAX_REQUEST {
            return Err("Request exceeds Relay's size limit.".into());
        }
        data.push(b'\n');
        let (tx, rx) = mpsc::sync_channel(1);
        {
            let mut p = self.pending.lock().unwrap();
            let cap = if matches!(
                method,
                "abort" | "stop" | "replyPermission" | "permission" | "replyQuestion"
            ) {
                24
            } else {
                16
            };
            if p.len() >= cap {
                return Err("Too many active requests. Stop or wait for a task.".into());
            }
            p.insert(id, tx);
        }
        let sent = self
            .writer
            .lock()
            .unwrap()
            .as_mut()
            .ok_or_else(|| "Engine input is closed.".to_owned())
            .and_then(|w| {
                w.write_all(&data)
                    .and_then(|_| w.flush())
                    .map_err(|_| "Cannot communicate with engine.".to_owned())
            });
        if let Err(e) = sent {
            self.pending.lock().unwrap().remove(&id);
            return Err(e);
        }
        let result = rx.recv_timeout(timeout).unwrap_or_else(|_| {
            Err("Engine request timed out; use Stop if work is still running.".into())
        });
        self.pending.lock().unwrap().remove(&id);
        result
    }
    fn shutdown(&self) {
        // Close only our job; all owned children follow even if a module failed to exit.
        if self.dead.swap(true, Ordering::AcqRel) {
            self.job.lock().unwrap().take();
            return;
        }
        self.job.lock().unwrap().take();
        self.writer.lock().unwrap().take();
        let mut child = self.child.lock().unwrap();
        let _ = child.kill();
        let _ = child.wait();
    }
}
impl Drop for Sidecar {
    fn drop(&mut self) {
        self.shutdown();
    }
}

struct Consent {
    generation: u64,
    since: Instant,
    summary: String,
}
struct Relay {
    app: tauri::AppHandle,
    root: PathBuf,
    data: PathBuf,
    qa: Option<Instant>,
    status_ok: AtomicBool,
    runtime: Mutex<Option<Arc<Sidecar>>>,
    generation: AtomicU64,
    closing: AtomicBool,
    urls: Mutex<HashMap<String, (u64, Instant)>>,
    consent: Mutex<HashMap<String, Consent>>,
    grants: Mutex<HashMap<(String, String), (u64, u64, u64)>>,
}
impl Relay {
    fn sidecar(&self) -> Result<Arc<Sidecar>> {
        if self.closing.load(Ordering::Acquire) {
            return Err("Relay is closing.".into());
        }
        let mut run = self.runtime.lock().unwrap();
        if let Some(current) = run.as_ref() {
            if !current.dead.load(Ordering::Acquire) {
                return Ok(current.clone());
            }
        }
        if let Some(old) = run.take() {
            old.shutdown();
        }
        self.urls.lock().unwrap().clear();
        self.consent.lock().unwrap().clear();
        let gen = self.generation.fetch_add(1, Ordering::Relaxed) + 1;
        let new = Sidecar::start(self.app.clone(), &self.root, &self.data, gen)?;
        *run = Some(new.clone());
        Ok(new)
    }
}
fn allowed(engine: &str, method: &str) -> bool {
    match engine {
        "opencode" => {
            method == "usage"
                || matches!(
                    method,
                    "status"
                        | "start"
                        | "stop"
                        | "providers"
                        | "authMethods"
                        | "authorize"
                        | "completeAuth"
                        | "sessions"
                        | "newSession"
                        | "messages"
                        | "prompt"
                        | "abort"
                        | "permission"
                        | "replyPermission"
                        | "question"
                        | "replyQuestion"
                        | "setProvider"
                        | "configure"
                        | "disconnect"
                        | "cancelAuth"
                        | "signOut"
                        | "saveProvider"
                )
        }
        "dsh" => matches!(
            method,
            "status"
                | "start"
                | "stop"
                | "providers"
                | "authMethods"
                | "authorize"
                | "completeAuth"
                | "sessions"
                | "newSession"
                | "messages"
                | "prompt"
                | "abort"
                | "permission"
                | "replyPermission"
                | "question"
                | "replyQuestion"
                | "setProvider"
                | "configure"
                | "disconnect"
                | "cancelAuth"
                | "signOut"
                | "saveProvider"
        ),
        "local" => matches!(
            method,
            "status"
                | "start"
                | "stop"
                | "providers"
                | "sessions"
                | "newSession"
                | "messages"
                | "prompt"
                | "abort"
        ),
        "freefall" => matches!(
            method,
            "status" | "setRuntime" | "targets" | "prepare" | "stop" | "checkModel"
        ),
        _ => false,
    }
}
fn trusted_auth_url(s: &str) -> bool {
    if s.len() > 8192 {
        return false;
    }
    let Ok(url) = url::Url::parse(s) else {
        return false;
    };
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && url.fragment().is_none()
        && match url.host_str() {
            Some("github.com") => matches!(url.path(), "/login/device" | "/login/device/"),
            Some("platform.deepseek.com") => url.path() == "/dsh/authorize",
            Some("auth.openai.com") => matches!(
                url.path(),
                "/api/accounts/authorize" | "/oauth/authorize" | "/codex/device"
            ),
            _ => false,
        }
}
fn extract_urls(value: &Value, urls: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            for (k, v) in map {
                if matches!(
                    k.as_str(),
                    "url"
                        | "authorizeUrl"
                        | "authorizationUrl"
                        | "verificationUri"
                        | "verification_uri"
                        | "verification_uri_complete"
                        | "verificationUrl"
                        | "browserUrl"
                        | "authUrl"
                ) {
                    if let Some(s) = v.as_str() {
                        if trusted_auth_url(s) {
                            urls.push(s.to_owned());
                        }
                    }
                } else if v.is_object() || v.is_array() {
                    extract_urls(v, urls);
                }
            }
        }
        Value::Array(a) => {
            for item in a {
                extract_urls(item, urls);
            }
        }
        _ => {}
    }
}
fn local_origin(url: &url::Url) -> bool {
    url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|host| {
            host == "tauri.localhost" || host == "localhost" && url.scheme() == "tauri"
        })
        && matches!(url.scheme(), "http" | "https" | "tauri")
        && url.port().is_none()
}
fn check_main(window: &tauri::WebviewWindow) -> Result<()> {
    if window.label() != "main" || !window.url().ok().as_ref().is_some_and(local_origin) {
        return Err("Command unavailable outside the Relay workspace.".into());
    }
    Ok(())
}
fn canonical_selection(path: &str, kind: &str) -> Result<(String, (u64, u64, u64))> {
    let source = PathBuf::from(path);
    if !source.is_absolute() {
        return Err("Choose an absolute local path with the file picker.".into());
    }
    let path = fs::canonicalize(&source).map_err(|_| "Selected path no longer exists.")?;
    let display = path.to_string_lossy();
    let normal = display.strip_prefix(r"\\?\").unwrap_or(&display).to_owned();
    let bytes = normal.as_bytes();
    if bytes.len() < 3 || !bytes[0].is_ascii_alphabetic() || bytes[1] != b':' || bytes[2] != b'\\' {
        return Err("Network or non-local paths are not supported.".into());
    }
    let drive: Vec<u16> = normal[..3]
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    if !matches!(unsafe { GetDriveTypeW(drive.as_ptr()) }, 2 | 3 | 6) {
        return Err("Only local fixed or removable drives are supported.".into());
    }
    let metadata = fs::symlink_metadata(&path).map_err(|_| "Selected path no longer exists.")?;
    if metadata.file_attributes() & 0x400 != 0 {
        return Err("Choose a real local file or folder, not a redirected placeholder.".into());
    }
    let is_dir = matches!(kind, "workspace" | "runtime");
    if (is_dir && !metadata.is_dir()) || (!is_dir && !metadata.is_file()) {
        return Err("Incorrect path type selected.".into());
    }
    if kind == "executable" || kind == "gguf" {
        let expected = if kind == "executable" { "exe" } else { "gguf" };
        if !path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case(expected))
        {
            return Err("Incorrect selected file extension.".into());
        }
    }
    let stamp = if is_dir {
        (metadata.creation_time(), 0, 0)
    } else {
        (
            metadata.creation_time(),
            metadata.last_write_time(),
            metadata.file_size(),
        )
    };
    Ok((normal, stamp))
}
fn require_grant(s: &Relay, params: &Value, field: &str, kind: &str, required: bool) -> Result<()> {
    let Some(value) = params
        .get(field)
        .and_then(Value::as_str)
        .filter(|v| !v.is_empty())
    else {
        return if required {
            Err(format!("Choose {} using the native picker.", field))
        } else {
            Ok(())
        };
    };
    let (canonical, stamp) = canonical_selection(value, kind)?;
    if !value.eq_ignore_ascii_case(&canonical) {
        return Err("Use the exact canonical path returned by the native picker.".into());
    }
    if s.grants
        .lock()
        .unwrap()
        .get(&(kind.to_owned(), canonical.to_lowercase()))
        .copied()
        != Some(stamp)
    {
        return Err(format!("Choose {} again using the native picker.", field));
    }
    Ok(())
}
fn validate_paths(s: &Relay, engine: &str, method: &str, params: &Value) -> Result<()> {
    match (engine, method) {
        ("local", "start") => {
            require_grant(s, params, "executable", "executable", true)?;
            require_grant(s, params, "modelPath", "gguf", true)?;
            require_grant(s, params, "mmprojPath", "gguf", false)?;
        }
        ("freefall", "setRuntime") => require_grant(s, params, "path", "runtime", true)?,
        ("opencode", "start") | ("dsh", "start") => {
            require_grant(s, params, "workspace", "workspace", false)?
        }
        ("dsh", "newSession") => {
            require_grant(s, params, "workspace", "workspace", false)?;
            require_grant(s, params, "directory", "workspace", false)?;
        }
        _ => {}
    }
    Ok(())
}
#[tauri::command]
async fn engine_call(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<Relay>>,
    engine: String,
    method: String,
    params: Value,
) -> Result<Value> {
    check_main(&window)?;
    if !allowed(&engine, &method) || !params.is_object() {
        return Err("Unsupported Relay operation.".into());
    }
    let s = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move||{
        validate_paths(&s,&engine,&method,&params)?;
        let side=s.sidecar()?;
        let result=side.request(&engine,&method,params,Duration::from_secs(if method=="prompt"{900}else if method=="start"{240}else{180}))?;
        if method=="status" { s.status_ok.store(true,Ordering::Release); }
        if matches!(engine.as_str(),"dsh"|"opencode")&&matches!(method.as_str(),"authorize"|"completeAuth"){
            let mut found=Vec::new();extract_urls(&result,&mut found);
            let mut urls=s.urls.lock().unwrap(); urls.retain(|_,(_,t)|t.elapsed()<Duration::from_secs(900));
            for url in found.into_iter().take(20){urls.insert(url,(side.generation,Instant::now()));}
        }
        if engine=="freefall"&&method=="prepare" {
            let id=result.get("consentId").and_then(Value::as_str).ok_or("Missing Freefall approval id.")?;
            let summary=result.get("summary").and_then(Value::as_str).ok_or("Missing Freefall disclosure.")?;
            let detail=format!("{}\n\nTarget: {}\nDestination: {}\nModel: {}\nDuration: {} seconds\n\nThis only previews suggested actions. Continue?",
                summary,result.get("target").unwrap_or(&Value::Null),result.get("destination").unwrap_or(&Value::Null),
                result.get("model").unwrap_or(&Value::Null),result.get("seconds").unwrap_or(&Value::Null));
            if id.len()>128||detail.len()>6000{return Err("Invalid Freefall disclosure.".into());}
            let mut entries=s.consent.lock().unwrap();entries.clear();entries.insert(id.to_owned(),Consent{generation:side.generation,since:Instant::now(),summary:detail});
        }
        Ok(result)
    }).await.map_err(|_|"Relay request worker stopped.".to_owned())?
}
#[tauri::command]
async fn confirm_freefall(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<Relay>>,
    consent_id: String,
) -> Result<Value> {
    check_main(&window)?;
    let s = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let side = s.sidecar()?;
        let approval = s
            .consent
            .lock()
            .unwrap()
            .remove(&consent_id)
            .ok_or("Prepare the Freefall task again.")?;
        if approval.generation != side.generation
            || approval.since.elapsed() > Duration::from_secs(120)
        {
            return Err("Approval expired. Prepare the task again.".into());
        }
        let yes = s
            .app
            .dialog()
            .message(approval.summary)
            .title("Freefall: review screen sharing")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancel)
            .blocking_show();
        if !yes {
            return Ok(json!({"status":"cancelled"}));
        }
        side.request(
            "freefall",
            "run",
            json!({"consentId":consent_id,"nativeApproved":true}),
            Duration::from_secs(300),
        )
    })
    .await
    .map_err(|_| "Freefall confirmation stopped.".to_owned())?
}
#[tauri::command]
async fn pick_path(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, Arc<Relay>>,
    kind: String,
) -> Result<Option<String>> {
    check_main(&window)?;
    let s = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let dialog = app.dialog().file();
        let picked = match kind.as_str() {
            "workspace" | "runtime" => dialog
                .set_title(if kind == "workspace" {
                    "Choose a project folder"
                } else {
                    "Choose the Freefall runtime folder"
                })
                .blocking_pick_folder(),
            "executable" => dialog
                .set_title("Choose a trusted executable")
                .add_filter("Windows executable", &["exe"])
                .blocking_pick_file(),
            "gguf" => dialog
                .set_title("Choose a GGUF model")
                .add_filter("GGUF model", &["gguf"])
                .blocking_pick_file(),
            _ => return Err("Unknown picker.".to_owned()),
        };
        let Some(selected) = picked.and_then(|p| p.into_path().ok()) else {
            return Ok(None);
        };
        let (canonical, stamp) = canonical_selection(&selected.to_string_lossy(), &kind)?;
        s.grants
            .lock()
            .unwrap()
            .insert((kind, canonical.to_lowercase()), stamp);
        Ok(Some(canonical))
    })
    .await
    .map_err(|_| "File picker stopped.".to_owned())?
}
#[tauri::command]
fn open_authorization(
    window: tauri::WebviewWindow,
    state: State<'_, Arc<Relay>>,
    url: String,
) -> Result<()> {
    check_main(&window)?;
    let gen = state.generation.load(Ordering::Relaxed);
    if !trusted_auth_url(&url)
        || !state
            .urls
            .lock()
            .unwrap()
            .get(&url)
            .is_some_and(|(g, t)| *g == gen && t.elapsed() < Duration::from_secs(900))
    {
        return Err("This authorization URL was not issued by a connected provider.".into());
    }
    state
        .app
        .opener()
        .open_url(url, None::<String>)
        .map_err(|_| "Cannot open the provider sign-in page.".into())
}
#[tauri::command]
fn open_freefall_release(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<()> {
    check_main(&window)?;
    app.opener()
        .open_url(
            "https://github.com/walidboulanouar/freefall/releases/tag/v0.3.0",
            None::<String>,
        )
        .map_err(|_| "Cannot open the release page.".into())
}
fn root_dir() -> Result<PathBuf> {
    let dir = std::env::current_exe()
        .map_err(|_| "Relay executable path unavailable.")?
        .parent()
        .ok_or("Relay folder unavailable.")?
        .to_owned();
    if dir.join("bridge-r5.mjs").is_file() {
        return Ok(dir);
    }
    // Development build only, when the same repository's native target is run.
    if dir.ends_with("release") || dir.ends_with("debug") {
        for parent in dir.ancestors().take(5) {
            if parent.join("bridge-r5.mjs").is_file() {
                return Ok(parent.to_owned());
            }
        }
    }
    Err("Keep Relay.exe in its R4 folder.".into())
}
#[tauri::command]
fn ui_ready(window: tauri::WebviewWindow, state: State<'_, Arc<Relay>>) -> Result<()> {
    check_main(&window)?;
    if let Some(start) = state.qa {
        if !state.status_ok.load(Ordering::Acquire) {
            return Err("Native QA: no successful status request.".into());
        }
        let marker = state.data.join("ready.json");
        fs::write(marker,json!({"ready":true,"elapsedMs":start.elapsed().as_millis(),"native":"webview2","bridgeStatus":true}).to_string()).map_err(|_|"Could not write QA evidence.")?;
        let app = state.app.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(350));
            app.exit(0);
        });
    }
    Ok(())
}
fn main() {
    let startup = Instant::now();
    let qa = std::env::args().skip(1).any(|a| a == "--qa-hidden");
    let mut builder = tauri::Builder::default();
    if !qa {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
    }
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            let root = root_dir().map_err(std::io::Error::other)?;
            let data = if qa {
                root.join("tests")
                    .join(format!("native-qa-{}", std::process::id()))
            } else {
                root.join("Data")
            };
            fs::create_dir_all(&data)?;
            app.manage(Arc::new(Relay {
                app: app.handle().clone(),
                root,
                data: data.clone(),
                qa: qa.then_some(startup),
                status_ok: AtomicBool::new(false),
                runtime: Mutex::new(None),
                generation: AtomicU64::new(0),
                closing: AtomicBool::new(false),
                urls: Mutex::new(HashMap::new()),
                consent: Mutex::new(HashMap::new()),
                grants: Mutex::new(HashMap::new()),
            }));
            let config = &app.config().app.windows[0];
            let builder = tauri::WebviewWindowBuilder::from_config(app, config)?;
            let builder = if qa {
                builder.visible(false).data_directory(data.join("WebView"))
            } else {
                builder
            };
            builder
                .on_navigation(local_origin)
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            engine_call,
            pick_path,
            open_authorization,
            confirm_freefall,
            open_freefall_release,
            ui_ready
        ])
        .build(tauri::generate_context!())
        .expect("Relay native shell failed to initialize");
    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            let state = handle.state::<Arc<Relay>>();
            state.closing.store(true, Ordering::Release);
            let run = state.runtime.lock().unwrap().take();
            if let Some(run) = run {
                run.shutdown();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_generic_execution() {
        assert!(!allowed("opencode", "exec"));
        assert!(!allowed("freefall", "run"));
        assert!(!allowed("local", "shell"));
        assert!(!allowed("unknown", "status"));
        assert!(allowed("freefall", "prepare"));
    }
    #[test]
    fn auth_https_exact_hosts() {
        for s in [
            "https://auth.openai.com/oauth/authorize",
            "https://github.com/login/device",
            "https://platform.deepseek.com/dsh/authorize",
        ] {
            assert!(trusted_auth_url(s));
        }
        for s in [
            "http://github.com/login/device",
            "https://github.com.evil.example/login/device",
            "https://github.com@evil.example/",
            "https://evil@github.com/",
            "https://github.com:444/",
            "https://github.com/settings/profile",
            "https://platform.deepseek.com/dsh/other",
            "file:///tmp/x",
            "javascript:alert(1)",
        ] {
            assert!(!trusted_auth_url(s));
        }
    }
    #[test]
    fn auth_only_structured_url_fields() {
        let mut results = vec![];
        extract_urls(
            &json!({"message":"https://github.com/","data":{"authorizeUrl":"https://github.com/login/device","url":"https://example.net/"}}),
            &mut results,
        );
        assert_eq!(results, vec!["https://github.com/login/device"]);
    }
}
