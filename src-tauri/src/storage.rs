//! 本地数据目录、数据文件、SQLite 委托与备份恢复。
//!
//! 数据目录默认是「文档/AIMemory」，用户可以在设置中更换；旧目录中的普通文件
//! 会迁移到新目录。主数据库已升级为嵌入式 SQLite（`memory.db`，WAL + FTS5），
//! 旧 `database.json` 在首次打开时自动幂等迁移并保留作人工回退备份。

use aes_gcm::{
    aead::{Aead, AeadCore, KeyInit, OsRng},
    Aes256Gcm, Key, Nonce,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rand::RngCore;
use serde::Serialize;
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};
use zip::{write::FileOptions, CompressionMethod, ZipWriter};

use crate::db::{
    self, ConversationSummaryRow, FtsSearchHit, MemoryDb, DB_LOCK, MEMORY_DB_FILE,
};

const APP_DIR: &str = "AIMemory";
const DATA_FILE: &str = "data.json";
const DB_FILE: &str = "database.json";
const USER_CONFIG_FILE: &str = "config.json";
const USAGE_FILE: &str = "usage_stats.json";
const CONFIG_FILE: &str = "storage.json";
const KEY_FILE: &str = "ai-memory-v4.key";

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
    let body = serde_json::json!({ "path": path.to_string_lossy() });
    let bytes = serde_json::to_vec_pretty(&body).map_err(|error| error.to_string())?;
    atomic_write(&file, &bytes).map_err(|error| format!("保存配置失败：{error}"))
}

/// 递归收集目录下的所有文件（迁移时连子目录一起搬）。
fn collect_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), String> {
    for entry in
        fs::read_dir(dir).map_err(|error| format!("读取目录 {} 失败：{error}", dir.display()))?
    {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        if path.is_dir() {
            collect_files(&path, out)?;
        } else if path.is_file() {
            out.push(path);
        }
    }
    Ok(())
}

fn relative_to(path: &Path, base: &Path) -> Result<PathBuf, String> {
    path.strip_prefix(base)
        .map(|value| value.to_path_buf())
        .map_err(|error| format!("计算相对路径失败：{error}"))
}

/// 只复制、不删除：返回 (源文件, 目标文件) 列表。
/// 调用方在配置写成功后才删源文件，避免「旧目录已搬空、配置仍指向旧目录」。
fn copy_dir_for_migration(from: &Path, to: &Path) -> Result<Vec<(PathBuf, PathBuf)>, String> {
    if from == to || !from.is_dir() {
        return Ok(Vec::new());
    }
    fs::create_dir_all(to).map_err(|error| format!("创建目标目录失败：{error}"))?;
    let mut sources = Vec::new();
    collect_files(from, &mut sources)?;
    let mut copied: Vec<(PathBuf, PathBuf)> = Vec::new();
    for source in sources {
        let relative = relative_to(&source, from)?;
        let target = to.join(&relative);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|error| format!("创建目标子目录失败：{error}"))?;
        }
        if target.exists() {
            let source_time = fs::metadata(&source).and_then(|meta| meta.modified()).ok();
            let target_time = fs::metadata(&target).and_then(|meta| meta.modified()).ok();
            if let (Some(source_time), Some(target_time)) = (source_time, target_time) {
                if target_time >= source_time {
                    continue;
                }
            }
        }
        if let Err(error) = fs::copy(&source, &target) {
            for (_, done) in &copied {
                let _ = fs::remove_file(done);
            }
            return Err(format!("迁移 {} 失败：{error}", source.display()));
        }
        copied.push((source, target));
    }
    Ok(copied)
}

#[tauri::command]
pub fn get_storage_info(app: AppHandle) -> Result<StorageInfo, String> {
    let default = default_data_dir(&app)?;
    let current = current_data_dir(&app)?;
    Ok(StorageInfo {
        path: current.to_string_lossy().to_string(),
        default_path: default.to_string_lossy().to_string(),
        data_file: current.join(MEMORY_DB_FILE).to_string_lossy().to_string(),
        is_default: current == default,
    })
}

