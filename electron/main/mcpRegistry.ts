/**
 * MCP 官方注册表（registry.modelcontextprotocol.io）查询
 *
 * 只做一件事：把注册表里的条目翻译成「可以直接写进各 Agent 配置」的
 * 启动命令，省掉用户手抄 npx / uvx 参数和必填环境变量。
 *
 * 注册表返回的是 packages[]（npm/pypi/oci）+ remotes[]（streamable-http/sse），
 * 同一个 server 可能有多个版本，请求时带 version=latest 让服务端去重。
 */

const REGISTRY_BASE = 'https://registry.modelcontextprotocol.io/v0/servers'
const REQUEST_TIMEOUT_MS = 15000

export interface RegistryEnvVar {
  name: string
  description: string
  required: boolean
  secret: boolean
  defaultValue?: string
}

export interface RegistryServerCandidate {
  /** 注册表里的唯一名，例如 io.github.bytedance/mcp-server-filesystem */
  name: string
  title: string
  description: string
  version: string
  repository?: string
  /** 建议写进配置的服务名（从 name 清洗而来，可被用户改写） */
  suggestedName: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  url?: string
  envVars: RegistryEnvVar[]
  /** npm / pypi / oci / remote，用于在 UI 上标注来源 */
  source: string
}

export interface RegistrySearchResult {
  items: RegistryServerCandidate[]
  nextCursor?: string
  total?: number
}

interface RawPackage {
  registryType?: string
  identifier?: string
  version?: string
  runtimeHint?: string
  transport?: { type?: string }
  runtimeArguments?: Array<{ type?: string; value?: string; valueHint?: string }>
  packageArguments?: Array<{ type?: string; value?: string; valueHint?: string }>
  environmentVariables?: Array<{
    name?: string
    description?: string
    isRequired?: boolean
    isSecret?: boolean
    default?: string
  }>
}

interface RawRemote {
  type?: string
  url?: string
}

interface RawServer {
  name?: string
  title?: string
  description?: string
  version?: string
  repository?: { url?: string }
  packages?: RawPackage[]
  remotes?: RawRemote[]
}

/** 从 registry 名字里提取一个短、可用作配置键的服务名 */
export function suggestServerName(registryName: string): string {
  const tail = registryName.split('/').pop() ?? registryName
  let name = tail
    .toLowerCase()
    .replace(/^mcp[-_]server[-_]/, '')
    .replace(/^mcp[-_]/, '')
    .replace(/[-_]server$/, '')
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '')
  if (!name) name = 'mcp-server'
  return name
}

/** 各 registryType 的默认运行器（注册表里 runtimeHint 经常是空的） */
function defaultRuntime(registryType: string): { command: string; preArgs: string[] } | null {
  switch (registryType) {
    case 'npm':
      return { command: 'npx', preArgs: ['-y'] }
    case 'pypi':
      return { command: 'uvx', preArgs: [] }
    case 'oci':
      return { command: 'docker', preArgs: ['run', '-i', '--rm'] }
    case 'nuget':
      return { command: 'dnx', preArgs: [] }
    default:
      return null
  }
}

function positionalValues(
  list: Array<{ type?: string; value?: string }> | undefined,
): string[] {
  if (!Array.isArray(list)) return []
  return list
    .filter((item) => item?.type === 'positional' && typeof item.value === 'string')
    .map((item) => item.value as string)
}

/** 把一个 registry server 条目翻译成启动参数 */
function toCandidate(raw: RawServer): RegistryServerCandidate | null {
  const name = raw.name
  if (!name) return null

  const base = {
    name,
    title: raw.title || suggestServerName(name),
    description: raw.description || '',
    version: raw.version || '',
    repository: raw.repository?.url,
    suggestedName: suggestServerName(name),
  }

  // 优先 stdio 包（能直接落到配置文件里）
  const packages = Array.isArray(raw.packages) ? raw.packages : []
  for (const pkg of packages) {
    const registryType = pkg.registryType ?? ''
    const identifier = pkg.identifier
    if (!identifier) continue
    const transportType = pkg.transport?.type ?? 'stdio'
    if (transportType !== 'stdio') continue

    const runtime = defaultRuntime(registryType)
    if (!runtime) continue

    const hint = pkg.runtimeHint?.trim()
    const command = hint && /^[a-zA-Z0-9._-]+$/.test(hint) ? hint : runtime.command
    // npx 不带 -y 会卡在交互确认，默认参数一律补上
    const preArgs = runtime.preArgs
    // 注册表有时把 -y 也写进 runtimeArguments，与默认参数重复，这里去一次
    const runtimeArgs = positionalValues(pkg.runtimeArguments).filter(
      (value) => !preArgs.includes(value),
    )
    const args = [
      ...preArgs,
      ...runtimeArgs,
      identifier,
      ...positionalValues(pkg.packageArguments),
    ]

    return {
      ...base,
      transport: 'stdio',
      command,
      args,
      source: registryType || 'stdio',
      envVars: (pkg.environmentVariables ?? [])
        .filter((env) => typeof env?.name === 'string' && env.name)
        .map((env) => ({
          name: env.name as string,
          description: env.description ?? '',
          required: Boolean(env.isRequired),
          secret: Boolean(env.isSecret),
          defaultValue: env.default,
        })),
    }
  }

  // 没有可用 stdio 包时退回远程地址
  const remotes = Array.isArray(raw.remotes) ? raw.remotes : []
  const remote = remotes.find((item) => typeof item?.url === 'string' && item.url)
  if (remote?.url) {
    return {
      ...base,
      transport: 'http',
      url: remote.url,
      source: remote.type || 'remote',
      envVars: [],
    }
  }

  return null
}

export async function searchMcpRegistry(
  query: string,
  limit = 20,
): Promise<RegistrySearchResult> {
  const params = new URLSearchParams()
  const keyword = query.trim()
  if (keyword) params.set('search', keyword)
  params.set('limit', String(Math.min(Math.max(limit, 1), 50)))
  params.set('version', 'latest')

  let response: Response
  try {
    response = await fetch(`${REGISTRY_BASE}?${params.toString()}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { accept: 'application/json' },
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : '网络错误'
    throw new Error(`无法访问 MCP 注册表：${reason}`)
  }

  if (!response.ok) {
    throw new Error(`MCP 注册表返回 ${response.status}，请稍后再试`)
  }

  const payload = (await response.json()) as {
    servers?: Array<{ server?: RawServer }>
    metadata?: { nextCursor?: string; count?: number }
  }

  const items: RegistryServerCandidate[] = []
  const seen = new Set<string>()
  for (const entry of payload.servers ?? []) {
    const candidate = entry?.server ? toCandidate(entry.server) : null
    if (!candidate) continue
    // 同名同版本只留一条（服务端偶尔仍会返回多版本）
    const key = `${candidate.name}@${candidate.version}`
    if (seen.has(key)) continue
    seen.add(key)
    items.push(candidate)
  }

  return {
    items,
    nextCursor: payload.metadata?.nextCursor,
    total: payload.metadata?.count,
  }
}
