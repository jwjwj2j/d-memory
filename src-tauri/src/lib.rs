use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use flate2::{write::GzEncoder, Compression};
use rand::{rngs::OsRng, RngCore};
use serde::Deserialize;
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

mod storage;

const COMPANION_PORT: u16 = 34567;
const LAN_SYNC_PORT_START: u16 = 8081;
const LAN_SYNC_PORT_END: u16 = 8091;

#[derive(Clone)]
struct CompanionState {
    token: String,
    key: [u8; 32],
    data_dir: PathBuf,
}

#[derive(Deserialize)]
struct ImportPayload {
    token: String,
    #[serde(rename = "fileName")]
    file_name: Option<String>,
    iv: Option<String>,
    data: Option<String>,
    conversations: Option<serde_json::Value>,
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("valid header")
}

const DEEPSEEK_ORIGIN: &str = "https://chat.deepseek.com";

fn request_origin(request: &Request) -> Option<String> {
    request
        .headers()
        .iter()
        .find(|item| item.field.equiv("Origin"))
        .map(|item| item.value.as_str().to_string())
}

fn is_tauri_origin(origin: &str) -> bool {
    matches!(origin, "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost")
        || origin.starts_with("http://localhost:")
        || origin.starts_with("http://127.0.0.1:")
}

fn is_extension_origin(origin: &str) -> bool {
    origin.starts_with("chrome-extension://") || origin.starts_with("moz-extension://")
}

fn is_allowed_origin(origin: &str) -> bool {
    origin == DEEPSEEK_ORIGIN || is_extension_origin(origin) || is_tauri_origin(origin)
}

fn json_response(request: Request, status: u16, body: String) {
    let origin = request_origin(&request).filter(|value| is_allowed_origin(value));
    let mut response = Response::from_string(body)
        .with_status_code(StatusCode(status))
        .with_header(header("content-type", "application/json; charset=utf-8"))
        .with_header(header("cache-control", "no-store"))
        .with_header(header("x-content-type-options", "nosniff"));
    if let Some(origin) = origin {
        response.add_header(header("access-control-allow-origin", &origin));
        response.add_header(header("vary", "Origin"));
    }
    let _ = request.respond(response);
}

fn cors_response(request: Request) {
    let Some(origin) = request_origin(&request).filter(|value| is_allowed_origin(value)) else {
        let response = Response::empty(StatusCode(403))
            .with_header(header("content-type", "application/json; charset=utf-8"));
        let _ = request.respond(response);
        return;
    };
    let response = Response::empty(StatusCode(204))
        .with_header(header("access-control-allow-origin", &origin))
        .with_header(header("vary", "Origin"))
        .with_header(header("access-control-allow-methods", "GET, POST, OPTIONS"))
        .with_header(header("access-control-allow-headers", "content-type, x-session-token"))
        .with_header(header("access-control-allow-private-network", "true"))
        .with_header(header("access-control-max-age", "600"));
    let _ = request.respond(response);
}

fn decode_base64(value: &str) -> Result<Vec<u8>, String> {
    STANDARD
        .decode(value)
        .map_err(|_| "base64 解码失败".to_string())
}

fn decrypt_payload(
    state: &CompanionState,
    iv: &str,
    data: &str,
) -> Result<serde_json::Value, String> {
    let iv = decode_base64(iv)?;
    if iv.len() != 12 {
        return Err("AES-GCM nonce 必须为 12 字节".into());
    }
    let ciphertext = decode_base64(data)?;
    let cipher = Aes256Gcm::new_from_slice(&state.key).map_err(|_| "AES 密钥初始化失败")?;
    let nonce = Nonce::from_slice(&iv);
    let plaintext = cipher
        .decrypt(nonce, ciphertext.as_ref())
        .map_err(|_| "AES-GCM 解密失败（密钥或数据被篡改）")?;
    serde_json::from_slice::<serde_json::Value>(&plaintext)
        .map_err(|_| "解密后的内容不是合法 JSON".to_string())
}