#[tauri::command]
pub fn set_storage_path(
    app: AppHandle,
    path: String,
    migrate: Option<bool>,
) -> Result<StorageInfo, String> {
    let raw = path.trim();
    if raw.is_empty() {
        return Err("新路径不能为空".into());
    }
    let candidate = PathBuf::from(raw);
    if !candidate.is_absolute() {
        return Err("请选择绝对路径".into());
    }

    let _guard = DB_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let old = current_data_dir(&app)?;
    ensure_writable_dir(&candidate)?;

    // 迁移前把 SQLite WAL 落盘到主库文件，避免只搬了半截 WAL。
    if old != candidate && old.join(MEMORY_DB_FILE).is_file() {
        if let Ok(db) = MemoryDb::open_in_dir(&old) {
            let _ = db.checkpoint_truncate();
        }
    }

    let mut migrated: Vec<(PathBuf, PathBuf)> = Vec::new();
    if old != candidate && migrate.unwrap_or(true) {
        migrated = copy_dir_for_migration(&old, &candidate)?;
    }
    if let Err(error) = write_config(&app, &candidate) {
        for (_, target) in &migrated {
            let _ = fs::remove_file(target);
        }
        return Err(error);
    }
    let mut failures: Vec<String> = Vec::new();
    for (source, _) in &migrated {
        if let Err(error) = fs::remove_file(source) {
            failures.push(format!("{}：{error}", source.display()));
        }
    }
    if !failures.is_empty() {
        eprintln!("迁移完成但旧文件清理失败：{}", failures.join("; "));
    }
    drop(_guard);
    get_storage_info(app)
}

#[tauri::command]
pub async fn read_data_file(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
        let file = current_data_dir(&app)?.join(DATA_FILE);
        if !file.exists() {
            return Ok(None);
        }
        fs::read_to_string(&file)
            .map(Some)
            .map_err(|error| format!("读取 data.json 失败：{error}"))
    })
    .await
    .map_err(|error| format!("读取 data.json 失败：{error}"))?
}

#[tauri::command]
pub async fn write_data_file(app: AppHandle, content: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let dir = current_data_dir(&app)?;
        let file = dir.join(DATA_FILE);
        atomic_write(&file, content.as_bytes())
            .map_err(|error| format!("保存 data.json 失败：{error}"))
    })
    .await
    .map_err(|error| format!("保存 data.json 失败：{error}"))?
}

fn utc_ymd_hm(secs: u64) -> (i64, i64, i64, u64, u64) {
    let mut days = (secs / 86400) as i64;
    let secs_today = secs % 86400;
    let hour = secs_today / 3600;
    let minute = (secs_today % 3600) / 60;
    let mut year = 1970i64;
    loop {
        let yd = if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) {
            366
        } else {
            365
        };
        if days >= yd {
            days -= yd;
            year += 1;
        } else {
            break;
        }
    }
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let month_days: [i64; 12] = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    let mut month = 1i64;
    for &md in &month_days {
        if days >= md {
            days -= md;
            month += 1;
        } else {
            break;
        }
    }
    let day = days + 1;
    (year, month, day, hour, minute)
}

fn record_last_backup_time(app: &AppHandle, secs: u64) -> Result<(), String> {
    let backups_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位应用数据目录：{e}"))?
        .join("backups");
    fs::create_dir_all(&backups_dir).map_err(|e| format!("创建备份目录失败：{e}"))?;
    let meta = serde_json::json!({ "lastBackupAt": secs });
    let meta_path = backups_dir.join("backup_meta.json");
    let bytes = serde_json::to_vec_pretty(&meta).map_err(|e| e.to_string())?;
    atomic_write(&meta_path, &bytes).map_err(|e| format!("写入备份元数据失败：{e}"))
}

