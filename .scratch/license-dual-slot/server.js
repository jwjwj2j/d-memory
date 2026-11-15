"use strict";

/**
 * 授权服务（Express + SQLite）
 *
 * 与旧版的差异：
 * 1. 一个激活码 = 1 个桌面端名额 + 1 个移动端名额（`license_devices` 表，主键 code+platform）。
 * 2. 每个名额激活时写入 expires_at = 激活时刻 + 10 年，之后 10 年内校验一律通过。
 * 3. 所有业务失败都返回 HTTP 200 + { ok:false }：客户端把非 2xx 当成「断网宽限」，
 *    返回 4xx 反而会让被吊销的用户继续使用。
 * 4. 启动时自动补建表/补列，migrate.sql 只是可选的显式迁移。
 *
 * 环境变量：
 *   PORT=3000           监听端口
 *   HOST=0.0.0.0        监听地址
 *   LICENSE_DB=...      SQLite 文件路径，默认 ./license.db
 *   LICENSE_TABLE=...   激活码主表名，默认自动探测（找不到则用 licenses）
 */

const path = require("node:path");
const express = require("express");

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const DB_PATH = process.env.LICENSE_DB || path.join(__dirname, "license.db");
const LICENSE_YEARS = 10;
const MAX_MACHINE_ID_LENGTH = 256;

/** 平台 → 名额槽位。未知/缺省一律按桌面端处理，保证 4.1.3 及更早版本不掉线。 */
const SLOT_BY_PLATFORM = {
  desktop: "desktop",
  windows: "desktop",
  macos: "desktop",
  linux: "desktop",
  android: "mobile",
  ios: "mobile",
  mobile: "mobile",
};

/* ------------------------------------------------------------------ */
/* SQLite 适配层：better-sqlite3 优先，其次 Node 22+ 内置 node:sqlite   */
/* ------------------------------------------------------------------ */

function wrapBetterSqlite(Database) {
  const raw = new Database(DB_PATH);
  raw.pragma("journal_mode = WAL");
  return {
    get: (sql, params = []) => raw.prepare(sql).get(...params),
    all: (sql, params = []) => raw.prepare(sql).all(...params),
    run: (sql, params = []) => raw.prepare(sql).run(...params),
    close: () => raw.close(),
  };
}

function wrapNodeSqlite(DatabaseSync) {
  const raw = new DatabaseSync(DB_PATH);
  return {
    get: (sql, params = []) => raw.prepare(sql).get(...params),
    all: (sql, params = []) => raw.prepare(sql).all(...params),
    run: (sql, params = []) => raw.prepare(sql).run(...params),
    close: () => raw.close(),
  };
}

function openDatabase() {
  try {
    return wrapBetterSqlite(require("better-sqlite3"));
  } catch (error) {
    try {
      // Node >= 22.5 内置，无需额外依赖。
      const { DatabaseSync } = require("node:sqlite");
      return wrapNodeSqlite(DatabaseSync);
    } catch (fallbackError) {
      throw new Error(
        `找不到可用的 SQLite 驱动。请在 /opt/license-server 执行 npm i better-sqlite3 后重试。原始错误：${error.message} / ${fallbackError.message}`,
      );
    }
  }
}

/* ------------------------------------------------------------------ */
/* 工具函数                                                            */
/* ------------------------------------------------------------------ */

function nowIso() {
  return new Date().toISOString();
}

function normalizeCode(value) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function normalizeMachineId(value) {
  return typeof value === "string" ? value.trim() : "";
}

function slotOf(platform) {
  const key = typeof platform === "string" ? platform.trim().toLowerCase() : "";
  return SLOT_BY_PLATFORM[key] || "desktop";
}

function slotLabel(slot) {
  return slot === "mobile" ? "移动端" : "桌面端";
}

