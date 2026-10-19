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
import { readFile, writeFile, mkdir, stat } from "fs/promises";
import { existsSync } from "fs";
import { join, dirname } from "path";
import { homedir } from "os";
import { getDB } from "./sqlitedb";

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

// ==================== Skill 分发基线（agent_distribution 表） ====================

export interface DistributionRecordInput {
  agentId: string
  skillId: string
  folderName: string
  skillDir: string
  status: "applied" | "conflicted" | "removed" | "reverted"
  sourceRef?: string
  backupDir?: string | null
}

export function recordDistribution(input: DistributionRecordInput): void {
  const db = getDB()
  const id = new Date().toISOString() + "-" + Math.random().toString(36).slice(2, 8)
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO agent_distribution
       (id, agent_id, skill_id, folder_name, skill_dir, status, source_ref, backup_dir, installed_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.agentId,
    input.skillId ?? "",
    input.folderName,
    input.skillDir,
    input.status,
    input.sourceRef ?? "",
    input.backupDir ?? null,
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
  installedAt: string
  updatedAt: string
  removedAt: string | null
}> {
  const db = getDB()
  const rows = db
    .prepare(
      `SELECT id, agent_id AS agentId, skill_id AS skillId, folder_name AS folderName,
              skill_dir AS skillDir, status, source_ref AS sourceRef, backup_dir AS backupDir,
              installed_at AS installedAt, updated_at AS updatedAt, removed_at AS removedAt
       FROM agent_distribution
       WHERE agent_id = ?
       ORDER BY updated_at DESC`,
    )
    .all(agentId)
  return rows as ReturnType<typeof listDistributions>
}