fn write_zip(app: &AppHandle, target: &Path) -> Result<usize, String> {
    let _guard = DB_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let dir = current_data_dir(app)?;
    let has_sqlite = dir.join(MEMORY_DB_FILE).is_file();
    let has_legacy = dir.join(DB_FILE).is_file() || dir.join(DATA_FILE).is_file();
    if !has_sqlite && !has_legacy {
        return Err("还没有可备份的数据文件".into());
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("创建备份目录失败：{error}"))?;
    }

    // 使用 VACUUM INTO 生成一致性 SQLite 快照，避免直接打包 WAL 产生损坏备份。
    let sqlite_snapshot_tmp = dir.join(".backup-memory-snapshot.db");
    let _ = fs::remove_file(&sqlite_snapshot_tmp);
    let has_snapshot = if has_sqlite {
        let db = MemoryDb::open_in_dir(&dir)?;
        db.vacuum_into(&sqlite_snapshot_tmp)?;
        true
    } else {
        false
    };

    let tmp = target.with_extension("zip.tmp");
    let result = (|| -> Result<usize, String> {
        let file = File::create(&tmp).map_err(|error| format!("创建备份文件失败：{error}"))?;
        let mut zip = ZipWriter::new(file);
        let options = FileOptions::default().compression_method(CompressionMethod::Deflated);
        let mut total = 0usize;

        if has_snapshot && sqlite_snapshot_tmp.is_file() {
            let mut bytes = Vec::new();
            File::open(&sqlite_snapshot_tmp)
                .and_then(|mut f| f.read_to_end(&mut bytes))
                .map_err(|error| format!("读取 {MEMORY_DB_FILE} 快照失败：{error}"))?;
            zip.start_file(MEMORY_DB_FILE, options)
                .map_err(|error| format!("写入 ZIP 失败：{error}"))?;
            zip.write_all(&bytes)
                .map_err(|error| format!("写入 ZIP 失败：{error}"))?;
            total += bytes.len();
        }

        for name in [DATA_FILE, "latest.json", DB_FILE, USER_CONFIG_FILE, USAGE_FILE] {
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
            zip.write_all(&bytes)
                .map_err(|error| format!("写入 ZIP 失败：{error}"))?;
            total += bytes.len();
        }

        zip.finish().map_err(|error| format!("完成 ZIP 失败：{error}"))?;
        if target.exists() {
            let _ = fs::remove_file(target);
        }
        fs::rename(&tmp, target).map_err(|error| format!("保存备份失败：{error}"))?;
        Ok(total)
    })();

    let _ = fs::remove_file(&sqlite_snapshot_tmp);
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

#[tauri::command]
pub async fn export_backup(app: AppHandle, target: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let path = PathBuf::from(target.trim());
        if !path.is_absolute() {
            return Err("备份路径必须是绝对路径".into());
        }
        write_zip(&app, &path)?;
        Ok(path.to_string_lossy().to_string())
    })
    .await
    .map_err(|error| format!("导出备份任务失败：{error}"))?
}

#[tauri::command]
pub async fn auto_backup(
    app: AppHandle,
    folder: Option<String>,
    date: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
        let folder_raw = folder.unwrap_or_default();
        let dir = if folder_raw.trim().is_empty() {
            current_data_dir(&app)?.join("auto-backups")
        } else {
            PathBuf::from(folder_raw.trim())
        };
        if !dir.is_absolute() {
            return Err("自动备份文件夹必须是绝对路径".into());
        }
        fs::create_dir_all(&dir).map_err(|error| format!("创建自动备份目录失败：{error}"))?;

        let now_secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let date_str = match date {
            Some(d) if !d.trim().is_empty() => d.trim().to_string(),
            _ => {
                let (year, month, day, _, _) = utc_ymd_hm(now_secs);
                format!("{year:04}-{month:02}-{day:02}")
            }
        };

        let name = format!("backup_{date_str}.zip");
        let target = dir.join(name);
        write_zip(&app, &target)?;
        let _ = record_last_backup_time(&app, now_secs);

        // 只清理本工具生成的 backup_YYYY-MM-DD.zip，按日期名排序保留最近 7 份。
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
    })
    .await
    .map_err(|error| format!("自动备份任务失败：{error}"))?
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
pub fn write_output_zip(
    app: AppHandle,
    file_name: String,
    data_base64: String,
) -> Result<String, String> {
    let name = file_name.trim();
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name == "."
        || name == ".."
        || !matches!(
            name.to_ascii_lowercase().rsplit('.').next(),
            Some("zip" | "doc" | "docx" | "md" | "json")
        )
    {
        return Err("导出文件名不合法".into());
    }
    let dir = output_dir(&app)?;
    let target = dir.join(name);
    let tmp = dir.join(format!("{name}.tmp"));
    let bytes = B64
        .decode(data_base64.as_bytes())
        .map_err(|error| format!("解码 ZIP 失败：{error}"))?;
    if bytes.is_empty() {
        return Err("ZIP 内容为空".into());
    }
    {
        let mut file = File::create(&tmp).map_err(|error| format!("创建临时文件失败：{error}"))?;
        file.write_all(&bytes)
            .map_err(|error| format!("写入 ZIP 失败：{error}"))?;
        file.sync_all()
            .map_err(|error| format!("同步 ZIP 失败：{error}"))?;
    }
    if target.exists() {
        fs::remove_file(&target).map_err(|error| format!("替换旧文件失败：{error}"))?;
    }
    fs::rename(&tmp, &target).map_err(|error| format!("保存 ZIP 失败：{error}"))?;
    Ok(target.to_string_lossy().to_string())
}

