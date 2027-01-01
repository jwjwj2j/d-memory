//! 局域网同步 HTTP 服务（异步 Axum + Tokio + 优雅 oneshot 停服）。
//!
//! 端点：
//! - `GET  /api/sync/export?token=...&since=...&bidirectional=1`
//!   返回 gzip 压缩的对话同步快照；携带 `since=<ms>` 时仅下发 `updatedAt > since` 的增量对话。
//! - `POST /api/sync/push?token=...`
//!   接收手机端回推的增量对话 JSON（上限 64MB + 严格 JSON 校验），通过事件通知桌面前端合并。
//! - `OPTIONS /*`
//!   支持跨源 / Chrome 扩展 / Private Network 预检。

use axum::{
    body::Bytes,
    extract::{ConnectInfo, DefaultBodyLimit, Query, Request, State},
    http::{header, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Router,
};
use flate2::{write::GzEncoder, Compression};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    io::Write,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};
use tokio::{net::TcpListener, sync::oneshot};

use crate::license;

const LAN_SYNC_PORT_START: u16 = 8081;
const LAN_SYNC_PORT_END: u16 = 8091;
const MAX_PUSH_BODY_BYTES: usize = 64 * 1024 * 1024;
const AUTH_FAILURE_LIMIT: u32 = 8;
const AUTH_FAILURE_WINDOW: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct LanSyncState {
    session: Mutex<Option<LanSyncSession>>,
}

struct LanSyncSession {
    shutdown_tx: Arc<Mutex<Option<oneshot::Sender<()>>>>,
    task: Option<tauri::async_runtime::JoinHandle<()>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanSyncInfo {
    pub token: String,
    pub ip: String,
    pub port: u16,
    pub url: String,
    pub bytes: usize,
    pub compressed_bytes: usize,
}

type EventSink = Arc<dyn Fn(&str, Value) + Send + Sync>;
type AuthFailures = Arc<Mutex<HashMap<String, (u32, Instant)>>>;

pub struct SyncServerState {
    token: String,
    raw_payload: Arc<String>,
    compressed_payload: Arc<Vec<u8>>,
    uncompressed_len: usize,
    auth_failures: AuthFailures,
    shutdown_tx: Arc<Mutex<Option<oneshot::Sender<()>>>>,
    emit: EventSink,
}

#[derive(Debug, Deserialize)]
struct ExportQuery {
    token: Option<String>,
    since: Option<i64>,
    bidirectional: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PushQuery {
    token: Option<String>,
}

pub fn local_lan_ip() -> Option<String> {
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
pub fn get_lan_ip() -> Result<String, String> {
    local_lan_ip().ok_or_else(|| "未检测到局域网 IP，请先连接 WiFi 或网线".to_string())
}

fn trigger_shutdown(shutdown_tx: &Arc<Mutex<Option<oneshot::Sender<()>>>>) {
    if let Ok(mut guard) = shutdown_tx.lock() {
        if let Some(tx) = guard.take() {
            let _ = tx.send(());
        }
    }
}

fn shutdown_session(mut session: LanSyncSession) {
    trigger_shutdown(&session.shutdown_tx);
    if let Some(task) = session.task.take() {
        // 优雅停服信号已发送，不阻塞调用线程；若任务尚未退出，后台会很快结束。
        let _ = task;
    }
}

pub fn stop_lan_sync_inner(state: &LanSyncState) -> bool {
    let session = state.session.lock().ok().and_then(|mut guard| guard.take());
    match session {
        Some(session) => {
            shutdown_session(session);
            true
        }
        None => false,
    }
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let a = a.as_bytes();
    let b = b.as_bytes();
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn token_rate_limited(failures: &AuthFailures, client: &str) -> bool {
    let Ok(mut guard) = failures.lock() else {
        return true;
    };
    let now = Instant::now();
    guard.retain(|_, (_, at)| now.duration_since(*at) < AUTH_FAILURE_WINDOW);
    let entry = guard.entry(client.to_string()).or_insert((0, now));
    if entry.0 >= AUTH_FAILURE_LIMIT {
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

fn gzip_bytes(raw: &[u8]) -> Result<Vec<u8>, String> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
    encoder
        .write_all(raw)
        .map_err(|error| format!("压缩数据失败: {error}"))?;
    encoder
        .finish()
        .map_err(|error| format!("压缩数据失败: {error}"))
}

/// 按 `since` 毫秒时间戳过滤同步 payload 中的 `conversations` 数组。
fn filter_payload_since(raw_payload: &str, since_ms: i64) -> Option<(Vec<u8>, usize)> {
    if since_ms <= 0 {
        return None;
    }
    let mut value: Value = serde_json::from_str(raw_payload).ok()?;
    let obj = value.as_object_mut()?;
    let conversations = obj.get("conversations")?.as_array()?;
    let filtered: Vec<Value> = conversations
        .iter()
        .filter(|item| {
            let updated = item
                .get("updatedAt")
                .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)))
                .or_else(|| {
                    item.get("createdAt")
                        .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)))
                })
                .unwrap_or(0);
            updated > since_ms
        })
        .cloned()
        .collect();
    let filtered_len = filtered.len();
    obj.insert("conversations".to_string(), Value::Array(filtered));
    if obj.contains_key("count") {
        obj.insert("count".to_string(), Value::from(filtered_len));
    }
    let serialized = serde_json::to_vec(&value).ok()?;
    let uncompressed_len = serialized.len();
    let compressed = gzip_bytes(&serialized).ok()?;
    Some((compressed, uncompressed_len))
}

