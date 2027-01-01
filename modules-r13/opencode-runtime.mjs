// Resolve only an ordinary, publisher-verified local OpenCode installation.
// This module never executes PATH shims, invokes an updater, or downloads anything.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

export const OPENCODE_VERSION = '2.6.3';
const BUNDLE_SHA = 'fa835dbab886b31ae05fd706e1a603131024d3a7c8abd9ab9ab0330074506080';
const BUNDLE_SIZE = 271771528;
const PUBLISHER = 'CN="Anomaly Innovations, Inc https://anoma.ly/", O="Anomaly Innovations, Inc https://anoma.ly/", L=Dover, S=Delaware, C=US';
const ISSUER = /^CN=Microsoft ID Verified CS AOC CA [0-9]{2}, O=Microsoft Corporation, C=US$/;
const MAX_EXE = 512 * 1024 * 1024, MAX_MANIFEST = 256 * 1024;
const cli = '@opencode/cli';
const nativeNames = ['cli-windows-x64','cli-windows-x64-baseline'];

function versionParts(value) {
  const match = typeof value === 'string' && /^2\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/.exec(value);
  return match ? match.slice(1).map(Number) : null;
}
export function compareOpenCodeVersions(a, b) {
  const x = versionParts(a), y = versionParts(b);
  if (!x || !y) throw new Error('Unsupported OpenCode version.');
  return x[0] - y[0] || x[1] - y[1];
}
function pathEqual(a, b) { return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b; }
function localAbsolute(p) {
  return typeof p === 'string' && isAbsolute(p) && p.length <= 2048 && !p.includes('\0') &&
    (process.platform !== 'win32' || (/^[A-Za-z]:\\/.test(p) && !p.slice(2).includes(':') && !p.includes('/'))) && pathEqual(resolve(p), p);
}
async function ordinaryPath(p, kind) {
  if (!localAbsolute(p)) throw new Error('Not a canonical local path.');
  const base = parse(p).root;
  const parts = relative(base, p).split(sep).filter(Boolean);
  let current = base, stat;
  for (let n = -1; n < parts.length; n++) {
    if (n >= 0) current = join(current, parts[n]);
    stat = await lstat(current, { bigint: true });
    if (stat.isSymbolicLink() || !pathEqual(await realpath(current), current) ||
        ((n === parts.length - 1 && kind === 'file') ? !stat.isFile() : !stat.isDirectory()))
      throw new Error('OpenCode installation has a redirected or non-regular path.');
  }
  return stat;
}
function sameFile(a,b) { return ['dev','ino','size','mtimeNs','ctimeNs'].every(k => a[k] === b[k]); }
async function manifest(path) {
  const first = await ordinaryPath(path, 'file');
  if (first.size < 1n || first.size > BigInt(MAX_MANIFEST)) throw new Error('Invalid OpenCode package manifest.');
  const handle = await open(path, 'r');
  try {
    if (!sameFile(first, await handle.stat({bigint:true}))) throw new Error('OpenCode package manifest changed.');
    const data = await handle.readFile('utf8');
    if (Buffer.byteLength(data) > MAX_MANIFEST || !sameFile(first, await ordinaryPath(path,'file'))) throw new Error('OpenCode package manifest changed.');
    return JSON.parse(data);
  } finally { await handle.close(); }
}
async function hashFile(path) {
  const first = await ordinaryPath(path, 'file');
  if (first.size < 1n || first.size > BigInt(MAX_EXE)) throw new Error('Invalid OpenCode executable size.');
  const handle = await open(path,'r');
  try {
    if (!sameFile(first, await handle.stat({bigint:true}))) throw new Error('OpenCode executable changed.');
    const hash = createHash('sha256');
    for await (const bytes of handle.createReadStream({autoClose:false})) hash.update(bytes);
    if (!sameFile(first,await handle.stat({bigint:true})) || !sameFile(first, await ordinaryPath(path,'file'))) throw new Error('OpenCode executable changed.');
    return { sha256: hash.digest('hex'), stat:first };
  } finally { await handle.close(); }
}

