//! Native save-dialog export writer. No renderer path and no overwrite.
use std::{fs,path::Path,io::Write};

type Result<T>=std::result::Result<T,String>;
fn safe_name(name:&str)->bool{
    if name.is_empty()||name.ends_with('.')||name.ends_with(' ')||
        name.chars().any(|c|c.is_control()||matches!(c,':'|'/'|'\\'|'?'|'*'|'"'|'<'|'>'|'|')){return false;}
    let stem=name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    if matches!(stem.as_str(),"CON"|"PRN"|"AUX"|"NUL"|"CONIN$"|"CONOUT$"){return false;}
    !((stem.starts_with("COM")||stem.starts_with("LPT"))&&stem.len()==4&&stem.as_bytes()[3].is_ascii_digit())
}
pub fn save_new(chosen:&Path,ext:&str,content:&str,root:&Path,data:&Path)->Result<String>{
    if !matches!(ext,"txt"|"json")||content.len()>1024*1024||!chosen.is_absolute()||
        chosen.extension().and_then(|v|v.to_str()).map(|v|v.to_ascii_lowercase()).as_deref()!=Some(ext){
        return Err("Choose a new file with the requested extension.".into());
    }
    let name=chosen.file_name().and_then(|v|v.to_str()).filter(|v|safe_name(v)).ok_or("Invalid export filename.")?;
    let parent=fs::canonicalize(chosen.parent().ok_or("Invalid export folder.")?).map_err(|_|"Cannot open export folder.")?;
    if !parent.is_dir(){return Err("Choose a regular folder.".into());}
    let root=fs::canonicalize(root).map_err(|_|"Cannot verify application folder.")?;
    let data=fs::canonicalize(data).map_err(|_|"Cannot verify data folder.")?;
    if parent.starts_with(root)||parent.starts_with(data){return Err("Choose a folder outside Relay application and data files.".into());}
    let dst=parent.join(name);
    let mut file=fs::OpenOptions::new().create_new(true).write(true).open(&dst)
        .map_err(|_|"Cannot create export. Choose a new filename; existing files are not overwritten.")?;
    file.write_all(content.as_bytes()).and_then(|_|file.sync_all())
        .map_err(|_|"Could not finish saving the export. A partial new file may remain.")?;
    Ok(name.into())
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn export_creates_only_selected_new_file(){
        let t=std::env::temp_dir().join(format!("relay-export-test-{}-{}",std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir(&t).unwrap();
        let root=t.join("app");let data=t.join("data");let out=t.join("exports");
        for d in [&root,&data,&out]{fs::create_dir(d).unwrap();}
        let chosen=out.join("fixture.txt");
        assert_eq!(save_new(&chosen,"txt","first",&root,&data).unwrap(),"fixture.txt");
        assert!(save_new(&chosen,"txt","second",&root,&data).is_err());
        assert_eq!(fs::read_to_string(&chosen).unwrap(),"first");
        assert!(save_new(&out.join("wrong.json"),"txt","bad",&root,&data).is_err());
        assert!(save_new(&out.join("NUL.txt"),"txt","bad",&root,&data).is_err());
        assert!(save_new(&out.join("file:stream.txt"),"txt","bad",&root,&data).is_err());
        assert!(save_new(&root.join("bad.txt"),"txt","bad",&root,&data).is_err());
        assert!(save_new(&data.join("bad.txt"),"txt","bad",&root,&data).is_err());
        assert!(save_new(&out.join("too-big.txt"),"txt",&"x".repeat(1024*1024+1),&root,&data).is_err());
        assert_eq!(fs::read_dir(&out).unwrap().count(),1);
        fs::remove_dir_all(t).unwrap();
    }
}
