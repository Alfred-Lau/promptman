/**
 * MCP 分发漂移检测
 *
 * 技能有目录 checksum，MCP 没有目录 —— 它的「内容」就是配置文件里的那一段。
 * 这里把每条 MCP 配置的稳定指纹记进 agent_distribution（tool_type='mcp'），
 * 之后重新读取配置、重算指纹做对比，就能发现「被手工改过」或「被手工删了」。
 *
 * 和技能体检一样的原则：只写 drift_state 与 last_checked_at，不覆盖基线 checksum，
 * 否则漂移一次之后就再也发现不了了。
 */

import { createHash } from 'crypto'
import { getDB } from './sqlitedb/db'
import { getMcpTarget, listMcpTargets } from './agentMcpPaths'
import { listMcpServers } from './mcpInstaller'
import { recordDistribution } from './agentFileOps'

/** 稳定序列化：递归按键名排序，避免键序变化被误判成内容改动 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`
  }
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  const body = keys
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')
  return `{${body}}`
}

export function computeMcpEntryChecksum(entry: unknown): string {
  return createHash('sha256').update(stableStringify(entry)).digest('hex').slice(0, 16)
}

export interface McpBaselineInput {
  agentId: string
  configPath: string
  name: string
  /** 配置文件里的原始片段 */
  entry: unknown
  /** 来源，如 registry 全名；手工填写记 manual */
  sourceRef?: string
  version?: string
}

/** 写入成功后登记基线（同 Agent 同服务名只保留一条） */
export function recordMcpBaseline(input: McpBaselineInput): void {
  recordDistribution({
    agentId: input.agentId,
    skillId: '',
    folderName: input.name,
    skillDir: input.configPath,
    status: 'applied',
    sourceRef: input.sourceRef ?? 'manual',
    toolType: 'mcp',
    version: input.version ?? '',
    checksum: computeMcpEntryChecksum(input.entry),
    targetScope: 'global',
    // 回滚基线：指纹只能说明「变了」，真正还原要这一份内容
    baselineContent: JSON.stringify(input.entry ?? null),
  })
}

/** 从配置里移除后把记录标记为 removed */
export function markMcpRemoved(agentId: string, name: string): void {
  try {
    const db = getDB()
    db.prepare(
      `UPDATE agent_distribution
          SET status = 'removed', removed_at = ?, updated_at = ?, drift_state = ''
        WHERE agent_id = ? AND folder_name = ? AND tool_type = 'mcp' AND status <> 'removed'`,
    ).run(new Date().toISOString(), new Date().toISOString(), agentId, name)
  } catch {
    /* 记录不存在时忽略 */
  }
}

export interface McpDriftDetail {
  agentId: string
  agentName: string
  name: string
  configPath: string
  state: 'drifted' | 'missing'
  expected: string
  actual: string
}

export interface McpDriftResult {
  checked: number
  clean: number
  drifted: number
  missing: number
  details: McpDriftDetail[]
  verifiedAt: string
}

interface DriftRow {
  id: string
  agent_id: string
  folder_name: string
  skill_dir: string
  checksum: string
}

/**
 * 校验所有 MCP 分发记录：配置被改 → drifted，条目没了 → missing。
 * 只更新 drift_state / last_checked_at，基线 checksum 保持不动。
 */
export function verifyMcpDistributions(): McpDriftResult {
  const db = getDB()
  const rows = db
    .prepare(
      `SELECT id, agent_id, folder_name, skill_dir, checksum
         FROM agent_distribution
        WHERE tool_type = 'mcp' AND status <> 'removed'`,
    )
    .all() as DriftRow[]

  const now = new Date().toISOString()
  const details: McpDriftDetail[] = []
  let clean = 0

  // 每个 Agent 的配置只读一次
  const entryCache = new Map<string, Map<string, unknown> | null>()
  const nameCache = new Map<string, string>()

  for (const row of rows) {
    const target = getMcpTarget(row.agent_id)
    const agentName = target?.agentName ?? row.agent_id
    if (target) nameCache.set(row.agent_id, target.agentName)

    if (!entryCache.has(row.agent_id)) {
      try {
        const map = new Map<string, unknown>()
        for (const server of listMcpServers(target!)) map.set(server.name, server.raw)
        entryCache.set(row.agent_id, map)
      } catch {
        // 配置文件解析失败：当作全部缺失，避免误报 clean
        entryCache.set(row.agent_id, null)
      }
    }

    const entries = entryCache.get(row.agent_id) ?? null
    let state: 'clean' | 'drifted' | 'missing' = 'clean'
    let actual = ''

    if (!target || !entries) {
      state = 'missing'
      actual = ''
    } else if (!entries.has(row.folder_name)) {
      state = 'missing'
      actual = ''
    } else {
      actual = computeMcpEntryChecksum(entries.get(row.folder_name))
      if (row.checksum && actual !== row.checksum) state = 'drifted'
    }

    if (state === 'clean') {
      clean += 1
    } else {
      details.push({
        agentId: row.agent_id,
        agentName: nameCache.get(row.agent_id) ?? agentName,
        name: row.folder_name,
        configPath: row.skill_dir,
        state,
        expected: row.checksum,
        actual,
      })
    }

    db.prepare(
      `UPDATE agent_distribution SET drift_state = ?, last_checked_at = ? WHERE id = ?`,
    ).run(state, now, row.id)
  }

  return {
    checked: rows.length,
    clean,
    drifted: details.filter((item) => item.state === 'drifted').length,
    missing: details.filter((item) => item.state === 'missing').length,
    details,
    verifiedAt: now,
  }
}

/** 读取各 Agent 当前 MCP 记录及漂移状态，供界面着色 */
export function listMcpDriftStates(): Array<{
  agentId: string
  name: string
  driftState: string
  checksum: string
  lastCheckedAt: string | null
  version: string
  sourceRef: string
}> {
  try {
    const db = getDB()
    const rows = db
      .prepare(
        `SELECT agent_id, folder_name, drift_state, checksum, last_checked_at, version, source_ref
           FROM agent_distribution
          WHERE tool_type = 'mcp' AND status <> 'removed'`,
      )
      .all() as Array<{
      agent_id: string
      folder_name: string
      drift_state: string
      checksum: string
      last_checked_at: string | null
      version: string
      source_ref: string
    }>
    return rows.map((row) => ({
      agentId: row.agent_id,
      name: row.folder_name,
      driftState: row.drift_state,
      checksum: row.checksum,
      lastCheckedAt: row.last_checked_at,
      version: row.version,
      sourceRef: row.source_ref,
    }))
  } catch {
    return []
  }
}

/** 当前有哪些 Agent 配了 MCP 配置（用于判断体检范围） */
export function listMcpCapableAgents(): string[] {
  return listMcpTargets()
    .filter((target) => target.exists)
    .map((target) => target.agentId)
}
