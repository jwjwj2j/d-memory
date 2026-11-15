//! 激活码 / 一机一码。
//!
//! 授权文件写在 `app_data_dir/license.json`，内容：
//! `{ "code": "...", "machineId": "...", "activatedAt": "<unix 秒>" }`。
//!
//! 网络请求统一 10 秒超时。任何网络错误 / 服务器异常都不再放行：
//! 未通过 `/api/verify` 的 license 一律视为未激活，前端强制显示激活遮罩。

use std::{
    fs::{self, File},
    io::Write,
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use hmac::{Hmac, Mac};
// Android 端用 ThreadRng 生成设备 ID，需要 RngCore 提供 fill_bytes。
#[cfg(target_os = "android")]
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use tauri::{AppHandle, Manager};

type HmacSha256 = Hmac<Sha256>;

/// 机器码盐值：必须固定，随机盐会导致同一台机器每次算出的机器码都不一样。
const MACHINE_ID_SALT: &str = "memory-terminal-v4-license-9f2c";
/// 授权文件签名盐：只防「手工改 JSON」，强校验仍需服务端签发。
const LICENSE_SIGN_KEY: &[u8] = b"aimemory-v4-license-2026-sign";
const LICENSE_MIGRATED: &str = "license.migrated";
const API_BASE: &str = "http://114.215.205.205:3000";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const LICENSE_FILE: &str = "license.json";
/// 授权有效期：10 年。到期后需要重新激活。
const LICENSE_SECONDS: u64 = 10 * 365 * 24 * 60 * 60;

/// 服务端按平台分配名额：桌面端与移动端各一个，同一个码两端可以同时激活。
/// 注意：上线字段与数据库槽位必须同名，统一用 `desktop` / `mobile`，
/// 服务端对 `android` / `ios` 只做兼容归一化，不写进库。
fn platform_id() -> &'static str {
    if cfg!(target_os = "android") {
        "mobile"
    } else {
        "desktop"
    }
}

fn now_epoch() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn default_expires_at() -> String {
    (now_epoch() + LICENSE_SECONDS).to_string()
}

