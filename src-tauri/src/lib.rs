use flate2::{write::GzEncoder, Compression};
use rand::{rngs::OsRng, RngCore};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

mod license;
mod storage;

const LAN_SYNC_PORT_START: u16 = 8081;
const LAN_SYNC_PORT_END: u16 = 8091;

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("valid header")
}

fn with_public_cors(mut response: Response<std::io::Cursor<Vec<u8>>>) -> Response<std::io::Cursor<Vec<u8>>> {
    response.add_header(header("access-control-allow-origin", "*"));
    response.add_header(header("access-control-allow-methods", "GET, POST, OPTIONS"));
    response.add_header(header(
        "access-control-allow-headers",
        "content-type, authorization, x-session-token",
    ));
    response.add_header(header("access-control-allow-private-network", "true"));
    response.add_header(header("access-control-max-age", "600"));
    response
}

fn json_response(request: Request, status: u16, body: String) {
    let response = Response::from_string(body)
        .with_status_code(StatusCode(status))
        .with_header(header("content-type", "application/json; charset=utf-8"))
        .with_header(header("cache-control", "no-store"))
        .with_header(header("x-content-type-options", "nosniff"));
    let _ = request.respond(with_public_cors(response));
}

fn cors_response(request: Request) {
    // The extension origin is chrome-extension://... and can vary between
    // installs, so this endpoint intentionally allows every Origin. The
    // import endpoint still requires the per-process bearer token.
    let response = Response::from_string("")
        .with_status_code(StatusCode(200))
        .with_header(header("content-type", "text/plain; charset=utf-8"));
    let _ = request.respond(with_public_cors(response));
}

#[derive(Default)]
struct LanSyncState {
    session: Mutex<Option<LanSyncSession>>,
}

struct LanSyncSession {
    stop: Arc<AtomicBool>,
    handle: Option<thread::JoinHandle<()>>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LanSyncInfo {
    token: String,
    ip: String,
    port: u16,
    url: String,
    bytes: usize,
    compressed_bytes: usize,
}

fn local_lan_ip() -> Option<String> {
    // UDP connect 只选路由，不实际发包，断网/离线时也不会卡住。
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    if ip.is_loopback() || ip.is_unspecified() {
        None
    } else {
        Some(ip.to_string())
    }
}

#[tauri::command]
fn get_lan_ip() -> Result<String, String> {
    local_lan_ip().ok_or_else(|| "未检测到局域网 IP，请先连接 WiFi 或网线".to_string())
}

fn shutdown_session(mut session: LanSyncSession) {
    session.stop.store(true, Ordering::SeqCst);
    if let Some(handle) = session.handle.take() {
        let _ = handle.join();
    }
}

fn stop_lan_sync_inner(state: &LanSyncState) -> bool {
    let session = state.session.lock().ok().and_then(|mut guard| guard.take());
    match session {
        Some(session) => {
            shutdown_session(session);
            true
        }
        None => false,
    }
}

fn query_param<'a>(query: &'a str, key: &str) -> Option<&'a str> {
    query.split('&').find_map(|pair| {
        let (name, value) = pair.split_once('=')?;
        (name == key).then_some(value)
    })
}

type AuthFailures = Arc<Mutex<HashMap<String, (u32, Instant)>>>;

fn token_rate_limited(failures: &AuthFailures, client: &str) -> bool {
    let Ok(mut guard) = failures.lock() else {
        return true;
    };
    let now = Instant::now();
    guard.retain(|_, (_, at)| now.duration_since(*at) < Duration::from_secs(60));
    let entry = guard.entry(client.to_string()).or_insert((0, now));
    if entry.0 >= 8 {
        true
    } else {
        entry.0 += 1;
        entry.1 = now;
        false
    }
}

fn clear_auth_failure(failures: &AuthFailures, client: &str) {
    if let Ok(mut guard) = failures.lock() {
        guard.remove(client);
    }
}

