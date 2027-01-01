//! 嵌入式 SQLite 存储层（WAL 模式 + Schema 版本控制 + FTS5 全文检索 + JSON 一次性无损迁移）。
//!
//! - 主库文件：`<数据目录>/memory.db`
//! - 旧文件 `<数据目录>/database.json` 在首次打开时自动幂等迁移到 SQLite，
//!   迁移完成后原文件保持不动，作为人工回退备份。
//! - 单条对话保存 (`save_conversation`) 与删除 (`delete_conversation`) 为 O(1) 行级事务，
//!   不再整库读写 JSON。

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

pub const MEMORY_DB_FILE: &str = "memory.db";
const LEGACY_DB_FILE: &str = "database.json";
const SCHEMA_VERSION: i32 = 1;

/// 串行化数据库写入、迁移、路径迁移和备份恢复，避免多线程并发写争抢锁。
pub static DB_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSummaryRow {
    pub id: String,
    pub title: String,
    pub platform: String,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub message_count: i64,
    pub starred: bool,
    pub pinned: bool,
    pub is_deleted: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FtsSearchHit {
    pub conversation_id: String,
    pub title: String,
    pub snippet: String,
    pub rank: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_index: Option<i64>,
    pub updated_at: i64,
}

pub struct MemoryDb {
    conn: Connection,
}

impl MemoryDb {
    /// 打开指定数据目录中的 `memory.db`，自动启用 WAL、建表并按需从 `database.json` 一次性迁移。
    pub fn open_in_dir(data_dir: &Path) -> Result<Self, String> {
        fs::create_dir_all(data_dir)
            .map_err(|e| format!("创建数据目录失败 {}：{e}", data_dir.display()))?;
        let db_path = data_dir.join(MEMORY_DB_FILE);
        let conn = Connection::open(&db_path)
            .map_err(|e| format!("打开 SQLite 数据库失败 {}：{e}", db_path.display()))?;

        let mut db = Self { conn };
        db.configure_pragmas()?;
        db.ensure_schema()?;
        db.migrate_from_legacy_json_if_needed(data_dir)?;
        Ok(db)
    }

    fn configure_pragmas(&self) -> Result<(), String> {
        self.conn
            .execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA synchronous = NORMAL;
                 PRAGMA foreign_keys = ON;
                 PRAGMA busy_timeout = 5000;
                 PRAGMA temp_store = MEMORY;",
            )
            .map_err(|e| format!("配置 SQLite PRAGMA 失败：{e}"))
    }

    fn ensure_schema(&mut self) -> Result<(), String> {
        let current_version: i32 = self
            .conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("读取 schema 版本失败：{e}"))?;

        if current_version >= SCHEMA_VERSION {
            return Ok(());
        }

        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启建表事务失败：{e}"))?;

        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS conversations (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL DEFAULT '',
                platform TEXT NOT NULL DEFAULT 'deepseek',
                source TEXT NOT NULL DEFAULT 'api',
                model TEXT,
                category TEXT,
                created_at INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL DEFAULT 0,
                message_count INTEGER NOT NULL DEFAULT 0,
                starred INTEGER NOT NULL DEFAULT 0,
                pinned INTEGER NOT NULL DEFAULT 0,
                is_deleted INTEGER NOT NULL DEFAULT 0,
                deleted_at INTEGER,
                parent_session_id TEXT,
                body_json TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_conversations_updated
                ON conversations(is_deleted, updated_at DESC);

            CREATE INDEX IF NOT EXISTS idx_conversations_deleted
                ON conversations(is_deleted, deleted_at DESC);

            CREATE TABLE IF NOT EXISTS messages (
                rowid INTEGER PRIMARY KEY AUTOINCREMENT,
                conversation_id TEXT NOT NULL,
                message_id TEXT NOT NULL,
                msg_index INTEGER NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                thinking TEXT,
                created_at INTEGER NOT NULL DEFAULT 0,
                starred INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_messages_conv_created
                ON messages(conversation_id, created_at);

            CREATE INDEX IF NOT EXISTS idx_messages_conv_index
                ON messages(conversation_id, msg_index);

            CREATE TABLE IF NOT EXISTS templates (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL DEFAULT 0,
                source_conversation_id TEXT,
                body_json TEXT NOT NULL
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
                conversation_id UNINDEXED,
                message_id UNINDEXED,
                msg_index UNINDEXED,
                title,
                content,
                tokenize = 'trigram'
            );

            PRAGMA user_version = 1;",
        )
        .map_err(|e| format!("初始化 SQLite 表结构失败：{e}"))?;

        tx.commit()
            .map_err(|e| format!("提交建表事务失败：{e}"))?;
        Ok(())
    }

    fn get_meta(&self, key: &str) -> Result<Option<String>, String> {
        self.conn
            .query_row(
                "SELECT value FROM schema_meta WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("读取 schema_meta 失败：{e}"))
    }

    fn is_empty(&self) -> Result<bool, String> {
        let conv_count: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM conversations", [], |row| row.get(0))
            .map_err(|e| format!("统计对话数失败：{e}"))?;
        let tpl_count: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM templates", [], |row| row.get(0))
            .map_err(|e| format!("统计模板数失败：{e}"))?;
        Ok(conv_count == 0 && tpl_count == 0)
    }

    /// 自动、幂等地将旧 `database.json`（或 `.bak` 回滚文件）一次性迁入 SQLite。
    /// 原 `database.json` 保持不动，绝不删除或改写。
    fn migrate_from_legacy_json_if_needed(&mut self, data_dir: &Path) -> Result<(), String> {
        if self.get_meta("migrated_from_json")?.is_some() {
            return Ok(());
        }
        if !self.is_empty()? {
            return Ok(());
        }

        let json_path = data_dir.join(LEGACY_DB_FILE);
        let bak_path = json_path.with_extension("bak");
        if !json_path.exists() && !bak_path.exists() {
            return Ok(());
        }

        let raw = read_valid_json_with_fallback(&json_path, &bak_path)?;
        let Some(parsed) = raw else {
            return Ok(());
        };

        let conversations = parsed
            .get("conversations")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let templates = parsed
            .get("templates")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启旧数据迁移事务失败：{e}"))?;

        for conv in &conversations {
            if conv.get("id").and_then(|v| v.as_str()).is_some() {
                upsert_conversation_in_tx(&tx, conv)?;
            }
        }
        for tpl in &templates {
            if tpl.get("id").and_then(|v| v.as_str()).is_some() {
                upsert_template_in_tx(&tx, tpl)?;
            }
        }

        tx.execute(
            "INSERT INTO schema_meta(key, value) VALUES ('migrated_from_json', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![now_secs.to_string()],
        )
        .map_err(|e| format!("记录迁移标记失败：{e}"))?;

        tx.commit()
            .map_err(|e| format!("提交旧数据迁移事务失败：{e}"))?;
        Ok(())
    }

    /// 导出与原 `database.json` 100% 兼容的完整 JSON 字符串；空库且未迁移过时返回 `Ok(None)`。
    pub fn load_database_json(&self) -> Result<Option<String>, String> {
        let mut conv_stmt = self
            .conn
            .prepare("SELECT body_json FROM conversations ORDER BY updated_at DESC")
            .map_err(|e| format!("查询对话列表失败：{e}"))?;
        let conv_rows = conv_stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| format!("读取对话列表失败：{e}"))?;
        let mut conversations: Vec<Value> = Vec::new();
        for row in conv_rows {
            let raw = row.map_err(|e| format!("解析对话行失败：{e}"))?;
            let value: Value =
                serde_json::from_str(&raw).map_err(|e| format!("反序列化对话 JSON 失败：{e}"))?;
            conversations.push(value);
        }

        let mut tpl_stmt = self
            .conn
            .prepare("SELECT body_json FROM templates ORDER BY created_at DESC")
            .map_err(|e| format!("查询模板列表失败：{e}"))?;
        let tpl_rows = tpl_stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| format!("读取模板列表失败：{e}"))?;
        let mut templates: Vec<Value> = Vec::new();
        for row in tpl_rows {
            let raw = row.map_err(|e| format!("解析模板行失败：{e}"))?;
            let value: Value =
                serde_json::from_str(&raw).map_err(|e| format!("反序列化模板 JSON 失败：{e}"))?;
            templates.push(value);
        }

        if conversations.is_empty()
            && templates.is_empty()
            && self.get_meta("migrated_from_json")?.is_none()
        {
            return Ok(None);
        }

        let payload = serde_json::json!({
            "version": 4,
            "conversations": conversations,
            "templates": templates,
        });
        serde_json::to_string(&payload)
            .map(Some)
            .map_err(|e| format!("序列化数据库 JSON 失败：{e}"))
    }

    /// O(1) 单条对话写入/更新（同时维护 messages 与 messages_fts）。
    pub fn upsert_conversation(&mut self, conversation: &Value) -> Result<(), String> {
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启对话保存事务失败：{e}"))?;
        upsert_conversation_in_tx(&tx, conversation)?;
        tx.commit()
            .map_err(|e| format!("提交对话保存事务失败：{e}"))
    }

    /// 事务化批量 upsert 对话列表（同时兼容全量数组与增量 delta 数组）。
    pub fn upsert_conversations(&mut self, conversations: &[Value]) -> Result<(), String> {
        if conversations.is_empty() {
            return Ok(());
        }
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启批量保存事务失败：{e}"))?;
        for conv in conversations {
            upsert_conversation_in_tx(&tx, conv)?;
        }
        tx.commit()
            .map_err(|e| format!("提交批量保存事务失败：{e}"))
    }

    /// O(1) 物理删除单条对话及其消息与 FTS5 索引。
    pub fn delete_conversation(&mut self, id: &str) -> Result<(), String> {
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启删除对话事务失败：{e}"))?;
        tx.execute("DELETE FROM messages_fts WHERE conversation_id = ?1", params![id])
            .map_err(|e| format!("清理 FTS 索引失败：{e}"))?;
        tx.execute("DELETE FROM messages WHERE conversation_id = ?1", params![id])
            .map_err(|e| format!("删除对话消息失败：{e}"))?;
        tx.execute("DELETE FROM conversations WHERE id = ?1", params![id])
            .map_err(|e| format!("删除对话失败：{e}"))?;
        tx.commit()
            .map_err(|e| format!("提交删除对话事务失败：{e}"))
    }

    /// 事务化替换全部模板（与前端 `save_templates` 语义完全一致）。
    pub fn replace_templates(&mut self, templates: &[Value]) -> Result<(), String> {
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("开启保存模板事务失败：{e}"))?;
        tx.execute("DELETE FROM templates", [])
            .map_err(|e| format!("清空旧模板失败：{e}"))?;
        for tpl in templates {
            upsert_template_in_tx(&tx, tpl)?;
        }
        tx.commit()
            .map_err(|e| format!("提交保存模板事务失败：{e}"))
    }

    /// 仅返回轻量元数据摘要（不读取 `body_json`），用于大库侧边栏/列表瞬时加载。
    pub fn list_conversation_summaries(
        &self,
        include_deleted: bool,
    ) -> Result<Vec<ConversationSummaryRow>, String> {
        let sql = if include_deleted {
            "SELECT id, title, platform, source, model, category, created_at, updated_at,
                    message_count, starred, pinned, is_deleted, deleted_at, parent_session_id
             FROM conversations
             ORDER BY updated_at DESC"
        } else {
            "SELECT id, title, platform, source, model, category, created_at, updated_at,
                    message_count, starred, pinned, is_deleted, deleted_at, parent_session_id
             FROM conversations
             WHERE is_deleted = 0
             ORDER BY updated_at DESC"
        };
        let mut stmt = self
            .conn
            .prepare(sql)
            .map_err(|e| format!("准备对话摘要查询失败：{e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(ConversationSummaryRow {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    platform: row.get(2)?,
                    source: row.get(3)?,
                    model: row.get(4)?,
                    category: row.get(5)?,
                    created_at: row.get(6)?,
                    updated_at: row.get(7)?,
                    message_count: row.get(8)?,
                    starred: row.get::<_, i64>(9)? != 0,
                    pinned: row.get::<_, i64>(10)? != 0,
                    is_deleted: row.get::<_, i64>(11)? != 0,
                    deleted_at: row.get(12)?,
                    parent_session_id: row.get(13)?,
                })
            })
            .map_err(|e| format!("执行对话摘要查询失败：{e}"))?;

        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("读取对话摘要行失败：{e}"))?);
        }
        Ok(out)
    }

    /// O(1) 按主键加载单条完整对话 JSON。
    pub fn get_conversation_by_id(&self, id: &str) -> Result<Option<Value>, String> {
        let raw: Option<String> = self
            .conn
            .query_row(
                "SELECT body_json FROM conversations WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("按 id 查询对话失败：{e}"))?;
        match raw {
            Some(text) => serde_json::from_str(&text)
                .map(Some)
                .map_err(|e| format!("反序列化对话 JSON 失败：{e}")),
            None => Ok(None),
        }
    }

    /// FTS5（trigram）全文检索，短词（< 3 字符）自动回退到大小写不敏感子串扫描。
    /// 返回按相关度排序、按对话去重后的结果列表（含高亮片段与精确消息索引）。
    pub fn search_conversations_fts(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<Vec<FtsSearchHit>, String> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let clamped_limit = limit.clamp(1, 200);
        let terms: Vec<&str> = trimmed.split_whitespace().filter(|t| !t.is_empty()).collect();
        if terms.is_empty() {
            return Ok(Vec::new());
        }

        let can_use_trigram = terms.iter().all(|term| term.chars().count() >= 3);
        if can_use_trigram {
            let hits = self.search_via_fts5(&terms, clamped_limit)?;
            if !hits.is_empty() {
                return Ok(hits);
            }
        }

        self.search_via_substring(&terms, clamped_limit)
    }

    fn search_via_fts5(
        &self,
        terms: &[&str],
        limit: usize,
    ) -> Result<Vec<FtsSearchHit>, String> {
        let match_expr = terms
            .iter()
            .map(|term| format!("\"{}\"", term.replace('"', "\"\"")))
            .collect::<Vec<_>>()
            .join(" ");

        let fetch_limit = (limit * 6).min(1000) as i64;
        let mut stmt = self
            .conn
            .prepare(
                "SELECT
                    f.conversation_id,
                    c.title,
                    CASE
                        WHEN length(f.content) > 0 THEN snippet(messages_fts, 4, '<mark>', '</mark>', '…', 24)
                        ELSE snippet(messages_fts, 3, '<mark>', '</mark>', '…', 16)
                    END AS snippet,
                    bm25(messages_fts, 0.0, 0.0, 0.0, 2.0, 1.0) AS score,
                    f.message_id,
                    f.msg_index,
                    c.updated_at
                 FROM messages_fts f
                 INNER JOIN conversations c ON c.id = f.conversation_id
                 WHERE messages_fts MATCH ?1 AND c.is_deleted = 0
                 ORDER BY score ASC, c.updated_at DESC
                 LIMIT ?2",
            )
            .map_err(|e| format!("准备 FTS5 查询失败：{e}"))?;

        let rows = stmt
            .query_map(params![match_expr, fetch_limit], |row| {
                let raw_score: f64 = row.get(3)?;
                let raw_msg_id: String = row.get(4)?;
                let raw_msg_idx: i64 = row.get(5)?;
                Ok(FtsSearchHit {
                    conversation_id: row.get(0)?,
                    title: row.get(1)?,
                    snippet: row.get(2)?,
                    // SQLite bm25 值越小（越负）越相关，转换为正值方便前端排序展示。
                    rank: -raw_score,
                    message_id: (!raw_msg_id.is_empty()).then_some(raw_msg_id),
                    message_index: (raw_msg_idx >= 0).then_some(raw_msg_idx),
                    updated_at: row.get(6)?,
                })
            })
            .map_err(|e| format!("执行 FTS5 查询失败：{e}"))?;

        let mut seen = HashSet::new();
        let mut results = Vec::new();
        for row in rows {
            let hit = row.map_err(|e| format!("读取 FTS5 行失败：{e}"))?;
            if seen.insert(hit.conversation_id.clone()) {
                results.push(hit);
                if results.len() >= limit {
                    break;
                }
            }
        }
        Ok(results)
    }

    fn search_via_substring(
        &self,
        terms: &[&str],
        limit: usize,
    ) -> Result<Vec<FtsSearchHit>, String> {
        let lower_terms: Vec<String> = terms.iter().map(|t| t.to_lowercase()).collect();
        let first_like = format!("%{}%", escape_like(&lower_terms[0]));

        // 候选筛选：先利用第一个词在 SQL 侧快速缩小范围，再在内存中校验全部词与打分。
        let mut stmt = self
            .conn
            .prepare(
                "SELECT
                    c.id,
                    c.title,
                    c.updated_at,
                    m.message_id,
                    m.msg_index,
                    m.content
                 FROM conversations c
                 LEFT JOIN messages m ON m.conversation_id = c.id
                 WHERE c.is_deleted = 0
                   AND (
                       lower(c.title) LIKE ?1 ESCAPE '\\'
                       OR lower(COALESCE(m.content, '')) LIKE ?1 ESCAPE '\\'
                   )
                 ORDER BY c.updated_at DESC",
            )
            .map_err(|e| format!("准备短词回退检索失败：{e}"))?;

        let rows = stmt
            .query_map(params![first_like], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<i64>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                ))
            })
            .map_err(|e| format!("执行短词回退检索失败：{e}"))?;

        let mut best_by_conv: std::collections::HashMap<String, FtsSearchHit> =
            std::collections::HashMap::new();

        for row in rows {
            let (conv_id, title, updated_at, msg_id, msg_idx, content_opt) =
                row.map_err(|e| format!("读取短词检索行失败：{e}"))?;
            let content = content_opt.as_deref().unwrap_or("");
            let title_lower = title.to_lowercase();
            let content_lower = content.to_lowercase();

            let mut title_hits = 0usize;
            let mut content_hits = 0usize;
            let mut all_matched = true;
            for term in &lower_terms {
                let in_title = title_lower.contains(term);
                let in_content = content_lower.contains(term);
                if !in_title && !in_content {
                    all_matched = false;
                    break;
                }
                if in_title {
                    title_hits += 1;
                }
                if in_content {
                    content_hits += 1;
                }
            }
            if !all_matched {
                continue;
            }

            let score = (title_hits as f64) * 3.0 + (content_hits as f64);
            let snippet = if content_hits > 0 && !content.is_empty() {
                build_excerpt(content, &lower_terms[0], 96)
            } else {
                build_excerpt(&title, &lower_terms[0], 96)
            };

            let candidate = FtsSearchHit {
                conversation_id: conv_id.clone(),
                title,
                snippet,
                rank: score,
                message_id: msg_id.filter(|s| !s.is_empty()),
                message_index: msg_idx.filter(|i| *i >= 0),
                updated_at,
            };

            match best_by_conv.get(&conv_id) {
                Some(existing) if existing.rank >= candidate.rank => {}
                _ => {
                    best_by_conv.insert(conv_id, candidate);
                }
            }
        }

        let mut results: Vec<FtsSearchHit> = best_by_conv.into_values().collect();
        results.sort_by(|a, b| {
            b.rank
                .partial_cmp(&a.rank)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b.updated_at.cmp(&a.updated_at))
        });
        results.truncate(limit);
        Ok(results)
    }

    /// 使用 SQLite `VACUUM INTO` 生成自包含、紧凑、一致性的快照文件。
    pub fn vacuum_into(&self, target_path: &Path) -> Result<PathBuf, String> {
        if let Some(parent) = target_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("创建快照目录失败 {}：{e}", parent.display()))?;
        }

        // `VACUUM INTO` 要求目标文件尚不存在，因此先写入临时文件，再原子替换目标。
        let tmp_name = format!(
            "{}.vacuum.tmp",
            target_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("memory.db")
        );
        let tmp_path = target_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join(tmp_name);
        if tmp_path.exists() {
            let _ = fs::remove_file(&tmp_path);
        }

        let tmp_str = tmp_path.to_string_lossy().to_string();
        self.conn
            .execute("VACUUM INTO ?1", params![tmp_str])
            .map_err(|e| format!("执行 SQLite VACUUM INTO 失败：{e}"))?;

        if target_path.exists() {
            fs::remove_file(target_path)
                .map_err(|e| format!("替换已有快照文件失败：{e}"))?;
        }
        fs::rename(&tmp_path, target_path)
            .map_err(|e| format!("保存快照文件失败：{e}"))?;
        Ok(target_path.to_path_buf())
    }

    /// 在路径迁移或打包前将 WAL 刷新回主库文件。
    pub fn checkpoint_truncate(&self) -> Result<(), String> {
        self.conn
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
            .map_err(|e| format!("WAL checkpoint 失败：{e}"))
    }
}

