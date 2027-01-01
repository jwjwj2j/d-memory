import React, { useState } from "react";
import { Icon } from "../components/Icon";
import { useAppStore } from "../store/useAppStore";

export function LicenseGate(): React.ReactElement | null {
  const open = useAppStore((s) => s.licenseGateOpen);
  const error = useAppStore((s) => s.licenseGateError);
  const submitting = useAppStore((s) => s.licenseSubmitting);
  const submitLicenseCode = useAppStore((s) => s.submitLicenseCode);
  const scanSyncForLicense = useAppStore((s) => s.scanSyncForLicense);
  const [code, setCode] = useState("");

  if (!open) return null;

  const handleSubmit = (event?: React.FormEvent) => {
    event?.preventDefault();
    if (submitting) return;
    void submitLicenseCode(code);
  };

  return (
    <div
      id="license-gate"
      className="license-gate"
      role="dialog"
      aria-modal="true"
      aria-labelledby="license-title"
    >
      <form className="license-card" onSubmit={handleSubmit}>
        <div className="license-logo" aria-hidden="true">
          <Icon name="brand-nodes" size={28} strokeWidth={1.6} />
        </div>
        <h1 id="license-title" className="license-title">
          AI 记忆中枢
        </h1>
        <p className="license-subtitle">输入激活码开始使用</p>
        <input
          id="license-code"
          className="license-input"
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder="DS-XXXX-XXXX"
          aria-label="激活码"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoFocus
        />
        <button
          id="license-submit"
          className="license-submit"
          type="submit"
          disabled={submitting}
        >
          {submitting ? "激活中…" : "激活"}
        </button>
        <div className="license-divider">或</div>
        <button
          id="license-scan"
          className="license-scan"
          type="button"
          disabled={submitting}
          onClick={() => void scanSyncForLicense()}
        >
          扫码同步电脑端数据与授权
        </button>
        {error && (
          <p id="license-error" className="license-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}
