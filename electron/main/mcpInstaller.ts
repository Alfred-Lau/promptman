/**
 * MCP 服务安装器
 *
 * 职责很窄：把一条 MCP server 定义翻译成各 Agent 的配置格式，写进去，写前备份。
 * 不负责「从哪里找 MCP 服务」——那是 registry / 用户输入的事。
 *
 * 安全约定：
 * - 写入前一定先备份到 <configPath>.pmbak-<timestamp>
 * - 原文件解析失败时直接报错，绝不覆盖（保护用户手写配置）
 * - 采用「写临时文件 + rename」的原子写，避免写一半崩掉
 * - 幂等：同名服务已存在则更新，返回 action: "updated"
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'fs'
import { dirname } from 'path'
import type { McpTargetInfo } from './agentMcpPaths'

export type McpTransport = 'stdio' | 'http'

export interface McpServerSpec {
  /** 服务名，作为配置里的唯一键 */
  name: string
  transport: McpTransport
  /** stdio 必填 */
  command?: string
  args?: string[]
  /** 环境变量 */
  env?: Record<string, string>
  /** http 必填 */
  url?: string
  headers?: Record<string, string>
}

export interface McpServerEntry {
  name: string
  transport: McpTransport
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  /** 原始配置片段，方便前端展示 */
  raw: unknown
}

export interface McpWriteResult {
  agentId: string
  configPath: string
  backupPath: string | null
  action: 'added' | 'updated'
  /** 写入后回读确认 */
  verified: boolean
}

export interface McpPreviewResult {
  agentId: string
  configPath: string
  format: string
  /** 将要写入的片段（人可读） */
  fragment: string
  /** 目标文件当前是否存在 */
  exists: boolean
}

/* ------------------------------------------------------------------ */
/* 校验                                                                */
/* ------------------------------------------------------------------ */

export function validateSpec(spec: McpServerSpec): string | null {
  if (!spec.name || !/^[A-Za-z0-9_.-]+$/.test(spec.name)) {
    return '服务名只能用字母、数字、下划线、点或短横线'
  }
  if (spec.transport === 'stdio') {
    if (!spec.command || !spec.command.trim()) return 'stdio 类型必须填启动命令'
  } else {
    if (!spec.url || !/^https?:\/\//.test(spec.url)) return 'http 类型必须填 http(s) 地址'
  }
  return null
}

/* ------------------------------------------------------------------ */
/* 读取                                                                */
/* ------------------------------------------------------------------ */

/** 把 JSON 里的一个服务条目归一化成 McpServerEntry */
function normalizeJsonEntry(name: string, raw: unknown): McpServerEntry {
  const obj = (raw ?? {}) as Record<string, unknown>
  const url = typeof obj.url === 'string' ? obj.url : typeof obj.serverUrl === 'string' ? (obj.serverUrl as string) : undefined
  const command = typeof obj.command === 'string' ? obj.command : undefined
  return {
    name,
    transport: url ? 'http' : 'stdio',
    command,
    args: Array.isArray(obj.args) ? (obj.args as string[]) : undefined,
    env: obj.env && typeof obj.env === 'object' ? (obj.env as Record<string, string>) : undefined,
    url,
    headers: obj.headers && typeof obj.headers === 'object' ? (obj.headers as Record<string, string>) : undefined,
    raw,
  }
}

/** 读 JSON / JSONC 配置里的服务表 */
function readJsonServers(target: McpTargetInfo): { data: Record<string, unknown>; servers: Record<string, unknown> } {
  if (!existsSync(target.absolutePath)) return { data: {}, servers: {} }
  const text = readFileSync(target.absolutePath, 'utf8')
  const stripped = target.format === 'jsonc' ? stripJsonComments(text) : text
  if (!stripped.trim()) return { data: {}, servers: {} }
  let data: Record<string, unknown>
  try {
    data = JSON.parse(stripped) as Record<string, unknown>
  } catch (err) {
    throw Object.assign(new Error(`配置文件不是合法 JSON，已中止写入：${target.absolutePath}（${(err as Error).message}）`), {code:"INVALID_JSON"})
  }
  const servers = (data[target.key] as Record<string, unknown>) ?? {}
  return { data, servers }
}

/** 粗略剥离 // 与 /* *\/ 注释，用于只读展示（写回不依赖它） */
function stripJsonComments(text: string): string {
  let out = ''
  let inStr = false
  let inLine = false
  let inBlock = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    const next = text[i + 1]
    if (inLine) {
      if (ch === '\n') {
        inLine = false
        out += ch
      }
      continue
    }
    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false
        i += 1
      }
      continue
    }
    if (inStr) {
      out += ch
      if (ch === '\\') {
        out += next ?? ''
        i += 1
      } else if (ch === '"') {
        inStr = false
      }
      continue
    }
    if (ch === '"') {
      inStr = true
      out += ch
      continue
    }
    if (ch === '/' && next === '/') {
      inLine = true
      i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      inBlock = true
      i += 1
      continue
    }
    out += ch
  }
  return out
}