/// 用系统文件管理器打开一个本地目录。
#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    let target = path.trim();
    if target.is_empty() {
        return Err("打开文件夹失败：路径为空".into());
    }
    let dir = PathBuf::from(target);
    if !dir.exists() {
        return Err(format!("打开文件夹失败：路径不存在 {}", dir.to_string_lossy()));
    }
    #[cfg(desktop)]
    {
        #[cfg(target_os = "windows")]
        let spawn = std::process::Command::new("explorer").arg(&dir).spawn();
        #[cfg(target_os = "macos")]
        let spawn = std::process::Command::new("open").arg(&dir).spawn();
        #[cfg(all(unix, not(target_os = "macos")))]
        let spawn = std::process::Command::new("xdg-open").arg(&dir).spawn();
        #[cfg(any(target_os = "windows", target_os = "macos", unix))]
        return spawn
            .map(|_| ())
            .map_err(|error| format!("打开文件夹失败：{error}"));
    }
    #[allow(unreachable_code)]
    {
        let _ = dir;
        Err("打开文件夹失败：当前平台不支持".into())
    }
}

/* ------------------------------------------------------------------ */
/* 原子文件读写（config.json / usage_stats.json / storage.json）       */
/* ------------------------------------------------------------------ */

fn data_file(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    Ok(current_data_dir(app)?.join(name))
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("创建目录失败：{error}"))?;
    }
    let tmp = path.with_extension(format!(
        "{}.tmp",
        path.extension()
            .and_then(|value| value.to_str())
            .unwrap_or("json")
    ));
    {
        let mut handle =
            File::create(&tmp).map_err(|error| format!("创建临时文件失败：{error}"))?;
        handle
            .write_all(bytes)
            .map_err(|error| format!("写入失败：{error}"))?;
        handle
            .sync_all()
            .map_err(|error| format!("同步磁盘失败：{error}"))?;
    }
    let backup = path.with_extension("bak");
    if path.exists() {
        let _ = fs::remove_file(&backup);
        fs::rename(path, &backup).map_err(|error| format!("备份旧文件失败：{error}"))?;
    }
    match fs::rename(&tmp, path) {
        Ok(()) => {
            let written = fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);
            if written == bytes.len() as u64 {
                let _ = fs::remove_file(&backup);
                Ok(())
            } else {
                let _ = fs::remove_file(path);
                if backup.exists() {
                    let _ = fs::rename(&backup, path);
                }
                Err("写入校验失败：数据文件大小不一致，已回滚到旧文件".into())
            }
        }
        Err(error) => {
            if backup.exists() {
                let _ = fs::rename(&backup, path);
            }
            let _ = fs::remove_file(&tmp);
            Err(format!("替换数据文件失败：{error}"))
        }
    }
}

fn read_json_file(app: &AppHandle, name: &str) -> Result<Option<String>, String> {
    let path = data_file(app, name)?;
    let backup = path.with_extension("bak");
    if !path.exists() && !backup.exists() {
        return Ok(None);
    }
    let primary = fs::read_to_string(&path).ok();

    if let Some(text) = primary.as_deref() {
        if serde_json::from_str::<serde_json::Value>(text).is_ok() {
            return Ok(Some(text.to_string()));
        }
    }

    if let Ok(text) = fs::read_to_string(&backup) {
        if serde_json::from_str::<serde_json::Value>(&text).is_ok() {
            match atomic_write(&path, text.as_bytes()) {
                Ok(()) => {
                    let _ = fs::remove_file(&backup);
                }
                Err(error) => eprintln!("回滚 {name} 失败：{error}"),
            }
            return Ok(Some(text));
        }
    }

    if let Some(text) = primary {
        let _ = fs::write(path.with_extension("bad.json"), text.as_bytes());
    }
    Err(format!("{name} 内容损坏且没有可用回滚副本，已保留 .bad.json"))
}

