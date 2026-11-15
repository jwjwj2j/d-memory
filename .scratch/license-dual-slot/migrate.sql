-- ============================================================
-- 一码两用（1 桌面 + 1 移动）+ 10 年有效期
-- 目标库：/opt/license-server/license.db
-- 执行前务必先备份：cp license.db license.db.bak.$(date +%F)
-- 执行前先看清现有结构：sqlite3 license.db ".schema"
-- ============================================================

-- 1) 新表：每个激活码在每个平台各存一条绑定记录
CREATE TABLE IF NOT EXISTS license_devices (
  code          TEXT NOT NULL,   -- 激活码（大写）
  platform      TEXT NOT NULL,   -- 'desktop' | 'mobile'
  machine_id    TEXT NOT NULL,   -- 绑定的机器码 / 设备 ID
  activated_at  TEXT NOT NULL,   -- 首次绑定时间（ISO 8601）
  last_verify_at TEXT NOT NULL,  -- 最后一次校验时间
  expires_at    TEXT NOT NULL,   -- 到期时间 = 激活时间 + 10 年
  PRIMARY KEY (code, platform)
);

CREATE INDEX IF NOT EXISTS idx_license_devices_machine ON license_devices(machine_id);

-- 2) 旧表补列（如果提示 duplicate column name 说明已经加过，直接忽略）
--    这一步只是为了让 3001 管理后台能显示到期时间，服务端不加也能跑。
ALTER TABLE licenses ADD COLUMN expires_at TEXT;

-- 3) 【可选】把历史上已激活的设备回填成 desktop 名额。
--    server.js 运行时会自动回填，所以这一步不做也不会让老用户掉线。
--    线上库的实际列是 activated_at / last_seen_at（没有 created_at / last_verify_at）。
INSERT OR IGNORE INTO license_devices
  (code, platform, machine_id, activated_at, last_verify_at, expires_at)
SELECT
  code,
  'desktop',
  machine_id,
  COALESCE(activated_at, last_seen_at, datetime('now')),
  COALESCE(last_seen_at, activated_at, datetime('now')),
  datetime(COALESCE(activated_at, last_seen_at, datetime('now')), '+10 years')
FROM licenses
WHERE machine_id IS NOT NULL AND TRIM(machine_id) <> '';

-- 4) 自检：每个码最多两条绑定记录
SELECT code, COUNT(*) AS slots FROM license_devices GROUP BY code HAVING slots > 2;