/** 读 TOML 配置里的 [mcp_servers.*] 段（只做浅解析，够展示用） */
function readTomlServers(target: McpTargetInfo): Record<string, unknown> {
  if (!existsSync(target.absolutePath)) return {}
  const text = readFileSync(target.absolutePath, 'utf8')
  const lines = text.split('\n')
  const servers: Record<string, Record<string, unknown>> = {}
  let current: string | null = null
  // 子表名（如 env）；[mcp_servers.NAME.env] 属于 NAME，不能当成独立服务
  let subTable = ''
  for (const line of lines) {
    const trimmed = line.trim()
    const header = /^\[mcp_servers\.([A-Za-z0-9_-]+)(?:\.([A-Za-z0-9_-]+))?\]$/.exec(trimmed)
    if (header) {
      current = header[1]
      subTable = header[2] ?? ''
      servers[current] = servers[current] ?? {}
      if (subTable) servers[current][subTable] = servers[current][subTable] ?? {}
      continue
    }
    if (trimmed.startsWith('[')) {
      current = null
      subTable = ''
      continue
    }
    if (!current) continue
    const kv = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(trimmed)
    if (!kv) continue
    const [, k, v] = kv
    const bucket = subTable
      ? (servers[current][subTable] as Record<string, unknown>)
      : servers[current]
    if (v.startsWith('[')) {
      const items = v.replace(/^\[|\]$/g, '').split(',').map((item) => item.trim().replace(/^"|"$/g, '')).filter(Boolean)
      bucket[k] = items
    } else {
      bucket[k] = v.replace(/^"|"$/g, '')
    }
  }
  return servers
}

/** 读取某个 Agent 已装的 MCP 服务 */
export function listMcpServers(target: McpTargetInfo): McpServerEntry[] {
  if (target.format === 'toml') {
    const raw = readTomlServers(target)
    return Object.entries(raw).map(([name, entry]) => {
      const obj = entry as Record<string, unknown>
      const url = typeof obj.url === 'string' ? obj.url : undefined
      return {
        name,
        transport: url ? 'http' : 'stdio',
        command: typeof obj.command === 'string' ? obj.command : undefined,
        args: Array.isArray(obj.args) ? (obj.args as string[]) : undefined,
        env:
          obj.env && typeof obj.env === 'object'
            ? (obj.env as Record<string, string>)
            : undefined,
        url,
        raw: entry,
      } as McpServerEntry
    })
  }
  const { servers } = readJsonServers(target)
  return Object.entries(servers).map(([name, entry]) => normalizeJsonEntry(name, entry))
}

/* ------------------------------------------------------------------ */
/* 渲染                                                                */
/* ------------------------------------------------------------------ */

/** 生成 JSON 里的一条服务对象 */
function buildJsonEntry(spec: McpServerSpec): Record<string, unknown> {
  if (spec.transport === 'http') {
    const entry: Record<string, unknown> = { url: spec.url }
    if (spec.headers && Object.keys(spec.headers).length > 0) entry.headers = spec.headers
    return entry
  }
  const entry: Record<string, unknown> = { command: spec.command }
  if (spec.args && spec.args.length > 0) entry.args = spec.args
  if (spec.env && Object.keys(spec.env).length > 0) entry.env = spec.env
  return entry
}

/** 生成 TOML 段（含 env 子表） */
function buildTomlLines(spec: McpServerSpec): string[] {
  const lines: string[] = [`[mcp_servers.${spec.name}]`]
  if (spec.transport === 'http') {
    lines.push(`url = ${JSON.stringify(spec.url)}`)
  } else {
    lines.push(`command = ${JSON.stringify(spec.command)}`)
    lines.push(`args = [${(spec.args ?? []).map((a) => JSON.stringify(a)).join(', ')}]`)
    lines.push('startup_timeout_sec = 60')
  }
  if (spec.env && Object.keys(spec.env).length > 0) {
    lines.push('')
    lines.push(`[mcp_servers.${spec.name}.env]`)
    for (const [k, v] of Object.entries(spec.env)) lines.push(`${k} = ${JSON.stringify(v)}`)
  }
  return lines
}