fn write_json_file(app: &AppHandle, name: &str, content: &str) -> Result<(), String> {
    let value: serde_json::Value = serde_json::from_str(content)
        .map_err(|error| format!("{name} 不是合法 JSON：{error}"))?;
    let bytes = serde_json::to_vec(&value).map_err(|error| error.to_string())?;
    atomic_write(&data_file(app, name)?, &bytes)
}

#[tauri::command]
pub async fn remove_legacy_data_file(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = current_data_dir(&app)?.join(DATA_FILE);
        if file.exists() {
            fs::remove_file(&file).map_err(|error| format!("删除旧 data.json 失败：{error}"))?;
        }
        Ok(())
    })
    .await
    .map_err(|error| format!("清理旧数据文件失败：{error}"))?
}

/* ------------------------------------------------------------------ */
/* SQLite 数据命令（向后兼容 V4 全量命令 + 新增增量 / FTS5 / 快照命令）  */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub async fn load_database(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
        let _guard = DB_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let dir = current_data_dir(&app)?;
        let db = MemoryDb::open_in_dir(&dir)?;
        db.load_database_json()
    })
    .await
    .map_err(|error| format!("读取数据库失败：{error}"))?
}

#[tauri::command]
pub async fn save_conversation(
    app: AppHandle,
    conversation: serde_json::Value,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let _guard = DB_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let dir = current_data_dir(&app)?;
        let mut db = MemoryDb::open_in_dir(&dir)?;
        db.upsert_conversation(&conversation)
    })
    .await
    .map_err(|error| format!("保存对话失败：{error}"))?
}

#[tauri::command]
pub async fn save_conversations(
    app: AppHandle,
    conversations: serde_json::Value,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let items = conversations
            .as_array()
            .ok_or_else(|| "conversations 必须是数组".to_string())?;
        let _guard = DB_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let dir = current_data_dir(&app)?;
        let mut db = MemoryDb::open_in_dir(&dir)?;
        db.upsert_conversations(items)
    })
    .await
    .map_err(|error| format!("保存对话列表失败：{error}"))?
}

#[tauri::command]
pub async fn delete_conversation(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let _guard = DB_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let dir = current_data_dir(&app)?;
        let mut db = MemoryDb::open_in_dir(&dir)?;
        db.delete_conversation(&id)
    })
    .await
    .map_err(|error| format!("删除对话失败：{error}"))?
}

#[tauri::command]
pub async fn save_templates(app: AppHandle, templates: serde_json::Value) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let items = templates
            .as_array()
            .ok_or_else(|| "templates 必须是数组".to_string())?;
        let _guard = DB_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let dir = current_data_dir(&app)?;
        let mut db = MemoryDb::open_in_dir(&dir)?;
        db.replace_templates(items)
    })
    .await
    .map_err(|error| format!("保存模板失败：{error}"))?
}

#[tauri::command]
pub async fn list_conversation_summaries(
    app: AppHandle,
    include_deleted: Option<bool>,
) -> Result<Vec<ConversationSummaryRow>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<ConversationSummaryRow>, String> {
        let _guard = DB_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let dir = current_data_dir(&app)?;
        let db = MemoryDb::open_in_dir(&dir)?;
        db.list_conversation_summaries(include_deleted.unwrap_or(false))
    })
    .await
    .map_err(|error| format!("读取对话摘要失败：{error}"))?
}

#[tauri::command]
pub async fn get_conversation_by_id(
    app: AppHandle,
    id: String,
) -> Result<Option<serde_json::Value>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<serde_json::Value>, String> {
        let _guard = DB_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let dir = current_data_dir(&app)?;
        let db = MemoryDb::open_in_dir(&dir)?;
        db.get_conversation_by_id(&id)
    })
    .await
    .map_err(|error| format!("按 id 读取对话失败：{error}"))?
}

#[tauri::command]
pub async fn search_conversations_fts(
    app: AppHandle,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<FtsSearchHit>, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<FtsSearchHit>, String> {
        let _guard = DB_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let dir = current_data_dir(&app)?;
        let db = MemoryDb::open_in_dir(&dir)?;
        db.search_conversations_fts(&query, limit.unwrap_or(50))
    })
    .await
    .map_err(|error| format!("全文检索失败：{error}"))?
}

