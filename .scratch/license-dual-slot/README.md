# 授权服务改造：一码两端 + 永久授权

产出三份东西：

| 文件 | 用途 |
| --- | --- |
| `server.js` | 直接替换 `/opt/license-server/server.js` |
| `migrate.sql` | 旧库迁移（可选，服务端启动时会自动补表/补列） |
| `README.md` | 部署步骤与 curl 验证 |

## 0. 落地前先确认两件事

```bash
cd /opt/license-server
# ① 旧 server.js 里有没有顺带起 3001 管理后台？有条目就不能整体覆盖，先告诉我
grep -n "3001" server.js

# ② 用的是什么 SQLite 驱动？决定第 2 步要不要装依赖
node -e "console.log(require.resolve('better-sqlite3'))" 2>/dev/null || echo "no better-sqlite3"
node -v
grep -n "sqlite" package.json
```

- 若 ① 有输出：**先别覆盖**，把 3001 那段代码发我，我合并后再给你。
- 若 ② 没有 better-sqlite3 且 Node < 22.5：执行 `npm i better-sqlite3`。

### 2026-11-15 线上实际环境（已核对）

| 项 | 实际值 |
| --- | --- |
| Node | v20.20.2（无 `node:sqlite`，走 better-sqlite3） |
| 驱动 | `better-sqlite3@11.x` 已安装 |
| 依赖 | `express@5` / `express-basic-auth` / `ejs` / `better-sqlite3`，**没有 cors**（server.js 已改成手写响应头，不需要装） |
| 3001 后台 | 独立进程 `license-admin`（admin.js），`server.js` 内无 3001 代码，可安全覆盖 |
| 旧表结构 | `licenses(id, code, machine_id, status TEXT 'active'/'banned', activated_at, last_seen_at, note)` |
| 历史已激活 | 1 条，已自动回填为 desktop 名额 |

## 1. 备份

```bash
cd /opt/license-server
cp license.db license.db.bak.$(date +%F-%H%M)
cp server.js server.js.bak.$(date +%F-%H%M)
```

## 2. 写入新代码

```bash
cd /opt/license-server
# 在本地把 server.js 粘贴进去（vim / nano 均可），然后：
node -c server.js 2>/dev/null || node --check server.js
```

## 3. 迁移（可选但建议）

```bash
cd /opt/license-server
sqlite3 license.db < migrate.sql
sqlite3 license.db "SELECT code, platform, machine_id, expires_at FROM license_devices LIMIT 10;"
```

> 最后那条 `SELECT ... HAVING slots > 2` 必须返回空；有输出说明同一槽位被写了多次，停下来找我。

## 4. 重启

```bash
pm2 restart license-server --update-env
pm2 logs license-server --lines 30 --nostream
curl -s http://127.0.0.1:3000/api/health
```

健康检查应返回：

```json
{"ok":true,"time":"...","slots":2,"license":"permanent","licenseYears":"permanent"}
```

---

## 5. curl 验证清单

把 `DS-XXXX-XXXX-XXXX` 换成一个**未使用过**的码。所有业务失败都返回 **HTTP 200 + `ok:false`**，这是故意的：客户端把非 2xx 当作断网宽限，会导致吊销失效。

**`platform` 字段取值必须严格是 `desktop` 或 `mobile`**：客户端桌面端传 `desktop`、Android 端传 `mobile`，数据库 `license_devices.platform` 存的也是这两个值。服务端额外接受 `android` / `ios` 并归一化成 `mobile`，只是为了兼容手工调用的 curl，不会写进库。

### 5.1 桌面端首次激活

```bash
curl -s -X POST http://114.215.205.205:3000/api/activate \
  -H 'Content-Type: application/json' \
  -d '{"code":"DS-XXXX-XXXX-XXXX","machineId":"pc-A","platform":"desktop"}'
# 期望 {"ok":true,"platform":"desktop","expiresAt":"9999-12-31T23:59:59.000Z","message":"桌面端激活成功"}
```

### 5.2 同一个码激活移动端（这是本次核心）

```bash
curl -s -X POST http://114.215.205.205:3000/api/activate \
  -H 'Content-Type: application/json' \
  -d '{"code":"DS-XXXX-XXXX-XXXX","machineId":"phone-A","platform":"mobile"}'
# 期望 {"ok":true,"platform":"mobile","expiresAt":"9999-12-31T23:59:59.000Z","message":"移动端激活成功"}
```

### 5.3 拒绝：桌面端换第二台电脑

```bash
curl -s -X POST http://114.215.205.205:3000/api/activate \
  -H 'Content-Type: application/json' \
  -d '{"code":"DS-XXXX-XXXX-XXXX","machineId":"pc-B","platform":"desktop"}'
# 期望 {"ok":false,"error":"该激活码的桌面端名额已绑定其他设备，请先在管理后台解绑","reason":"slot_taken","platform":"desktop"}
```

### 5.4 拒绝：移动端换第二台手机

```bash
curl -s -X POST http://114.215.205.205:3000/api/activate \
  -H 'Content-Type: application/json' \
  -d '{"code":"DS-XXXX-XXXX-XXXX","machineId":"phone-B","platform":"mobile"}'
# 期望 ok:false，reason 同为 slot_taken，platform 为 mobile
```

### 5.5 两端重复激活都幂等

```bash
curl -s -X POST http://114.215.205.205:3000/api/activate \
  -H 'Content-Type: application/json' \
  -d '{"code":"DS-XXXX-XXXX-XXXX","machineId":"pc-A","platform":"desktop"}'
# 期望 ok:true（不会报错，也不会占用额外名额）
```

### 5.6 校验：两台设备各自通过

```bash
curl -s -X POST http://114.215.205.205:3000/api/verify \
  -H 'Content-Type: application/json' \
  -d '{"code":"DS-XXXX-XXXX-XXXX","machineId":"pc-A","platform":"desktop"}'
curl -s -X POST http://114.215.205.205:3000/api/verify \
  -H 'Content-Type: application/json' \
  -d '{"code":"DS-XXXX-XXXX-XXXX","machineId":"phone-A","platform":"mobile"}'
# 期望都是 {"ok":true,"platform":"...","expiresAt":"2036-..."}
```

### 5.7 校验：跨槽位伪造

```bash
curl -s -X POST http://114.215.205.205:3000/api/verify \
  -H 'Content-Type: application/json' \
  -d '{"code":"DS-XXXX-XXXX-XXXX","machineId":"phone-A","platform":"desktop"}'
# 期望 {"ok":false,"reason":"device_mismatch"}
```

### 5.8 老客户端兼容（不带 platform）

```bash
curl -s -X POST http://114.215.205.205:3000/api/verify \
  -H 'Content-Type: application/json' \
  -d '{"code":"DS-XXXX-XXXX-XXXX","machineId":"pc-A"}'
# 期望 {"ok":true,...}（缺省按 desktop，4.1.3 及更早版本不会掉线）
```

### 5.9 历史用户回填（存量已激活的码）

```bash
sqlite3 /opt/license-server/license.db \
  "SELECT COUNT(*) FROM license_devices WHERE platform='desktop';"
curl -s -X POST http://114.215.205.205:3000/api/verify \
  -H 'Content-Type: application/json' \
  -d '{"code":"老码","machineId":"老机器码"}'
# 期望 ok:true；此时数据库里会自动出现一条 desktop 记录（永久有效）
```

---

## 6. 回滚

```bash
cd /opt/license-server
cp server.js.bak.<时间戳> server.js
cp license.db.bak.<时间戳> license.db
pm2 restart license-server
```

`license_devices` 表留着不影响旧代码运行，旧代码不读它。
