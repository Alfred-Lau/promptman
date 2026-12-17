/**
 * Agent 文件与分发基线操作底座
 *
 * 统一封装三类能力，供配置页/技能分发使用，避免前端直接裸改用户文件：
 * 1. 配置内容读取（R3 配置内容化）
 * 2. 受控写入（覆盖前备份 + 可还原回滚）
 * 3. 分发基线落库（R1 分发对账：覆盖备份、卸载识别、冲突检测的数据源）
 *
 * 所有写入都走「备份 → 写入 → 可还原」路径，不在任何环节覆盖用户原始文件而不留备份。
 */
import { readFile, writeFile, mkdir, stat, readdir } from "fs/promises";
import { existsSync } from "fs";
import { createHash } from "crypto";
import { join, dirname, basename } from "path";
import { homedir } from "os";
import { checkPath, skillDirectoryFingerprint } from "./skillBatchInstall";
import { getDB } from "./sqlitedb";
import { INSTALLABLE_AGENT_DEFINITIONS, listInstallableAgents } from "./agentInstallPaths";

export interface ConfigFileContent {
  absolutePath: string
  content: string
  size: number
  modifiedAt: string
  maxBytes: number
  truncated: boolean
}

export interface ConfigWriteResult {
  absolutePath: string
  backupPath: string
  reverted: boolean
}

/** 读取单文件上限，防止超大文件拖垮配置页 */
export const MAX_CONFIG_BYTES = 256 * 1024

function expandUserPath(p: string): string {
  if (p.startsWith("~/")) return join(homedir(), p.slice(2))
  if (p === "~") return homedir()
  return p
}

/**
 * 读取配置文件内容（存在上限与截断标记，避免加载超大文件）
 */
export async function readConfigFile(rawPath: string): Promise<ConfigFileContent> {
  const abs = expandUserPath(rawPath)
  const st = await stat(abs)
  let content = ""
  let truncated = false
  if (st.size > 0) {
    if (st.size > MAX_CONFIG_BYTES) {
      const buf = await readFile(abs)
      content = buf.subarray(0, MAX_CONFIG_BYTES).toString("utf-8")
      truncated = true
    } else {
      content = await readFile(abs, "utf-8")
    }
  }
  return {
    absolutePath: abs,
    content,
    size: st.size,
    modifiedAt: st.mtime.toISOString(),
    maxBytes: MAX_CONFIG_BYTES,
    truncated,
  }
}

/**
 * 受控写入：先备份现有文件为 `<name>.<ts>.pmbak`，再写入新内容。
 * 返回备份路径供「还原」使用。
 */
export async function backupWriteConfig(rawPath: string, content: string): Promise<ConfigWriteResult> {
  const abs = expandUserPath(rawPath)
  const dir = dirname(abs)
  await mkdir(dir, { recursive: true })
  const ts = new Date().toISOString().replace(/[:.]/g, "-")
  const backupPath = `${abs}.${ts}.pmbak`
  if (existsSync(abs)) {
    const original = await readFile(abs)
    await writeFile(backupPath, original)
  }
  await writeFile(abs, content, "utf-8")
  return { absolutePath: abs, backupPath, reverted: false }
}

/**
 * 还原：把备份文件内容写回目标路径。不删除备份，保留审计痕迹。
 */
export async function revertConfig(backupPath: string, targetPath: string): Promise<ConfigWriteResult> {
  const abs = expandUserPath(targetPath)
  const bak = expandUserPath(backupPath)
  if (!existsSync(bak)) {
    throw new Error(`备份文件不存在: ${bak}`)
  }
  const original = await readFile(bak)
  await mkdir(dirname(abs), { recursive: true })
  await writeFile(abs, original)
  return { absolutePath: abs, backupPath, reverted: true }
}

// ==================== 规则文件（R4） ====================

export interface RuleFileInfo {
  label: string
  absolutePath: string
  exists: boolean
  size: number
}

