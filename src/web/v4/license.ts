/**
 * 激活码 / 一机一码的前端封装。
 *
 * Rust 侧命令：
 * - `get_machine_id()` → 机器码字符串
 * - `activate_license(code)` → `{ ok, error? }`
 * - `verify_license()` → `{ ok, reason?, offline? }`
 *
 * 启动时调用 `ensureLicenseGate()`：未激活就显示全屏遮罩并阻塞启动流程，
 * 激活成功后 Promise 才 resolve —— 主界面在这之前不会渲染，也就谈不上误操作。
 */
import { isTauriRuntime, tauriInvoke } from "../tauri";
import { runScanSync } from "./sync-import";

export interface ActivateResult {
  ok: boolean;
  error?: string;
}

export interface VerifyResult {
  ok: boolean;
  reason?: string;
  offline?: boolean;
}

/** 激活失败时统一追加的排查提示。 */
const ACTIVATION_HINT = "请确认使用的是最新后台生成的码，检查大小写，或确认是否绑定其他设备";

const VERIFY_REASON_TEXT: Record<string, string> = {
  no_license: "尚未激活，请输入激活码",
  invalid_code: `激活码无效。${ACTIVATION_HINT}`,
  missing_params: "激活码参数不完整，请重新输入",
  banned: "该激活码已被禁用，请联系客服",
  machine_mismatch: "该激活码绑定了其他设备，无法在本机使用；如确认是本机，请联系客服解绑",
  network_error: "无法连接授权服务器，请检查网络后重试",
  server_error: "授权服务器异常，请稍后重试",
};

/** 把服务端/底层的激活失败原因包装成用户能直接照做的提示。 */
export function activationFailureText(error?: string): string {
  const reason = error?.trim() || "激活码无效";
  return `激活失败：${reason}。${ACTIVATION_HINT}。`;
}

export function verifyLicense(): Promise<VerifyResult> {
  return tauriInvoke<VerifyResult>("verify_license");
}

export function activateLicense(code: string): Promise<ActivateResult> {
  return tauriInvoke<ActivateResult>("activate_license", { code });
}

export function getMachineId(): Promise<string> {
  return tauriInvoke<string>("get_machine_id");
}

/** 移动端扫码后直接保存激活码（电脑端已验证过，手机端不重复请求服务器）。 */
export function saveLicenseCode(code: string): Promise<void> {
  return tauriInvoke<void>("save_license_code", { code });
}

function describeVerifyFailure(reason?: string): string {
  if (reason && VERIFY_REASON_TEXT[reason]) return VERIFY_REASON_TEXT[reason];
  return "授权校验未通过，请重新输入激活码";
}

export function describeActivateError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? "");
  const lower = text.toLowerCase();
  if (lower.includes("timeout") || text.includes("超时")) {
    return "网络请求超时（10 秒），请检查网络后重试";
  }
  if (lower.includes("failed to fetch") || lower.includes("connect") || text.includes("无法连接")) {
    return "无法连接授权服务器，请检查网络后重试";
  }
  if (text.includes("应用数据目录") || text.includes("授权文件")) {
    return "授权信息无法写入本地，请检查数据目录权限或磁盘空间";
  }
  return activationFailureText(text);
}

function describeScanError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? "");
  if (/超时|timeout/i.test(text)) return "下载超时：请确认手机和电脑连的是同一个 Wi-Fi";
  if (/令牌/.test(text)) return text;
  return text.trim() || "扫码同步失败，请重试";
}

/**
 * 启动校验：通过则立即 resolve(true)；未激活则显示遮罩，激活成功后 resolve(true)。
 * 浏览器环境（无 Tauri 命令）直接放行，方便前端调试。
 *
 * 注意：任何异常 / 结构缺失都不再静默放行，一律视为未激活并显示遮罩。
 */
export async function ensureLicenseGate(): Promise<boolean> {
  if (!isTauriRuntime()) return true;

  const gateNode = document.getElementById("license-gate");
  const inputNode = document.getElementById("license-code") as HTMLInputElement | null;
  const submitNode = document.getElementById("license-submit") as HTMLButtonElement | null;
  const errorNode = document.getElementById("license-error");
  if (!gateNode || !inputNode || !submitNode) {
    // 遮罩元素缺失是严重的打包错误：宁可白屏报错，也不静默放行。
    console.error("[license-gate] 遮罩 HTML 元素缺失，拒绝放行");
    throw new Error("激活遮罩组件缺失，请重新安装应用");
  }

  const gate: HTMLElement = gateNode;
  const input: HTMLInputElement = inputNode;
  const submit: HTMLButtonElement = submitNode;
  const scan = document.getElementById("license-scan") as HTMLButtonElement | null;

  const setError = (message: string): void => {
    if (errorNode) errorNode.textContent = message;
  };

  const setSubmitting = (busy: boolean): void => {
    submit.disabled = busy;
    submit.textContent = busy ? "激活中…" : "激活";
  };

  const showGate = (message: string): void => {
    setError(message);
    gate.classList.remove("hidden");
    window.setTimeout(() => input.focus(), 30);
  };

  const hideGate = (): void => {
    gate.classList.add("hidden");
    setError("");
    setSubmitting(false);
  };

  let verdict: VerifyResult;
  try {
    verdict = await verifyLicense();
  } catch (error) {
    // IPC 异常 / Rust 命令不可用：不再放行，强制走遮罩流程。
    console.error("[license-gate] 授权校验失败，按未激活处理：", error);
    showGate("授权校验失败，请检查网络后重试");
    verdict = { ok: false, reason: "network_error" };
  }

  if (verdict.ok) return true;
  showGate(describeVerifyFailure(verdict.reason));

  return new Promise<boolean>((resolve) => {
    let submitting = false;

    const submitCode = async (): Promise<void> => {
      if (submitting) return;
      const code = input.value.trim();
      if (!code) {
        setError("请输入激活码");
        input.focus();
        return;
      }
      submitting = true;
      setSubmitting(true);
      setError("");
      try {
        const result = await activateLicense(code);
        if (result.ok) {
          hideGate();
          resolve(true);
          return;
        }
        setError(activationFailureText(result.error));
      } catch (error) {
        setError(describeActivateError(error));
      } finally {
        submitting = false;
        if (!gate.classList.contains("hidden")) setSubmitting(false);
      }
    };

    submit.addEventListener("click", () => {
      void submitCode();
    });

    // 扫码同步：一次拿到授权码 + 对话数据（电脑端「手机同步」二维码里带 license_code）
    const scanSync = async (): Promise<void> => {
      if (!scan || scan.disabled) return;
      scan.disabled = true;
      setError("正在打开扫码…");
      try {
        const result = await runScanSync();
        if (!result) {
          setError("已取消扫码");
          return;
        }
        hideGate();
        resolve(true);
      } catch (error) {
        setError(describeScanError(error));
      } finally {
        scan.disabled = false;
      }
    };
    scan?.addEventListener("click", () => {
      void scanSync();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void submitCode();
      }
    });
  });
}
