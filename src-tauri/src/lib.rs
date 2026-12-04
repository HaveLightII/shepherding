#![allow(non_snake_case)]

use std::{fs, io::ErrorKind, path::PathBuf};

use tauri::{AppHandle, Manager};

const STORE_FILES: [&str; 2] = ["config.csv", "data.json"];

fn storePath(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    if !STORE_FILES.contains(&name) {
        return Err(format!("不支援的檔名：{name}"));
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("offline").join(name))
}

#[tauri::command(async)]
fn store_read(app: AppHandle, name: String) -> Result<Option<String>, String> {
    match fs::read_to_string(storePath(&app, &name)?) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command(async)]
fn store_write(app: AppHandle, name: String, content: String) -> Result<(), String> {
    let path = storePath(&app, &name)?;
    let temp = path.with_extension("tmp");
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::write(&temp, content).map_err(|e| e.to_string())?;
    fs::rename(&temp, &path).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![store_read, store_write])
        .run(tauri::generate_context!())
        .expect("無法啟動牧養材料 App");
}
