/**
 * 分发回滚
 *
 * 体检只回答「变没变」，回滚要回答「原来是什么」。
 * 所以这里依赖两处基线内容：
 * - MCP：agent_distribution.baseline_content 里存的那份条目 JSON（写入/登记时快照）
 * - 技能：库里的 agent_skills（多文件包走 package_dir，单文件走 template）
 *
 * 安全约定：
 * - 还原前一律先备份当前状态到 <path>.pmbak-<ts>，失败就中止，不留半成品
 * - 还原后立刻重算指纹与基线比对，不一致要如实报「还原了但没对上」
 * - 只改 drift_state / last_checked_at，不动基线本身
 */
import { existsSync } from 'fs'
import { cp, mkdir, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { getDB } from './sqlitedb'
import { computeDirChecksum } from './agentFileOps'
import { getMcpTarget } from './agentMcpPaths'
import { listMcpServers, restoreMcpEntry } from './mcpInstaller'
import { computeMcpEntryChecksum } from './mcpDrift'
import { copyPackageDirTo, hasSkillPackage } from './skillPackages'

export interface RollbackOutcome {
  ok: boolean
  agentId: string
  name: string
  toolType: string
  /** 被还原的目标：技能目录或 MCP 配置文件 */
  targetPath: string
  /** 还原前的现场备份（存在覆盖行为时） */
  backupPath: string | null
  /** 内容来源，用于在界面上说清楚「拿什么还原的」 */
  restoredFrom: string
  expected: string
  actual: string
  matchesBaseline: boolean
  message: string
}

interface RollbackRow {
  id: string
  agentId: string
  skillId: string
  folderName: string
  skillDir: string
  status: string
  toolType: string
  checksum: string
  baselineContent: string
}

function readRow(id: string): RollbackRow | undefined {
  const db = getDB()
  return db
    .prepare(
      `SELECT id, agent_id AS agentId, skill_id AS skillId, folder_name AS folderName,
              skill_dir AS skillDir, status, tool_type AS toolType, checksum,
              baseline_content AS baselineContent
         FROM agent_distribution WHERE id = ?`,
    )
    .get(id) as RollbackRow | undefined
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function markDrift(id: string, state: 'clean' | 'drifted' | 'missing'): void {
  const db = getDB()
  db.prepare(
    `UPDATE agent_distribution SET drift_state = ?, last_checked_at = ? WHERE id = ?`,
  ).run(state, new Date().toISOString(), id)
}

function failure(row: RollbackRow, message: string): RollbackOutcome {
  return {
    ok: false,
    agentId: row.agentId,
    name: row.folderName,
    toolType: row.toolType,
    targetPath: row.skillDir,
    backupPath: null,
    restoredFrom: '',
    expected: row.checksum,
    actual: '',
    matchesBaseline: false,
    message,
  }
}

/* ------------------------------------------------------------------ */
/* MCP                                                                 */
/* ------------------------------------------------------------------ */

function rollbackMcp(row: RollbackRow): RollbackOutcome {
  const target = getMcpTarget(row.agentId)
  if (!target) return failure(row, `未知的 Agent：${row.agentId}`)
  if (!target.writable) return failure(row, `${target.agentName} 的配置暂不支持自动写入`)
  if (!row.baselineContent) {
    return failure(row, '这条记录没有内容基线（早期版本写入或扫描登记），无法还原。可以移除后重新安装。')
  }

  let raw: unknown
  try {
    raw = JSON.parse(row.baselineContent)
  } catch {
    return failure(row, '基线内容已损坏，无法解析')
  }

  let backupPath: string | null = null
  try {
    const written = restoreMcpEntry(target, row.folderName, raw)
    backupPath = written.backupPath
  } catch (error) {
    return failure(row, error instanceof Error ? error.message : '写回配置失败')
  }

  const entry = listMcpServers(target).find((server) => server.name === row.folderName)
  const actual = entry ? computeMcpEntryChecksum(entry.raw) : ''
  const matches = !!actual && actual === row.checksum
  markDrift(row.id, matches ? 'clean' : 'drifted')

  return {
    ok: true,
    agentId: row.agentId,
    name: row.folderName,
    toolType: 'mcp',
    targetPath: target.absolutePath,
    backupPath,
    restoredFrom: '写入时保存的配置快照',
    expected: row.checksum,
    actual,
    matchesBaseline: matches,
    message: matches
      ? '已还原到写入时的配置'
      : '已写回基线内容，但指纹仍与基线不一致（可能配置里还有其他改动）',
  }
}

/* ------------------------------------------------------------------ */
/* 技能                                                                */
/* ------------------------------------------------------------------ */

async function rollbackSkill(row: RollbackRow): Promise<RollbackOutcome> {
  if (!row.skillId) {
    return failure(row, '这条记录来自本机扫描，PromptMan 库里没有对应技能，无法还原')
  }

  const db = getDB()
  const skill = db
    .prepare(
      `SELECT skill_id AS skillId, template FROM agent_skills
        WHERE skill_id = ? AND is_current_version = 1 LIMIT 1`,
    )
    .get(row.skillId) as { skillId: string; template: string } | undefined
  if (!skill) return failure(row, '库里已经找不到这个技能，无法还原')

  const packaged = hasSkillPackage(row.skillId)
  const restoredFrom = packaged ? '库内技能包' : '库内 SKILL.md'

  // 先备份现场，再清空重建：包里可能比现在少文件，只覆盖不删除会留下残骸
  let backupPath: string | null = null
  if (existsSync(row.skillDir)) {
    backupPath = `${row.skillDir}.pmbak-${stamp()}`
    try {
      await rm(backupPath, { recursive: true, force: true })
      await cp(row.skillDir, backupPath, { recursive: true })
    } catch (error) {
      return {
        ...failure(row, `备份当前目录失败，已中止：${error instanceof Error ? error.message : '未知错误'}`),
        backupPath: null,
      }
    }
  }

  try {
    await rm(row.skillDir, { recursive: true, force: true })
    await mkdir(row.skillDir, { recursive: true })
    if (packaged) {
      copyPackageDirTo(row.skillId, row.skillDir)
    } else {
      await writeFile(join(row.skillDir, 'SKILL.md'), skill.template ?? '', 'utf8')
    }
  } catch (error) {
    return {
      ...failure(row, `还原失败：${error instanceof Error ? error.message : '未知错误'}`),
      backupPath,
    }
  }

  let actual = ''
  try {
    actual = await computeDirChecksum(row.skillDir)
  } catch {
    actual = ''
  }
  const matches = !!actual && actual === row.checksum
  markDrift(row.id, matches ? 'clean' : 'drifted')

  return {
    ok: true,
    agentId: row.agentId,
    name: row.folderName,
    toolType: 'skill',
    targetPath: row.skillDir,
    backupPath,
    restoredFrom,
    expected: row.checksum,
    actual,
    matchesBaseline: matches,
    message: matches
      ? `已从${restoredFrom}还原`
      : `已从${restoredFrom}还原，但指纹与基线不一致（库内技能可能已更新过）`,
  }
}

/* ------------------------------------------------------------------ */
/* 入口                                                                */
/* ------------------------------------------------------------------ */

export async function rollbackDistribution(id: string): Promise<RollbackOutcome> {
  const row = readRow(id)
  if (!row) {
    return {
      ok: false,
      agentId: '',
      name: '',
      toolType: '',
      targetPath: '',
      backupPath: null,
      restoredFrom: '',
      expected: '',
      actual: '',
      matchesBaseline: false,
      message: '分发记录不存在',
    }
  }
  if (row.status === 'removed') return failure(row, '这条记录已移除，没有可还原的内容')
  if (row.toolType === 'mcp') return rollbackMcp(row)
  return rollbackSkill(row)
}