/** 规则候选文件名（Markdown 行为规范）。命名与 PromptHub/各 Agent 惯例一致。 */
const RULE_FILE_NAMES = ["CLAUDE.md", "AGENTS.md", "GEMINI.md", "RULES.md"] as const

/**
 * 列出某 Agent 主目录下的候选规则文件（存在性 + 大小）。
 * R4：规则管理左侧列表的数据源，也能用于「新建规则」候选。
 */
export async function listRuleFiles(agentId: string): Promise<RuleFileInfo[]> {
  const def = INSTALLABLE_AGENT_DEFINITIONS.find((d) => d.id === agentId)
  if (!def) return []
  const dir = expandUserPath(def.parent)
  const out: RuleFileInfo[] = []
  for (const name of RULE_FILE_NAMES) {
    const absolutePath = join(dir, name)
    let size = 0
    let exists = false
    try {
      const st = await stat(absolutePath)
      exists = st.isFile()
      size = st.size
    } catch {
      exists = false
    }
    out.push({ label: name, absolutePath, exists, size })
  }
  return out
}

export interface ConfigBackup {
  backupPath: string
  fileName: string
  size: number
  createdAt: string
}

/**
 * 列出某配置文件的历史备份（`<name>.<ts>.pmbak`，最新在前）。
 * R4 版本快照与还原：「写入即快照」，可随时回到任一历史版本。
 */
export async function listConfigBackups(absPath: string): Promise<ConfigBackup[]> {
  const abs = expandUserPath(absPath)
  const dir = dirname(abs)
  const base = basename(abs)
  let entries: string[] = []
  try {
    entries = await readdir(dir)
  } catch {
    return []
  }
  const prefix = `${base}.`
  const out: ConfigBackup[] = []
  for (const name of entries) {
    if (name.startsWith(prefix) && name.endsWith(".pmbak")) {
      const p = join(dir, name)
      try {
        const st = await stat(p)
        out.push({
          backupPath: p,
          fileName: name,
          size: st.size,
          createdAt: st.mtime.toISOString(),
        })
      } catch {
        // 忽略无法 stat 的条目
      }
    }
  }
  out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  return out
}

// ==================== Skill 分发基线（agent_distribution 表） ====================

/** 工具类型：与网站 catalog / 安装器保持一致 */
export type ToolType = "skill" | "mcp" | "cli" | "plugin" | "bundle"

export interface DistributionRecordInput {
  agentId: string
  skillId: string
  folderName: string
  skillDir: string
  status: "applied" | "conflicted" | "removed" | "reverted"
  sourceRef?: string
  backupDir?: string | null
  /** 工具类型，默认 skill（v8） */
  toolType?: ToolType
  /** 分发时的工具版本，如 v1.2.0；空串表示未知（未知不能当作 v1.0，否则会误报漂移） */
  version?: string
  /** 写入内容指纹，由 computeDirChecksum 计算（v8） */
  checksum?: string
  /** 安装范围：global（Agent 全局目录）/ project（项目内） */
  targetScope?: "global" | "project"
  /**
   * 回滚基线内容（v10）：MCP 存条目 JSON，技能留空。
   * checksum 只能说明「变了」，要还原必须知道「原来是什么」。
   */
  baselineContent?: string
}

/**
 * 计算目录内容指纹：递归遍历，按相对路径排序后对「路径 + 内容」做 sha256，取前 16 位。
 * 用于判断「Agent 目录里的实际内容」是否被用户手改过（漂移检测）。
 * 跳过 .DS_Store 与备份目录；超过 2MB 的文件只计入路径与大小，避免大包拖慢体检。
 */
