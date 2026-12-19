// Relay's Windows project-file worker. No shell, networking or generic path RPC.
// Holds each ancestor without FILE_SHARE_DELETE; never follows reparse points.
// Existing-file edits are version checked and use one exclusive-to-writers handle.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

internal static class RelayFileGuard {
    const uint Read = 0x80000000, Write = 0x40000000, Delete = 0x10000, Attributes = 0x80, List = 1;
    const uint ShareRead = 1, ShareWrite = 2, OpenExisting = 3;
    const uint BackupSemantics = 0x02000000, OpenReparse = 0x00200000, FileAttributeNormal = 0x80;
    const uint Dir = 0x10, Reparse = 0x400, Disk = 1, HiddenOrSystem = 6;
    const uint NtOpen = 1, NtCreate = 2, NtDirectory = 1, NtNonDirectory = 0x40, NtSync = 0x20, Synchronize = 0x100000;
    const int Cap = 131072, InputCap = 450000, ListCap = 160;
    const int NotFound = 2, PathNotFound = 3;
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly Regex BadPart = new Regex(@"[<>:""|?*\\/\x00-\x1f\x7f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]", RegexOptions.CultureInvariant);
    static readonly Regex Device = new Regex(@"^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    static readonly Regex Secret = new Regex(@"(?:^|[-_\.])(?:credentials?|secrets?|passwords?|private[-_]?keys?|api[-_]?keys?)(?:[-_\.]|$)|^(?:auth|tokens?|keys?)\.(?:json|ya?ml|toml|ini|txt)$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    static readonly HashSet<string> Excluded = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        "node_modules", ".git", ".svn", ".hg", ".ssh", ".aws", ".azure", ".gnupg", ".kube",
        "vendor", "__pycache__", "appdata", "system volume information", "$recycle.bin", "secrets", "credentials"
    };
    static readonly HashSet<string> TextExt = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        ".md", ".mdx", ".txt", ".rst", ".csv", ".tsv", ".json", ".jsonc", ".jsonl", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf",
        ".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".tsx", ".jsx", ".vue", ".svelte", ".py", ".pyw", ".c", ".cc", ".cpp",
        ".cxx", ".h", ".hpp", ".rs", ".go", ".java", ".kt", ".kts", ".cs", ".fs", ".fsx", ".rb", ".php", ".lua", ".swift", ".dart",
        ".html", ".htm", ".css", ".scss", ".sass", ".less", ".xml", ".xaml", ".svg", ".sql", ".graphql", ".gql",
        ".sh", ".ps1", ".cmd", ".bat", ".cmake", ".gradle", ".properties", ".csproj", ".sln", ".lock", ".log"
    };
    static readonly HashSet<string> NamedText = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        "README", "LICENSE", "NOTICE", "COPYING", "Makefile", "Dockerfile", "Containerfile", "CMakeLists.txt", "Gemfile", "Rakefile"
    };

    [StructLayout(LayoutKind.Sequential)] struct FileInfoNative {
        public uint attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME creation, access, write;
        public uint volume, sizeHi, sizeLo, links, indexHi, indexLo;
    }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true, ExactSpelling=true)]
    static extern SafeFileHandle CreateFileW(string path, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)]
    static extern bool GetFileInformationByHandle(SafeFileHandle h, out FileInfoNative info);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint GetFileType(SafeFileHandle h);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)] static extern uint GetDriveTypeW(string path);
    // Only the drive root is opened by full path. Subsequent names are opened
    // relative to a verified directory handle; no absolute traversal is repeated.
    [StructLayout(LayoutKind.Sequential)] struct UnicodeString {
        public ushort length, maximum;
        public IntPtr buffer;
    }
    [StructLayout(LayoutKind.Sequential)] struct ObjectAttributes {
        public uint length;
        public IntPtr rootDirectory, objectName;
        public uint flags;
        public IntPtr securityDescriptor, securityQualityOfService;
    }
    [StructLayout(LayoutKind.Sequential)] struct IoStatusBlock {
        public IntPtr status, information;
    }
    [DllImport("ntdll.dll")]
    static extern int NtCreateFile(out SafeFileHandle handle,uint access,ref ObjectAttributes objectAttributes,
        out IoStatusBlock status,IntPtr allocation,uint attributes,uint share,uint disposition,uint options,IntPtr ea,uint eaLength);
    [DllImport("ntdll.dll")]
    static extern uint RtlNtStatusToDosError(int status);
    [DllImport("ntdll.dll")]
    static extern int NtSetInformationFile(SafeFileHandle h,out IoStatusBlock status,IntPtr data,uint size,uint kind);
    [DllImport("kernel32.dll",SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)]
    static extern bool GetFileInformationByHandleEx(SafeFileHandle h,int kind,IntPtr buffer,uint size);
    [DllImport("kernel32.dll",SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)]
    static extern bool SetFileInformationByHandle(SafeFileHandle h,int kind,ref int info,uint size);

    sealed class Denied : Exception { public Denied(string message):base(message){} }
    sealed class PathLocks : IDisposable {
        readonly List<SafeFileHandle> handles = new List<SafeFileHandle>();
        public string Root, Current, RootId;
        public PathLocks(string root, string expectedRoot) {
            if (root == null || root.Length > 210 || root.Length <= 3 || root[1] != ':' || root[2] != '\\' ||
                !Regex.IsMatch(root, @"^[A-Za-z]:\\") || root.Substring(2).IndexOf(':') >= 0 || root.IndexOf('/') >= 0 ||
                root.IndexOf('\u0000') >= 0 || root.EndsWith(@"\", StringComparison.Ordinal))
                throw new Denied("Choose a local project directory, not a drive root or network path.");
            Root = Path.GetFullPath(root);
            if (!String.Equals(root, Root, StringComparison.OrdinalIgnoreCase))
                throw new Denied("Choose the exact canonical project directory with Relay.");
            var drive = Path.GetPathRoot(Root);
            uint kind = GetDriveTypeW(drive);
            if (kind != 2 && kind != 3 && kind != 6) throw new Denied("Only local project directories are supported.");
            Current = drive;
            try {
                LockDirectory(Open(Current, List | Attributes, ShareRead | ShareWrite, OpenExisting, BackupSemantics | OpenReparse, false));
                var rootParts=Root.Substring(drive.Length).Split('\\');
                if (rootParts[0].Equals("windows",StringComparison.OrdinalIgnoreCase) ||
                    rootParts[0].StartsWith("Program Files",StringComparison.OrdinalIgnoreCase) ||
                    rootParts[0].Equals("programdata",StringComparison.OrdinalIgnoreCase) ||
                    (rootParts.Length <= 2 && rootParts[0].Equals("Users",StringComparison.OrdinalIgnoreCase)))
                    throw new Denied("Choose a specific project, not a system or personal root folder.");
                foreach(var part in rootParts) Push(part);
                RootId = Id(Info(handles[handles.Count-1]));
                if (expectedRoot != null && !String.Equals(expectedRoot, RootId, StringComparison.Ordinal))
                    throw new Denied("The selected project directory changed. Select it again.");
            } catch { Dispose(); throw; }
        }
        public SafeFileHandle Handle {get {return handles[handles.Count-1];}}
        void LockDirectory(SafeFileHandle handle) {
            try {
                var info = Info(handle);
                if ((info.attributes & (Dir | Reparse)) != Dir || GetFileType(handle) != Disk)
                    throw new Denied("Access through symlinks, junctions or other reparse points is blocked.");
                handles.Add(handle);
            } catch { handle.Dispose(); throw; }
        }
        public void Push(string part) {
            if (!ValidPart(part, true)) throw new Denied("Use a permitted project-relative path.");
            var next = Path.Combine(Current, part);
            if (next.Length > 240) throw new Denied("The project path is too long.");
            LockDirectory(OpenRelative(Handle,part,List|Attributes,ShareRead|ShareWrite,NtOpen,NtDirectory,false));
            Current = next;
        }
        public void Dispose() {
            for(int i=handles.Count-1;i>=0;i--) handles[i].Dispose();
            handles.Clear();
        }
    }

    static bool ValidPart(string part, bool scoped) {
        return !String.IsNullOrEmpty(part) && part.Length <= 130 && part != "." && part != ".." &&
            !part.EndsWith(".", StringComparison.Ordinal) && !part.EndsWith(" ", StringComparison.Ordinal) &&
            !part.StartsWith(" ", StringComparison.Ordinal) && part.IndexOf('~') < 0 && !BadPart.IsMatch(part) && !Device.IsMatch(part) &&
            (!scoped || (!part.StartsWith(".", StringComparison.Ordinal) && !Excluded.Contains(part) && !Secret.IsMatch(part)));
    }
    static bool TextFile(string part) {
        return TextExt.Contains(Path.GetExtension(part)) || NamedText.Contains(part);
    }
    static string[] Parts(string path) {
        if (path == "." || String.IsNullOrEmpty(path)) return new string[0];
        if (path.Length > 220) throw new Denied("The project path is too long.");
        var parts = path.Split('/');
        if (parts.Length > 20) throw new Denied("The project path has too many components.");
        foreach (var component in parts) if (!ValidPart(component, true)) throw new Denied("Use a permitted project-relative path.");
        return parts;
    }
    static SafeFileHandle Open(string p, uint access, uint share, uint creation, uint flags, bool missingOkay) {
        var handle = CreateFileW(p, access, share, IntPtr.Zero, creation, flags, IntPtr.Zero);
        if (!handle.IsInvalid) return handle;
        int code = Marshal.GetLastWin32Error();
        handle.Dispose();
        return OpenFailure(code,missingOkay);
    }
    static SafeFileHandle OpenRelative(SafeFileHandle parent,string name,uint access,uint share,uint disposition,uint options,bool missingOkay) {
        var buffer=Marshal.StringToHGlobalUni(name);
        var unicode=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(UnicodeString)));
        try {
            var bytes=Encoding.Unicode.GetByteCount(name);
            Marshal.StructureToPtr(new UnicodeString{length=(ushort)bytes,maximum=(ushort)(bytes+2),buffer=buffer},unicode,false);
            var oa=new ObjectAttributes{length=(uint)Marshal.SizeOf(typeof(ObjectAttributes)),rootDirectory=parent.DangerousGetHandle(),objectName=unicode,flags=0x40};
            SafeFileHandle file;
            IoStatusBlock status;
            int result=NtCreateFile(out file,access|Synchronize,ref oa,out status,IntPtr.Zero,FileAttributeNormal,
                share,disposition,options|NtSync|OpenReparse,IntPtr.Zero,0);
            GC.KeepAlive(parent);
            if (result >= 0 && file != null && !file.IsInvalid) return file;
            if (file != null) file.Dispose();
            return OpenFailure((int)RtlNtStatusToDosError(result),missingOkay);
        } finally {Marshal.FreeHGlobal(unicode);Marshal.FreeHGlobal(buffer);}
    }
    static SafeFileHandle OpenFailure(int code,bool missingOkay) {
        if (missingOkay && (code == NotFound || code == PathNotFound)) return null;
        if (code == 32 || code == 33) throw new Denied("The path is busy. Close the other writer and retry.");
        if (code == 80 || code == 183) throw new Denied("The file already exists. Relay did not overwrite it.");
        if (code == NotFound || code == PathNotFound) throw new Denied("The project file or directory was not found.");
        throw new Denied("Windows refused the requested project-file operation.");
    }
    static FileInfoNative Info(SafeFileHandle handle) {
        FileInfoNative result;
        if (!GetFileInformationByHandle(handle, out result)) throw new Denied("Windows could not identify the selected file.");
        return result;
    }
    static string Id(FileInfoNative info) {
        return String.Format(CultureInfo.InvariantCulture, "{0:x8}:{1:x8}{2:x8}:{3:x8}{4:x8}",
            info.volume, info.indexHi, info.indexLo, info.creation.dwHighDateTime, info.creation.dwLowDateTime);
    }
    static void CheckFile(SafeFileHandle h) {
        var info = Info(h);
        if ((info.attributes & (Dir | Reparse | HiddenOrSystem)) != 0 || info.links != 1 || GetFileType(h) != Disk)
            throw new Denied("Only regular, singly linked project text files are permitted.");
        if (info.sizeHi != 0 || info.sizeLo > Cap) throw new Denied("The project file is larger than 128 KiB.");
    }
    static byte[] Bytes(FileStream stream) {
        var size = stream.Length;
        if (size > Cap) throw new Denied("The project file is larger than 128 KiB.");
        var bytes = new byte[(int)size];
        int offset=0;
        while(offset < bytes.Length) {
            int read=stream.Read(bytes,offset,bytes.Length-offset);
            if (read == 0) throw new Denied("The project file changed while being read.");
            offset += read;
        }
        return bytes;
    }
    static string CheckedText(byte[] bytes) {
        string v;
        try {v=Utf8.GetString(bytes);} catch (DecoderFallbackException) {throw new Denied("Only UTF-8 project text is supported.");}
        if (v.IndexOf('\u0000') >= 0) throw new Denied("Binary project files are not supported.");
        return v;
    }
    static byte[] CheckedBytes(string text) {
        if (text == null || text.IndexOf('\u0000') >= 0 || text.Length > Cap) throw new Denied("Project text is missing, binary or too large.");
        byte[] bytes;
        try {bytes=Utf8.GetBytes(text);} catch (EncoderFallbackException) {throw new Denied("Project text is not valid UTF-8.");}
        if (bytes.Length > Cap) throw new Denied("Project text exceeds 128 KiB.");
        return bytes;
    }
    static string Stamp(SafeFileHandle h, byte[] bytes) {
        using (var sha=SHA256.Create()) return Id(Info(h))+":"+Convert.ToBase64String(sha.ComputeHash(bytes));
    }
    static object ListDirectory(SafeFileHandle directory) {
        // FILE_ID_BOTH_DIR_INFO from the already pinned directory handle.
        const int length=65536, nameOffset=104;
        var buffer=Marshal.AllocHGlobal(length);
        var result=new List<object>();
        try {
            int scanned=0;
            bool first=true, capped=false;
            while(!capped) {
                if(!GetFileInformationByHandleEx(directory,first ? 11 : 10,buffer,length)) {
                    if(Marshal.GetLastWin32Error()==18) break; // ERROR_NO_MORE_FILES
                    throw new Denied("Windows could not list the selected project directory.");
                }
                first=false;
                int at=0;
                for(;;) {
                    if (++scanned > 2048) {capped=true;break;}
                    if(at<0 || at>length-nameOffset) throw new Denied("Invalid project directory enumeration.");
                    int next=Marshal.ReadInt32(buffer,at);
                    int flags=Marshal.ReadInt32(buffer,at+56);
                    int bytes=Marshal.ReadInt32(buffer,at+60);
                    if(bytes<0 || (bytes&1)!=0 || bytes>length-at-nameOffset) throw new Denied("Invalid project directory entry.");
                    string name=Marshal.PtrToStringUni(IntPtr.Add(buffer,at+nameOffset),bytes/2);
                    bool folder=(flags&Dir)!=0;
                    if ((flags & (Reparse|HiddenOrSystem)) == 0 && ValidPart(name,true) && (folder || TextFile(name))) {
                        if (result.Count>=ListCap) {capped=true;break;}
                        result.Add(new{name=name,directory=folder});
                    }
                    if(next==0) break;
                    if(next<nameOffset+bytes || next>length-at) throw new Denied("Invalid project directory entry.");
                    at+=next;
                }
            }
            return new {entries=result,truncated=capped};
        } finally { Marshal.FreeHGlobal(buffer); }
    }
    static void WriteBytes(FileStream file, byte[] bytes) {
        file.Position=0;file.Write(bytes,0,bytes.Length);file.SetLength(bytes.Length);file.Flush(true);
    }
    static void Publish(SafeFileHandle h,string basename) {
        // Same-directory rename by source handle. No replacement, no re-opening a temp name.
        var name=Encoding.Unicode.GetBytes(basename);
        int rootOffset=IntPtr.Size==8 ? 8 : 4, lengthOffset=rootOffset+IntPtr.Size, nameOffset=lengthOffset+4;
        var bytes=new byte[nameOffset+name.Length+8];
        Buffer.BlockCopy(BitConverter.GetBytes(name.Length),0,bytes,lengthOffset,4);
        Buffer.BlockCopy(name,0,bytes,nameOffset,name.Length);
        var input=Marshal.AllocHGlobal(bytes.Length);
        try {
            Marshal.Copy(bytes,0,input,bytes.Length);
            IoStatusBlock status;
            if(NtSetInformationFile(h,out status,input,(uint)bytes.Length,10) < 0)
                throw new Denied("Could not create the file without replacing an existing entry.");
        } finally {Marshal.FreeHGlobal(input);}
    }
    static object Create(SafeFileHandle parent,string basename,byte[] bytes) {
        var temp=".relay-new-"+Guid.NewGuid().ToString("N");
        using(var h=OpenRelative(parent,temp,Write|Delete,0,NtCreate,NtNonDirectory,false))
        using(var f=new FileStream(h,FileAccess.Write)) {
            bool published=false;
            try {
                WriteBytes(f,bytes);
                Publish(h,basename);
                published=true;
                return new {created=true,bytes=bytes.Length};
            } finally {
                if(!published) {
                    int remove=1;
                    SetFileInformationByHandle(h,4,ref remove,4);
                }
            }
        }
    }
    static object InspectOrEdit(string op,SafeFileHandle parent,string basename,Dictionary<string,object> req) {
        uint access=op=="edit" ? Read|Write : Read;
        using(var h=OpenRelative(parent,basename,access,ShareRead,NtOpen,NtNonDirectory,false)) {
            CheckFile(h);
            using(var f=new FileStream(h, op=="edit" ? FileAccess.ReadWrite : FileAccess.Read)) {
                var data=Bytes(f);
                var text=CheckedText(data);
                var stamp=Stamp(h,data);
                if(op!="edit") return new {text=text, stamp=stamp};
                if(!String.Equals(S(req,"expected"),stamp,StringComparison.Ordinal))
                    throw new Denied("The file changed after preview. No edit was made.");
                var next=CheckedBytes(S(req,"text"));
                CheckFile(h);
                try {WriteBytes(f, next);}
                catch {
                    try {WriteBytes(f, data);} catch {throw new Denied("A write error could not be rolled back. Check the file before retrying.");}
                    throw new Denied("The edit could not be saved; original bytes were restored.");
                }
                return new {edited=true,bytes=next.Length};
            }
        }
    }
    static string S(Dictionary<string,object> input,string key) {
        object v;
        return input.TryGetValue(key,out v) ? v as string : null;
    }
    static object Dispatch(Dictionary<string,object> input) {
        if (input==null) throw new Denied("Invalid project request.");
        string op=S(input,"op"), root=S(input,"root");
        if (op!="root" && (String.IsNullOrEmpty(S(input,"rootId")) || S(input,"rootId").Length>80))
            throw new Denied("Project access is no longer granted.");
        using(var state=new PathLocks(root,op=="root" ? null : S(input,"rootId"))) {
            if(op=="root") return new {rootId=state.RootId};
            var parts=Parts(S(input,"path"));
            bool list=op=="list";
            if(!list && parts.Length==0) throw new Denied("Choose a project text file.");
            if(!list && !TextFile(parts[parts.Length-1])) throw new Denied("This project-file type is not enabled.");
            int last=list ? parts.Length : parts.Length-1;
            for(int i=0;i<last;i++) state.Push(parts[i]);
            if(list) return ListDirectory(state.Handle);
            string path=Path.Combine(state.Current, parts[last]);
            if(path.Length>240) throw new Denied("The project path is too long.");
            switch(op) {
                case "read":
                case "edit":
                    return InspectOrEdit(op,state.Handle,parts[last],input);
                case "available":
                    using(var h=OpenRelative(state.Handle,parts[last],Attributes,ShareRead|ShareWrite,NtOpen,0,true)) {
                        if(h!=null) throw new Denied("The file already exists. Use a targeted edit instead.");
                    }
                    return new {available=true};
                case "create":
                    return Create(state.Handle,parts[last],CheckedBytes(S(input,"text")));
                default: throw new Denied("Unsupported project operation.");
            }
        }
    }
    public static int Main() {
        Console.InputEncoding=Utf8; Console.OutputEncoding=Utf8;
        var json=new JavaScriptSerializer {MaxJsonLength=InputCap,RecursionLimit=10};
        try {
            var all=new StringBuilder(); var buffer=new char[4096]; int size;
            while((size=Console.In.Read(buffer,0,buffer.Length))>0) {
                if(all.Length+size>InputCap) throw new Denied("The project request is too large.");
                all.Append(buffer,0,size);
            }
            var input=json.Deserialize<Dictionary<string,object>>(all.ToString());
            Console.Write(json.Serialize(new {ok=true,result=Dispatch(input)}));
            return 0;
        } catch(Denied error) {
            Console.Write(json.Serialize(new {ok=false,error=error.Message}));
            return 0;
        } catch {
            Console.Write(@"{""ok"":false,""error"":""The project-file operation was refused.""}");
            return 0;
        }
    }
}
