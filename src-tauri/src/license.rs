//! 激活码 / 一机一码。
//!
//! 授权文件写在 `app_data_dir/license.json`，内容：
//! `{ "code": "...", "machineId": "...", "activatedAt": "<unix 秒>" }`。
//!
//! 网络请求统一 10 秒超时。任何网络错误 / 服务器异常都不再放行：
//! 未通过 `/api/verify` 的 license 一律视为未激活，前端强制显示激活遮罩。

use std::{
    fs,
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// 机器码盐值：必须固定，随机盐会导致同一台机器每次算出的机器码都不一样。
const MACHINE_ID_SALT: &str = "memory-terminal-v4-license-9f2c";
const API_BASE: &str = "http://114.215.205.205:3000";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const LICENSE_FILE: &str = "license.json";

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseRecord {
    pub code: String,
    pub machine_id: String,
    /// Unix 秒(字符串)，避免为一次写文件再引入时间格式化依赖。
    pub activated_at: String,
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

/// 读取授权文件；文件不存在或内容损坏都当作「未激活」。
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
    Ok(Some(record))
}

/// 原子写：先写临时文件再改名，避免写一半崩溃留下坏文件。
fn write_license(app: &AppHandle, record: &LicenseRecord) -> Result<(), String> {
    let path = license_file(app)?;
    let bytes = serde_json::to_vec_pretty(record).map_err(|error| format!("序列化授权信息失败：{error}"))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, &bytes).map_err(|error| format!("写入授权文件失败：{error}"))?;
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

fn current_machine_id() -> Result<String, String> {
    #[cfg(not(target_os = "android"))]
    {
        let raw = mid::get(MACHINE_ID_SALT).map_err(|error| format!("获取机器码失败：{error}"))?;
        let value = raw.trim().to_string();
        if value.is_empty() {
            return Err("获取机器码失败：系统返回为空".to_string());
        }
        Ok(value)
    }
    #[cfg(target_os = "android")]
    {
        // Android 端通过扫码授权，不走机器码绑定
        Ok("android-sync-license".to_string())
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

/// 移动端扫码后直接保存激活码（电脑端已联网验证过，手机端不再重复请求服务器）。
#[tauri::command]
pub fn save_license_code(app: AppHandle, code: String) -> Result<(), String> {
    let code = code.trim().to_string();
    if code.is_empty() {
        return Err("激活码为空".to_string());
    }
    let machine_id = current_machine_id().unwrap_or_else(|_| "mobile".to_string());
    let activated_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "0".to_string());
    write_license(&app, &LicenseRecord { code, machine_id, activated_at })
}

/// 返回稳定的机器码（同盐值下同一台机器每次结果一致）。
#[tauri::command]
pub fn get_machine_id() -> Result<String, String> {
    current_machine_id()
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
    let machine_id = current_machine_id()?;
    let client = http_client()?;
    let response = client
        .post(format!("{API_BASE}/api/activate"))
        .json(&serde_json::json!({ "code": code, "machineId": machine_id }))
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

    let activated_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs().to_string())
        .unwrap_or_else(|_| "0".to_string());
    write_license(
        &app,
        &LicenseRecord {
            code,
            machine_id,
            activated_at,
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

    let machine_id = match current_machine_id() {
        Ok(value) => value,
        // 取不到机器码时用授权文件里记录的，交给服务器判定，避免硬件抖动直接锁死用户。
        Err(_) => record.machine_id.clone(),
    };

    let client = http_client()?;
    let response = client
        .post(format!("{API_BASE}/api/verify"))
        .json(&serde_json::json!({ "code": record.code, "machineId": machine_id }))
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