/// 校验一个 SQLite 文件的完整性（用于 `restore_backup` 阶段验收）。
pub fn verify_sqlite_integrity(path: &Path) -> Result<(), String> {
    let conn = Connection::open(path)
        .map_err(|e| format!("打开备份 SQLite 失败：{e}"))?;
    let check: String = conn
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .map_err(|e| format!("校验 SQLite 完整性失败：{e}"))?;
    if check.eq_ignore_ascii_case("ok") {
        Ok(())
    } else {
        Err(format!("SQLite 完整性校验未通过：{check}"))
    }
}

/// 删除目录中的 SQLite 主文件与 WAL/SHM 旁路文件。
pub fn remove_sqlite_files(dir: &Path) {
    for suffix in ["", "-wal", "-shm"] {
        let p = dir.join(format!("{MEMORY_DB_FILE}{suffix}"));
        if p.exists() {
            let _ = fs::remove_file(p);
        }
    }
}

/// 删除 WAL/SHM 旁路文件（覆盖恢复新 `memory.db` 时必须清理旧 WAL）。
pub fn remove_wal_sidecars(dir: &Path) {
    for suffix in ["-wal", "-shm"] {
        let p = dir.join(format!("{MEMORY_DB_FILE}{suffix}"));
        if p.exists() {
            let _ = fs::remove_file(p);
        }
    }
}

