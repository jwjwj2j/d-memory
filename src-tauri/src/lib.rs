use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

mod db;
mod license;
mod storage;
mod sync;

fn startup_log_dir() -> PathBuf {
    if let Some(base) = std::env::var_os("LOCALAPPDATA") {
        let dir = PathBuf::from(base).join("DeepSeekOrganizerLogs");
        if fs::create_dir_all(&dir).is_ok() {
            return dir;
        }
    }
    std::env::temp_dir()
}

fn append_startup_log(message: &str) {
    let path = startup_log_dir().join("startup.log");
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{message}");
    }
}

fn install_panic_hook() {
    std::panic::set_hook(Box::new(|info| {
        let backtrace = std::backtrace::Backtrace::force_capture();
        let message = format!("PANIC: {info}\n{backtrace}");
        eprintln!("{message}");
        let log = startup_log_dir().join("panic.log");
        let _ = fs::write(log, message);
    }));
}

fn ensure_writable_dir(path: &Path) -> bool {
    if fs::create_dir_all(path).is_err() {
        return false;
    }
    let probe = path.join(".deepseek-write-test");
    let ok = fs::write(&probe, b"ok").is_ok();
    let _ = fs::remove_file(probe);
    ok
}

#[cfg(desktop)]
fn choose_webview_dir(app: &tauri::App) -> PathBuf {
    if let Ok(local) = app.path().app_local_data_dir() {
        let dir = local.join("EBWebView");
        if ensure_writable_dir(&dir) {
            append_startup_log(&format!("webview data dir: {}", dir.display()));
            return dir;
        }
        append_startup_log(&format!(
            "webview data dir not writable, fallback: {}",
            dir.display()
        ));
    }

    let fallback = std::env::temp_dir().join("deepseek-organizer-webview");
    let _ = fs::create_dir_all(&fallback);
    append_startup_log(&format!("webview fallback dir: {}", fallback.display()));
    fallback
}

const SYNC_FILE_NAME: &str = "data.json";

fn sync_data_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法获取应用数据目录: {error}"))?;
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建应用数据目录: {error}"))?;
    Ok(dir.join(SYNC_FILE_NAME))
}

/// 手机端保存扫码同步得到的大 JSON；临时文件 + fsync + rename，防止写入中断损坏。
#[tauri::command]
fn save_sync_json(app: AppHandle, content: String) -> Result<u64, String> {
    let path = sync_data_path(&app)?;
    let tmp = path.with_extension("json.tmp");
    {
        let mut file =
            fs::File::create(&tmp).map_err(|error| format!("创建临时文件失败: {error}"))?;
        file.write_all(content.as_bytes())
            .map_err(|error| format!("写入临时文件失败: {error}"))?;
        file.sync_all()
            .map_err(|error| format!("同步临时文件失败: {error}"))?;
    }
    fs::rename(&tmp, &path).map_err(|error| format!("替换数据文件失败: {error}"))?;
    Ok(content.len() as u64)
}

#[tauri::command]
fn load_sync_json(app: AppHandle) -> Result<Option<String>, String> {
    let path = sync_data_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|error| format!("读取本地数据失败: {error}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    install_panic_hook();
    append_startup_log("=== deepseek-organizer start ===");
    append_startup_log(&format!("exe: {:?}", std::env::current_exe()));

    let builder = tauri::Builder::default()
        .manage(sync::LanSyncState::default())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    let result = builder
        .invoke_handler(tauri::generate_handler![
            storage::get_storage_info,
            storage::set_storage_path,
            storage::read_data_file,
            storage::write_data_file,
            storage::export_backup,
            storage::auto_backup,
            storage::create_backup,
            storage::get_last_backup_time,
            storage::restore_backup,
            storage::get_output_dir,
            storage::write_output_zip,
            storage::open_path,
            storage::remove_legacy_data_file,
            storage::load_database,
            storage::save_conversation,
            storage::save_conversations,
            storage::delete_conversation,
            storage::save_templates,
            storage::list_conversation_summaries,
            storage::get_conversation_by_id,
            storage::search_conversations_fts,
            storage::backup_sqlite_snapshot,
            storage::load_usage_stats,
            storage::save_usage_stats,
            storage::load_config,
            storage::save_config,
            license::get_machine_id,
            license::activate_license,
            license::verify_license,
            license::save_license_code,
            sync::get_lan_ip,
            sync::start_lan_sync,
            sync::stop_lan_sync,
            save_sync_json,
            load_sync_json
        ])
        .setup(move |app| {
            // 桌面端关键修复：不依赖 tauri.conf.json 自动建窗，先选可写 WebView2 数据目录再建窗。
            // Android/iOS 不提供 data_directory 等桌面窗口参数，使用 Tauri 默认移动窗口。
            #[cfg(desktop)]
            let window_builder =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("AI 记忆中枢")
                    .inner_size(1440.0, 900.0)
                    .min_inner_size(1100.0, 700.0)
                    .decorations(false)
                    .resizable(true)
                    .data_directory(choose_webview_dir(app))
                    .devtools(false);
            #[cfg(mobile)]
            let window_builder =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("AI 记忆中枢");
            let window = window_builder.build().map_err(|error| {
                append_startup_log(&format!("window build error: {error:?}"));
                error
            })?;
            append_startup_log(&format!("window created: {}", window.label()));

            append_startup_log("setup complete");
            Ok(())
        })
        .run(tauri::generate_context!());

    if let Err(error) = result {
        append_startup_log(&format!("tauri run error: {error:?}"));
        eprintln!("[ERROR] tauri run failed: {error:?}");
        std::process::exit(1);
    }
}
