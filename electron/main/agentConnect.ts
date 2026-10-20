/**
 * G1 — Agent 统一网关「接入管理」
 *
 * 负责把本机 Claude Code / Codex / OpenCode 指向网关：
 *   - 虚拟 key 管理：按 agentId 生成/复用网关虚拟 key（settings.gateway.keys）
 *   - 配置片段生成：返回可直接复制的手动接入片段（含 key 与端口）
 *   - Claude 一键接入：合并写 ~/.claude/settings.json（写前备份，支持回退）
 *   - 回退：从本地备份目录恢复被改写的配置文件
 *
 * 安全约定：只写入本项目负责的字段（env / provider 段），写前始终备份到
 * ~/.promptman/gateway-backups/<agentId>-<ts>-<file>；回退从该备份恢复。
 */
import { randomBytes } from "crypto"
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "fs"
import { homedir } from "os"
import { join } from "path"
import { getGatewaySettings, updateGatewaySettings } from "./gatewayUsage"

const BACKUP_ROOT = join(homedir(), ".promptman", "gateway-backups")

function expandHome(p: string): string {
  return p.startsWith("~") ? join(homedir(), p.slice(2)) : p
}
function tsName(): string {
  return new Date().toISOString().replace(/[:.]/g, "-")
}

// ---------------- 虚拟 key 管理 ----------------

function makeKey(agentId: string): string {
  return `pm-${agentId}-${randomBytes(6).toString("base64url")}`
}

/** 取该 agent 已有虚拟 key；没有则生成并写入 settings.gateway.keys。 */
export async function getOrCreateVirtualKey(
  agentId: string,
): Promise<{ key: string; agentId: string; label: string; createdAt: string; isNew: boolean }> {
  const g = await getGatewaySettings()
  const existing = (g.keys ?? []).find((k) => k.agentId === agentId)
  if (existing) {
    return { ...existing, isNew: false }
  }
  const keyObj = {
    key: makeKey(agentId),
    agentId,
    label: agentId,
    createdAt: new Date().toISOString(),
  }
  await updateGatewaySettings({ keys: [...(g.keys ?? []), keyObj] })
  return { ...keyObj, isNew: true }
}

/** 删除某 agent 的虚拟 key（断开接入时可调用）。 */
export async function removeVirtualKey(agentId: string): Promise<boolean> {
  const g = await getGatewaySettings()
  const next = (g.keys ?? []).filter((k) => k.agentId !== agentId)
  if (next.length === (g.keys ?? []).length) return false
  await updateGatewaySettings({ keys: next })
  return true
}

// ---------------- 备份与回退 ----------------

function ensureBackupDir(): void {
  mkdirSync(BACKUP_ROOT, { recursive: true })
}

function backupFileName(agentId: string, file: string): string {
  const base = file.split("/").pop() ?? file
  ensureBackupDir()
  return join(BACKUP_ROOT, `${agentId}-${tsName()}-${base}`)
}

/** 若目标文件存在，先复制到备份目录，返回备份路径（无源文件返回 null）。 */
function backupIfExists(agentId: string, abs: string): string | null {
  if (!existsSync(abs)) return null
  const dest = backupFileName(agentId, abs)
  copyFileSync(abs, dest)
  return dest
}

/** 从备份恢复配置（覆盖到原文件所在目录）。 */
export async function revertFromBackup(backupPath: string): Promise<{ ok: boolean; error?: string }> {
  if (!backupPath || !existsSync(backupPath)) {
    return { ok: false, error: "备份文件不存在" }
  }
  // 备份名形如 <agentId>-<ts>-<basename>，原文件放回 agent 目录？这里交给调用方传 target
  return { ok: false, error: "需要目标路径" }
}

/** 列出某 agent 的可用备份（供回退 UI）。 */
export function listAgentBackups(agentId: string): Array<{ path: string; time: string }> {
  if (!existsSync(BACKUP_ROOT)) return []
  try {
    const files = readFileSyncSyncDir(agentId)
    return files
  } catch {
    return []
  }
}