fn json_error_response(status: StatusCode, body: String) -> Response {
    let mut response = (status, body).into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    response
}

fn apply_cors_headers(response: &mut Response) {
    let headers = response.headers_mut();
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("content-type, authorization, x-session-token"),
    );
    headers.insert(
        header::HeaderName::from_static("access-control-allow-private-network"),
        HeaderValue::from_static("true"),
    );
    headers.insert(
        header::ACCESS_CONTROL_MAX_AGE,
        HeaderValue::from_static("600"),
    );
    headers.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        HeaderValue::from_static("x-uncompressed-length"),
    );
}

async fn cors_middleware(req: Request, next: Next) -> Response {
    if req.method() == Method::OPTIONS {
        let mut resp = (StatusCode::OK, "").into_response();
        resp.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("text/plain; charset=utf-8"),
        );
        apply_cors_headers(&mut resp);
        return resp;
    }
    let mut resp = next.run(req).await;
    apply_cors_headers(&mut resp);
    resp
}

fn verify_token_or_reject(
    state: &SyncServerState,
    token: Option<&str>,
    client: &str,
) -> Result<(), Response> {
    let provided = token.unwrap_or("");
    if !constant_time_eq(provided, &state.token) {
        if token_rate_limited(&state.auth_failures, client) {
            return Err(json_error_response(
                StatusCode::TOO_MANY_REQUESTS,
                r#"{"ok":false,"error":"尝试次数过多，请稍后再试"}"#.to_string(),
            ));
        }
        return Err(json_error_response(
            StatusCode::FORBIDDEN,
            r#"{"ok":false,"error":"token 无效或已过期"}"#.to_string(),
        ));
    }
    clear_auth_failure(&state.auth_failures, client);
    Ok(())
}