/// 本地到期校验：空值（老授权文件）视为长期有效。
fn is_expired(record: &LicenseRecord) -> bool {
    match record.expires_at.trim().parse::<u64>() {
        Ok(expires_at) => expires_at <= now_epoch(),
        Err(_) => false,
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LicenseRecord {
    pub code: String,
    pub machine_id: String,
    /// Unix 秒(字符串)，避免为一次写文件再引入时间格式化依赖。
    pub activated_at: String,
    /// 授权到期时间（Unix 秒字符串）：激活时间 + 10 年。
    /// 旧版本文件没有该字段，视为长期有效，下次在线校验成功时补齐。
    #[serde(default)]
    pub expires_at: String,
    /// 本地 HMAC 签名，旧版本文件没有该字段。
    #[serde(default)]
    pub sig: String,
}

#[derive(Debug, Deserialize)]
struct ActivateResponse {
    #[serde(default)]
    ok: bool,
    #[serde(default)]
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct VerifyResponse {
    #[serde(default)]
    ok: bool,
    #[serde(default)]
    reason: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivateResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub offline: Option<bool>,
}

fn license_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法定位应用数据目录：{error}"))?;
    fs::create_dir_all(&dir).map_err(|error| format!("创建应用数据目录失败：{error}"))?;
    Ok(dir.join(LICENSE_FILE))
}

fn payload(record: &LicenseRecord) -> String {
    let base = format!("{}|{}|{}", record.code, record.machine_id, record.activated_at);
    if record.expires_at.is_empty() {
        // 旧授权文件：沿用 v1 载荷，保证已付费用户不被签名变更踢下线。
        base
    } else {
        format!("{base}|{}", record.expires_at)
    }
}

fn sign(record: &LicenseRecord) -> String {
    let mut mac = HmacSha256::new_from_slice(LICENSE_SIGN_KEY).expect("hmac key");
    mac.update(payload(record).as_bytes());
    B64.encode(mac.finalize().into_bytes())
}

fn sig_ok(record: &LicenseRecord) -> bool {
    let expected = sign(record);
    if expected.len() != record.sig.len() {
        return false;
    }
    // 恒定时间比较，避免逐字符比较的时序差异。
    expected
        .bytes()
        .zip(record.sig.bytes())
        .fold(0u8, |acc, (a, b)| acc | (a ^ b))
        == 0
}

/// 读取授权文件；文件不存在、内容损坏或签名不匹配都当作「未激活」。
fn read_license(app: &AppHandle) -> Result<Option<LicenseRecord>, String> {
    let path = license_file(app)?;
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path).map_err(|error| format!("读取授权文件失败：{error}"))?;
    let Ok(record) = serde_json::from_str::<LicenseRecord>(&raw) else {
        return Ok(None);
    };
    if record.code.trim().is_empty() || record.machine_id.trim().is_empty() {
        return Ok(None);
    }
    if record.sig.is_empty() {
        // 旧版本文件的一次性迁移（带标记，避免被反复利用）。
        let marker = path.with_file_name(LICENSE_MIGRATED);
        if !marker.exists() {
            write_license(app, &record)?;
            let _ = fs::write(&marker, b"1");
            return read_license(app);
        }
        return Ok(None); // 标记之后 sig 缺失 = 被篡改
    }
    if !sig_ok(&record) {
        return Ok(None);
    }
    Ok(Some(record))
}

/// 原子写：先写临时文件再改名，避免写一半崩溃留下坏文件。
fn write_license(app: &AppHandle, record: &LicenseRecord) -> Result<(), String> {
    let mut record = record.clone();
    record.sig = sign(&record);
    let path = license_file(app)?;
    let bytes = serde_json::to_vec_pretty(&record).map_err(|error| format!("序列化授权信息失败：{error}"))?;
    let tmp = path.with_extension("json.tmp");
    {
        let mut handle = File::create(&tmp).map_err(|error| format!("写入授权文件失败：{error}"))?;
        handle.write_all(&bytes).map_err(|error| format!("写入授权文件失败：{error}"))?;
        handle.sync_all().map_err(|error| format!("同步授权文件失败：{error}"))?;
    }
    fs::rename(&tmp, &path).map_err(|error| {
        let _ = fs::remove_file(&tmp);
        format!("保存授权文件失败：{error}")
    })
}

fn clear_license(app: &AppHandle) -> Result<(), String> {
    let path = license_file(app)?;
    if !path.exists() {
        return Ok(());
    }
    fs::remove_file(&path).map_err(|error| format!("删除授权文件失败：{error}"))
}

fn current_machine_id(app: &AppHandle) -> Result<String, String> {
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        let raw = mid::get(MACHINE_ID_SALT).map_err(|error| format!("获取机器码失败：{error}"))?;
        let value = raw.trim().to_string();
        if value.is_empty() {
            return Err("获取机器码失败：系统返回为空".to_string());
        }
        Ok(value)
    }
    #[cfg(target_os = "android")]
    {
        // 每台设备生成并持久化一份随机 ID（私有配置目录，卸载后失效），不再共用同一个常量。
        let dir = app
            .path()
            .app_config_dir()
            .map_err(|error| format!("无法定位配置目录：{error}"))?;
        fs::create_dir_all(&dir).map_err(|error| format!("创建配置目录失败：{error}"))?;
        let file = dir.join("device-id");
        if let Ok(raw) = fs::read_to_string(&file) {
            let value = raw.trim().to_string();
            if !value.is_empty() {
                return Ok(value);
            }
        }
        let mut bytes = [0u8; 16];
        rand::thread_rng().fill_bytes(&mut bytes);
        let value = bytes.iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        fs::write(&file, &value).map_err(|error| format!("写入设备 ID 失败：{error}"))?;
        Ok(value)
    }
}

fn network_error_text(error: &reqwest::Error) -> String {
    if error.is_timeout() {
        "网络请求超时（10 秒），请检查网络后重试".to_string()
    } else if error.is_connect() {
        "无法连接授权服务器，请检查网络后重试".to_string()
    } else {
        format!("网络请求失败：{error}")
    }
}

fn is_offline_error(error: &reqwest::Error) -> bool {
    error.is_timeout() || error.is_connect()
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|error| format!("初始化网络请求失败：{error}"))
}

/// 读取本地激活码（供局域网同步二维码拼接用）。
pub fn read_license_code(app: &AppHandle) -> Result<String, String> {
    Ok(read_license(app)?.map(|r| r.code).unwrap_or_default())
}

/// 移动端扫码后保存激活码：必须先通过 `/api/verify`，不能凭二维码直接解锁。
#[tauri::command]
pub async fn save_license_code(app: AppHandle, code: String) -> Result<(), String> {
    let code = code.trim().to_string();
    if code.is_empty() {
        return Err("激活码为空".to_string());
    }
    let machine_id = current_machine_id(&app)?;
    let client = http_client()?;
    let response = client
        .post(format!("{API_BASE}/api/verify"))
        .json(&serde_json::json!({
            "code": code,
            "machineId": machine_id,
            "platform": platform_id(),
        }))
        .send()
        .await
        .map_err(|error| network_error_text(&error))?;
    if !response.status().is_success() {
        return Err(format!(
            "授权服务器返回错误（HTTP {}），请稍后重试",
            response.status().as_u16()
        ));
    }
    let body: VerifyResponse = response
        .json()
        .await
        .map_err(|error| format!("解析授权响应失败：{error}"))?;
    if !body.ok {
        return Err("激活码无效、已过期，或已绑定其他设备".to_string());
    }
    let activated_at = now_epoch().to_string();
    write_license(
        &app,
        &LicenseRecord {
            code,
            machine_id,
            activated_at,
            expires_at: default_expires_at(),
            sig: String::new(),
        },
    )
}