export async function computeDirChecksum(dir: string): Promise<string> {
  const hash = createHash("sha256")
  const MAX_FILE_BYTES = 2 * 1024 * 1024
  const MAX_FILES = 500
  let fileCount = 0

  const walk = async (current: string, rel: string): Promise<void> => {
    let entries: string[] = []
    try {
      entries = await readdir(current)
    } catch {
      return
    }
    entries.sort()
    for (const name of entries) {
      if (fileCount >= MAX_FILES) return
      if (name === ".DS_Store" || name.includes(".pmbak-")) continue
      const abs = join(current, name)
      const relPath = rel ? `${rel}/${name}` : name
      let st
      try {
        st = await stat(abs)
      } catch {
        continue
      }
      if (st.isDirectory()) {
        hash.update(`D:${relPath}\n`)
        await walk(abs, relPath)
      } else if (st.isFile()) {
        fileCount += 1
        if (st.size > MAX_FILE_BYTES) {
          hash.update(`F:${relPath}:${st.size}\n`)
          continue
        }
        try {
          const buf = await readFile(abs)
          hash.update(`F:${relPath}:`)
          hash.update(buf)
          hash.update("\n")
        } catch {
          hash.update(`F:${relPath}:unreadable\n`)
        }
      }
    }
  }

  await walk(dir, "")
  return hash.digest("hex").slice(0, 16)
}

/**
 * 记录一次分发（v8 起为 upsert）：
 * 同一 Agent + 同一目录名只保留一条有效记录，重装/更新覆盖原行而不是堆历史，
 * 这样「工具 × Agent」矩阵才不会出现同一格多条记录。
 * removed 的记录保留作历史，不参与 upsert。
 */