fn read_valid_json_with_fallback(
    primary_path: &Path,
    backup_path: &Path,
) -> Result<Option<Value>, String> {
    if let Ok(text) = fs::read_to_string(primary_path) {
        if let Ok(val) = serde_json::from_str::<Value>(&text) {
            if val.is_object() {
                return Ok(Some(val));
            }
        }
    }
    if let Ok(text) = fs::read_to_string(backup_path) {
        if let Ok(val) = serde_json::from_str::<Value>(&text) {
            if val.is_object() {
                return Ok(Some(val));
            }
        }
    }
    Ok(None)
}

fn json_i64(obj: &Value, key: &str, default: i64) -> i64 {
    obj.get(key)
        .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)))
        .unwrap_or(default)
}

fn json_opt_i64(obj: &Value, key: &str) -> Option<i64> {
    obj.get(key)
        .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)))
}

fn json_bool_i64(obj: &Value, key: &str) -> i64 {
    if obj.get(key).and_then(|v| v.as_bool()).unwrap_or(false) {
        1
    } else {
        0
    }
}

fn upsert_conversation_in_tx(tx: &rusqlite::Transaction<'_>, conv: &Value) -> Result<(), String> {
    let id = conv
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "对话缺少 id".to_string())?;

    let title = conv.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let platform = conv
        .get("platform")
        .and_then(|v| v.as_str())
        .unwrap_or("deepseek");
    let source = conv.get("source").and_then(|v| v.as_str()).unwrap_or("api");
    let model = conv.get("model").and_then(|v| v.as_str());
    let category = conv.get("category").and_then(|v| v.as_str());
    let created_at = json_i64(conv, "createdAt", 0);
    let updated_at = json_i64(conv, "updatedAt", created_at);
    let starred = json_bool_i64(conv, "starred");
    let pinned = json_bool_i64(conv, "pinned");
    let is_deleted = json_bool_i64(conv, "isDeleted");
    let deleted_at = json_opt_i64(conv, "deletedAt");
    let parent_session_id = conv.get("parentSessionId").and_then(|v| v.as_str());

    let messages = conv
        .get("messages")
        .and_then(|v| v.as_array())
        .map(|arr| arr.as_slice())
        .unwrap_or(&[]);
    let message_count = messages.len() as i64;
    let body_json = serde_json::to_string(conv)
        .map_err(|e| format!("序列化对话 {id} 失败：{e}"))?;

    tx.execute(
        "INSERT INTO conversations (
            id, title, platform, source, model, category,
            created_at, updated_at, message_count, starred, pinned,
            is_deleted, deleted_at, parent_session_id, body_json
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            platform = excluded.platform,
            source = excluded.source,
            model = excluded.model,
            category = excluded.category,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at,
            message_count = excluded.message_count,
            starred = excluded.starred,
            pinned = excluded.pinned,
            is_deleted = excluded.is_deleted,
            deleted_at = excluded.deleted_at,
            parent_session_id = excluded.parent_session_id,
            body_json = excluded.body_json",
        params![
            id,
            title,
            platform,
            source,
            model,
            category,
            created_at,
            updated_at,
            message_count,
            starred,
            pinned,
            is_deleted,
            deleted_at,
            parent_session_id,
            body_json,
        ],
    )
    .map_err(|e| format!("写入对话 {id} 失败：{e}"))?;

    tx.execute(
        "DELETE FROM messages WHERE conversation_id = ?1",
        params![id],
    )
    .map_err(|e| format!("清理旧消息失败：{e}"))?;
    tx.execute(
        "DELETE FROM messages_fts WHERE conversation_id = ?1",
        params![id],
    )
    .map_err(|e| format!("清理旧 FTS 索引失败：{e}"))?;

    if messages.is_empty() {
        tx.execute(
            "INSERT INTO messages_fts (conversation_id, message_id, msg_index, title, content)
             VALUES (?1, '', -1, ?2, '')",
            params![id, title],
        )
        .map_err(|e| format!("写入标题 FTS 索引失败：{e}"))?;
    } else {
        let mut msg_stmt = tx
            .prepare_cached(
                "INSERT INTO messages (
                    conversation_id, message_id, msg_index, role, content, thinking, created_at, starred
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )
            .map_err(|e| format!("准备写入消息语句失败：{e}"))?;
        let mut fts_stmt = tx
            .prepare_cached(
                "INSERT INTO messages_fts (conversation_id, message_id, msg_index, title, content)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(|e| format!("准备写入 FTS 语句失败：{e}"))?;

        for (index, msg) in messages.iter().enumerate() {
            let msg_id = msg
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let role = msg
                .get("role")
                .and_then(|v| v.as_str())
                .unwrap_or("user");
            let content = msg
                .get("content")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let thinking = msg.get("thinking").and_then(|v| v.as_str());
            let msg_created = json_i64(msg, "createdAt", created_at);
            let msg_starred = json_bool_i64(msg, "starred");

            msg_stmt
                .execute(params![
                    id,
                    msg_id,
                    index as i64,
                    role,
                    content,
                    thinking,
                    msg_created,
                    msg_starred,
                ])
                .map_err(|e| format!("写入消息失败：{e}"))?;

            let indexed_content = if !content.is_empty() {
                content
            } else {
                thinking.unwrap_or("")
            };
            fts_stmt
                .execute(params![id, msg_id, index as i64, title, indexed_content])
                .map_err(|e| format!("写入 FTS 索引失败：{e}"))?;
        }
    }

    Ok(())
}