async fn handle_export(
    State(state): State<Arc<SyncServerState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Query(query): Query<ExportQuery>,
) -> Response {
    let client = addr.ip().to_string();

    if let Err(resp) = verify_token_or_reject(&state, query.token.as_deref(), &client) {
        return resp;
    }

    (state.emit)(
        "lan-sync-status",
        serde_json::json!({ "phase": "connected", "client": client }),
    );

    let (body_bytes, uncompressed_len) = match query.since {
        Some(since_ms) if since_ms > 0 => filter_payload_since(&state.raw_payload, since_ms)
            .unwrap_or_else(|| (state.compressed_payload.as_ref().clone(), state.uncompressed_len)),
        _ => (state.compressed_payload.as_ref().clone(), state.uncompressed_len),
    };
    let compressed_len = body_bytes.len();
    let bidirectional = query.bidirectional.as_deref() == Some("1");

    let mut response = (StatusCode::OK, body_bytes).into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/gzip"),
    );
    headers.insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_static("attachment; filename=\"ai-memory-sync.json.gz\""),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if let Ok(len_val) = HeaderValue::from_str(&uncompressed_len.to_string()) {
        headers.insert(
            header::HeaderName::from_static("x-uncompressed-length"),
            len_val,
        );
    }

    (state.emit)(
        "lan-sync-status",
        serde_json::json!({ "phase": "sent", "bytes": compressed_len, "client": client }),
    );

    // 单向旧客户端拿到数据后触发优雅停服（Axum 会等当前响应发送完毕再关闭）。
    if !bidirectional {
        trigger_shutdown(&state.shutdown_tx);
    }

    response
}