/** 预览：这次会往目标文件里写什么 */
export function previewMcpInstall(target: McpTargetInfo, spec: McpServerSpec): McpPreviewResult {
  const fragment =
    target.format === 'toml'
      ? buildTomlLines(spec).join('\n')
      : JSON.stringify({ [target.key]: { [spec.name]: buildJsonEntry(spec) } }, null, 2)
  return {
    agentId: target.agentId,
    configPath: target.absolutePath,
    format: target.format,
    fragment,
    exists: existsSync(target.absolutePath),
  }
}

/* ------------------------------------------------------------------ */
/* 写入                                                                */
/* ------------------------------------------------------------------ */

function backupFile(configPath: string): string | null {
  if (!existsSync(configPath)) return null
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupPath = `${configPath}.pmbak-${stamp}`
  copyFileSync(configPath, backupPath)
  return backupPath
}

function atomicWrite(configPath: string, content: string): void {
  const stamp = Date.now()
  const tmp = `${configPath}.pmtmp-${stamp}`
  mkdirSync(dirname(configPath), { recursive: true })
  writeFileSync(tmp, content, 'utf8')
  renameSync(tmp, configPath)
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 在 TOML 文本里 upsert 一个 [mcp_servers.NAME] 段（连同它的子表一起替换） */
function upsertTomlSection(text: string, name: string, sectionLines: string[]): string {
  const headerRe = new RegExp(`^\\[mcp_servers\\.${escapeRe(name)}(\\.[^\\]]*)?\\]\\s*$`)
  const lines = text.split('\n')
  let start = -1
  for (let i = 0; i < lines.length; i += 1) {
    if (headerRe.test(lines[i].trim())) {
      start = i
      break
    }
  }
  if (start === -1) {
    const base = text.replace(/\s+$/, '')
    return `${base ? `${base}\n\n` : ''}${sectionLines.join('\n')}\n`
  }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    const t = lines[i].trim()
    if (t.startsWith('[')) {
      // 同一服务的子表（如 .env）也算本段
      if (headerRe.test(t)) continue
      end = i
      break
    }
  }
  const before = lines.slice(0, start)
  const after = lines.slice(end)
  return [...before, ...sectionLines, '', ...after].join('\n')
}

/** 安装（或更新）一条 MCP 服务到指定 Agent */
/** 空值环境变量不写进配置：注册表会把必填变量预填成 KEY=，留空说明用户还没填 */
function dropEmptyEnv(env?: Record<string, string>): Record<string, string> | undefined {
  if (!env) return undefined
  const kept = Object.entries(env).filter(
    ([, value]) => value !== undefined && value !== null && String(value).trim() !== '',
  )
  return kept.length > 0 ? Object.fromEntries(kept) : undefined
}

export function installMcpServer(
  target: McpTargetInfo,
  input: McpServerSpec,
): McpWriteResult {
  const spec: McpServerSpec = { ...input, env: dropEmptyEnv(input.env) }
  const invalid = validateSpec(spec)
  if (invalid) throw new Error(invalid)
  if (!target.writable) throw new Error(`${target.agentName} 暂不支持自动写入：${target.note ?? '格式不兼容'}`)

  const existed = existsSync(target.absolutePath)
  // 必须在写入前判定新增/更新，写完之后再查一定是「已存在」
  const alreadyInstalled = existed && listMcpServers(target).some((s) => s.name === spec.name)
  const backupPath = backupFile(target.absolutePath)

  if (target.format === 'toml') {
    const current = existed ? readFileSync(target.absolutePath, 'utf8') : ''
    const next = upsertTomlSection(current, spec.name, buildTomlLines(spec))
    atomicWrite(target.absolutePath, next)
    return {
      agentId: target.agentId,
      configPath: target.absolutePath,
      backupPath,
      action: alreadyInstalled ? 'updated' : 'added',
      verified: listMcpServers(target).some((s) => s.name === spec.name),
    }
  }

  const { data, servers } = readJsonServers(target)
  const nextServers = { ...servers, [spec.name]: buildJsonEntry(spec) }
  const nextData = { ...data, [target.key]: nextServers }
  atomicWrite(target.absolutePath, `${JSON.stringify(nextData, null, 2)}\n`)
  return {
    agentId: target.agentId,
    configPath: target.absolutePath,
    backupPath,
    action: alreadyInstalled ? 'updated' : 'added',
    verified: listMcpServers(target).some((s) => s.name === spec.name),
  }
}

