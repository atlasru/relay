//! Resolve a user-scoped installed profile. Portable versions retain their existing Data layout.
use std::{fs,path::{Path,PathBuf},os::windows::fs::MetadataExt};
use serde_json::Value;

type Result<T> = std::result::Result<T,String>;
const REPARSE:u32=0x400;
fn hex(s:&str,n:usize)->bool{s.len()==n&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
fn existing_directory(p:&Path)->Result<()>{
    let m=fs::symlink_metadata(p).map_err(|_|"Cannot access Relay directory.")?;
    if !m.is_dir()||m.file_attributes()&REPARSE!=0{return Err("Relay directories cannot be links or reparse points.".into());}
    Ok(())
}
pub fn plain_directory(p:&Path)->Result<()>{
    match fs::symlink_metadata(p){
        Ok(_)=>existing_directory(p),
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{
            fs::create_dir(p).map_err(|_|"Cannot create Relay data directory.")?;
            existing_directory(p)
        },
        Err(_)=>Err("Cannot access Relay data directory.".into())
    }
}
pub fn data_path(root:&Path,local:&Path,explicit:bool)->Result<Option<PathBuf>>{
    let marker=root.join("INSTALLATION.json");
    // A manually opened installed version without its marker must not silently create a portable profile.
    let versions=local.join("Programs").join("Relay").join("versions");
    let looks_installed=root.file_name().and_then(|v|v.to_str()).is_some_and(|v|hex(v,40))&&
        root.parent().and_then(|p|fs::canonicalize(p).ok()).zip(fs::canonicalize(&versions).ok()).is_some_and(|(a,b)|a==b);
    let metadata=match fs::symlink_metadata(&marker){
        Ok(m)=>m,
        Err(e) if e.kind()==std::io::ErrorKind::NotFound&&!explicit&&!looks_installed=>return Ok(None),
        Err(_)=>return Err("Installed Relay marker is missing. Use the installer or portable copy.".into())
    };
    if !metadata.is_file()||metadata.file_attributes()&REPARSE!=0||metadata.len()>2048{return Err("Invalid Relay installation marker.".into());}
    let doc:Value=serde_json::from_slice(&fs::read(&marker).map_err(|_|"Cannot read Relay installation marker.")?)
        .map_err(|_|"Invalid Relay installation marker.")?;
    let version=doc.get("version").and_then(Value::as_str).filter(|v|hex(v,40)).ok_or("Invalid Relay installation version.")?;
    if doc.get("schema").and_then(Value::as_u64)!=Some(1)||doc.get("mode").and_then(Value::as_str)!=Some("installed")||
        !["manifestSha256","uninstallerSha256"].iter().all(|key|doc.get(*key).and_then(Value::as_str).is_some_and(|v|hex(v,64))){
        return Err("Invalid Relay installation marker.".into());
    }
    let programs=local.join("Programs");let product=programs.join("Relay");let versions=product.join("versions");
    for p in [local,programs.as_path(),product.as_path(),versions.as_path(),root]{existing_directory(p)?;}
    let expected=versions.join(version);
    if fs::canonicalize(root).map_err(|_|"Cannot verify Relay install directory.")?!=fs::canonicalize(&expected).map_err(|_|"Cannot verify Relay install version.")?{
        return Err("The Relay installation marker is outside its expected version folder.".into());
    }
    let data_root=local.join("Relay");
    plain_directory(&data_root)?;
    let data=data_root.join("DesktopData");plain_directory(&data)?;
    Ok(Some(data))
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn installed_versions_share_data_without_touching_portable(){
        let local=std::env::temp_dir().join(format!("relay-installed-profile-test-{}-{}",std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir(&local).unwrap();
        let portable=local.join("portable");fs::create_dir(&portable).unwrap();
        assert_eq!(data_path(&portable,&local,false).unwrap(),None);
        assert!(data_path(&portable,&local,true).is_err());
        let versions=local.join("Programs").join("Relay").join("versions");fs::create_dir_all(&versions).unwrap();
        let version_a="a".repeat(40);let version_b="b".repeat(40);
        let missing=versions.join("c".repeat(40));fs::create_dir(&missing).unwrap();
        assert!(data_path(&missing,&local,false).is_err());
        let mut data_paths=Vec::new();
        for v in [&version_a,&version_b]{
            let root=versions.join(v);fs::create_dir(&root).unwrap();
            let marker=serde_json::json!({"schema":1,"version":v,"mode":"installed","manifestSha256":"a".repeat(64),"uninstallerSha256":"b".repeat(64)});
            fs::write(root.join("INSTALLATION.json"),marker.to_string()).unwrap();
            data_paths.push(data_path(&root,&local,false).unwrap().unwrap());
        }
        assert_eq!(data_paths[0],local.join("Relay").join("DesktopData"));assert_eq!(data_paths[0],data_paths[1]);
        fs::copy(versions.join(&version_a).join("INSTALLATION.json"),portable.join("INSTALLATION.json")).unwrap();
        assert!(data_path(&portable,&local,false).is_err());
        assert!(!portable.join("Data").exists());
        // Remove only this test's own newly created temp directory.
        fs::remove_dir_all(local).unwrap();
    }
}
