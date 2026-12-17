/**
 * 已知 AI Agent 的 MCP 配置文件路径与格式定义
 *
 * 与 agentInstallPaths.ts 的区别：
 * - 那边管的是 Skill 目录（~/.claude/skills）
 * - 这边管的是 MCP 服务配置（~/.claude.json 的 mcpServers）
 *
 * 各 Agent 的 MCP 配置格式差异很大，必须逐一定义：
 * - json  : {"mcpServers": {"name": {"command": "...", "args": []}}}
 * - toml  : [mcp_servers.name] / command = "..." / args = []
 * - jsonc : OpenCode 用 "mcp" 键，command 是数组，且带 type: local/remote
 *
 * 路径按平台分支；writable=false 表示格式暂不支持安全写入（保留只读展示）。
 */
import { existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'

export type McpConfigFormat = 'json' | 'jsonc' | 'toml'

export interface McpTargetDefinition {
  /** 稳定 ID，与 skill 安装清单里的 agentId 对齐 */
  agentId: string
  /** 展示名称 */
  agentName: string
  /** 配置文件路径模板（~ 开头） */
  configPath: string
  /** 文件格式 */
  format: McpConfigFormat
  /** JSON/JSONC 存放服务列表的顶层键；toml 固定为 mcp_servers */
  key: string
  /** 该 Agent 是否已安装（用于置灰） */
  installDir: string
  /** 是否支持写入 */
  writable: boolean
  /** 只读或不支持时的原因说明 */
  note?: string
}

export interface McpTargetInfo extends McpTargetDefinition {
  /** 解析 ~ 后的绝对路径 */
  absolutePath: string
  /** 配置文件是否已存在 */
  exists: boolean
  /** Agent 安装目录是否存在 */
  agentInstalled: boolean
}

const isWin = process.platform === 'win32'
const isMac = process.platform === 'darwin'

/** 跨平台的应用支持目录 */
function appSupport(appName: string): string {
  if (isMac) return `~/Library/Application Support/${appName}`
  if (isWin) return `~/%APPDATA%/${appName}`
  return `~/.config/${appName}`
}

/**
 * 已知 MCP 配置目标。顺序即前端展示顺序。
 */
export const MCP_TARGET_DEFINITIONS: readonly McpTargetDefinition[] = [
  {
    agentId: 'claude',
    agentName: 'Claude Code',
    configPath: '~/.claude.json',
    format: 'json',
    key: 'mcpServers',
    installDir: '~/.claude',
    writable: true,
  },
  {
    agentId: 'cursor',
    agentName: 'Cursor',
    configPath: '~/.cursor/mcp.json',
    format: 'json',
    key: 'mcpServers',
    installDir: '~/.cursor',
    writable: true,
  },
  {
    agentId: 'codex',
    agentName: 'Codex',
    configPath: '~/.codex/config.toml',
    format: 'toml',
    key: 'mcp_servers',
    installDir: '~/.codex',
    writable: true,
  },
  {
    agentId: 'gemini',
    agentName: 'Gemini CLI',
    configPath: '~/.gemini/settings.json',
    format: 'json',
    key: 'mcpServers',
    installDir: '~/.gemini',
    writable: true,
  },
  {
    agentId: 'kiro',
    agentName: 'Kiro',
    configPath: '~/.kiro/settings/mcp.json',
    format: 'json',
    key: 'mcpServers',
    installDir: '~/.kiro',
    writable: true,
  },
  {
    agentId: 'windsurf',
    agentName: 'Windsurf',
    configPath: '~/.codeium/windsurf/mcp_config.json',
    format: 'json',
    key: 'mcpServers',
    installDir: '~/.codeium/windsurf',
    writable: true,
  },
  {
    agentId: 'opencode',
    agentName: 'OpenCode',
    configPath: '~/.config/opencode/opencode.jsonc',
    format: 'jsonc',
    key: 'mcp',
    installDir: '~/.config/opencode',
    writable: false,
    note: 'OpenCode 用 JSONC，写回会丢注释，暂只读',
  },
  {
    agentId: 'trae',
    agentName: 'Trae',
    configPath: `${appSupport('Trae')}/User/mcp.json`,
    format: 'json',
    key: 'mcpServers',
    installDir: isWin ? '~/%APPDATA%/Trae' : appSupport('Trae'),
    writable: true,
  },
  {
    agentId: 'claude-desktop',
    agentName: 'Claude Desktop',
    configPath: `${appSupport('Claude')}/claude_desktop_config.json`,
    format: 'json',
    key: 'mcpServers',
    installDir: appSupport('Claude'),
    writable: true,
  },
]

/** 把 ~ 开头的路径解析成绝对路径 */
export function resolveHomePath(p: string): string {
  if (isWin && p.startsWith('~/%APPDATA%/')) {
    return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), p.slice('~/%APPDATA%/'.length))
  }
  if (p.startsWith('~/')) return join(homedir(), p.slice(2))
  return p
}

/** 探测全部 MCP 配置目标 */
export function listMcpTargets(): McpTargetInfo[] {
  return MCP_TARGET_DEFINITIONS.map((def) => {
    const absolutePath = resolveHomePath(def.configPath)
    const installDir = resolveHomePath(def.installDir)
    return {
      ...def,
      absolutePath,
      exists: existsSync(absolutePath),
      agentInstalled: existsSync(installDir),
    }
  })
}

/** 按 agentId 取单个目标 */
export function getMcpTarget(agentId: string): McpTargetInfo | null {
  return listMcpTargets().find((t) => t.agentId === agentId) ?? null
}