/** TOML 标量/数组序列化（回滚用，保留原值类型） */
function tomlValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return `[${value.map((item) => tomlValue(item)).join(', ')}]`
  if (value === null || value === undefined) return '""'
  return JSON.stringify(JSON.stringify(value))
}

function tomlKey(key: string): string {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key)
}

/** 把原始配置对象还原成 TOML 段：标量在前，对象值（如 env）拆成子表 */
function buildTomlLinesFromRaw(name: string, raw: Record<string, unknown>): string[] {
  const scalars: string[] = []
  const tables: Array<[string, Record<string, unknown>]> = []
  for (const [key, value] of Object.entries(raw)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      tables.push([key, value as Record<string, unknown>])
    } else {
      scalars.push(`${tomlKey(key)} = ${tomlValue(value)}`)
    }
  }
  const lines = [`[mcp_servers.${name}]`, ...scalars]
  for (const [key, table] of tables) {
    lines.push('', `[mcp_servers.${name}.${tomlKey(key)}]`)
    for (const [k, v] of Object.entries(table)) lines.push(`${tomlKey(k)} = ${tomlValue(v)}`)
  }
  return lines
}

/**
 * 把一条原始配置对象写回配置（回滚专用）。
 *
 * 与 installMcpServer 的区别：不做 spec 归一化，原样恢复基线里存的那一份，
 * 所以能还原 spec 表达不了的额外字段（type / timeout / 自定义键）。
 */
export function restoreMcpEntry(target: McpTargetInfo, name: string, raw: unknown): McpWriteResult {
  if (!target.writable) {
    throw new Error(`${target.agentName} 暂不支持自动写入：${target.note ?? '格式不兼容'}`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('回滚基线内容不是合法的配置对象')
  }
  const entry = raw as Record<string, unknown>
  const existed = existsSync(target.absolutePath)
  const alreadyInstalled = existed && listMcpServers(target).some((s) => s.name === name)
  const backupPath = backupFile(target.absolutePath)

  if (target.format === 'toml') {
    const current = existed ? readFileSync(target.absolutePath, 'utf8') : ''
    const next = upsertTomlSection(current, name, buildTomlLinesFromRaw(name, entry))
    atomicWrite(target.absolutePath, next)
    return {
      agentId: target.agentId,
      configPath: target.absolutePath,
      backupPath,
      action: alreadyInstalled ? 'updated' : 'added',
      verified: listMcpServers(target).some((s) => s.name === name),
    }
  }

  const { data, servers } = readJsonServers(target)
  const nextData = { ...data, [target.key]: { ...servers, [name]: entry } }
  atomicWrite(target.absolutePath, `${JSON.stringify(nextData, null, 2)}\n`)
  return {
    agentId: target.agentId,
    configPath: target.absolutePath,
    backupPath,
    action: alreadyInstalled ? 'updated' : 'added',
    verified: listMcpServers(target).some((s) => s.name === name),
  }
}

/** 从指定 Agent 移除一条 MCP 服务 */
export function removeMcpServer(target: McpTargetInfo, name: string): { backupPath: string | null; removed: boolean } {
  if (!target.writable) throw new Error(`${target.agentName} 暂不支持自动写入`)
  if (!existsSync(target.absolutePath)) return { backupPath: null, removed: false }

  const backupPath = backupFile(target.absolutePath)

  if (target.format === 'toml') {
    const current = readFileSync(target.absolutePath, 'utf8')
    const headerRe = new RegExp(`^\\[mcp_servers\\.${escapeRe(name)}(\\.[^\\]]*)?\\]\\s*$`)
    const lines = current.split('\n')
    const kept: string[] = []
    let skipping = false
    for (const line of lines) {
      const t = line.trim()
      if (t.startsWith('[')) {
        skipping = headerRe.test(t)
      }
      if (!skipping) kept.push(line)
    }
    atomicWrite(target.absolutePath, kept.join('\n').replace(/\n{3,}/g, '\n\n'))
    return { backupPath, removed: true }
  }

  const { data, servers } = readJsonServers(target)
  if (!servers[name]) return { backupPath, removed: false }
  const nextServers = { ...servers }
  delete nextServers[name]
  atomicWrite(target.absolutePath, `${JSON.stringify({ ...data, [target.key]: nextServers }, null, 2)}\n`)
  return { backupPath, removed: true }
}
