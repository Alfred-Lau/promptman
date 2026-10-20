/**
 * Agent 统一网关 — 运行时计量与成本统计（2a/2b 数据底座）
 *
 * 说明：这里只做「计量数据的聚合查询 + 成本折算 + 接入矩阵」，以及网关设置读写。
 * 实际流量转发（gatewayServer.ts）为 G1 独立工程，本模块在 G1 写库后即可出数。
 * 元数据口径与《Agent统一网关与成本统计方案.md》4.1 表结构一致。
 */
import { getDB } from "./sqlitedb";
import { INSTALLABLE_AGENT_DEFINITIONS } from "./agentInstallPaths";
import { store } from "./store";
import { existsSync } from "fs";
import { homedir } from "os";
import { join } from "path";

// ==================== 成本单价表 ====================
// per 1M tokens（USD）。key 为基础模型家族前缀（按 model 名 startsWith 匹配，最长前缀优先）。
export interface PricingEntry {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  source: string // "api" | "subscription"
}
export const MODEL_PRICING: Record<string, PricingEntry> = {
  "claude-opus": { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75, source: "api" },
  "claude-sonnet": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, source: "api" },
  "claude-haiku": { input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1, source: "api" },
  "gpt-5": { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25, source: "api" },
  "gpt-4": { input: 2.5, output: 10, cacheRead: 1.25, cacheWrite: 2.5, source: "api" },
  "deepseek": { input: 0.27, output: 1.1, cacheRead: 0.07, cacheWrite: 0.27, source: "api" },
  "qwen": { input: 0.5, output: 1.5, cacheRead: 0.05, cacheWrite: 0.5, source: "api" },
  "glm": { input: 0.4, output: 1.2, cacheRead: 0.04, cacheWrite: 0.4, source: "api" },
  "kimi": { input: 0.5, output: 1.5, cacheRead: 0.05, cacheWrite: 0.5, source: "api" },
  "gemini": { input: 1.25, output: 5, cacheRead: 0.0025, cacheWrite: 1.25, source: "api" },
};

/** 按 model 名匹配最短参数：返回匹配到的 PricingEntry，未收录返回 undefined。 */
export function lookupPricing(model: string): PricingEntry | undefined {
  const m = model.toLowerCase()
  const keys = Object.keys(MODEL_PRICING).filter((k) => m.startsWith(k))
  if (!keys.length) return undefined
  // 最长前缀优先（claude-sonnet 优先于 claude）
  keys.sort((a, b) => b.length - a.length)
  return MODEL_PRICING[keys[0]]
}

/** 折算一次请求成本（USD）。返回 null 表示单价未知。 */
export function computeCostUsd(row: {
  model: string
  input_tokens?: number
  output_tokens?: number
  cache_read_tokens?: number
  cache_write_tokens?: number
}): number | null {
  const p = lookupPricing(row.model)
  if (!p) return null
  const M = 1_000_000
  return (
    (row.input_tokens ?? 0) * (p.input / M) +
    (row.output_tokens ?? 0) * (p.output / M) +
    (row.cache_read_tokens ?? 0) * (p.cacheRead / M) +
    (row.cache_write_tokens ?? 0) * (p.cacheWrite / M)
  )
}

// ==================== 网关设置 ====================

export interface GatewaySettings {
  enabled: boolean
  port: number
  allowUnknown: boolean
  keys: Array<{ key: string; agentId: string; label: string; createdAt: string }>
}
export async function getGatewaySettings(): Promise<GatewaySettings> {
  const s = await store.getSettings()
  const g = s.gateway
  return {
    enabled: g?.enabled ?? false,
    port: g?.port ?? 38473,
    allowUnknown: g?.allowUnknown ?? false,
    keys: g?.keys ?? [],
  }
}
export async function updateGatewaySettings(patch: Partial<GatewaySettings>): Promise<GatewaySettings> {
  const cur = await getGatewaySettings()
  const next: GatewaySettings = {
    enabled: patch.enabled ?? cur.enabled,
    port: patch.port ?? cur.port,
    allowUnknown: patch.allowUnknown ?? cur.allowUnknown,
    keys: patch.keys ?? cur.keys,
  }
  await store.updateSettings({ gateway: next })
  return next
}

// ==================== 聚合查询 ====================

export interface UsageRow {
  agentId: string
  model: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costUsd: number | null
  estimated: boolean
  latencyMs: number | null
  status: string
  errorCode: string | null
  ts: number
}

// 时间窗口（ms epoch，本机时区当月/当周起始由调用方传绝对边界）
export interface UsageWindow {
  monthStart: number // 本月起始 ms
  weekStart: number  // 近 7 天起始 ms
  monthCost: number | null
  weekCost: number | null
  totalTokens: { input: number; output: number; cacheRead: number; cacheWrite: number }
  callCount: number
  estimatedCount: number
  errorCount: number
}

