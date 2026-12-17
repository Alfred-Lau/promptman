/**
 * SQLite Schema 定义
 * 包含所有实体的建表 SQL 和索引
 */

export const SCHEMA_SQL = `
-- ==================== 向量 embeddings 表（所有实体共用）====================
CREATE TABLE IF NOT EXISTS embeddings (
  id         TEXT NOT NULL,
  collection TEXT NOT NULL,
  vec        BLOB NOT NULL,
  PRIMARY KEY (id, collection)
);
CREATE INDEX IF NOT EXISTS idx_embeddings_collection ON embeddings(collection);

-- ==================== prompts 表 ====================
CREATE TABLE IF NOT EXISTS prompts (
  id                 TEXT PRIMARY KEY,
  prompt_id          TEXT NOT NULL,
  title              TEXT NOT NULL,
  content            TEXT NOT NULL,
  description        TEXT NOT NULL DEFAULT '',
  category           TEXT NOT NULL DEFAULT '',
  tags               TEXT NOT NULL DEFAULT '[]',
  change_notes       TEXT NOT NULL DEFAULT '',
  version            INTEGER NOT NULL DEFAULT 1,
  is_current_version INTEGER NOT NULL DEFAULT 1,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  cloud_id           TEXT,
  is_starred          INTEGER NOT NULL DEFAULT 0,
  uses                INTEGER NOT NULL DEFAULT 0,
  last_used_at        TEXT,
  accent              TEXT NOT NULL DEFAULT '#f59e0b',
  is_public           INTEGER NOT NULL DEFAULT 0,
  -- 结构化指导字段（prompt-as-code 模板规范：何时用/怎么用/避坑），JSON string[]
  use_when            TEXT NOT NULL DEFAULT '[]',
  guidance            TEXT NOT NULL DEFAULT '[]',
  pitfalls            TEXT NOT NULL DEFAULT '[]',
  -- 代表性模型输出案例（与模型对比测试联动），JSON PromptExampleOutput[]
  example_outputs     TEXT NOT NULL DEFAULT '[]',
  -- 变量模板元数据（{{var}} 自动提取 + 手动 label/default），JSON PromptVariable[]
  -- 变量值不落库（语义搜索/版本快照不含变量值），此处只存变量定义
  variables           TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_prompts_prompt_id     ON prompts(prompt_id);
CREATE INDEX IF NOT EXISTS idx_prompts_current       ON prompts(prompt_id, is_current_version);

-- ==================== agent_skills 表 ====================
CREATE TABLE IF NOT EXISTS agent_skills (
  id                 TEXT PRIMARY KEY,
  skill_id           TEXT NOT NULL,
  name               TEXT NOT NULL,
  description        TEXT NOT NULL DEFAULT '',
  category           TEXT NOT NULL DEFAULT '',
  template           TEXT NOT NULL DEFAULT '',
  parameters         TEXT NOT NULL DEFAULT '{}',
  examples           TEXT NOT NULL DEFAULT '[]',
  tags               TEXT NOT NULL DEFAULT '[]',
  version            INTEGER NOT NULL DEFAULT 1,
  is_current_version INTEGER NOT NULL DEFAULT 1,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  is_starred          INTEGER NOT NULL DEFAULT 0,
  uses                INTEGER NOT NULL DEFAULT 0,
  last_used_at        TEXT,
  accent              TEXT NOT NULL DEFAULT '#6ee7f7',
  is_public           INTEGER NOT NULL DEFAULT 0,
  -- 云端对齐字段（/api/skills）
  platforms           TEXT NOT NULL DEFAULT '[]',      -- JSON string[]，兼容平台
  is_active           INTEGER NOT NULL DEFAULT 1,
  version_label       TEXT NOT NULL DEFAULT 'v1.0',    -- 云端自由文本版本号（与本地整数 version 无关）
  cloud_id            TEXT,
  -- 外部目录同步来源（fs-scan）：源 SKILL.md 的绝对路径，用于编辑/删除写回磁盘与反查
  source_path         TEXT,
  -- 多文件技能包（真实文件落在 <dataRoot>/skill-packages/<skill_id>/，此处只存索引）
  package_dir         TEXT,
  file_tree           TEXT NOT NULL DEFAULT '[]',      -- JSON SkillFileNode[]
  file_count          INTEGER NOT NULL DEFAULT 0,
  package_size        INTEGER NOT NULL DEFAULT 0,
  -- 远程安装溯源（本地记录，无云依赖）
  source_type         TEXT NOT NULL DEFAULT '',
  source_ref          TEXT NOT NULL DEFAULT '',
  source_skill        TEXT NOT NULL DEFAULT '',
  source_commit       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_agent_skills_skill_id ON agent_skills(skill_id);
CREATE TABLE IF NOT EXISTS skill_agent_usage (
  version_id TEXT NOT NULL REFERENCES agent_skills(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  uses INTEGER NOT NULL,
  last_used_at TEXT NOT NULL,
  PRIMARY KEY(version_id, agent_id)
);
CREATE INDEX IF NOT EXISTS idx_agent_skills_current  ON agent_skills(skill_id, is_current_version);

-- ==================== sub_agents 表 ====================
CREATE TABLE IF NOT EXISTS sub_agents (
  id                  TEXT PRIMARY KEY,
  sub_agent_id        TEXT NOT NULL,
  name                TEXT NOT NULL,
  description         TEXT NOT NULL DEFAULT '',
  category            TEXT NOT NULL DEFAULT '',
  type                TEXT NOT NULL DEFAULT 'generalPurpose',
  model               TEXT NOT NULL DEFAULT '',
  instructions        TEXT NOT NULL DEFAULT '',
  tools               TEXT NOT NULL DEFAULT '[]',
  handoff_conditions  TEXT NOT NULL DEFAULT '',
  input_schema        TEXT NOT NULL DEFAULT '{}',
  output_format       TEXT NOT NULL DEFAULT '',
  max_tokens          INTEGER NOT NULL DEFAULT 0,
  temperature         REAL NOT NULL DEFAULT 0,
  tags                TEXT NOT NULL DEFAULT '[]',
  version             INTEGER NOT NULL DEFAULT 1,
  is_current_version  INTEGER NOT NULL DEFAULT 1,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sub_agents_sub_agent_id ON sub_agents(sub_agent_id);
CREATE INDEX IF NOT EXISTS idx_sub_agents_current      ON sub_agents(sub_agent_id, is_current_version);

-- ==================== agent_teams 表 ====================
CREATE TABLE IF NOT EXISTS agent_teams (
  id                   TEXT PRIMARY KEY,
  team_id              TEXT NOT NULL,
  name                 TEXT NOT NULL,
  description          TEXT NOT NULL DEFAULT '',
  category             TEXT NOT NULL DEFAULT '',
  display_mode         TEXT NOT NULL DEFAULT 'auto',
  lead_instructions    TEXT NOT NULL DEFAULT '',
  lead_model           TEXT NOT NULL DEFAULT '',
  delegate_mode        INTEGER NOT NULL DEFAULT 0,
  require_plan_approval INTEGER NOT NULL DEFAULT 0,
  teammates            TEXT NOT NULL DEFAULT '[]',
  task_template        TEXT NOT NULL DEFAULT '',
  quality_gates        TEXT NOT NULL DEFAULT '',
  max_teammates        INTEGER NOT NULL DEFAULT 5,
  tags                 TEXT NOT NULL DEFAULT '[]',
  version              INTEGER NOT NULL DEFAULT 1,
  is_current_version   INTEGER NOT NULL DEFAULT 1,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_teams_team_id ON agent_teams(team_id);
CREATE INDEX IF NOT EXISTS idx_agent_teams_current ON agent_teams(team_id, is_current_version);

-- ==================== sites 表 ====================
CREATE TABLE IF NOT EXISTS sites (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  url         TEXT NOT NULL DEFAULT '',
  preview_url TEXT NOT NULL DEFAULT '',
  thumbnail   TEXT NOT NULL DEFAULT '',
  category    TEXT NOT NULL DEFAULT '[]',
  tags        TEXT NOT NULL DEFAULT '[]',
  framework   TEXT NOT NULL DEFAULT '',
  added_at    TEXT NOT NULL,
  featured    INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'approved'
);

-- ==================== components 表 ====================
CREATE TABLE IF NOT EXISTS components (
  id           TEXT PRIMARY KEY,
  site_id      TEXT NOT NULL,
  site_name    TEXT NOT NULL DEFAULT '',
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  category     TEXT NOT NULL DEFAULT '',
  code_example TEXT NOT NULL DEFAULT '',
  doc_url      TEXT NOT NULL DEFAULT '',
  tags         TEXT NOT NULL DEFAULT '[]',
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_components_site_id ON components(site_id);

-- ==================== 标签定义（prompts / agent_skills 的 tags JSON 存 id）====================
CREATE TABLE IF NOT EXISTS tag_definitions (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  dimension  TEXT NOT NULL DEFAULT '',
  color      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tag_definitions_name ON tag_definitions(name);

-- ==================== libraries 表 ====================
CREATE TABLE IF NOT EXISTS libraries (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon        TEXT NOT NULL DEFAULT '📁',
  color       TEXT NOT NULL DEFAULT '#6366f1',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  parent_id           TEXT,
  share_token         TEXT,
  share_enabled       INTEGER NOT NULL DEFAULT 0
);

-- ==================== agent_distribution 表（Skill 分发到 Agent 的安装基线）====================
-- 记录每次把某个 skill 写入某个 Agent skills 目录的事实源信息，用于分发对账：
-- 覆盖前备份、卸载识别、冲突检测、重新分发。
CREATE TABLE IF NOT EXISTS agent_distribution (
  id            TEXT PRIMARY KEY,          -- 分发记录 ID
  agent_id      TEXT NOT NULL,             -- 目标 Agent（见 agentInstallPaths 的 id）
  skill_id      TEXT NOT NULL DEFAULT '',  -- 库内 skill 的 skill_id（非库来源可为空）
  folder_name   TEXT NOT NULL,             -- 写入的目录名
  skill_dir     TEXT NOT NULL,             -- 写入的绝对路径
  status        TEXT NOT NULL DEFAULT 'applied', -- applied / conflicted / removed / reverted
  source_ref    TEXT NOT NULL DEFAULT '',  -- 来源（如库 skillId、远程 commit Sha）
  backup_dir    TEXT,                      -- 覆盖前备份目录（存在覆盖行为时记录）
  -- v8：工具维度与版本契约（支撑更新、漂移检测、回滚、多 Agent 一致性）
  tool_type     TEXT NOT NULL DEFAULT 'skill',  -- skill / mcp / cli / plugin / bundle
  version       TEXT NOT NULL DEFAULT '',       -- 分发时的工具版本（version_label 或云端版本）
  checksum      TEXT NOT NULL DEFAULT '',       -- 写入内容指纹（目录级 sha256 前 16 位），用于漂移检测
  target_scope  TEXT NOT NULL DEFAULT 'global', -- global（Agent 全局目录）/ project（项目内）
  last_checked_at TEXT,                         -- 最近一次体检时间
  drift_state   TEXT NOT NULL DEFAULT '',       -- '' 未校验 / clean 一致 / drifted 内容被改 / missing 目录丢失
  -- v10：回滚基线。checksum 只能证明「变了」，要还原还得知道「原来是什么」
  -- MCP 存条目 JSON（很小）；技能留空，回滚时从 agent_skills 重新分发
  baseline_content TEXT NOT NULL DEFAULT '',
  installed_at  TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  removed_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_agent_distribution_agent ON agent_distribution(agent_id, folder_name);
CREATE INDEX IF NOT EXISTS idx_agent_distribution_skill ON agent_distribution(skill_id);
-- idx_agent_distribution_tool 依赖 v8 才加上的 tool_type。
-- CREATE TABLE IF NOT EXISTS 不会给旧库补列，所以这个索引在 initDB 的 ALTER 之后再建。

-- ==================== gateway_usage 表（Agent 统一网关运行时计量） ====================
-- 只记录元数据（时间/Agent/模型/token/成本/延迟/状态），不记录请求或响应内容（隐私）。
-- 每行 = 一次经网关转发的模型请求的用量与成本记录。
CREATE TABLE IF NOT EXISTS gateway_usage (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id          TEXT NOT NULL,             -- claude / codex / opencode / ... / unknown
  model             TEXT NOT NULL,
  input_tokens      INTEGER NOT NULL DEFAULT 0,
  output_tokens     INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd          REAL,                      -- NULL = 单价未知（UI 显示 “—”）
  estimated         INTEGER NOT NULL DEFAULT 0, -- 1 = usage 为本地估算
  latency_ms        INTEGER,
  status            TEXT NOT NULL DEFAULT 'ok', -- ok / error / aborted
  error_code        TEXT,
  ts                INTEGER NOT NULL           -- ms epoch
);
CREATE INDEX IF NOT EXISTS idx_gateway_usage_ts    ON gateway_usage(ts);
CREATE INDEX IF NOT EXISTS idx_gateway_usage_agent ON gateway_usage(agent_id, ts);
CREATE INDEX IF NOT EXISTS idx_gateway_usage_model ON gateway_usage(model, ts);
`;