/** 解析各种时间写法（ISO / "YYYY-MM-DD HH:MM:SS" / 毫秒时间戳）。 */
function parseTime(value) {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim();
  if (/^\d+$/.test(text)) {
    const number = Number(text);
    return new Date(text.length > 10 ? number : number * 1000);
  }
  const parsed = new Date(text.includes("T") ? text : `${text.replace(" ", "T")}Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function addYears(date, years) {
  const next = new Date(date.getTime());
  next.setFullYear(next.getFullYear() + years);
  return next;
}

/**
 * 只把「明确停用」判定为停用。
 * 旧库里 status=0 表示「未使用」，绝不能当成停用，否则所有新码都会激活失败。
 */
function isDisabled(row) {
  if (!row) return true;
  if (Object.prototype.hasOwnProperty.call(row, "disabled")) return Number(row.disabled) === 1;
  if (Object.prototype.hasOwnProperty.call(row, "status")) {
    const status = row.status;
    if (typeof status === "string") {
      const text = status.trim().toLowerCase();
      return ["-1", "disabled", "banned", "revoked", "inactive"].includes(text);
    }
    return Number(status) === -1;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* 存储层                                                              */
/* ------------------------------------------------------------------ */

function createStore(db) {
  let licenseTable = null;
  let licenseColumns = [];

  function resolveLicenseTable() {
    if (licenseTable) return licenseTable;
    if (process.env.LICENSE_TABLE) {
      licenseTable = process.env.LICENSE_TABLE;
    } else {
      const tables = db
        .all("SELECT name FROM sqlite_master WHERE type = 'table'")
        .map((row) => row.name)
        .filter((name) => !name.startsWith("sqlite_"));
      const preferred = ["licenses", "license", "license_codes", "codes"];
      licenseTable =
        preferred.find((name) => tables.includes(name)) ||
        tables.find((name) => columnNames(name).includes("code")) ||
        "licenses";
    }
    licenseColumns = columnNames(licenseTable);
    return licenseTable;
  }

  function columnNames(table) {
    try {
      return db.all(`PRAGMA table_info("${table}")`).map((row) => row.name);
    } catch {
      return [];
    }
  }

  function ensureSchema() {
    db.run(`CREATE TABLE IF NOT EXISTS license_devices (
      code TEXT NOT NULL,
      platform TEXT NOT NULL,
      machine_id TEXT NOT NULL,
      activated_at TEXT NOT NULL,
      last_verify_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      PRIMARY KEY (code, platform)
    )`);
    db.run("CREATE INDEX IF NOT EXISTS idx_license_devices_machine ON license_devices(machine_id)");

    const table = resolveLicenseTable();
    if (!licenseColumns.length) return;
    if (!licenseColumns.includes("expires_at")) {
      try {
        db.run(`ALTER TABLE "${table}" ADD COLUMN expires_at TEXT`);
        licenseColumns = columnNames(table);
      } catch (error) {
        console.warn(`[license-server] 补列 expires_at 失败（可忽略）：${error.message}`);
      }
    }
  }

  function findLicense(code) {
    const table = resolveLicenseTable();
    if (!licenseColumns.includes("code")) return null;
    return db.get(`SELECT * FROM "${table}" WHERE UPPER(code) = ?`, [code]) || null;
  }

  function findDevice(code, slot) {
    return (
      db.get("SELECT * FROM license_devices WHERE code = ? AND platform = ?", [code, slot]) || null
    );
  }

  function insertDevice({ code, slot, machineId, activatedAt, expiresAt }) {
    db.run(
      `INSERT INTO license_devices (code, platform, machine_id, activated_at, last_verify_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [code, slot, machineId, activatedAt, activatedAt, expiresAt],
    );
  }

  function touchDevice(code, slot) {
    db.run("UPDATE license_devices SET last_verify_at = ? WHERE code = ? AND platform = ?", [
      nowIso(),
      code,
      slot,
    ]);
  }

  /** 把老版本（单 machine_id）已激活的记录补进 license_devices，避免存量用户被踢下线。 */
  function backfillLegacySlot(code, slot, license) {
    if (slot !== "desktop") return null;
    const legacyMachine = normalizeMachineId(license?.machine_id);
    if (!legacyMachine) return null;
    const activatedAt =
      parseTime(license?.last_verify_at) || parseTime(license?.activated_at) || parseTime(license?.created_at) || new Date();
    const expiresAt =
      parseTime(license?.expires_at) && parseTime(license?.expires_at).getTime() > Date.now()
        ? parseTime(license?.expires_at)
        : addYears(activatedAt, LICENSE_YEARS);
    try {
      insertDevice({
        code,
        slot,
        machineId: legacyMachine,
        activatedAt: activatedAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
      });
      console.log(`[license-server] 已回填历史激活记录：${code} → desktop`);
    } catch (error) {
      console.warn(`[license-server] 回填历史激活失败：${error.message}`);
      return null;
    }
    return findDevice(code, slot);
  }

  /** 同步旧表的 machine_id / status / last_seen_at / expires_at，保证 3001 后台仍能读出「已激活」。 */
  function syncLegacyLicense(code, slot, machineId, expiresAt, license) {
    const table = resolveLicenseTable();
    const sets = [];
    const params = [];
    // 旧库用 machine_id IS NOT NULL 判断「已激活」，桌面名额必须写回去；
    // 移动端名额不写，避免把桌面机器码覆盖成手机 ID。
    if (slot === "desktop" && licenseColumns.includes("machine_id")) {
      sets.push("machine_id = ?");
      params.push(machineId);
    }
    // 旧库 status 是文本（'active' / 'banned'），写数字会让后台筛选失效。
    if (licenseColumns.includes("status")) sets.push("status = 'active'");
    if (licenseColumns.includes("activated_at") && !license?.activated_at) {
      sets.push("activated_at = ?");
      params.push(nowIso());
    }
    if (licenseColumns.includes("last_seen_at")) {
      sets.push("last_seen_at = ?");
      params.push(nowIso());
    }
    if (licenseColumns.includes("expires_at")) {
      sets.push("expires_at = ?");
      params.push(expiresAt);
    }
    if (!sets.length) return;
    params.push(code);
    db.run(`UPDATE "${table}" SET ${sets.join(", ")} WHERE UPPER(code) = ?`, params);
  }

  /** 只刷新旧表的最后活跃时间，供 3001 后台显示。 */
  function touchLegacy(code) {
    if (!licenseColumns.includes("last_seen_at")) return;
    const table = resolveLicenseTable();
    db.run(`UPDATE "${table}" SET last_seen_at = ? WHERE UPPER(code) = ?`, [nowIso(), code]);
  }

  ensureSchema();

  return {
    findLicense,
    findDevice,
    insertDevice,
    touchDevice,
    backfillLegacySlot,
    syncLegacyLicense,
    touchLegacy,
    platformCount(code) {
      const rows = db.all("SELECT platform FROM license_devices WHERE code = ?", [code]);
      return rows.map((row) => row.platform);
    },
  };
}