export function recordDistribution(input: DistributionRecordInput): void {
  const db = getDB()
  const now = new Date().toISOString()
  const toolType = input.toolType ?? "skill"
  const targetScope = input.targetScope ?? "global"

  // 版本留空时回查库内当前版本标签；查不到就保持空串（未知 ≠ v1.0）
  let version = input.version ?? ""
  if (!version && input.skillId) {
    try {
      const row = db
        .prepare(
          `SELECT version_label FROM agent_skills
            WHERE skill_id = ? AND is_current_version = 1 LIMIT 1`,
        )
        .get(input.skillId) as { version_label?: string } | undefined
      version = row?.version_label ?? ""
    } catch {
      version = ""
    }
  }

  const existing = db
    .prepare(
      `SELECT id FROM agent_distribution
        WHERE agent_id = ? AND folder_name = ? AND tool_type = ? AND target_scope = ? AND skill_dir = ? AND status <> 'removed'
        ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(input.agentId, input.folderName, toolType, targetScope, input.skillDir) as { id: string } | undefined

  if (existing) {
    db.prepare(
      `UPDATE agent_distribution
          SET skill_id = ?, skill_dir = ?, status = ?, source_ref = ?, backup_dir = ?,
              tool_type = ?, version = COALESCE(NULLIF(?, ''), version),
              checksum = COALESCE(NULLIF(?, ''), checksum),
              baseline_content = COALESCE(NULLIF(?, ''), baseline_content),
              target_scope = ?, updated_at = ?, removed_at = NULL
        WHERE id = ?`,
    ).run(
      input.skillId ?? "",
      input.skillDir,
      input.status,
      input.sourceRef ?? "",
      input.backupDir ?? null,
      toolType,
      version,
      input.checksum ?? "",
      input.baselineContent ?? "",
      targetScope,
      now,
      existing.id,
    )
    return
  }

  const id = now + "-" + Math.random().toString(36).slice(2, 8)
  db.prepare(
    `INSERT INTO agent_distribution
       (id, agent_id, skill_id, folder_name, skill_dir, status, source_ref, backup_dir,
        tool_type, version, checksum, target_scope, baseline_content, installed_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.agentId,
    input.skillId ?? "",
    input.folderName,
    input.skillDir,
    input.status,
    input.sourceRef ?? "",
    input.backupDir ?? null,
    toolType,
    version,
    input.checksum ?? "",
    targetScope,
    input.baselineContent ?? "",
    now,
    now,
  )
}

/**
 * 列出某 Agent 的全部分发记录（最新在前），供分发对账查询。
 */
export function listDistributions(agentId: string): Array<{
  id: string
  agentId: string
  skillId: string
  folderName: string
  skillDir: string
  status: string
  sourceRef: string
  backupDir: string | null
  toolType: string
  version: string
  checksum: string
  targetScope: string
  lastCheckedAt: string | null
  installedAt: string
  updatedAt: string
  removedAt: string | null
}> {
  const db = getDB()
  const rows = db
    .prepare(
      `SELECT id, agent_id AS agentId, skill_id AS skillId, folder_name AS folderName,
              skill_dir AS skillDir, status, source_ref AS sourceRef, backup_dir AS backupDir,
              tool_type AS toolType, version, checksum, target_scope AS targetScope,
              last_checked_at AS lastCheckedAt,
              drift_state AS driftState,
              installed_at AS installedAt, updated_at AS updatedAt, removed_at AS removedAt
       FROM agent_distribution
       WHERE agent_id = ?
       ORDER BY updated_at DESC`,
    )
    .all(agentId)
  return rows as ReturnType<typeof listDistributions>
}

/**
 * 补齐历史分发记录的 checksum（v8 迁移用）。
 * 只处理 status=applied 且 checksum 为空的行，按批限量，避免启动时扫大量目录。
 * 目录已不存在（用户手动删了）直接跳过，交给后续体检报「路径失效」。
 */
export async function backfillDistributionChecksums(
  limit = 30,
): Promise<{ scanned: number; filled: number }> {
  const db = getDB()
  const rows = db
    .prepare(
      `SELECT id, skill_dir FROM agent_distribution
        WHERE status = 'applied' AND (checksum IS NULL OR checksum = '')
        LIMIT ?`,
    )
    .all(limit) as Array<{ id: string; skill_dir: string }>

  let filled = 0
  for (const row of rows) {
    try {
      if (!existsSync(row.skill_dir)) continue
      const sum = await computeDirChecksum(row.skill_dir)
      db.prepare(
        `UPDATE agent_distribution SET checksum = ?, last_checked_at = ? WHERE id = ?`,
      ).run(sum, new Date().toISOString(), row.id)
      filled += 1
    } catch {
      // 单个目录失败不影响整批
    }
  }
  return { scanned: rows.length, filled }
}

// ==================== 反向对账（导入本机已安装） ====================

export interface ReconcileDistributionResult {
  /** 扫描过的 Agent 数 */
  agentsScanned: number
  /** 扫描过的技能目录数 */
  dirsScanned: number
  /** 新登记的分发记录数 */
  registered: number
  /** 已登记、跳过的数量 */
  alreadyTracked: number
  /** 目录里没有 SKILL.md，不算技能包 */
  skipped: number
}

export interface DistributionRow {
  id: string
  agentId: string
  skillId: string
  folderName: string
  skillDir: string
  status: string
  sourceRef: string
  backupDir: string | null
  toolType: string
  version: string
  checksum: string
  targetScope: string
  lastCheckedAt: string | null
  installedAt: string
  updatedAt: string
  removedAt: string | null
  /** 体检状态：'' 未校验 / clean 一致 / drifted 内容被改 / missing 目录丢失 */
  driftState: string
  /** 目录当前是否还在（体检用，路径失效即 false） */
  dirExists: boolean
}

/** 读取 SKILL.md 的 frontmatter（只取 name / version / description，不引入 yaml 依赖） */
async function readSkillFrontmatter(
  filePath: string,
): Promise<{ name?: string; version?: string; description?: string }> {
  try {
    const st = await stat(filePath)
    if (!st.isFile() || st.size > 64 * 1024) return {}
    const raw = await readFile(filePath, "utf8")
    const m = raw.slice(0, 8192).match(/^---\r?\n([\s\S]*?)\r?\n---/)
    if (!m) return {}
    const body = m[1]
    const pick = (key: string): string | undefined => {
      const hit = body.match(new RegExp(`^${key}\\s*:\\s*(.+)$`, "m"))
      return hit ? hit[1].trim().replace(/^["']|["']$/g, "") : undefined
    }
    return { name: pick("name"), version: pick("version"), description: pick("description") }
  } catch {
    return {}
  }
}

/**
 * 反向对账：把本机各 Agent skills 目录里已存在、但没经过 PromptMan 安装的技能补登进分发基线。
 *
 * 为什么需要：用户大量技能是命令行/其他工具装的，分发表里没有记录，
 * 矩阵和体检就会永远显示空。对账是「先看见」的前提。
 * 只登记有 SKILL.md 的目录，已登记的不覆盖（避免把用户改动冲掉）。
 */
export async function reconcileDistributions(): Promise<ReconcileDistributionResult> {
  const db = getDB()
  const agents = listInstallableAgents()
  let agentsScanned = 0
  let dirsScanned = 0
  let registered = 0
  let alreadyTracked = 0
  let skipped = 0

  for (const agent of agents) {
    if (!agent.skillsDirExists) continue
    agentsScanned += 1
    let entries: string[] = []
    try {
      entries = await readdir(agent.skillsPath)
    } catch {
      continue
    }

    for (const name of entries) {
      if (!name || name.startsWith(".") || name.includes(".pmbak-")) continue
      const dir = join(agent.skillsPath, name)
      let st
      try {
        st = await stat(dir)
      } catch {
        continue
      }
      if (!st.isDirectory()) continue
      dirsScanned += 1

      const skillMd = join(dir, "SKILL.md")
      if (!existsSync(skillMd)) {
        skipped += 1
        continue
      }

      // 只认技能记录：MCP 服务名和技能目录名可能重名（比如都叫 filesystem），
      // 不带 tool_type 会把 MCP 记录当成「该技能已登记」而漏扫。
      const tracked = db
        .prepare(
          `SELECT id FROM agent_distribution
            WHERE agent_id = ? AND folder_name = ? AND status <> 'removed'
              AND target_scope='global' AND skill_dir=? AND (tool_type IS NULL OR tool_type <> 'mcp')
            LIMIT 1`,
        )
        .get(agent.id, name, dir) as { id: string } | undefined
      if (tracked) {
        alreadyTracked += 1
        continue
      }

      const meta = await readSkillFrontmatter(skillMd)
      let checksum = ""
      try {
        checksum = await computeDirChecksum(dir)
      } catch {
        checksum = ""
      }

      const now = new Date().toISOString()
      const installedAt = st.mtime ? new Date(st.mtime).toISOString() : now
      try {
        db.prepare(
          `INSERT INTO agent_distribution
             (id, agent_id, skill_id, folder_name, skill_dir, status, source_ref, backup_dir,
              tool_type, version, checksum, target_scope, installed_at, updated_at)
           VALUES (?, ?, '', ?, ?, 'applied', 'fs-scan', NULL, 'skill', ?, ?, 'global', ?, ?)`,
        ).run(
          `${now}-${Math.random().toString(36).slice(2, 8)}`,
          agent.id,
          name,
          dir,
          meta.version ?? "",
          checksum,
          installedAt,
          now,
        )
        registered += 1
      } catch {
        skipped += 1
      }
    }
  }

  return { agentsScanned, dirsScanned, registered, alreadyTracked, skipped }
}

/** 跨 Agent 的全部分发记录（status 不为 removed），供矩阵视图聚合 */
export function listAllDistributions(): DistributionRow[] {
  const db = getDB()
  const rows = db
    .prepare(
      `SELECT id, agent_id AS agentId, skill_id AS skillId, folder_name AS folderName,
              skill_dir AS skillDir, status, source_ref AS sourceRef, backup_dir AS backupDir,
              tool_type AS toolType, version, checksum, target_scope AS targetScope,
              last_checked_at AS lastCheckedAt,
              drift_state AS driftState,
              installed_at AS installedAt, updated_at AS updatedAt, removed_at AS removedAt
         FROM agent_distribution
        WHERE status <> 'removed'
        ORDER BY folder_name ASC, agent_id ASC`,
    )
    .all() as Array<Omit<DistributionRow, "dirExists">>

  return rows.map((row) => {
    let dirExists = false
    try {
      dirExists = existsSync(row.skillDir)
    } catch {
      dirExists = false
    }
    return { ...row, dirExists }
  })
}
/** 体检明细：只包含有问题的项（干净的不返回，省带宽） */
export interface VerifyDistributionDetail {
  id: string
  agentId: string
  folderName: string
  skillDir: string
  /** 基线指纹（安装/登记时记录） */
  expected: string
  /** 当前目录重算出来的指纹 */
  actual: string
  state: "drifted" | "missing"
}

export interface VerifyDistributionResult {
  checked: number
  clean: number
  drifted: number
  missing: number
  /** 没有基线指纹（历史记录），无法判定，按干净处理但单独计数 */
  unbaselined: number
  details: VerifyDistributionDetail[]
  verifiedAt: string
}

/**
 * 体检：重算每个分发目录的内容指纹，与基线对比。
 *
 * 三种结果：
 * - missing：目录没了（用户删了、Agent 卸载了、路径变了）
 * - drifted：内容被改过（用户手改、Agent 自己更新、另一份覆盖）
 * - clean：一致，或没有基线（历史记录）无法判定
 *
 * 只落 drift_state 和 last_checked_at，不改基线——基线代表「当初装的是什么」，
 * 重算值如果直接覆盖基线，漂移就永远发现不了。
 *
 * 只管技能（tool_type != 'mcp'）：MCP 的 skill_dir 指向配置文件而不是目录，
 * 走 computeDirChecksum 会 readdir 失败拿到空 hash，把每条 MCP 都误判成 drifted。
 * MCP 的指纹由 verifyMcpDistributions 单独负责。
 */
export async function verifyDistributionChecksums(): Promise<VerifyDistributionResult> {
  const db = getDB()
  const rows = db
    .prepare(
      `SELECT id, agent_id AS agentId, folder_name AS folderName, skill_dir AS skillDir, checksum, baseline_content AS baselineContent
         FROM agent_distribution
        WHERE status <> 'removed'
          AND target_scope='global' AND (tool_type IS NULL OR tool_type <> 'mcp')`,
    )
    .all() as Array<{
    id: string
    agentId: string
    folderName: string
    skillDir: string
    checksum: string
    baselineContent: string
  }>

  const now = new Date().toISOString()
  const update = db.prepare(
    `UPDATE agent_distribution SET drift_state = ?, last_checked_at = ? WHERE id = ?`,
  )

  let clean = 0
  let drifted = 0
  let missing = 0
  let unbaselined = 0
  const details: VerifyDistributionDetail[] = []

  for (const row of rows) {
    const full = row.baselineContent?.startsWith('dir-sha256-v1:')
    const expected = full ? row.baselineContent.slice('dir-sha256-v1:'.length) : row.checksum
    let actual: string | null
    try {
      await checkPath(row.skillDir)
      actual = await skillDirectoryFingerprint(row.skillDir)
      if (actual && !full) actual = await computeDirChecksum(row.skillDir)
    } catch {
      actual = ""
    }
    if (actual === null) {
      missing += 1
      update.run("missing", now, row.id)
      details.push({
        id: row.id,
        agentId: row.agentId,
        folderName: row.folderName,
        skillDir: row.skillDir,
        expected: expected || "",
        actual: "",
        state: "missing",
      })
      continue
    }

    if (!expected || !actual) {
      unbaselined += 1
      update.run("", now, row.id)
      continue
    }

    if (actual !== expected) {
      drifted += 1
      update.run("drifted", now, row.id)
      details.push({
        id: row.id,
        agentId: row.agentId,
        folderName: row.folderName,
        skillDir: row.skillDir,
        expected: expected,
        actual,
        state: "drifted",
      })
    } else {
      clean += 1
      update.run("clean", now, row.id)
    }
  }

  return { checked: rows.length, clean, drifted, missing, unbaselined, details, verifiedAt: now }
}