function readFileSyncSyncDir(agentId: string): Array<{ path: string; time: string }> {
  const out: Array<{ path: string; time: string }> = []
  for (const f of readdirSync(BACKUP_ROOT)) {
    if (!f.startsWith(`${agentId}-`)) continue
    const full = join(BACKUP_ROOT, f)
    out.push({ path: full, time: statSync(full).mtime.toISOString() })
  }
  return out.sort((a, b) => (a.time < b.time ? 1 : -1))
}

// ---------------- 接入片段（复制用） ----------------

/** 生成可复制的接入配置片段（纯文本）。 */
export async function buildAgentSnippet(agentId: string): Promise<{ key: string; port: number; snippet: string }> {
  const g = await getGatewaySettings()
  const port = g.port || 38473
  const { key } = await getOrCreateVirtualKey(agentId)
  const base = `http://127.0.0.1:${port}`
  let snippet = ""
  if (agentId === "claude") {
    snippet = `// ~/.claude/settings.json
{
  "env": {
    "ANTHROPIC_BASE_URL": "${base}",
    "ANTHROPIC_AUTH_TOKEN": "${key}"
  }
}`
  } else if (agentId === "codex") {
    snippet = `# ~/.codex/config.toml
[model_providers.promptman]
name = "PromptMan Gateway"
base_url = "${base}/v1"
env_key = "PROMPTMAN_API_KEY"
wire_api = "chat"

# 并在 shell 配置中导出：
# export PROMPTMAN_API_KEY="${key}"
# 然后将 profile 的 model 指向 promptman 下的模型（如 qwen3.6-plus）`
  } else if (agentId === "opencode") {
    snippet = `// ~/.config/opencode/opencode.json
{
  "provider": {
    "promptman": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "PromptMan Gateway",
      "options": {
        "baseURL": "${base}/v1",
        "apiKey": "${key}"
      },
      "models": {
        "qwen3.6-plus": { "name": "gateway-qwen" }
      }
    }
  }
}`
  } else {
    snippet = `# ${agentId} 暂未提供一键接入模板`
  }
  return { key, port, snippet }
}

// ---------------- Claude 一键接入 ----------------

const CLAUDE_SETTINGS = "~/.claude/settings.json"

export interface ConnectClaudeResult {
  ok: boolean
  key: string
  port: number
  settingsPath: string
  backupPath: string | null
  error?: string
}

/** 合并写 ~/.claude/settings.json（保留已存在字段，仅覆盖/新增 env 的网关项），写前备份。 */
export async function connectClaude(): Promise<ConnectClaudeResult> {
  const g = await getGatewaySettings()
  const port = g.port || 38473
  const { key } = await getOrCreateVirtualKey("claude")
  const abs = expandHome(CLAUDE_SETTINGS)

  const backupPath = backupIfExists("claude", abs)
  mkdirSync(expandHome("~/.claude"), { recursive: true })

  let next: Record<string, unknown>
  if (existsSync(abs)) {
    try {
      const cur = JSON.parse(readFileSync(abs, "utf8") || "{}") as Record<string, unknown>
      next = cur
    } catch {
      next = {}
    }
  } else {
    next = {}
  }
  const env = (next.env && typeof next.env === "object" ? (next.env as Record<string, string>) : {})
  env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}`
  env.ANTHROPIC_AUTH_TOKEN = key
  next.env = env

  writeFileSync(abs, JSON.stringify(next, null, 2) + "\n")
  return { ok: true, key, port, settingsPath: abs, backupPath }
}

/** 用备份覆盖回原文件（需原目标路径）。 */
export async function revertClaudeBackup(backupPath: string, targetPath: string): Promise<{ ok: boolean; error?: string }> {
  if (!backupPath || !existsSync(backupPath)) return { ok: false, error: "备份不存在" }
  copyFileSync(backupPath, targetPath)
  return { ok: true }
}