#[tauri::command]
pub async fn backup_sqlite_snapshot(
    app: AppHandle,
    target_path: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let raw = target_path.trim();
        if raw.is_empty() {
            return Err("快照路径不能为空".into());
        }
        let target = PathBuf::from(raw);
        if !target.is_absolute() {
            return Err("快照路径必须是绝对路径".into());
        }
        let _guard = DB_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let dir = current_data_dir(&app)?;
        let db = MemoryDb::open_in_dir(&dir)?;
        let saved = db.vacuum_into(&target)?;
        Ok(saved.to_string_lossy().to_string())
    })
    .await
    .map_err(|error| format!("导出 SQLite 快照失败：{error}"))?
}

/* ------------------------------------------------------------------ */
/* 用量统计与 AES-256-GCM 加密配置（保持不变）                           */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub async fn load_usage_stats(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || read_json_file(&app, USAGE_FILE))
        .await
        .map_err(|error| format!("读取用量统计失败：{error}"))?
}

#[tauri::command]
pub async fn save_usage_stats(app: AppHandle, content: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || write_json_file(&app, USAGE_FILE, &content))
        .await
        .map_err(|error| format!("保存用量统计失败：{error}"))?
}

fn master_key(app: &AppHandle) -> Result<[u8; 32], String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("无法定位配置目录：{error}"))?;
    fs::create_dir_all(&dir).map_err(|error| format!("创建配置目录失败：{error}"))?;
    let path = dir.join(KEY_FILE);
    if let Ok(bytes) = fs::read(&path) {
        if bytes.len() == 32 {
            let mut key = [0u8; 32];
            key.copy_from_slice(&bytes);
            return Ok(key);
        }
    }
    let mut key = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut key);
    atomic_write(&path, &key)?;
    Ok(key)
}

fn encrypt_text(value: &str, key: &[u8; 32]) -> Result<String, String> {
    if value.is_empty() || value.starts_with("enc:v1:") {
        return Ok(value.to_string());
    }
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let encrypted = cipher
        .encrypt(&nonce, value.as_bytes())
        .map_err(|error| format!("加密 API Key 失败：{error}"))?;
    let mut packed = nonce.to_vec();
    packed.extend_from_slice(&encrypted);
    Ok(format!("enc:v1:{}", B64.encode(packed)))
}

fn decrypt_text(value: &str, key: &[u8; 32]) -> String {
    let Some(payload) = value.strip_prefix("enc:v1:") else {
        return value.to_string();
    };
    let Ok(bytes) = B64.decode(payload) else {
        return String::new();
    };
    if bytes.len() < 12 {
        return String::new();
    }
    let (nonce, data) = bytes.split_at(12);
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    cipher
        .decrypt(Nonce::from_slice(nonce), data)
        .ok()
        .and_then(|plain| String::from_utf8(plain).ok())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn load_config(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || load_config_blocking(app))
        .await
        .map_err(|error| format!("读取配置失败：{error}"))?
}

fn load_config_blocking(app: AppHandle) -> Result<Option<String>, String> {
    let Some(raw) = read_json_file(&app, USER_CONFIG_FILE)? else {
        return Ok(None);
    };
    let key = master_key(&app)?;
    let mut config: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|error| format!("config.json 损坏：{error}"))?;
    if let Some(providers) = config
        .get_mut("providers")
        .and_then(|value| value.as_array_mut())
    {
        for provider in providers {
            if let Some(api_key) = provider.get_mut("apiKey") {
                if let Some(value) = api_key.as_str() {
                    *api_key = serde_json::Value::String(decrypt_text(value, &key));
                }
            }
        }
    }
    Ok(Some(
        serde_json::to_string(&config).map_err(|error| error.to_string())?,
    ))
}

#[tauri::command]
pub async fn save_config(app: AppHandle, content: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || save_config_blocking(app, content))
        .await
        .map_err(|error| format!("保存配置失败：{error}"))?
}

fn save_config_blocking(app: AppHandle, content: String) -> Result<(), String> {
    let key = master_key(&app)?;
    let mut config: serde_json::Value = serde_json::from_str(&content)
        .map_err(|error| format!("config 不是合法 JSON：{error}"))?;
    if let Some(providers) = config
        .get_mut("providers")
        .and_then(|value| value.as_array_mut())
    {
        for provider in providers {
            if let Some(api_key) = provider.get_mut("apiKey") {
                if let Some(value) = api_key.as_str() {
                    *api_key = serde_json::Value::String(encrypt_text(value, &key)?);
                }
            }
        }
    }
    atomic_write(
        &data_file(&app, USER_CONFIG_FILE)?,
        &serde_json::to_vec(&config).map_err(|error| error.to_string())?,
    )
}