/* ------------------------------------------------------------------ */
/* 业务逻辑                                                            */
/* ------------------------------------------------------------------ */

function createLicenseService(store) {
  function activate({ code, machineId, platform }) {
    const license = store.findLicense(code);
    if (!license) return { ok: false, error: "激活码无效" };
    if (isDisabled(license)) return { ok: false, error: "激活码已停用，请联系管理员" };

    const slot = slotOf(platform);
    const label = slotLabel(slot);
    let device = store.findDevice(code, slot) || store.backfillLegacySlot(code, slot, license);

    if (device) {
      if (device.machine_id !== machineId) {
        return {
          ok: false,
          error: `该激活码的${label}名额已绑定其他设备，请先在管理后台解绑`,
          reason: "slot_taken",
          platform: slot,
        };
      }
      store.touchDevice(code, slot);
      return { ok: true, platform: slot, expiresAt: device.expires_at, message: `${label}已激活` };
    }

    const activatedAt = new Date();
    const expiresAt = addYears(activatedAt, LICENSE_YEARS);
    store.insertDevice({
      code,
      slot,
      machineId,
      activatedAt: activatedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
    store.syncLegacyLicense(code, slot, machineId, expiresAt.toISOString(), license);
    return {
      ok: true,
      platform: slot,
      expiresAt: expiresAt.toISOString(),
      message: `${label}激活成功`,
    };
  }

  function verify({ code, machineId, platform }) {
    const license = store.findLicense(code);
    if (!license) return { ok: false, reason: "invalid_code" };
    if (isDisabled(license)) return { ok: false, reason: "disabled" };

    const slot = slotOf(platform);
    const device = store.findDevice(code, slot) || store.backfillLegacySlot(code, slot, license);
    if (!device) return { ok: false, reason: "not_activated" };
    if (device.machine_id !== machineId) return { ok: false, reason: "device_mismatch" };

    const expiresAt = parseTime(device.expires_at);
    if (!expiresAt || expiresAt.getTime() <= Date.now()) {
      return { ok: false, reason: "expired" };
    }

    store.touchDevice(code, slot);
    store.touchLegacy(code);
    return { ok: true, platform: slot, expiresAt: expiresAt.toISOString() };
  }

  return { activate, verify };
}

/* ------------------------------------------------------------------ */
/* HTTP 层                                                             */
/* ------------------------------------------------------------------ */

function createApp(service) {
  const app = express();
  app.disable("x-powered-by");
  // 线上环境只装了 express / better-sqlite3，没有 cors 包，这里手写响应头避免新增依赖。
  app.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: "32kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, time: nowIso(), slots: 2, licenseYears: LICENSE_YEARS });
  });

  app.post("/api/activate", (req, res, next) => {
    try {
      const code = normalizeCode(req.body?.code);
      const machineId = normalizeMachineId(req.body?.machineId);
      if (!code || !machineId) {
        res.json({ ok: false, error: "缺少 code 或 machineId" });
        return;
      }
      if (machineId.length > MAX_MACHINE_ID_LENGTH) {
        res.json({ ok: false, error: "machineId 过长" });
        return;
      }
      res.json(service.activate({ code, machineId, platform: req.body?.platform }));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/verify", (req, res, next) => {
    try {
      const code = normalizeCode(req.body?.code);
      const machineId = normalizeMachineId(req.body?.machineId);
      if (!code || !machineId) {
        res.json({ ok: false, reason: "missing_params" });
        return;
      }
      res.json(service.verify({ code, machineId, platform: req.body?.platform }));
    } catch (error) {
      next(error);
    }
  });

  app.use((_req, res) => {
    res.status(404).json({ ok: false, error: "接口不存在" });
  });

  app.use((error, _req, res, _next) => {
    if (error instanceof SyntaxError && "body" in error) {
      res.json({ ok: false, error: "请求体不是合法 JSON" });
      return;
    }
    console.error("[license-server] request error:", error);
    // 返回 500 会让客户端进入「离线宽限」，这里只用于真正的服务端故障。
    res.status(500).json({ ok: false, error: "服务器内部错误" });
  });

  return app;
}

function startServer() {
  const db = openDatabase();
  const store = createStore(db);
  const service = createLicenseService(store);
  const app = createApp(service);
  const server = app.listen(PORT, HOST, () => {
    console.log(`[license-server] listening on http://${HOST}:${PORT}`);
    console.log(`[license-server] database: ${DB_PATH}（每码 1 桌面 + 1 移动，有效期 ${LICENSE_YEARS} 年）`);
  });

  let closing = false;
  function shutdown(signal) {
    if (closing) return;
    closing = true;
    console.log(`[license-server] ${signal}, shutting down...`);
    server.close(() => {
      try {
        db.close();
      } catch {
        // 关闭失败不影响退出。
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  return { app, server };
}

if (require.main === module) {
  try {
    startServer();
  } catch (error) {
    console.error("[license-server] failed to start:", error);
    process.exit(1);
  }
}

module.exports = { createApp, createLicenseService, createStore, openDatabase, startServer };
