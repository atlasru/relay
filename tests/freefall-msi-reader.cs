using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
public static class MsiPayload {
  [DllImport("msi.dll", CharSet=CharSet.Unicode)] static extern uint MsiOpenDatabase(string p, IntPtr mode, out uint db);
  [DllImport("msi.dll", CharSet=CharSet.Unicode)] static extern uint MsiDatabaseOpenView(uint db,string query,out uint view);
  [DllImport("msi.dll")] static extern uint MsiViewExecute(uint view,uint args);
  [DllImport("msi.dll")] static extern uint MsiViewFetch(uint view,out uint record);
  [DllImport("msi.dll", CharSet=CharSet.Unicode)] static extern uint MsiRecordGetString(uint r,uint f,StringBuilder b,ref uint n);
  [DllImport("msi.dll")] static extern uint MsiRecordReadStream(uint r,uint f,[Out] byte[] b,ref uint n);
  [DllImport("msi.dll")] static extern uint MsiCloseHandle(uint handle);
  static void Assert(uint r){if(r!=0) throw new InvalidOperationException("MSI read failed: "+r);}
  public static string[][] Read(string path,string query,int num) {
    uint db=0,v=0,row=0; var result=new List<string[]>();
    try {
      Assert(MsiOpenDatabase(path,IntPtr.Zero,out db));
      Assert(MsiDatabaseOpenView(db,query,out v));
      Assert(MsiViewExecute(v,0));
      for(;;) {
        uint s=MsiViewFetch(v,out row); if(s==259) break; Assert(s);
        var cells=new string[num];
        for(uint i=0;i<num;i++){uint size=4096; var b=new StringBuilder((int)size); Assert(MsiRecordGetString(row,i+1,b,ref size)); cells[i]=b.ToString();}
        result.Add(cells);
        MsiCloseHandle(row); row=0;
      }
    } finally { if(row!=0) MsiCloseHandle(row); if(v!=0) MsiCloseHandle(v); if(db!=0) MsiCloseHandle(db); }
    return result.ToArray();
  }
  public static void CopyCabinet(string path,string stream,string target) {
    if (!System.Text.RegularExpressions.Regex.IsMatch(stream,@"^[A-Za-z0-9._-]{1,120}$")) throw new Exception("Invalid cabinet stream name");
    uint db=0,v=0,row=0;
    try {
      Assert(MsiOpenDatabase(path,IntPtr.Zero,out db));
      Assert(MsiDatabaseOpenView(db,"SELECT `Data` FROM `_Streams` WHERE `Name` = '"+stream+"'",out v));
      Assert(MsiViewExecute(v,0));
      Assert(MsiViewFetch(v,out row));
      using (var outFile=new FileStream(target,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
        byte[] b=new byte[1048576];
        for(;;) {
          uint n=(uint)b.Length; Assert(MsiRecordReadStream(row,1,b,ref n));
          if(n==0) break;
          if(outFile.Length+n>64L*1024*1024) throw new Exception("Oversize cabinet");
          outFile.Write(b,0,(int)n);
        }
      }
    } finally { if(row!=0) MsiCloseHandle(row); if(v!=0) MsiCloseHandle(v); if(db!=0) MsiCloseHandle(db); }
  }
}