/* ------------------------------------------------------------------ */
/* 一键备份与安全恢复（同时兼容新版 SQLite ZIP 与旧版 JSON ZIP）         */
/* ------------------------------------------------------------------ */

/// 一键备份到沙盒 backups 目录，文件名 AIMemory_Backup_YYYYMMDD_HHmm.zip。
#[tauri::command]
pub async fn create_backup(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let backups_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("无法定位应用数据目录：{e}"))?
            .join("backups");
        fs::create_dir_all(&backups_dir).map_err(|e| format!("创建备份目录失败：{e}"))?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| format!("时间错误：{e}"))?;
        let secs = now.as_secs();
        let (year, month, day, hour, minute) = utc_ymd_hm(secs);
        let name = format!(
            "AIMemory_Backup_{:04}{:02}{:02}_{:02}{:02}.zip",
            year, month, day, hour, minute
        );
        let target = backups_dir.join(&name);
        write_zip(&app, &target)?;
        record_last_backup_time(&app, secs)?;
        Ok(target.to_string_lossy().to_string())
    })
    .await
    .map_err(|error| format!("备份任务失败：{error}"))?
}

/// 获取上次备份时间（Unix 秒），没有则返回 null。
#[tauri::command]
pub fn get_last_backup_time(app: AppHandle) -> Result<Option<u64>, String> {
    let meta_path = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位应用数据目录：{e}"))?
        .join("backups")
        .join("backup_meta.json");
    if !meta_path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&meta_path).map_err(|e| format!("读取备份元数据失败：{e}"))?;
    let v: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("解析备份元数据失败：{e}"))?;
    Ok(v.get("lastBackupAt").and_then(|v| v.as_u64()))
}

const RESTORABLE_FILES: [&str; 6] = [
    MEMORY_DB_FILE,
    DATA_FILE,
    "latest.json",
    DB_FILE,
    USER_CONFIG_FILE,
    USAGE_FILE,
];

/// 从 zip 文件恢复数据：解压到暂存目录 -> 校验 -> 备份旧文件 -> 原子覆盖（失败整体回滚）。
#[tauri::command]
pub async fn restore_backup(app: AppHandle, file_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || restore_backup_blocking(&app, &file_path))
        .await
        .map_err(|error| format!("恢复线程异常：{error}"))?
}