// WinVerifyTrust invokes the OS's Authenticode policy with offline retrieval only.
// Retrieve the *verified primary signer's* cert from the trust provider state,
// rather than trusting a self-asserted PE metadata publisher or a separate signature.
// Microsoft docs: https://learn.microsoft.com/windows/win32/api/wintrust/ns-wintrust-wintrust_data
const VERIFY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
foreach ($file in @($env:RELAY_VERIFY_OPEN_CODE,$env:RELAY_VERIFY_OPEN_CODE_PACKAGE,$env:RELAY_VERIFY_OPEN_CODE_NATIVE,$env:RELAY_VERIFY_OPEN_CODE_PEER)) {
  $p = $file
  while ($p) {
    if (([IO.File]::GetAttributes($p) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Reparse-point installation.' }
    $parent = [IO.Path]::GetDirectoryName($p)
    if ($parent -eq $p) { break }
    $p = $parent
  }
}
$src = @'
using System;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;
public static class RelayOfflineSignature {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct FileInfo {
   public uint cbStruct; public string path; public IntPtr hFile; public IntPtr knownSubject;
 }
 [StructLayout(LayoutKind.Sequential)] struct TrustData {
   public uint cbStruct; public IntPtr policy; public IntPtr sip; public uint ui; public uint revocation;
   public uint choice; public IntPtr file; public uint stateAction; public IntPtr state;
   public IntPtr url; public uint flags; public uint context; public IntPtr signatureSettings;
 }
 [StructLayout(LayoutKind.Sequential)] struct ProviderCertHeader { public uint cbStruct; public IntPtr cert; }
 [DllImport("wintrust.dll", ExactSpelling=true)] static extern int WinVerifyTrust(IntPtr hwnd, ref Guid action, ref TrustData data);
 [DllImport("wintrust.dll", ExactSpelling=true)] static extern IntPtr WTHelperProvDataFromStateData(IntPtr state);
 [DllImport("wintrust.dll", ExactSpelling=true)] static extern IntPtr WTHelperGetProvSignerFromChain(IntPtr data, uint index, [MarshalAs(UnmanagedType.Bool)] bool counter, uint counterIndex);
 [DllImport("wintrust.dll", ExactSpelling=true)] static extern IntPtr WTHelperGetProvCertFromChain(IntPtr signer, uint index);
 public static string[] Verify(string path) {
   var fi = new FileInfo { cbStruct=(uint)Marshal.SizeOf(typeof(FileInfo)), path=path };
   IntPtr p=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(FileInfo)));
   Marshal.StructureToPtr(fi,p,false);
   var action=new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
   var td=new TrustData { cbStruct=(uint)Marshal.SizeOf(typeof(TrustData)), ui=2, choice=1,
     file=p, stateAction=1, flags=0x1000|0x80 };
   try {
     int result=WinVerifyTrust(new IntPtr(-1),ref action,ref td);
     if(result!=0 || td.state==IntPtr.Zero) throw new InvalidOperationException("Signature not trusted offline ("+result.ToString("X8")+").");
     IntPtr provider=WTHelperProvDataFromStateData(td.state);
     if(provider==IntPtr.Zero) throw new InvalidOperationException("Missing trusted provider.");
     IntPtr signer=WTHelperGetProvSignerFromChain(provider,0,false,0);
     if(signer==IntPtr.Zero) throw new InvalidOperationException("Missing trusted signer.");
     IntPtr cp=WTHelperGetProvCertFromChain(signer,0);
     if(cp==IntPtr.Zero) throw new InvalidOperationException("Missing trusted certificate.");
     var c=(ProviderCertHeader)Marshal.PtrToStructure(cp,typeof(ProviderCertHeader));
     if(c.cert==IntPtr.Zero) throw new InvalidOperationException("Missing certificate context.");
     using(var cert=new X509Certificate2(c.cert)) { return new string[]{cert.Subject,cert.Issuer}; }
   } finally {
      td.stateAction=2; WinVerifyTrust(new IntPtr(-1),ref action,ref td);
      Marshal.DestroyStructure(p,typeof(FileInfo)); Marshal.FreeHGlobal(p);
   }
 }
}
'@
Add-Type -TypeDefinition $src -Language CSharp
$signer = [RelayOfflineSignature]::Verify($env:RELAY_VERIFY_OPEN_CODE)
[Console]::WriteLine((@{subject=$signer[0];issuer=$signer[1]} | ConvertTo-Json -Compress))
`;

export function officialPublisher(signature) {
  return signature?.subject === PUBLISHER && typeof signature.issuer === 'string' && ISSUER.test(signature.issuer);
}

async function signatureFromWindows(file, scratch, metadata) {
  if (process.platform !== 'win32' || !localAbsolute(process.env.SystemRoot ?? '')) throw new Error('Windows signature verification is unavailable.');
  const systemRoot = process.env.SystemRoot;
  const ps = join(systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  await ordinaryPath(ps,'file');
  await ordinaryPath(scratch,'directory');
  const env = {SystemRoot:systemRoot,WINDIR:systemRoot,SystemDrive:parse(systemRoot).root.slice(0,2),PATH:join(systemRoot,'System32'),
    TEMP:scratch,TMP:scratch,HOME:scratch,USERPROFILE:scratch,APPDATA:scratch,LOCALAPPDATA:scratch,RELAY_VERIFY_OPEN_CODE:file,
    RELAY_VERIFY_OPEN_CODE_PACKAGE:metadata.cliManifest,RELAY_VERIFY_OPEN_CODE_NATIVE:metadata.nativeManifest,RELAY_VERIFY_OPEN_CODE_PEER:metadata.peer};
  const {stdout} = await promisify(execFile)(ps,
    ['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(VERIFY_SCRIPT,'utf16le').toString('base64')],
    {env,cwd:scratch,windowsHide:true,timeout:30_000,maxBuffer:16384});
  return JSON.parse(stdout.trim());
}

async function npmCandidate(profile, appdata, scratch, verifier) {
  if (!localAbsolute(profile) || !localAbsolute(appdata) || !pathEqual(appdata,join(profile,'AppData','Roaming'))) throw new Error('OpenCode installation root is not the local user npm directory.');
  const packageDir = join(appdata,'npm','node_modules','@opencode','cli');
  const cliManifest=join(packageDir,'package.json');
  const m = await manifest(cliManifest);
  if (m?.name !== cli || m?.bin?.opencode !== './bin/opencode.exe' || !versionParts(m.version)) throw new Error('Unsupported OpenCode npm package.');
  if (compareOpenCodeVersions(m.version,OPENCODE_VERSION)<0) throw new Error('Installed OpenCode is older than the supported runtime.');
  // The actual executable chosen by npm is in cli/bin. Verify that native
  // package metadata matches and that the package manager's hardlink is intact.
  const path = join(packageDir,'bin','opencode.exe');
  const installed = await hashFile(path);
  let metadata,nm;
  for(const name of nativeNames) {
    const nativeRoot=join(packageDir,'node_modules','@opencode',name);
    const nativeManifest=join(nativeRoot,'package.json'),peer=join(nativeRoot,'bin','opencode.exe');
    try {
      const peerInfo=await ordinaryPath(peer,'file');
      if(!sameFile(installed.stat,peerInfo)) continue;
      const candidate=await manifest(nativeManifest);
      if(candidate?.name!=='@opencode/'+name || candidate.version!==m.version || !Array.isArray(candidate.os) || !candidate.os.includes('win32') || !Array.isArray(candidate.cpu) || !candidate.cpu.includes('x64')) throw new Error('OpenCode native package metadata does not match.');
      metadata={cliManifest,nativeManifest,peer};nm=candidate;break;
    } catch(e) { if(e?.code!=='ENOENT') throw e; }
  }
  if(!metadata) throw new Error('OpenCode native executable is not the package-manager hardlink.');
  if(!officialPublisher(await verifier(path,scratch,metadata))) throw new Error('OpenCode local publisher is not trusted.');
  // Recheck identity/hash after Windows signature verification. No mutable
  // manifest can turn a different executable into this verified candidate.
  const after = await hashFile(path);
  if(installed.sha256!==after.sha256 || !sameFile(installed.stat,after.stat)) throw new Error('OpenCode executable changed during verification.');
  const actual = await manifest(cliManifest);
  const nativeActual = await manifest(metadata.nativeManifest);
  if(!sameFile(after.stat,await ordinaryPath(metadata.peer,'file'))) throw new Error('OpenCode native package changed during verification.');
  if(JSON.stringify(actual)!==JSON.stringify(m) || JSON.stringify(nativeActual)!==JSON.stringify(nm)) throw new Error('OpenCode package changed during verification.');
  return { path, version:m.version, source:'installed', identity:after.stat, sha256:after.sha256 };
}
async function bundledCandidate(path) {
  const actual=await hashFile(path);
  if(actual.stat.size!==BigInt(BUNDLE_SIZE) || actual.sha256!==BUNDLE_SHA) throw new Error('The bundled OpenCode executable changed.');
  return {path, version:OPENCODE_VERSION,source:'bundled',identity:actual.stat,sha256:actual.sha256};
}

// Dependencies are injectable only in unit tests; production caller supplies
// fixed root metadata captured by native Relay, not RPC or model arguments.
export async function resolveOpenCodeRuntime({bundled, scratch, profile, appdata, verifier=signatureFromWindows, checkBundle=bundledCandidate}) {
  let candidate, rejection;
  if(profile || appdata) {
    try { candidate=await npmCandidate(profile, appdata, scratch, verifier); }
    catch(e){ rejection=e?.code==='ENOENT' ? 'missing or incomplete npm package' : 'local package/version/publisher could not be verified'; }
  }
  if(candidate) return candidate; // installed version already >= bundle; no need to hash unused bundle
  try {
    const fallback=await checkBundle(bundled);
    return rejection ? {...fallback, fallbackReason:rejection} : fallback;
  }
  catch { throw new Error(`OpenCode runtime unavailable: ${rejection ?? 'no verified local npm install'}; pinned bundled runtime is missing or invalid.`); }
}

export async function recheckOpenCodeRuntime(candidate) {
  if(!sameFile(candidate.identity,await ordinaryPath(candidate.path,'file')))
    throw new Error('OpenCode executable changed before startup.');
}
