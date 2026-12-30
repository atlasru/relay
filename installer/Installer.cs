using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using System.Web.Script.Serialization;

// The installer is an ordinary, non-elevated .NET Framework Windows app.
// This code never starts Relay, Node, a shell installer or a network request.
internal static class Installer
{
    const string Exe = "Relay-R13.exe", Maintenance = "Uninstall-Relay.exe", Manifest = "SHA256SUMS.txt", Marker = "INSTALLATION.json", Tombstone = "RELAY-REMOVED.txt";
    const string Node = "tools/node-v24.24.0-win-x64/node.exe";
    const string NodeSha = "48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e";
    static readonly StringComparer CI = StringComparer.OrdinalIgnoreCase;
    static readonly Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly Regex Commit = new Regex("^[0-9a-f]{40}$", RegexOptions.CultureInvariant);
    static readonly Regex Digest = new Regex("^[0-9a-f]{64}$", RegexOptions.CultureInvariant);
    static readonly Regex Segment = new Regex("^[A-Za-z0-9_-][A-Za-z0-9_. -]*$", RegexOptions.CultureInvariant);
    static readonly Regex Reserved = new Regex("^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\\.|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    static readonly HashSet<string> TopFiles = new HashSet<string>(new [] { Exe, "bridge-r13.mjs", "README-R13.md", "THIRD_PARTY.md", "BUILD-WINDOWS.md", "PRODUCT-QUALITY.md", "PREVIEW.txt", Node, "tools/node-v24.24.0-win-x64/LICENSE" }, CI);
    static readonly string[] Required = new [] { Exe, "bridge-r13.mjs", "modules-r13/deepseek-direct.mjs", "modules-r13/dsh-file-guard.exe", "modules-r13/freefall-capture.exe", Node, "tools/node-v24.24.0-win-x64/LICENSE", "README-R13.md", "THIRD_PARTY.md", "BUILD-WINDOWS.md", "PRODUCT-QUALITY.md", "PREVIEW.txt" };
    static string root, shortcuts;
    static bool test;
    static bool Present(string p) { try { File.GetAttributes(p); return true; } catch (FileNotFoundException) { return false; } catch (DirectoryNotFoundException) { return false; } }
    static void Safe(string p)
    {
        p = Path.GetFullPath(p);
        if (p.StartsWith("\\\\", StringComparison.Ordinal)) throw new IOException("Network or redirected paths are not supported.");
        string next = p;
        while (!String.IsNullOrEmpty(next)) {
            if (Present(next) && (File.GetAttributes(next) & FileAttributes.ReparsePoint) != 0) throw new IOException("Reparse point encountered; no changes made to its target.");
            string parent = Path.GetDirectoryName(next); if (String.Equals(parent, next, StringComparison.OrdinalIgnoreCase)) break; next = parent;
        }
    }
    static string Child(string dir, string rel)
    {
        if (rel == null || rel.Length > 240 || rel.IndexOf('\\') >= 0) throw new IOException("Invalid relative path.");
        foreach (var s in rel.Split('/')) if (!Segment.IsMatch(s) || s.EndsWith(".", StringComparison.Ordinal) || s.EndsWith(" ", StringComparison.Ordinal) || Reserved.IsMatch(s)) throw new IOException("Invalid path segment.");
        var p = Path.GetFullPath(Path.Combine(dir, rel.Replace('/', Path.DirectorySeparatorChar)));
        if (!p.StartsWith(Path.GetFullPath(dir).TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)) throw new IOException("Path escapes installation directory.");
        Safe(p); return p;
    }
    static string Sha(Stream s) { using (var h = SHA256.Create()) return BitConverter.ToString(h.ComputeHash(s)).Replace("-", "").ToLowerInvariant(); }
    static string ShaFile(string p) { Safe(p); using (var s = File.OpenRead(p)) return Sha(s); }
    static string ShaBytes(byte[] b) { using (var s = new MemoryStream(b, false)) return Sha(s); }
    static byte[] Resource(string n) { using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(n)) { if (s == null) throw new IOException("Missing embedded resource: " + n); using (var m = new MemoryStream()) { s.CopyTo(m); return m.ToArray(); } } }
    static Dictionary<string,string> ReadManifest(byte[] bytes)
    {
        var map = new Dictionary<string,string>(CI); string content = Utf8.GetString(bytes).TrimStart('\ufeff');
        foreach (string line in content.Replace("\r\n", "\n").TrimEnd('\n').Split('\n')) {
            if (line.Length < 67 || line.Substring(64,2) != "  " || !Digest.IsMatch(line.Substring(0,64))) throw new IOException("Invalid payload manifest.");
            string name = line.Substring(66);
            Child(root, name); // validates spelling and containment; no filesystem writes
            bool module = Regex.IsMatch(name, "^modules-r13/[A-Za-z0-9_.-]+\\.(mjs|md|txt|json|cs|cpp|ps1|freefall)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant) || name == "modules-r13/dsh-file-guard.exe" || name == "modules-r13/freefall-capture.exe";
            if (!TopFiles.Contains(name) && !module) throw new IOException("Unexpected payload file: " + name);
            if (map.ContainsKey(name)) throw new IOException("Duplicate payload path.");
            map.Add(name, line.Substring(0,64));
        }
        if (map.Count > 256 || Required.Any(n => !map.ContainsKey(n))) throw new IOException("Missing required payload file or excessive entry count.");
#if RELAY_TEST
        if (!test && map[Node] != NodeSha) throw new IOException("Pinned Node checksum mismatch.");
#else
        if (map[Node] != NodeSha) throw new IOException("Pinned Node checksum mismatch.");
#endif
        return map;
    }
    static void CheckVersion(string value) { if (!Commit.IsMatch(value ?? "")) throw new IOException("Invalid source revision."); }
    static string VersionPath(string version) { CheckVersion(version); return Child(Child(root,"versions"),version); }
    static void CheckPreview(string text, string version)
    {
        if (text.Replace("\r\n", "\n").Split('\n').Count(t => t.TrimStart('\ufeff').StartsWith("Source: ",StringComparison.Ordinal)) != 1 || !text.Replace("\r\n", "\n").Split('\n').Any(t => t.TrimStart('\ufeff') == "Source: " + version)) throw new IOException("Payload source revision mismatch.");
    }
    static void Running()
    {
        if (test) return;
        foreach (string name in new [] { "Relay-R13", "relay-native" }) {
            var processes = Process.GetProcessesByName(name);
            try { if (processes.Length != 0) throw new IOException("Close every Relay window and retry. Setup will not terminate a process."); }
            finally { foreach (var p in processes) p.Dispose(); }
        }
        foreach (var p in Process.GetProcessesByName("node")) using (p) {
            try { if (p.MainModule.FileName.StartsWith(root.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)) throw new IOException("A Relay runtime is still running. Close Relay and retry."); }
            catch (System.ComponentModel.Win32Exception) { throw new IOException("Could not check a running Node process. Close it before setup."); }
            catch (InvalidOperationException) { if (!p.HasExited) throw; }
        }
    }
    static void CheckPayload(ZipArchive zip, Dictionary<string,string> files, string version, string destination)
    {
        var seen = new HashSet<string>(CI); long total = 0;
        foreach (var e in zip.Entries) {
            string expected;
            if (!files.TryGetValue(e.FullName, out expected) || !seen.Add(e.FullName)) throw new IOException("Unexpected or duplicate archive entry.");
            // ZIP members are copied as regular byte streams, never extracted by archive path.
            if (e.Length < 0 || e.Length > 180L*1024*1024 || (total += e.Length) > 400L*1024*1024) throw new IOException("Payload size limit exceeded.");
            string p = destination == null ? null : Child(destination,e.FullName);
            if (p != null) { Directory.CreateDirectory(Path.GetDirectoryName(p)); Safe(p); }
            using (var source = e.Open()) {
                if (p == null) { if (Sha(source) != expected) throw new IOException("Archive checksum mismatch: " + e.FullName); }
                else { using (var target = new FileStream(p,FileMode.CreateNew,FileAccess.Write,FileShare.None)) source.CopyTo(target); if (ShaFile(p) != expected) throw new IOException("Extracted checksum mismatch: " + e.FullName); }
            }
            if (CI.Equals(e.FullName,"PREVIEW.txt")) { using (var s = e.Open()) using (var reader = new StreamReader(s,Utf8,true)) CheckPreview(reader.ReadToEnd(),version); }
        }
        if (seen.Count != files.Count) throw new IOException("Archive does not match manifest.");
    }
    public sealed class InstallRecord {
        public int schema { get; set; } public string version { get; set; } public string mode { get; set; } public string manifestSha256 { get; set; } public string uninstallerSha256 { get; set; }
    }
    sealed class Installed { public string path; public InstallRecord record; public Dictionary<string,string> files; }
    static Installed Inspect(string path)
    {
        Safe(path); string name = Path.GetFileName(path); CheckVersion(name);
        var json = Child(path,Marker); var manifest = Child(path,Manifest); var helper = Child(path,Maintenance);
        if (new FileInfo(json).Length > 4096 || new FileInfo(manifest).Length > 128*1024) throw new IOException("Oversized installation metadata.");
        var info = new JavaScriptSerializer().Deserialize<InstallRecord>(File.ReadAllText(json,Utf8));
        if (info == null || info.schema != 1 || info.version != name || info.mode != "installed" || !Digest.IsMatch(info.manifestSha256 ?? "") || !Digest.IsMatch(info.uninstallerSha256 ?? "")) throw new IOException("Invalid installation marker: " + name);
        byte[] raw = File.ReadAllBytes(manifest); if (ShaBytes(raw) != info.manifestSha256 || ShaFile(helper) != info.uninstallerSha256) throw new IOException("Installation metadata checksum mismatch: " + name);
        var files = ReadManifest(raw); foreach (var f in files) if (ShaFile(Child(path,f.Key)) != f.Value) throw new IOException("Installed file changed; leaving it untouched: " + f.Key);
        CheckPreview(File.ReadAllText(Child(path,"PREVIEW.txt"),Utf8),name);
        return new Installed { path=path, record=info, files=files };
    }
    static bool IsRemovedVersion(string path,string version)
    {
        // A tombstone is only meaningful after all managed files have been removed.
        // It never bypasses validation of a present installed marker.
        if(Present(Child(path,Marker))) return false;
        var tomb=Child(path,Tombstone);
        if(!Present(tomb)) return false;
        if(new FileInfo(tomb).Length>128 || File.ReadAllText(tomb,Utf8)!="Relay removal v1\n"+version+"\n") throw new IOException("Invalid removal marker: "+version);
        foreach(var n in TopFiles.Concat(Required).Concat(new[] {Manifest,Maintenance})) if(Present(Child(path,n))) throw new IOException("Removed version still contains application files: "+version);
        return true;
    }
    static IEnumerable<Installed> InspectInstalled()
    {
        var versions = Child(root,"versions"); if (!Directory.Exists(versions)) yield break;
        foreach (var p in Directory.GetDirectories(versions)) {
            Safe(p); var n=Path.GetFileName(p); if (!Commit.IsMatch(n)) continue; // unrelated dirs, including incomplete staging, are untouched
            if(IsRemovedVersion(p,n)) continue;
            yield return Inspect(p); // any corrupt/unmarked version fails closed
        }
    }
    static void DeleteKnown(string dir, IEnumerable<string> names)
    {
        // Never recursive-delete. Remove only explicitly named files, then empty known ancestor directories.
        var dirs = new HashSet<string>(CI);
        foreach (var n in names) {
            var p=Child(dir,n); if (Present(p)) File.Delete(p);
            for(var parent=Path.GetDirectoryName(p); !CI.Equals(parent,dir); parent=Path.GetDirectoryName(parent)) dirs.Add(parent);
        }
        foreach(var d in dirs.OrderByDescending(x=>x.Length)) EmptyDir(d);
        EmptyDir(dir);
    }
    static void EmptyDir(string p) { Safe(p); if (Directory.Exists(p) && Directory.GetFileSystemEntries(p).Length == 0) Directory.Delete(p,false); }
    static object ShellLink(string p) { dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell")); try { return shell.CreateShortcut(p); } finally { Marshal.FinalReleaseComObject(shell); } }
    static bool OwnedLink(string p, string file, string arg, IEnumerable<Installed> versions)
    {
        Safe(p); if (!File.Exists(p)) return false;
        dynamic link=ShellLink(p); try { string target=(string)link.TargetPath; if (!Path.IsPathRooted(target)) return false; string t=Path.GetFullPath(target), a=(string)link.Arguments; return a==arg && versions.Any(x=>CI.Equals(t,Child(x.path,file))); } finally { Marshal.FinalReleaseComObject(link); }
    }
    static void SetLink(string name,string file,string args,string target,IEnumerable<Installed> versions)
    {
        var p=Child(shortcuts,name); var t=Child(target,file); if (Present(p)&&!OwnedLink(p,file,args,versions)) throw new IOException("Existing unrelated shortcut: " + name);
        string tmp=Child(shortcuts,"relay-link-"+Guid.NewGuid().ToString("N")+".lnk");
        try { dynamic link=ShellLink(tmp); try { link.TargetPath=t; link.Arguments=args; link.WorkingDirectory=target; link.Description=file==Exe?"Relay Desktop":"Remove Relay Desktop (keeps user data)"; link.Save(); } finally { Marshal.FinalReleaseComObject(link); }
            if (Present(p)) { if (!OwnedLink(p,file,args,versions)) throw new IOException("Shortcut changed during setup; leaving it untouched."); File.Replace(tmp,p,null); } else File.Move(tmp,p);
        } finally { if (File.Exists(tmp)) File.Delete(tmp); }
    }
    static void Install(string version, byte[] raw, byte[] payload, byte[] helper)
    {
        Running(); var files=ReadManifest(raw); var target=VersionPath(version); var existing=InspectInstalled().ToArray(); var link=Child(shortcuts,"Relay.lnk"); var unlink=Child(shortcuts,"Uninstall Relay.lnk"); if ((Present(link) && !OwnedLink(link,Exe,"--installed",existing)) || (Present(unlink) && !OwnedLink(unlink,Maintenance,"",existing))) throw new IOException("An unrelated Start menu shortcut uses the Relay name; no files were overwritten.");
        Directory.CreateDirectory(root); Safe(root); Directory.CreateDirectory(Child(root,"versions"));
        if (Directory.Exists(target)) {
            var current=Inspect(target); if (current.record.manifestSha256!=ShaBytes(raw)||current.record.uninstallerSha256!=ShaBytes(helper)) throw new IOException("This revision already exists with different bytes. Nothing overwritten.");
        } else {
            var stage=Child(Child(root,"versions"),"stage-"+Guid.NewGuid().ToString("N")); Directory.CreateDirectory(stage);
            bool moved=false;
            try {
                using (var zip=new ZipArchive(new MemoryStream(payload,false),ZipArchiveMode.Read)) CheckPayload(zip,files,version,stage);
                File.WriteAllBytes(Child(stage,Manifest),raw); File.WriteAllBytes(Child(stage,Maintenance),helper);
                var info=new InstallRecord{schema=1,version=version,mode="installed",manifestSha256=ShaBytes(raw),uninstallerSha256=ShaBytes(helper)};
                File.WriteAllText(Child(stage,Marker),new JavaScriptSerializer().Serialize(info),Utf8);
                Running(); Directory.Move(stage,target); moved=true; Inspect(target);
            } finally { if (!moved && Directory.Exists(stage)) DeleteKnown(stage,files.Keys.Concat(new [] {Manifest,Maintenance,Marker})); }
        }
        var all=InspectInstalled().ToArray(); Directory.CreateDirectory(shortcuts); Safe(shortcuts);
        SetLink("Relay.lnk",Exe,"--installed",target,all); SetLink("Uninstall Relay.lnk",Maintenance,"",target,all);
    }
    static void RemoveInstalled()
    {
        Running(); var versions=InspectInstalled().ToArray(); if (versions.Length==0) throw new IOException("No verified installed version found.");
        // Validate ALL versions and shortcut ownership before any removal.
        string link=Child(shortcuts,"Relay.lnk"), unlink=Child(shortcuts,"Uninstall Relay.lnk");
        bool removeLink=OwnedLink(link,Exe,"--installed",versions), removeUnlink=OwnedLink(unlink,Maintenance,"",versions);
        foreach (var item in versions) {
            if(Present(Child(item.path,Tombstone))) throw new IOException("Unexpected removal marker in installed version.");
            foreach (var n in item.files.Keys.Concat(new [] {Manifest,Maintenance,Marker})) using (var probe = new FileStream(Child(item.path,n),FileMode.Open,FileAccess.Read,FileShare.None)) {}
        }
        Running(); foreach (var item in versions) {
            Inspect(item.path); DeleteKnown(item.path,item.files.Keys.Concat(new [] {Manifest,Maintenance,Marker}));
            if(Directory.Exists(item.path)) { var tomb=Child(item.path,Tombstone); using(var f=new FileStream(tomb,FileMode.CreateNew,FileAccess.Write,FileShare.None)) { var data=Utf8.GetBytes("Relay removal v1\n"+item.record.version+"\n"); f.Write(data,0,data.Length); } }
        }
        if(removeLink && OwnedLink(link,Exe,"--installed",versions)) File.Delete(link); if(removeUnlink && OwnedLink(unlink,Maintenance,"",versions)) File.Delete(unlink); EmptyDir(shortcuts); EmptyDir(Child(root,"versions")); EmptyDir(root);
    }
    [STAThread] static int Main(string[] args)
    {
        try {
            string local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), programs=Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            if (!Path.IsPathRooted(local) || !Path.IsPathRooted(programs)) throw new IOException("Windows user folders are unavailable."); root=Path.Combine(local,"Programs","Relay"); shortcuts=Path.Combine(programs,"Relay");
#if RELAY_TEST
            if(args.Length>=2 && args[0]=="--test-root") { test=true; string scratch=Path.GetFullPath(args[1]); Safe(scratch); if(!Path.GetFileName(scratch).StartsWith("Relay-Installer-QA-",StringComparison.Ordinal)) throw new IOException("Expected dedicated QA root."); root=Path.Combine(scratch,"Programs","Relay"); shortcuts=Path.Combine(scratch,"StartMenu","Relay"); args=args.Skip(2).ToArray(); }
#endif
            Safe(root); Safe(shortcuts);
#if MAINTENANCE
            if(!test && Assembly.GetExecutingAssembly().Location.StartsWith(root.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase)) {
                // Move execution off the installed image before deleting it. Only a temporary copy is left; no delayed system/registry operation.
                string temp=Path.Combine(Path.GetTempPath(),"Relay-Maintenance-"+Guid.NewGuid().ToString("N")); Safe(temp); Directory.CreateDirectory(temp); string copy=Child(temp,Maintenance);
                File.Copy(Assembly.GetExecutingAssembly().Location,copy,false); Process.Start(new ProcessStartInfo(copy){UseShellExecute=false}); return 0;
            }
            if(args.Length!=0) throw new IOException("Unsupported uninstaller arguments.");
            if(!test && MessageBox.Show("Remove installed Relay application files and its shortcuts?\nYour chats, keys and other user data will be kept.","Uninstall Relay",MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK) return 2;
            RemoveInstalled(); if(!test) MessageBox.Show("Relay application files were removed. Your user data was kept.","Relay",MessageBoxButtons.OK,MessageBoxIcon.Information); return 0;
#else
            string version=Utf8.GetString(Resource("source-revision")).Trim(); CheckVersion(version);
            byte[] raw=Resource("payload-manifest"), payload=Resource("payload"), helper=Resource("maintenance");
            var entries=ReadManifest(raw); using(var zip=new ZipArchive(new MemoryStream(payload,false),ZipArchiveMode.Read)) CheckPayload(zip,entries,version,null);
            if(args.Length==1 && args[0]=="--verify-only") { Console.WriteLine("Verified Relay payload " + version); return 0; }
            if(args.Length!=0) throw new IOException("Unsupported installer arguments.");
            if(!test && MessageBox.Show("Install Relay for the current Windows user?\nSource revision: " + version.Substring(0,12) + "\nExisting installed versions and user data will be kept.\nNo automatic update or app launch.","Install Relay",MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK) return 2;
            Install(version,raw,payload,helper); if(!test) MessageBox.Show("Relay was installed. Open it from the Start menu.","Relay",MessageBoxButtons.OK,MessageBoxIcon.Information); return 0;
#endif
        } catch(Exception e) { Console.Error.WriteLine(e.Message); if(!test && !args.Contains("--verify-only")) MessageBox.Show(e.Message,"Relay setup stopped",MessageBoxButtons.OK,MessageBoxIcon.Warning); return 1; }
    }
}