fn upsert_template_in_tx(tx: &rusqlite::Transaction<'_>, tpl: &Value) -> Result<(), String> {
    let id = tpl
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "模板缺少 id".to_string())?;
    let title = tpl.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let content = tpl.get("content").and_then(|v| v.as_str()).unwrap_or("");
    let created_at = json_i64(tpl, "createdAt", 0);
    let source_conversation_id = tpl.get("sourceConversationId").and_then(|v| v.as_str());
    let body_json = serde_json::to_string(tpl)
        .map_err(|e| format!("序列化模板 {id} 失败：{e}"))?;

    tx.execute(
        "INSERT INTO templates (id, title, content, created_at, source_conversation_id, body_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            content = excluded.content,
            created_at = excluded.created_at,
            source_conversation_id = excluded.source_conversation_id,
            body_json = excluded.body_json",
        params![
            id,
            title,
            content,
            created_at,
            source_conversation_id,
            body_json
        ],
    )
    .map_err(|e| format!("写入模板 {id} 失败：{e}"))?;
    Ok(())
}

fn escape_like(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\\' | '%' | '_' => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out
}

/// 按字符码点安全截取以首个命中词为中心的摘要（不会把 UTF-8 多字节字符截断）。
fn build_excerpt(text: &str, needle_lower: &str, max_chars: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= max_chars {
        return text.trim().to_string();
    }
    let lower_chars: Vec<char> = text.to_lowercase().chars().collect();
    let needle_chars: Vec<char> = needle_lower.chars().collect();
    let match_pos = if !needle_chars.is_empty() && lower_chars.len() >= needle_chars.len() {
        lower_chars
            .windows(needle_chars.len())
            .position(|w| w == needle_chars.as_slice())
            .unwrap_or(0)
    } else {
        0
    };
    let half = max_chars / 2;
    let start = match_pos.saturating_sub(half);
    let end = (start + max_chars).min(chars.len());
    let start = end.saturating_sub(max_chars);

    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    let slice: String = chars[start..end].iter().collect();
    out.push_str(slice.trim());
    if end < chars.len() {
        out.push('…');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

    fn temp_dir(prefix: &str) -> PathBuf {
        let id = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "dmemory-db-test-{prefix}-{}-{id}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample_conversation(id: &str, title: &str, body: &str, updated_at: i64) -> Value {
        serde_json::json!({
            "id": id,
            "title": title,
            "platform": "deepseek",
            "source": "api",
            "model": "deepseek-flash",
            "createdAt": updated_at - 1000,
            "updatedAt": updated_at,
            "pinned": false,
            "starred": false,
            "messages": [
                {
                    "id": format!("{id}-m0"),
                    "role": "user",
                    "content": format!("关于 {title} 的问题"),
                    "createdAt": updated_at - 500
                },
                {
                    "id": format!("{id}-m1"),
                    "role": "assistant",
                    "content": body,
                    "createdAt": updated_at
                }
            ]
        })
    }

    #[test]
    fn migrates_legacy_database_json_idempotently_and_preserves_file() {
        let dir = temp_dir("migrate");
        let legacy_path = dir.join(LEGACY_DB_FILE);
        let legacy_json = serde_json::json!({
            "version": 4,
            "conversations": [
                sample_conversation("c1", "量子计算入门", "量子比特与叠加态原理详解", 2000),
                sample_conversation("c2", "Rust WAL 存储", "Embedded SQLite WAL mode benchmark", 3000)
            ],
            "templates": [
                {
                    "id": "t1",
                    "title": "代码审查",
                    "content": "请检查边界条件与并发安全",
                    "createdAt": 1500
                }
            ]
        });
        let raw_before = serde_json::to_string_pretty(&legacy_json).unwrap();
        fs::write(&legacy_path, &raw_before).unwrap();

        // 首次打开：自动迁移
        let db = MemoryDb::open_in_dir(&dir).unwrap();
        let summaries = db.list_conversation_summaries(false).unwrap();
        assert_eq!(summaries.len(), 2);
        assert_eq!(summaries[0].id, "c2");
        assert_eq!(summaries[1].id, "c1");
        assert_eq!(summaries[0].message_count, 2);

        let loaded_raw = db.load_database_json().unwrap().unwrap();
        let loaded: Value = serde_json::from_str(&loaded_raw).unwrap();
        assert_eq!(loaded["version"], 4);
        assert_eq!(loaded["conversations"].as_array().unwrap().len(), 2);
        assert_eq!(loaded["templates"].as_array().unwrap().len(), 1);
        drop(db);

        // 原 database.json 完整保留未改动
        assert_eq!(fs::read_to_string(&legacy_path).unwrap(), raw_before);

        // 二次打开：幂等，不重复写入
        let db2 = MemoryDb::open_in_dir(&dir).unwrap();
        assert_eq!(db2.list_conversation_summaries(false).unwrap().len(), 2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn single_row_upsert_and_delete_work_in_o1() {
        let dir = temp_dir("upsert-delete");
        let mut db = MemoryDb::open_in_dir(&dir).unwrap();

        // 空库返回 None
        assert!(db.load_database_json().unwrap().is_none());

        let c1 = sample_conversation("c1", "初始标题", "第一版正文", 1000);
        let c2 = sample_conversation("c2", "另一篇对话", "另一篇内容", 2000);
        db.upsert_conversation(&c1).unwrap();
        db.upsert_conversation(&c2).unwrap();

        // 更新 c1，c2 不受影响
        let mut c1_updated = sample_conversation("c1", "更新后标题", "第二版正文包含额外字段", 5000);
        c1_updated["pinned"] = Value::Bool(true);
        c1_updated["systemPrompt"] = Value::String("你是严谨的架构师".into());
        db.upsert_conversation(&c1_updated).unwrap();

        let fetched = db.get_conversation_by_id("c1").unwrap().unwrap();
        assert_eq!(fetched["title"], "更新后标题");
        assert_eq!(fetched["pinned"], true);
        assert_eq!(fetched["systemPrompt"], "你是严谨的架构师");

        let summaries = db.list_conversation_summaries(false).unwrap();
        assert_eq!(summaries.len(), 2);
        assert_eq!(summaries[0].id, "c1");
        assert!(summaries[0].pinned);

        // 软删除过滤
        let mut c2_deleted = c2.clone();
        c2_deleted["isDeleted"] = Value::Bool(true);
        c2_deleted["deletedAt"] = Value::from(6000);
        db.upsert_conversation(&c2_deleted).unwrap();
        assert_eq!(db.list_conversation_summaries(false).unwrap().len(), 1);
        assert_eq!(db.list_conversation_summaries(true).unwrap().len(), 2);

        // 物理删除 c1
        db.delete_conversation("c1").unwrap();
        assert!(db.get_conversation_by_id("c1").unwrap().is_none());
        assert_eq!(db.list_conversation_summaries(true).unwrap().len(), 1);

        // 模板替换
        db.replace_templates(&[serde_json::json!({
            "id": "tpl-1",
            "title": "翻译助手",
            "content": "请译成中文",
            "createdAt": 100
        })])
        .unwrap();
        let loaded: Value = serde_json::from_str(&db.load_database_json().unwrap().unwrap()).unwrap();
        assert_eq!(loaded["templates"].as_array().unwrap().len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn fts5_search_supports_cjk_english_short_terms_and_excludes_deleted() {
        let dir = temp_dir("fts5");
        let mut db = MemoryDb::open_in_dir(&dir).unwrap();

        db.upsert_conversations(&[
            sample_conversation(
                "c-rust",
                "Rust 异步架构",
                "使用 tokio 与 axum 构建高性能局域网增量同步服务",
                4000,
            ),
            sample_conversation(
                "c-sqlite",
                "SQLite 全文索引",
                "Trigram tokenizer supports Chinese substring queries seamlessly",
                3000,
            ),
            {
                let mut deleted = sample_conversation(
                    "c-del",
                    "已删除的 tokio 笔记",
                    "这条记录已被软删除，不应出现在搜索结果中",
                    9000,
                );
                deleted["isDeleted"] = Value::Bool(true);
                deleted
            },
        ])
        .unwrap();

        // 英文 >= 3 字符：走 FTS5 trigram
        let hits = db.search_conversations_fts("tokio", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].conversation_id, "c-rust");
        assert_eq!(hits[0].message_index, Some(1));
        assert!(hits[0].snippet.contains("tokio"));

        // 中文 >= 3 字符：走 FTS5 trigram
        let cjk_hits = db.search_conversations_fts("增量同步", 10).unwrap();
        assert_eq!(cjk_hits.len(), 1);
        assert_eq!(cjk_hits[0].conversation_id, "c-rust");

        // 中文 2 字符短词：自动走安全子串回退
        let short_hits = db.search_conversations_fts("索引", 10).unwrap();
        assert_eq!(short_hits.len(), 1);
        assert_eq!(short_hits[0].conversation_id, "c-sqlite");

        // 特殊 FTS 字符不会引发 SQL 语法错误
        let special = db.search_conversations_fts("foo-bar:baz*()", 10).unwrap();
        assert!(special.is_empty());

        // VACUUM INTO 快照测试（包含覆盖已存在目标）
        let snap = dir.join("snapshots").join("memory-snap.db");
        let saved = db.vacuum_into(&snap).unwrap();
        assert!(saved.is_file());
        verify_sqlite_integrity(&saved).unwrap();
        let saved_again = db.vacuum_into(&snap).unwrap();
        assert_eq!(saved_again, snap);
        verify_sqlite_integrity(&saved_again).unwrap();

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn wal_mode_schema_version_and_delta_batch_upsert_work() {
        let dir = temp_dir("wal-delta");
        let mut db = MemoryDb::open_in_dir(&dir).unwrap();

        let mode: String = db
            .conn
            .query_row("PRAGMA journal_mode", [], |row| row.get(0))
            .unwrap();
        assert_eq!(mode.to_lowercase(), "wal");

        let version: i32 = db
            .conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);

        // 先写入 c1，再增量批量 upsert [c2]，c1 必须完好保留
        db.upsert_conversation(&sample_conversation("c1", "保留对话", "原始内容", 1000))
            .unwrap();
        db.upsert_conversations(&[sample_conversation("c2", "增量新增", "增量内容", 2000)])
            .unwrap();

        let summaries = db.list_conversation_summaries(false).unwrap();
        assert_eq!(summaries.len(), 2);
        assert_eq!(summaries[0].id, "c2");
        assert_eq!(summaries[1].id, "c1");

        let _ = fs::remove_dir_all(&dir);
    }
}