fn handle_import(mut request: Request, app: &AppHandle, state: &CompanionState) {
    let mut body = Vec::new();
    if request.as_reader().read_to_end(&mut body).is_err() {
        json_response(
            request,
            400,
            r#"{"ok":false,"error":"读取请求体失败"}"#.into(),
        );
        return;
    }
    let payload: ImportPayload = match serde_json::from_slice(&body) {
        Ok(value) => value,
        Err(_) => {
            json_response(
                request,
                400,
                r#"{"ok":false,"error":"请求体不是合法 JSON"}"#.into(),
            );
            return;
        }
    };
    if payload.token != state.token {
        json_response(
            request,
            400,
            serde_json::json!({ "ok": false, "error": "会话令牌不匹配，请在扩展里重新发送" }).to_string(),
        );
        return;
    }
    let value = if let Some(conversations) = payload.conversations {
        conversations
    } else {
        let (Some(iv), Some(data)) = (payload.iv.as_deref(), payload.data.as_deref()) else {
            json_response(
                request,
                400,
                serde_json::json!({ "ok": false, "error": "请求缺少 conversations 或 iv/data" }).to_string(),
            );
            return;
        };
        match decrypt_payload(state, iv, data) {
            Ok(value) => value,
            Err(error) => {
                json_response(
                    request,
                    400,
                    serde_json::json!({ "ok": false, "error": error }).to_string(),
                );
                return;
            }
        }
    };
    let conversations = value
        .as_array()
        .cloned()
        .or_else(|| {
            value
                .get("conversations")
                .and_then(|item| item.as_array())
                .cloned()
        })
        .unwrap_or_default();
    if conversations.is_empty() {
        json_response(
            request,
            400,
            r#"{"ok":false,"error":"数据格式不正确"}"#.into(),
        );
        return;
    }
    let file_name = payload
        .file_name
        .unwrap_or_else(|| "extension-import.json".to_string());
    let record = serde_json::json!({
        "fileName": file_name,
        "payload": value,
        "importedAt": chrono_like_now(),
        "conversationCount": conversations.len(),
    });
    let _ = fs::create_dir_all(&state.data_dir);
    let latest = state.data_dir.join("latest.json");
    if fs::write(&latest, record.to_string()).is_err() {
        json_response(
            request,
            500,
            r#"{"ok":false,"error":"写入本地数据失败"}"#.into(),
        );
        return;
    }
    let _ = app.emit(
        "companion-import",
        serde_json::json!({ "fileName": file_name }),
    );
    json_response(
        request,
        200,
        serde_json::json!({ "ok": true, "conversationCount": conversations.len() }).to_string(),
    );
}

fn chrono_like_now() -> String {
    // 避免为了一个时间戳引入 chrono；前端只需要一个可读的 ISO 近似值。
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    format!("{}Z", now.as_secs())
}