fn restore_backup_blocking(app: &AppHandle, file_path: &str) -> Result<(), String> {
    use zip::ZipArchive;

    let _guard = DB_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let source = PathBuf::from(file_path.trim());
    if !source.is_file() {
        return Err("备份文件不存在".into());
    }
    let dir = current_data_dir(app)?;
    let staging = dir.join(".restore-staging");
    let rollback = dir.join(".restore-rollback");
    let _ = fs::remove_dir_all(&staging);
    let _ = fs::remove_dir_all(&rollback);
    fs::create_dir_all(&staging).map_err(|e| format!("创建暂存目录失败：{e}"))?;

    // ① 全量解压到暂存目录 + 逐条校验：这一步绝不碰正式数据文件。
    let archive_file = File::open(&source).map_err(|e| format!("打开备份文件失败：{e}"))?;
    let mut archive =
        ZipArchive::new(archive_file).map_err(|e| format!("备份文件已损坏，无法读取：{e}"))?;
    let mut staged: Vec<&'static str> = Vec::new();
    let mut total: u64 = 0;
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|e| format!("读取备份条目失败：{e}"))?;
        let name = entry.name().to_string();
        let Some(known) = RESTORABLE_FILES.iter().copied().find(|item| *item == name) else {
            continue;
        };
        let declared = entry.size();
        let mut bytes = Vec::new();
        entry
            .read_to_end(&mut bytes)
            .map_err(|e| format!("解压 {name} 失败：{e}"))?;
        if bytes.len() as u64 != declared {
            let _ = fs::remove_dir_all(&staging);
            return Err(format!("{name} 解压不完整，备份可能已损坏"));
        }
        total += bytes.len() as u64;
        if total > 512 * 1024 * 1024 {
            let _ = fs::remove_dir_all(&staging);
            return Err("备份体积异常（超过 512MB），已拒绝恢复".into());
        }

        let staged_path = staging.join(known);
        if known == MEMORY_DB_FILE {
            fs::write(&staged_path, &bytes)
                .map_err(|e| format!("写入暂存 SQLite 文件失败：{e}"))?;
            if let Err(err) = db::verify_sqlite_integrity(&staged_path) {
                let _ = fs::remove_dir_all(&staging);
                return Err(format!("备份中的 {known} 已损坏：{err}"));
            }
        } else {
            if let Err(e) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                let _ = fs::remove_dir_all(&staging);
                return Err(format!("{name} 不是合法 JSON，备份已损坏：{e}"));
            }
            fs::write(&staged_path, &bytes)
                .map_err(|e| format!("写入暂存文件失败：{e}"))?;
        }
        staged.push(known);
    }

    let has_db_in_zip = staged.contains(&MEMORY_DB_FILE);
    let has_legacy_in_zip = staged.contains(&DB_FILE) || staged.contains(&DATA_FILE);
    if staged.is_empty() || (!has_db_in_zip && !has_legacy_in_zip) {
        let _ = fs::remove_dir_all(&staging);
        return Err("备份中没有可恢复的数据库文件，已取消恢复".into());
    }

    // ③ 先把当前正式文件（含 memory.db）备份到回滚目录。
    fs::create_dir_all(&rollback).map_err(|e| format!("创建回滚目录失败：{e}"))?;
    let mut backup_names = staged.clone();
    if !backup_names.contains(&MEMORY_DB_FILE) && dir.join(MEMORY_DB_FILE).is_file() {
        backup_names.push(MEMORY_DB_FILE);
    }
    for name in &backup_names {
        let current = dir.join(*name);
        if current.is_file() {
            fs::copy(&current, rollback.join(*name))
                .map_err(|e| format!("备份旧 {name} 失败：{e}"))?;
        }
    }

    // ④ 逐文件原子覆盖；任何一步失败整体回滚。
    if has_db_in_zip {
        db::remove_wal_sidecars(&dir);
    }
    let mut replaced: Vec<&'static str> = Vec::new();
    for name in &staged {
        let bytes = match fs::read(staging.join(*name)) {
            Ok(bytes) => bytes,
            Err(error) => {
                rollback_all(&dir, &rollback, &replaced);
                let _ = fs::remove_dir_all(&staging);
                return Err(format!("读取暂存 {name} 失败：{error}"));
            }
        };
        if let Err(error) = atomic_write(&dir.join(*name), &bytes) {
            rollback_all(&dir, &rollback, &replaced);
            let _ = fs::remove_dir_all(&staging);
            return Err(format!("恢复失败，已还原到恢复前的数据：{error}"));
        }
        replaced.push(*name);
    }

    // 若恢复的是仅含 database.json 的旧版备份，则移除旧 memory.db，让下次打开自动重新迁移。
    if !has_db_in_zip && staged.contains(&DB_FILE) {
        db::remove_sqlite_files(&dir);
    }

    let _ = fs::remove_dir_all(&staging);
    let _ = fs::remove_dir_all(&rollback);
    Ok(())
}

fn rollback_all(dir: &Path, rollback: &Path, replaced: &[&'static str]) {
    db::remove_wal_sidecars(dir);
    for name in replaced {
        let origin = rollback.join(*name);
        if origin.is_file() {
            let _ = fs::copy(&origin, dir.join(*name));
        } else {
            let _ = fs::remove_file(dir.join(*name));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aes_gcm_config_encryption_roundtrip_preserved() {
        let key = [42u8; 32];
        let secret = "sk-deepseek-test-key-123456";
        let encrypted = encrypt_text(secret, &key).unwrap();
        assert!(encrypted.starts_with("enc:v1:"));
        assert_ne!(encrypted, secret);
        // 幂等：重复加密不会二次包裹
        assert_eq!(encrypt_text(&encrypted, &key).unwrap(), encrypted);
        assert_eq!(decrypt_text(&encrypted, &key), secret);
        // 旧明文直接透传
        assert_eq!(decrypt_text("sk-plain", &key), "sk-plain");
    }
}
