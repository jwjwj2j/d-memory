//! 本地数据目录、数据文件与备份。
//!
//! 数据目录默认是「文档/AIMemory」，用户可以在设置中更换；旧目录中的普通文件
//! 会迁移到新目录。`data.json` 是主数据快照，备份会把目录内容打成 ZIP。

use serde::Serialize;
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};
use zip::{write::FileOptions, CompressionMethod, ZipWriter};

const APP_DIR: &str = "AIMemory";
const DATA_FILE: &str = "data.json";
const CONFIG_FILE: &str = "storage.json";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfo {
    pub path: String,
    pub default_path: String,
    pub data_file: String,
    pub is_default: bool,
}

fn default_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .document_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|error| format!("无法定位文档目录：{error}"))?;
    Ok(base.join(APP_DIR))
}

fn config_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("无法定位配置目录：{error}"))?;
    fs::create_dir_all(&dir).map_err(|error| format!("创建配置目录失败：{error}"))?;
    Ok(dir.join(CONFIG_FILE))
}

fn configured_path(app: &AppHandle) -> Option<PathBuf> {
    let raw = fs::read_to_string(config_file(app).ok()?).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let path = value.get("path")?.as_str()?.trim();
    if path.is_empty() {
        return None;
    }
    Some(PathBuf::from(path))
}

fn ensure_writable_dir(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|error| format!("创建目录失败 {}：{error}", path.display()))?;
    let probe = path.join(".aimemory-write-test");
    fs::write(&probe, b"ok").map_err(|error| format!("目录不可写 {}：{error}", path.display()))?;
    let _ = fs::remove_file(probe);
    Ok(())
}

fn current_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let default = default_data_dir(app)?;
    let path = configured_path(app).unwrap_or(default);
    ensure_writable_dir(&path)?;
    Ok(path)
}

fn write_config(app: &AppHandle, path: &Path) -> Result<(), String> {
    let file = config_file(app)?;
    let tmp = file.with_extension("json.tmp");
    let body = serde_json::json!({ "path": path.to_string_lossy() });
    fs::write(&tmp, serde_json::to_vec_pretty(&body).map_err(|error| error.to_string())?)
        .map_err(|error| format!("写配置失败：{error}"))?;
    if file.exists() {
        let _ = fs::remove_file(&file);
    }
    fs::rename(&tmp, &file).map_err(|error| format!("保存配置失败：{error}"))?;
    Ok(())
}