export interface UsageByAgent {
  agentId: string
  model: string
  callCount: number
  costUsd: number | null
  inputTokens: number
  outputTokens: number
}

// ==================== 落库（由 gatewayServer.ts 在每次转发结束后写入） ====================

export interface InsertGatewayUsageInput {
  agentId: string
  model: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  estimated: boolean        // 1 = usage 为本地估算（上游未返回真实用量）
  latencyMs?: number | null
  status?: "ok" | "error" | "aborted"
  errorCode?: string | null
  ts?: number               // 默认 Date.now()
}

/** 网关每完成一次转发后调用：折算成本并写入 gateway_usage 行。 */
export function insertGatewayUsage(row: InsertGatewayUsageInput): void {
  const db = getDB()
  const costUsd = computeCostUsd({
    model: row.model,
    input_tokens: row.inputTokens,
    output_tokens: row.outputTokens,
    cache_read_tokens: row.cacheReadTokens,
    cache_write_tokens: row.cacheWriteTokens,
  })
  db.prepare(
    `INSERT INTO gateway_usage
       (agent_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
        cost_usd, estimated, latency_ms, status, error_code, ts)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.agentId,
    row.model,
    row.inputTokens,
    row.outputTokens,
    row.cacheReadTokens,
    row.cacheWriteTokens,
    costUsd,
    row.estimated ? 1 : 0,
    row.latencyMs ?? null,
    row.status ?? "ok",
    row.errorCode ?? null,
    row.ts ?? Date.now(),
  )
}

function readRows(where: string, params: unknown[]): UsageRow[] {
  const db = getDB()
  const rows = db
    .prepare(
      `SELECT agent_id AS agentId, model, input_tokens AS inputTokens,
              output_tokens AS outputTokens, cache_read_tokens AS cacheReadTokens,
              cache_write_tokens AS cacheWriteTokens, cost_usd AS costUsd,
              estimated, latency_ms AS latencyMs, status, error_code AS errorCode, ts
       FROM gateway_usage ${where} ORDER BY ts DESC`,
    )
    .all(...params) as Array<Record<string, unknown>>
  return rows.map((r) => ({
    agentId: String(r.agentId),
    model: String(r.model),
    inputTokens: Number(r.inputTokens) || 0,
    outputTokens: Number(r.outputTokens) || 0,
    cacheReadTokens: Number(r.cacheReadTokens) || 0,
    cacheWriteTokens: Number(r.cacheWriteTokens) || 0,
    costUsd: r.costUsd === null || r.costUsd === undefined ? null : Number(r.costUsd),
    estimated: !!r.estimated,
    latencyMs: r.latencyMs === null || r.latencyMs === undefined ? null : Number(r.latencyMs),
    status: String(r.status),
    errorCode: r.errorCode === null || r.errorCode === undefined ? null : String(r.errorCode),
    ts: Number(r.ts),
  }))
}

/** 返回窗口内全部请求行，供前端聚合（表数据量小，直接全量查后前端算）。 */
export function listUsage(agentId?: string, sinceMs?: number): UsageRow[] {
  const clauses: string[] = []
  const params: unknown[] = []
  if (agentId) {
    clauses.push("agent_id = ?")
    params.push(agentId)
  }
  if (sinceMs) {
    clauses.push("ts >= ?")
    params.push(sinceMs)
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""
  return readRows(where, params)
}

export interface GatewayUsageSummary {
  enabled: boolean
  port: number
  agentCount: number       // 可接入（安装）Agent 数
  connectedCount: number   // 有 usage 记录的 Agent 数
  window: UsageWindow
  byAgent: UsageByAgent[]
  byModel: Array<{ model: string; callCount: number; costUsd: number | null }>
  daily: Array<{ day: string; callCount: number; costUsd: number | null }> // 近 30 天
}

function monthStartMs(): number {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime()
}
function weekStartMs(): number {
  return Date.now() - 7 * 24 * 3600 * 1000
}
function sumCost(rows: UsageRow[]): number | null {
  let sum = 0
  let known = false
  for (const r of rows) {
    if (r.costUsd !== null) {
      sum += r.costUsd
      known = true
    }
  }
  return known ? sum : null
}

export async function usageSummary(agentId?: string): Promise<GatewayUsageSummary> {
  const g = await getGatewaySettings()
  const ms = monthStartMs()
  const ws = weekStartMs()
  const monthRows = listUsage(agentId, ms)
  const weekRows = monthRows.filter((r) => r.ts >= ws)

  // byAgent（仅考虑当月）
  const byAgentMap = new Map<string, UsageByAgent>()
  for (const r of monthRows) {
    const e = byAgentMap.get(r.agentId) ?? {
      agentId: r.agentId,
      model: r.model,
      callCount: 0,
      costUsd: null,
      inputTokens: 0,
      outputTokens: 0,
    }
    e.callCount += 1
    e.inputTokens += r.inputTokens
    e.outputTokens += r.outputTokens
    if (r.costUsd !== null) {
      e.costUsd = (e.costUsd ?? 0) + r.costUsd
    }
    byAgentMap.set(r.agentId, e)
  }
  const byAgent = [...byAgentMap.values()].sort((a, b) => (b.costUsd ?? 0) - (a.costUsd ?? 0))

  // byModel（全窗当月）
  const byModelMap = new Map<string, { callCount: number; costUsd: number | null }>()
  for (const r of monthRows) {
    const e = byModelMap.get(r.model) ?? { callCount: 0, costUsd: null }
    e.callCount += 1
    if (r.costUsd !== null) e.costUsd = (e.costUsd ?? 0) + r.costUsd
    byModelMap.set(r.model, e)
  }
  const byModel = [...byModelMap.entries()]
    .map(([model, v]) => ({ model, ...v }))
    .sort((a, b) => (b.costUsd ?? 0) - (a.costUsd ?? 0))

  // daily 近 30 天（无数据天补零）
  const DAY = 24 * 3600 * 1000
  const dailyMap = new Map<string, { callCount: number; costUsd: number | null }>()
  const monthRowsAll = listUsage(agentId, Date.now() - 30 * DAY)
  for (const r of monthRowsAll) {
    const day = new Date(r.ts).toISOString().slice(0, 10)
    const e: { callCount: number; costUsd: number | null } =
      dailyMap.get(day) ?? { callCount: 0, costUsd: null }
    e.callCount += 1
    if (r.costUsd !== null) e.costUsd = (e.costUsd ?? 0) + r.costUsd
    dailyMap.set(day, e)
  }
  const daily: Array<{ day: string; callCount: number; costUsd: number | null }> = []
  for (let i = 29; i >= 0; i--) {
    const day = new Date(Date.now() - i * DAY).toISOString().slice(0, 10)
    const d = dailyMap.get(day)
    daily.push(d ? { day, ...d } : { day, callCount: 0, costUsd: null })
  }

  const connected = new Set(monthRows.map((r) => r.agentId))
  const installed = INSTALLABLE_AGENT_DEFINITIONS.filter((d) => existsSync(expandHome(d.parent))).length

  return {
    enabled: g.enabled,
    port: g.port,
    agentCount: installed,
    connectedCount: connected.size,
    window: {
      monthStart: ms,
      weekStart: ws,
      monthCost: sumCost(monthRows),
      weekCost: sumCost(weekRows),
      totalTokens: {
        input: monthRows.reduce((s, r) => s + r.inputTokens, 0),
        output: monthRows.reduce((s, r) => s + r.outputTokens, 0),
        cacheRead: monthRows.reduce((s, r) => s + r.cacheReadTokens, 0),
        cacheWrite: monthRows.reduce((s, r) => s + r.cacheWriteTokens, 0),
      },
      callCount: monthRows.length,
      estimatedCount: monthRows.filter((r) => r.estimated).length,
      errorCount: monthRows.filter((r) => r.status !== "ok").length,
    },
    byAgent,
    byModel,
    daily,
  }
}

function expandHome(p: string): string {
  if (p.startsWith("~")) return join(homedir(), p.slice(2))
  return p
}

// ==================== 接入矩阵（网关视角） ====================
// 基于 agentInstallPaths 的定义 + 网关方案三的接入矩阵共识。
export interface GatewayAgentStatus {
  agentId: string
  name: string
  installed: boolean
  level: "connectable" | "experimental" | "unsupported"
  method: string // 接入方式简述
}

export type GatewayLevel = "connectable" | "experimental" | "unsupported"

export const GATEWAY_AGENT_LEVELS: Record<string, GatewayLevel> = {
  claude: "connectable",
  codex: "connectable",
  opencode: "connectable",
  gemini: "experimental",
  kiro: "experimental",
  copilot: "unsupported",
  cursor: "unsupported",
  windsurf: "unsupported",
  trae: "unsupported",
  devin: "unsupported",
}

export function gatewayAgentMatrix(): GatewayAgentStatus[] {
  return INSTALLABLE_AGENT_DEFINITIONS.map((def) => ({
    agentId: def.id,
    name: def.name,
    installed: existsSync(expandHome(def.parent)),
    level: GATEWAY_AGENT_LEVELS[def.id] ?? "experimental",
    method: methodText(def.id),
  }))
}

function methodText(id: string): string {
  switch (id) {
    case "claude":
      return "settings.json env: ANTHROPIC_BASE_URL + pmk key"
    case "codex":
      return "config.toml model_providers"
    case "opencode":
      return "opencode.json provider"
    case "gemini":
      return "settings.json env（支持有限）"
    case "kiro":
      return "内置签名，暂不支持"
    case "copilot":
    case "cursor":
    case "windsurf":
    case "trae":
    case "devin":
      return "封闭/订阅后端，无法计量"
    default:
      return ""
  }
}