fn handle_request(request: Request, app: AppHandle, state: Arc<CompanionState>) {
    let url = request.url().to_string();
    let path = url.split('?').next().unwrap_or("").to_string();
    let origin = request_origin(&request);
    if request.method() == &Method::Options {
        cors_response(request);
        return;
    }
    match (request.method(), path.as_str()) {
        (&Method::Get, "/api/health") => json_response(
            request,
            200,
            r#"{"ok":true,"service":"deepseek-organizer-tauri"}"#.into(),
        ),
        (&Method::Get, "/api/session") => {
            if !origin
                .as_deref()
                .map(|value| value == DEEPSEEK_ORIGIN || is_extension_origin(value))
                .unwrap_or(false)
            {
                json_response(request, 403, r#"{"ok":false,"error":"origin not allowed"}"#.into());
                return;
            }
            let key = STANDARD.encode(state.key);
            json_response(
                request,
                200,
                serde_json::json!({ "token": state.token, "key": key }).to_string(),
            );
        }
        (&Method::Get, "/api/sync-token") => {
            if !origin.as_deref().map(is_tauri_origin).unwrap_or(false) {
                json_response(request, 403, r#"{"ok":false,"error":"origin not allowed"}"#.into());
                return;
            }
            json_response(
                request,
                200,
                serde_json::json!({ "ok": true, "token": state.token }).to_string(),
            );
        }
        (&Method::Get, "/api/latest") => {
            let query = url.split_once('?').map(|(_, value)| value).unwrap_or("");
            if query_param(query, "token") != Some(state.token.as_str()) {
                json_response(request, 403, r#"{"ok":false,"error":"token required"}"#.into());
                return;
            }
            let latest = state.data_dir.join("latest.json");
            match fs::read_to_string(latest) {
                Ok(raw) => json_response(request, 200, raw),
                Err(_) => json_response(
                    request,
                    404,
                    r#"{"ok":false,"error":"还没有收到扩展数据"}"#.into(),
                ),
            }
        }
        (&Method::Post, "/api/import") => {
            if !origin
                .as_deref()
                .map(|value| value == DEEPSEEK_ORIGIN || is_extension_origin(value))
                .unwrap_or(false)
            {
                json_response(request, 403, r#"{"ok":false,"error":"origin not allowed"}"#.into());
                return;
            }
            handle_import(request, &app, &state);
        }
        _ => json_response(request, 404, r#"{"ok":false,"error":"not found"}"#.into()),
    }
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

fn stop_lan_sync_inner(state: &LanSyncState) -> bool {
    let session = state.session.lock().ok().and_then(|mut guard| guard.take());
    match session {
        Some(mut session) => {
            session.stop.store(true, Ordering::SeqCst);
            if let Some(handle) = session.handle.take() {
                let _ = handle.join();
            }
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
    let _ = stop_lan_sync_inner(&state);
    if payload.trim().is_empty() {
        return Err("没有可同步的对话数据".into());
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

    let url = format!("http://{ip}:{port}/api/sync/export?token={token}");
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
                ),
                Ok(None) => {}
                Err(_) => break,
            }
        }
    });

    let compressed_len = thread_payload_for_session.len();
    let session = LanSyncSession {
        stop,
        handle: Some(handle),
    };
    {
        let mut guard = state
            .session
            .lock()
            .map_err(|_| "同步服务状态锁定失败".to_string())?;
        *guard = Some(session);
    }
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

fn start_companion(app: AppHandle, state: Arc<CompanionState>) {
    thread::spawn(move || {
        let server = match Server::http(("127.0.0.1", COMPANION_PORT)) {
            Ok(server) => server,
            Err(error) => {
                eprintln!("[companion] 端口 {} 启动失败: {error}", COMPANION_PORT);
                return;
            }
        };
        eprintln!("[companion] listening on 127.0.0.1:{COMPANION_PORT}");
        for request in server.incoming_requests() {
            handle_request(request, app.clone(), state.clone());
        }
    });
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

    let mut key = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut key);
    let token = {
        let mut bytes = [0u8; 24];
        rand::thread_rng().fill_bytes(&mut bytes);
        bytes.iter().map(|byte| format!("{byte:02x}")).collect::<String>()
    };

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    let result = builder
        .invoke_handler(tauri::generate_handler![
            get_lan_ip,
            start_lan_sync,
            stop_lan_sync,
            save_sync_json,
            load_sync_json,
            storage::get_storage_info,
            storage::set_storage_path,
            storage::read_data_file,
            storage::write_data_file,
            storage::export_backup,
            storage::auto_backup,
            storage::get_output_dir,
            storage::write_output_zip
        ])
        .setup(move |app| {
            // app_data_dir 用于 latest.json；如果不可写则回退到 TEMP，避免启动直接失败。
            let mut data_dir = app.path().app_data_dir().unwrap_or_else(|error| {
                append_startup_log(&format!("app_data_dir error: {error}"));
                std::env::temp_dir().join("deepseek-organizer-data")
            });
            if !ensure_writable_dir(&data_dir) {
                append_startup_log(&format!(
                    "app data dir not writable: {}",
                    data_dir.display()
                ));
                data_dir = std::env::temp_dir().join("deepseek-organizer-data");
                let _ = fs::create_dir_all(&data_dir);
            }
            append_startup_log(&format!("app data dir: {}", data_dir.display()));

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

            #[cfg(desktop)]
            {
                let state = Arc::new(CompanionState {
                    token: token.clone(),
                    key,
                    data_dir: data_dir.clone(),
                });
                app.manage(state.clone());
                app.manage(LanSyncState::default());
                append_startup_log("starting companion server");
                start_companion(app.handle().clone(), state);
            }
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