fn migrate_dir(from: &Path, to: &Path) -> Result<(), String> {
    if from == to || !from.is_dir() {
        return Ok(());
    }
    for entry in fs::read_dir(from).map_err(|error| format!("读取旧目录失败：{error}"))? {
        let entry = entry.map_err(|error| error.to_string())?;
        let source = entry.path();
        if !source.is_file() {
            continue;
        }
        let Some(name) = source.file_name() else { continue };
        let target = to.join(name);
        // rename 在同盘最快；跨盘失败则 copy + remove。
        if fs::rename(&source, &target).is_err() {
            fs::copy(&source, &target)
                .map_err(|error| format!("迁移 {} 失败：{error}", source.display()))?;
            fs::remove_file(&source).map_err(|error| format!("删除旧文件失败：{error}"))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn get_storage_info(app: AppHandle) -> Result<StorageInfo, String> {
    let default = default_data_dir(&app)?;
    let current = current_data_dir(&app)?;
    Ok(StorageInfo {
        path: current.to_string_lossy().to_string(),
        default_path: default.to_string_lossy().to_string(),
        data_file: current.join(DATA_FILE).to_string_lossy().to_string(),
        is_default: current == default,
    })
}

#[tauri::command]
pub fn set_storage_path(app: AppHandle, path: String, migrate: Option<bool>) -> Result<StorageInfo, String> {
    let raw = path.trim();
    if raw.is_empty() {
        return Err("新路径不能为空".into());
    }
    let candidate = PathBuf::from(raw);
    if !candidate.is_absolute() {
        return Err("请选择绝对路径".into());
    }
    let old = current_data_dir(&app)?;
    ensure_writable_dir(&candidate)?;
    if old != candidate && migrate.unwrap_or(true) {
        migrate_dir(&old, &candidate)?;
    }
    write_config(&app, &candidate)?;
    get_storage_info(app)
}

#[tauri::command]
pub fn read_data_file(app: AppHandle) -> Result<Option<String>, String> {
    let file = current_data_dir(&app)?.join(DATA_FILE);
    if !file.exists() {
        return Ok(None);
    }
    fs::read_to_string(&file)
        .map(Some)
        .map_err(|error| format!("读取 data.json 失败：{error}"))
}

#[tauri::command]
pub fn write_data_file(app: AppHandle, content: String) -> Result<(), String> {
    let dir = current_data_dir(&app)?;
    let file = dir.join(DATA_FILE);
    let tmp = dir.join("data.json.tmp");
    {
        let mut handle = File::create(&tmp).map_err(|error| format!("创建临时文件失败：{error}"))?;
        handle
            .write_all(content.as_bytes())
            .map_err(|error| format!("写入失败：{error}"))?;
        handle.sync_all().map_err(|error| format!("同步磁盘失败：{error}"))?;
    }
    if file.exists() {
        let _ = fs::remove_file(&file);
    }
    fs::rename(&tmp, &file).map_err(|error| format!("保存 data.json 失败：{error}"))?;
    Ok(())
}

fn write_zip(app: &AppHandle, target: &Path) -> Result<usize, String> {
    let dir = current_data_dir(app)?;
    let data = dir.join(DATA_FILE);
    if !data.exists() {
        return Err("还没有可备份的数据文件".into());
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("创建备份目录失败：{error}"))?;
    }
    let tmp = target.with_extension("zip.tmp");
    let file = File::create(&tmp).map_err(|error| format!("创建备份文件失败：{error}"))?;
    let mut zip = ZipWriter::new(file);
    let options = FileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut total = 0usize;
    for name in [DATA_FILE, "latest.json"] {
        let path = dir.join(name);
        if !path.is_file() {
            continue;
        }
        let mut bytes = Vec::new();
        File::open(&path)
            .and_then(|mut f| f.read_to_end(&mut bytes))
            .map_err(|error| format!("读取 {name} 失败：{error}"))?;
        zip.start_file(name, options)
            .map_err(|error| format!("写入 ZIP 失败：{error}"))?;
        zip.write_all(&bytes).map_err(|error| format!("写入 ZIP 失败：{error}"))?;
        total += bytes.len();
    }
    zip.finish().map_err(|error| format!("完成 ZIP 失败：{error}"))?;
    if target.exists() {
        let _ = fs::remove_file(target);
    }
    fs::rename(&tmp, target).map_err(|error| format!("保存备份失败：{error}"))?;
    Ok(total)
}

#[tauri::command]
pub fn export_backup(app: AppHandle, target: String) -> Result<String, String> {
    let path = PathBuf::from(target.trim());
    if !path.is_absolute() {
        return Err("备份路径必须是绝对路径".into());
    }
    write_zip(&app, &path)?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn auto_backup(app: AppHandle, folder: String, date: String) -> Result<Option<String>, String> {
    let dir = if folder.trim().is_empty() {
        current_data_dir(&app)?.join("auto-backups")
    } else {
        PathBuf::from(folder.trim())
    };
    if !dir.is_absolute() {
        return Err("自动备份文件夹必须是绝对路径".into());
    }
    fs::create_dir_all(&dir).map_err(|error| format!("创建自动备份目录失败：{error}"))?;
    let name = format!("backup_{date}.zip");
    let target = dir.join(name);
    write_zip(&app, &target)?;

    // 只清理本工具生成的 backup_YYYY-MM-DD.zip，按日期名排序。
    let mut files: Vec<PathBuf> = fs::read_dir(&dir)
        .map_err(|error| format!("读取备份目录失败：{error}"))?
        .filter_map(|entry| entry.ok().map(|item| item.path()))
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .map(|name| name.starts_with("backup_") && name.ends_with(".zip"))
                .unwrap_or(false)
        })
        .collect();
    files.sort();
    while files.len() > 7 {
        let oldest = files.remove(0);
        let _ = fs::remove_file(oldest);
    }
    Ok(Some(target.to_string_lossy().to_string()))
}

const OUTPUT_DIR: &str = "output";

fn output_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = current_data_dir(app)?.join(OUTPUT_DIR);
    fs::create_dir_all(&dir).map_err(|error| format!("创建 output 目录失败：{error}"))?;
    Ok(dir)
}

#[tauri::command]
pub fn get_output_dir(app: AppHandle) -> Result<String, String> {
    Ok(output_dir(&app)?.to_string_lossy().to_string())
}

/// 前端用 JSZip 生成 ZIP 后，以 base64 交给 Rust 原子写入 `<数据目录>/output`。
#[tauri::command]
pub fn write_output_zip(app: AppHandle, file_name: String, data_base64: String) -> Result<String, String> {
    use base64::Engine;
    let name = file_name.trim();
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name == "."
        || name == ".."
        || !matches!(name.to_ascii_lowercase().rsplit('.').next(), Some("zip" | "doc" | "md" | "json"))
    {
        return Err("导出文件名不合法".into());
    }
    let dir = output_dir(&app)?;
    let target = dir.join(name);
    let tmp = dir.join(format!("{name}.tmp"));
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|error| format!("解码 ZIP 失败：{error}"))?;
    if bytes.is_empty() {
        return Err("ZIP 内容为空".into());
    }
    {
        let mut file = File::create(&tmp).map_err(|error| format!("创建临时文件失败：{error}"))?;
        file.write_all(&bytes)
            .map_err(|error| format!("写入 ZIP 失败：{error}"))?;
        file.sync_all().map_err(|error| format!("同步 ZIP 失败：{error}"))?;
    }
    if target.exists() {
        fs::remove_file(&target).map_err(|error| format!("替换旧文件失败：{error}"))?;
    }
    fs::rename(&tmp, &target).map_err(|error| format!("保存 ZIP 失败：{error}"))?;
    Ok(target.to_string_lossy().to_string())
}