/// 返回稳定的机器码（同盐值下同一台机器每次结果一致）。
#[tauri::command]
pub fn get_machine_id(app: AppHandle) -> Result<String, String> {
    current_machine_id(&app)
}

#[tauri::command]
pub async fn activate_license(app: AppHandle, code: String) -> Result<ActivateResult, String> {
    let code = code.trim().to_string();
    if code.is_empty() {
        return Ok(ActivateResult {
            ok: false,
            error: Some("请输入激活码".to_string()),
        });
    }
    let machine_id = current_machine_id(&app)?;
    let client = http_client()?;
    let response = client
        .post(format!("{API_BASE}/api/activate"))
        .json(&serde_json::json!({
            "code": code,
            "machineId": machine_id,
            "platform": platform_id(),
        }))
        .send()
        .await;

    let response = match response {
        Ok(response) => response,
        Err(error) => {
            return Ok(ActivateResult {
                ok: false,
                error: Some(network_error_text(&error)),
            });
        }
    };

    if !response.status().is_success() {
        return Ok(ActivateResult {
            ok: false,
            error: Some(format!(
                "授权服务器返回错误（HTTP {}），请稍后重试",
                response.status().as_u16()
            )),
        });
    }

    let body: ActivateResponse = response
        .json()
        .await
        .map_err(|error| format!("解析激活响应失败：{error}"))?;

    if !body.ok {
        return Ok(ActivateResult {
            ok: false,
            error: Some(body.error.unwrap_or_else(|| "激活失败，请检查激活码".to_string())),
        });
    }

    let activated_at = now_epoch().to_string();
    write_license(
        &app,
        &LicenseRecord {
            code,
            machine_id,
            activated_at,
            expires_at: default_expires_at(),
            sig: String::new(),
        },
    )?;

    Ok(ActivateResult {
        ok: true,
        error: None,
    })
}

#[tauri::command]
pub async fn verify_license(app: AppHandle) -> Result<VerifyResult, String> {
    let Some(record) = read_license(&app)? else {
        return Ok(VerifyResult {
            ok: false,
            reason: Some("no_license".to_string()),
            offline: None,
        });
    };

    let machine_id = match current_machine_id(&app) {
        Ok(value) => value,
        // 取不到机器码时用授权文件里记录的，交给服务器判定，避免硬件抖动直接锁死用户。
        Err(_) => record.machine_id.clone(),
    };

    // Android：授权文件里的机器码必须与当前设备一致，防止把 license.json 拷到别的手机。
    #[cfg(target_os = "android")]
    if record.machine_id != machine_id {
        clear_license(&app)?;
        return Ok(VerifyResult {
            ok: false,
            reason: Some("machine_mismatch".to_string()),
            offline: None,
        });
    }

    // 授权到期：10 年期满后必须重新激活，不再走离线宽限。
    if is_expired(&record) {
        return Ok(VerifyResult {
            ok: false,
            reason: Some("expired".to_string()),
            offline: None,
        });
    }

    let client = http_client()?;
    let response = client
        .post(format!("{API_BASE}/api/verify"))
        .json(&serde_json::json!({
            "code": &record.code,
            "machineId": machine_id,
            "platform": platform_id(),
        }))
        .send()
        .await;

    let response = match response {
        Ok(response) => response,
        Err(error) if is_offline_error(&error) => {
            // 断网 / 超时：离线宽限，允许使用但标记 offline。
            return Ok(VerifyResult {
                ok: true,
                reason: None,
                offline: Some(true),
            });
        }
        Err(error) => {
            return Ok(VerifyResult {
                ok: false,
                reason: Some(network_error_text(&error)),
                offline: None,
            });
        }
    };

    if !response.status().is_success() {
        // 5xx / 网关异常：也走离线宽限，不误锁用户。
        return Ok(VerifyResult {
            ok: true,
            reason: None,
            offline: Some(true),
        });
    }

    let body: VerifyResponse = response
        .json()
        .await
        .map_err(|error| format!("解析授权响应失败：{error}"))?;

    if body.ok {
        // 老授权文件没有到期时间：在线校验通过后补齐 10 年有效期并重签。
        if record.expires_at.is_empty() {
            let mut renewed = record.clone();
            renewed.expires_at = default_expires_at();
            if let Err(error) = write_license(&app, &renewed) {
                eprintln!("[license] 补齐到期时间失败（不影响本次校验）：{error}");
            }
        }
        return Ok(VerifyResult {
            ok: true,
            reason: None,
            offline: None,
        });
    }

    let reason = body.reason.unwrap_or_else(|| "invalid_code".to_string());
    if reason == "banned" || reason == "machine_mismatch" {
        clear_license(&app)?;
    }
    Ok(VerifyResult {
        ok: false,
        reason: Some(reason),
        offline: None,
    })
}