fn handle_lan_sync_request(
    request: Request,
    app: AppHandle,
    token: &str,
    auth_failures: AuthFailures,
    payload: Arc<Vec<u8>>,
    uncompressed_len: usize,
    stop: Arc<AtomicBool>,
) {
    if request.method() == &Method::Options {
        cors_response(request);
        return;
    }
    let raw_url = request.url().to_string();
    let path = raw_url.split('?').next().unwrap_or("").to_string();
    if request.method() != &Method::Get || path != "/api/sync/export" {
        json_response(request, 404, r#"{"ok":false,"error":"not found"}"#.into());
        return;
    }
    let query = raw_url.split_once('?').map(|(_, q)| q).unwrap_or("");
    let client = request
        .remote_addr()
        .map(|addr| addr.ip().to_string())
        .unwrap_or_else(|| "unknown".to_string());
    if query_param(query, "token") != Some(token) {
        if token_rate_limited(&auth_failures, &client) {
            json_response(
                request,
                429,
                r#"{"ok":false,"error":"尝试次数过多，请稍后再试"}"#.into(),
            );
        } else {
            json_response(
                request,
                403,
                r#"{"ok":false,"error":"token 无效或已过期"}"#.into(),
            );
        }
        return;
    }
    clear_auth_failure(&auth_failures, &client);
    let _ = app.emit(
        "lan-sync-status",
        serde_json::json!({ "phase": "connected", "client": client }),
    );

    let len_header = uncompressed_len.to_string();
    let response = Response::from_data(payload.as_ref().clone())
        .with_header(header("content-type", "application/gzip"))
        .with_header(header(
            "content-disposition",
            "attachment; filename=\"ai-memory-sync.json.gz\"",
        ))
        .with_header(header("cache-control", "no-store"))
        .with_header(header("access-control-allow-origin", "*"))
        .with_header(header("access-control-expose-headers", "x-uncompressed-length"))
        .with_header(header("x-uncompressed-length", &len_header));
    match request.respond(response) {
        Ok(()) => {
            let _ = app.emit(
                "lan-sync-status",
                serde_json::json!({ "phase": "sent", "bytes": payload.len(), "client": client }),
            );
            // 传输成功即停止监听：手机拿到数据后端口不该继续开着。
            stop.store(true, Ordering::SeqCst);
        }
        Err(error) => {
            let _ = app.emit(
                "lan-sync-status",
                serde_json::json!({ "phase": "error", "message": format!("发送失败: {error}") }),
            );
        }
    }
}

#[tauri::command]
fn start_lan_sync(
    app: AppHandle,
    state: State<'_, LanSyncState>,
    payload: String,
) -> Result<LanSyncInfo, String> {
    if payload.trim().is_empty() {
        return Err("没有可同步的对话数据".into());
    }
    // 「停旧服务 → bind → 装新服务」放在同一把锁里：
    // 否则并发调用 start 会各自 bind 到不同端口，后写者覆盖前一个句柄，前一个线程永不停止（端口泄漏）。
    let mut guard = state
        .session
        .lock()
        .map_err(|_| "同步服务状态锁定失败".to_string())?;
    if let Some(previous) = guard.take() {
        shutdown_session(previous);
    }
    let ip = local_lan_ip().ok_or_else(|| "未检测到局域网 IP，请先连接 WiFi 或网线".to_string())?;
    let raw = payload.into_bytes();
    let uncompressed_len = raw.len();
    let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
    encoder
        .write_all(&raw)
        .map_err(|error| format!("压缩数据失败: {error}"))?;
    let compressed = encoder
        .finish()
        .map_err(|error| format!("压缩数据失败: {error}"))?;

    let mut token_bytes = [0u8; 16];
    OsRng.fill_bytes(&mut token_bytes);
    let token = token_bytes
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let mut last_error = String::new();
    let mut bound: Option<(Server, u16)> = None;
    for port in LAN_SYNC_PORT_START..=LAN_SYNC_PORT_END {
        match Server::http(("0.0.0.0", port)) {
            Ok(server) => {
                bound = Some((server, port));
                break;
            }
            Err(error) => last_error = error.to_string(),
        }
    }
    let (server, port) = bound.ok_or_else(|| {
        format!(
            "无法监听 {}–{} 端口（{last_error}）。请关闭占用端口的程序，或检查 Windows 防火墙。",
            LAN_SYNC_PORT_START, LAN_SYNC_PORT_END
        )
    })?;

    // 读取本地激活码，拼到同步 URL 中，手机扫码后自动获得授权。
    let license_code: String = license::read_license_code(&app).unwrap_or_default();
    // 手机重装后 device-id 会变，服务端仍绑旧手机；二维码带电脑主机身份和配对签名，
    // 手机端验签通过即可用电脑主机身份继续，不用先找客服解绑。
    let host_machine: String = if license_code.is_empty() {
        String::new()
    } else {
        license::machine_id(&app).unwrap_or_default()
    };
    let pair_sig: String = if host_machine.is_empty() {
        String::new()
    } else {
        license::pair_signature(&license_code, &host_machine, &token)
    };
    let mut url = format!("http://{ip}:{port}/api/sync/export?token={token}");
    if !license_code.is_empty() {
        url.push_str(&format!("&license_code={license_code}"));
    }
    if !host_machine.is_empty() && !pair_sig.is_empty() {
        url.push_str(&format!("&host_machine={host_machine}&pair_sig={pair_sig}"));
    }
    let stop = Arc::new(AtomicBool::new(false));
    let thread_stop = stop.clone();
    let thread_token = token.clone();
    let thread_auth_failures: AuthFailures = Arc::new(Mutex::new(HashMap::new()));
    let thread_payload = Arc::new(compressed);
    let thread_app = app.clone();
    let thread_payload_for_session = thread_payload.clone();
    let handle = thread::spawn(move || {
        while !thread_stop.load(Ordering::Relaxed) {
            match server.recv_timeout(Duration::from_millis(200)) {
                Ok(Some(request)) => handle_lan_sync_request(
                    request,
                    thread_app.clone(),
                    &thread_token,
                    thread_auth_failures.clone(),
                    thread_payload.clone(),
                    uncompressed_len,
                    thread_stop.clone(),
                ),
                Ok(None) => {}
                Err(_) => break,
            }
        }
    });

    let compressed_len = thread_payload_for_session.len();
    *guard = Some(LanSyncSession {
        stop,
        handle: Some(handle),
    });
    drop(guard);
    let _ = app.emit(
        "lan-sync-status",
        serde_json::json!({ "phase": "listening", "port": port }),
    );
    Ok(LanSyncInfo {
        token,
        ip,
        port,
        url,
        bytes: uncompressed_len,
        compressed_bytes: compressed_len,
    })
}

#[tauri::command]
fn stop_lan_sync(state: State<'_, LanSyncState>) -> bool {
    stop_lan_sync_inner(&state)
}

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
        let mut file = fs::File::create(&tmp).map_err(|error| format!("创建临时文件失败: {error}"))?;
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
        .manage(LanSyncState::default())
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
            storage::load_usage_stats,
            storage::save_usage_stats,
            storage::load_config,
            storage::save_config,
            license::get_machine_id,
            license::activate_license,
            license::verify_license,
            license::save_license_code,
            get_lan_ip,
            start_lan_sync,
            stop_lan_sync,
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