async fn handle_push(
    State(state): State<Arc<SyncServerState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Query(query): Query<PushQuery>,
    body: Bytes,
) -> Response {
    let client = addr.ip().to_string();

    if let Err(resp) = verify_token_or_reject(&state, query.token.as_deref(), &client) {
        return resp;
    }

    let parsed: Result<Value, _> = serde_json::from_slice(&body);
    match parsed {
        Ok(value) => {
            if let Some(conv_field) = value.get("conversations") {
                if !conv_field.is_array() {
                    return json_error_response(
                        StatusCode::BAD_REQUEST,
                        r#"{"ok":false,"error":"conversations 必须是数组"}"#.to_string(),
                    );
                }
            }
            let count = value
                .get("conversations")
                .and_then(|c| c.as_array())
                .map(|arr| arr.len())
                .unwrap_or(0);
            (state.emit)(
                "lan-sync-incoming",
                serde_json::json!({ "client": client, "payload": value }),
            );
            (state.emit)(
                "lan-sync-status",
                serde_json::json!({ "phase": "received", "count": count, "client": client }),
            );
            trigger_shutdown(&state.shutdown_tx);
            json_error_response(StatusCode::OK, format!(r#"{{"ok":true,"received":{count}}}"#))
        }
        Err(_) => json_error_response(
            StatusCode::BAD_REQUEST,
            r#"{"ok":false,"error":"无效 JSON"}"#.to_string(),
        ),
    }
}

async fn handle_not_found() -> Response {
    json_error_response(
        StatusCode::NOT_FOUND,
        r#"{"ok":false,"error":"not found"}"#.to_string(),
    )
}

pub fn build_sync_router(state: Arc<SyncServerState>) -> Router {
    Router::new()
        .route("/api/sync/export", get(handle_export))
        .route(
            "/api/sync/push",
            post(handle_push).layer(DefaultBodyLimit::max(MAX_PUSH_BODY_BYTES)),
        )
        .fallback(handle_not_found)
        .layer(middleware::from_fn(cors_middleware))
        .with_state(state)
}

#[tauri::command]
pub async fn start_lan_sync(
    app: AppHandle,
    state: tauri::State<'_, LanSyncState>,
    payload: String,
) -> Result<LanSyncInfo, String> {
    if payload.trim().is_empty() {
        return Err("没有可同步的对话数据".into());
    }

    // 先停止已有同步会话（持锁时间极短，不跨越 .await）
    {
        let mut guard = state
            .session
            .lock()
            .map_err(|_| "同步服务状态锁定失败".to_string())?;
        if let Some(previous) = guard.take() {
            shutdown_session(previous);
        }
    }

    let ip = local_lan_ip().ok_or_else(|| "未检测到局域网 IP，请先连接 WiFi 或网线".to_string())?;
    let uncompressed_len = payload.len();
    let compressed = gzip_bytes(payload.as_bytes())?;
    let compressed_len = compressed.len();

    let mut token_bytes = [0u8; 16];
    OsRng.fill_bytes(&mut token_bytes);
    let token = token_bytes
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();

    let mut last_error = String::new();
    let mut bound: Option<(TcpListener, u16)> = None;
    for port in LAN_SYNC_PORT_START..=LAN_SYNC_PORT_END {
        match TcpListener::bind(("0.0.0.0", port)).await {
            Ok(listener) => {
                bound = Some((listener, port));
                break;
            }
            Err(error) => last_error = error.to_string(),
        }
    }
    let (listener, port) = bound.ok_or_else(|| {
        format!(
            "无法监听 {}–{} 端口（{last_error}）。请关闭占用端口的程序，或检查 Windows 防火墙。",
            LAN_SYNC_PORT_START, LAN_SYNC_PORT_END
        )
    })?;

    // 读取本地激活码，拼到同步 URL 中，手机扫码后自动获得授权。
    let license_code: String = license::read_license_code(&app).unwrap_or_default();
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

    let (tx, rx) = oneshot::channel::<()>();
    let shutdown_tx = Arc::new(Mutex::new(Some(tx)));
    let app_for_emit = app.clone();
    let emit: EventSink = Arc::new(move |event, value| {
        let _ = app_for_emit.emit(event, value);
    });

    let server_state = Arc::new(SyncServerState {
        token: token.clone(),
        raw_payload: Arc::new(payload),
        compressed_payload: Arc::new(compressed),
        uncompressed_len,
        auth_failures: Arc::new(Mutex::new(HashMap::new())),
        shutdown_tx: shutdown_tx.clone(),
        emit,
    });

    let router = build_sync_router(server_state);
    let task = tauri::async_runtime::spawn(async move {
        let service = router.into_make_service_with_connect_info::<SocketAddr>();
        let _ = axum::serve(listener, service)
            .with_graceful_shutdown(async move {
                let _ = rx.await;
            })
            .await;
    });

    {
        let mut guard = state
            .session
            .lock()
            .map_err(|_| "同步服务状态锁定失败".to_string())?;
        if let Some(previous) = guard.replace(LanSyncSession {
            shutdown_tx,
            task: Some(task),
        }) {
            shutdown_session(previous);
        }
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
pub fn stop_lan_sync(state: tauri::State<'_, LanSyncState>) -> bool {
    stop_lan_sync_inner(&state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::read::GzDecoder;
    use std::io::Read;

    fn make_test_server(payload: &str) -> (Router, Arc<Mutex<Vec<(String, Value)>>>, oneshot::Receiver<()>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let events_clone = events.clone();
        let (tx, rx) = oneshot::channel::<()>();
        let compressed = gzip_bytes(payload.as_bytes()).unwrap();
        let state = Arc::new(SyncServerState {
            token: "secret-token-123".to_string(),
            raw_payload: Arc::new(payload.to_string()),
            compressed_payload: Arc::new(compressed),
            uncompressed_len: payload.len(),
            auth_failures: Arc::new(Mutex::new(HashMap::new())),
            shutdown_tx: Arc::new(Mutex::new(Some(tx))),
            emit: Arc::new(move |ev, val| {
                events_clone.lock().unwrap().push((ev.to_string(), val));
            }),
        });
        (build_sync_router(state), events, rx)
    }

    #[tokio::test]
    async fn export_supports_since_filtering_and_bidirectional_push() {
        let payload = serde_json::json!({
            "schemaVersion": 2,
            "count": 2,
            "conversations": [
                { "id": "old", "title": "旧对话", "updatedAt": 1000, "messages": [] },
                { "id": "new", "title": "新对话", "updatedAt": 5000, "messages": [] }
            ]
        })
        .to_string();

        let (router, events, rx) = make_test_server(&payload);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server_handle = tokio::spawn(async move {
            axum::serve(
                listener,
                router.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(async move {
                let _ = rx.await;
            })
            .await
            .unwrap();
        });

        let client = reqwest::Client::new();

        // 1) OPTIONS 预检 CORS
        let opt = client
            .request(reqwest::Method::OPTIONS, format!("http://{addr}/api/sync/export"))
            .send()
            .await
            .unwrap();
        assert_eq!(opt.status(), 200);
        assert_eq!(
            opt.headers()
                .get("access-control-allow-origin")
                .and_then(|v| v.to_str().ok()),
            Some("*")
        );

        // 2) 错误 token 返回 403
        let bad = client
            .get(format!("http://{addr}/api/sync/export?token=wrong"))
            .send()
            .await
            .unwrap();
        assert_eq!(bad.status(), 403);

        // 3) 携带 since=2000 & bidirectional=1，仅返回 updatedAt > 2000 的增量对话且不停服
        let resp = client
            .get(format!(
                "http://{addr}/api/sync/export?token=secret-token-123&since=2000&bidirectional=1"
            ))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), 200);
        let gz_bytes = resp.bytes().await.unwrap();
        let mut decoder = GzDecoder::new(gz_bytes.as_ref());
        let mut plain = String::new();
        decoder.read_to_string(&mut plain).unwrap();
        let exported: Value = serde_json::from_str(&plain).unwrap();
        let convs = exported["conversations"].as_array().unwrap();
        assert_eq!(convs.len(), 1);
        assert_eq!(convs[0]["id"], "new");
        assert_eq!(exported["count"], 1);

        // 4) POST /api/sync/push 非法 JSON -> 400
        let bad_push = client
            .post(format!("http://{addr}/api/sync/push?token=secret-token-123"))
            .body("{invalid json")
            .send()
            .await
            .unwrap();
        assert_eq!(bad_push.status(), 400);

        // 5) POST /api/sync/push 合法回推 -> 200 + 发出事件 + 触发优雅停服
        let ok_push = client
            .post(format!("http://{addr}/api/sync/push?token=secret-token-123"))
            .header("content-type", "application/json")
            .body(r#"{"conversations":[{"id":"m1","title":"手机新增","updatedAt":9000,"messages":[]}]}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(ok_push.status(), 200);
        let push_json: Value = ok_push.json().await.unwrap();
        assert_eq!(push_json["ok"], true);
        assert_eq!(push_json["received"], 1);

        // 服务优雅退出
        tokio::time::timeout(Duration::from_secs(3), server_handle)
            .await
            .expect("server should gracefully shutdown after push")
            .unwrap();

        let captured = events.lock().unwrap();
        assert!(captured.iter().any(|(name, _)| name == "lan-sync-incoming"));
        assert!(captured
            .iter()
            .any(|(name, val)| name == "lan-sync-status" && val["phase"] == "received"));
    }

    #[tokio::test]
    async fn auth_rate_limiter_returns_429_after_threshold() {
        let (router, _events, rx) = make_test_server(r#"{"conversations":[]}"#);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server_handle = tokio::spawn(async move {
            axum::serve(
                listener,
                router.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(async move {
                let _ = rx.await;
            })
            .await
            .unwrap();
        });

        let client = reqwest::Client::new();
        for _ in 0..AUTH_FAILURE_LIMIT {
            let r = client
                .get(format!("http://{addr}/api/sync/export?token=bad"))
                .send()
                .await
                .unwrap();
            assert_eq!(r.status(), 403);
        }
        let limited = client
            .get(format!("http://{addr}/api/sync/export?token=bad"))
            .send()
            .await
            .unwrap();
        assert_eq!(limited.status(), 429);

        server_handle.abort();
    }

    #[tokio::test]
    async fn unidirectional_export_triggers_graceful_shutdown() {
        let payload = serde_json::json!({
            "schemaVersion": 2,
            "count": 1,
            "conversations": [{ "id": "c1", "title": "单向同步", "updatedAt": 1234, "messages": [] }]
        })
        .to_string();
        let (router, _events, rx) = make_test_server(&payload);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server_handle = tokio::spawn(async move {
            axum::serve(
                listener,
                router.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(async move {
                let _ = rx.await;
            })
            .await
            .unwrap();
        });

        let client = reqwest::Client::new();
        let resp = client
            .get(format!("http://{addr}/api/sync/export?token=secret-token-123"))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), 200);
        let _bytes = resp.bytes().await.unwrap();

        tokio::time::timeout(Duration::from_secs(3), server_handle)
            .await
            .expect("server should gracefully shutdown after unidirectional export")
            .unwrap();
    }
}
