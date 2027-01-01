//! Per-Windows-user protected API-key storage. Never returns plaintext to the renderer.
use std::{fs, path::Path, ptr};
use std::os::windows::fs::MetadataExt;
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{CryptProtectData,CryptUnprotectData,CRYPT_INTEGER_BLOB,CRYPTPROTECT_UI_FORBIDDEN},
};

const FILE: &str = "deepseek-key.dpapi";
const MAX_BLOB: usize = 32768;

fn crypt(raw: &[u8], protect: bool) -> Result<Vec<u8>,String> {
    if raw.is_empty() || raw.len()>MAX_BLOB { return Err("Invalid credential data.".into()); }
    let input=CRYPT_INTEGER_BLOB {cbData:raw.len() as u32,pbData:raw.as_ptr() as *mut u8};
    let mut output=CRYPT_INTEGER_BLOB {cbData:0,pbData:ptr::null_mut()};
    // User-scope DPAPI, no UI, no machine-wide protection. The caller owns input.
    let ok=unsafe {
        if protect {
            CryptProtectData(&input,ptr::null(),ptr::null(),ptr::null(),ptr::null(),CRYPTPROTECT_UI_FORBIDDEN,&mut output)
        } else {
            CryptUnprotectData(&input,ptr::null_mut(),ptr::null(),ptr::null(),ptr::null(),CRYPTPROTECT_UI_FORBIDDEN,&mut output)
        }
    };
    if ok==0 || output.pbData.is_null() || output.cbData==0 || output.cbData as usize>MAX_BLOB {
        if !output.pbData.is_null() { unsafe {LocalFree(output.pbData as _);} }
        return Err("Windows could not protect or open the saved DeepSeek key.".into());
    }
    let bytes=unsafe {
        let v=std::slice::from_raw_parts(output.pbData,output.cbData as usize).to_vec();
        // Clear the system-allocated plaintext buffer before releasing it.
        for i in 0..output.cbData as usize {ptr::write_volatile(output.pbData.add(i),0);}
        LocalFree(output.pbData as _);
        v
    };
    Ok(bytes)
}
fn regular(path:&Path) -> Result<bool,String> {
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_file() && m.file_attributes()&0x400==0 && m.len()<=MAX_BLOB as u64 => Ok(true),
        Ok(_) => Err("Invalid saved credential file.".into()),
        Err(e) if e.kind()==std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err("Could not access saved credential.".into())
    }
}
fn check_directory(data:&Path)->Result<(),String>{
    let m=fs::symlink_metadata(data).map_err(|_| "Could not access credential directory.")?;
    if !m.is_dir()||m.file_attributes()&0x400!=0 {return Err("Invalid credential directory.".into());}
    Ok(())
}
pub fn load(data:&Path) -> Result<Option<String>,String> {
    check_directory(data)?;
    let path=data.join(FILE);
    if !regular(&path)? {return Ok(None);}
    let enc=fs::read(path).map_err(|_|"Could not read saved credential.")?;
    let plain=crypt(&enc,false)?;
    let key=String::from_utf8(plain).map_err(|_|"Saved credential is invalid.")?;
    if key.len()>512 || key.is_empty() || !key.bytes().all(|c| (0x21..=0x7e).contains(&c)) {
        return Err("Saved credential is invalid.".into());
    }
    Ok(Some(key))
}
pub fn save(data:&Path,key:&str) -> Result<(),String> {
    check_directory(data)?;
    if key.len()>512 || key.is_empty() || !key.bytes().all(|c| (0x21..=0x7e).contains(&c)) {
        return Err("Invalid API key.".into());
    }
    let path=data.join(FILE);
    regular(&path)?;
    let enc=crypt(key.as_bytes(),true)?;
    // Store encrypted data only, use a unique temporary file and atomic rename.
    let temporary=data.join(format!("deepseek-key-{}-{}.tmp",std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos()));
    let mut f=fs::OpenOptions::new().write(true).create_new(true).open(&temporary)
        .map_err(|_|"Could not save encrypted key.")?;
    let result=(||->Result<(),String>{
        use std::io::Write;
        f.write_all(&enc).and_then(|_|f.sync_all()).map_err(|_|"Could not save encrypted key.")?;
        drop(f);
        fs::rename(&temporary,&path).map_err(|_|"Could not replace encrypted key.")?;
        Ok(())
    })();
    if result.is_err() {let _=fs::remove_file(&temporary);}
    result
}
pub fn delete(data:&Path) -> Result<(),String> {
    check_directory(data)?;
    let path=data.join(FILE);
    if regular(&path)? {fs::remove_file(path).map_err(|_|"Could not remove saved key.")?;}
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn protected_key_roundtrip() {
        let dir=std::env::temp_dir().join(format!("relay-credential-test-{}-{}",std::process::id(),
          std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir(&dir).unwrap();
        let k="synthetic-test-key-not-a-real-credential";
        assert!(load(&dir).unwrap().is_none());
        save(&dir,k).unwrap();
        assert_ne!(fs::read(dir.join(FILE)).unwrap(),k.as_bytes());
        assert_eq!(load(&dir).unwrap().as_deref(),Some(k));
        save(&dir,"another-synthetic-key").unwrap();
        assert_eq!(load(&dir).unwrap().as_deref(),Some("another-synthetic-key"));
        delete(&dir).unwrap();
        assert!(load(&dir).unwrap().is_none());
        fs::remove_dir(dir).unwrap();
    }
}
