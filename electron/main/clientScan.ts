import { basename, relative } from 'node:path'
import { access, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { listInstallableAgents } from './agentInstallPaths'
import { listMcpTargets } from './agentMcpPaths'
import { listRuleFiles } from './agentFileOps'
import { syncPromptsFromCustomPaths } from './promptPathSync'
import { syncAgentSkillsFromCustomPaths } from './skillPathSync'

async function fileStatus(path: string) {
  try {
    if (!(await stat(path)).isFile()) return 'unreadable'
    await access(path, constants.R_OK)
    return 'readable'
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable'
  }
}

export async function scanAgentFiles(agents = listInstallableAgents()) {
  const targets = listMcpTargets()
  const ids = new Set([...agents.map(a => a.id), ...targets.map(t => t.agentId)])
  return Promise.all([...ids].map(async id => {
    const agent = agents.find(a => a.id === id)
    const mcp = targets.find(t => t.agentId === id)
    const paths = new Map<string, string>()
    for (const file of agent?.configFiles ?? []) paths.set(file.absolutePath, 'Config')
    for (const rule of await listRuleFiles(id)) {
      if (rule.exists || paths.has(rule.absolutePath)) paths.set(rule.absolutePath, 'Rule')
    }
    if (mcp) paths.set(mcp.absolutePath, paths.has(mcp.absolutePath) ? 'Config / MCP' : 'MCP')
    const files = await Promise.all([...paths].map(async ([path, kind]) => ({ path, kind, status: await fileStatus(path) })))
    return { id, name: agent?.name ?? mcp!.agentName, installed: !!(agent?.installed || mcp?.agentInstalled),
      skillsDir: agent?.skillsDirExists ? agent.skillsPath : null, files }
  }))
}

// The Agent workspace uses the scanner's rule and MCP paths as well as the
// default config manifest. MCP-only clients remain in the MCP manager.
export async function localAgentInventory() {
  const agents = listInstallableAgents()
  const checks = await scanAgentFiles(agents)
  return agents.map(agent => {
    const check = checks.find(row => row.id === agent.id)!
    const configFiles = check.files.map(file => ({
      absolutePath: file.path,
      relativePath: relative(agent.parentPath, file.path),
      label: basename(file.path),
      exists: file.status !== 'missing',
    }))
    return { ...agent, installed: check.installed, configFiles }
  })
}

async function collect<T>(task: () => Promise<T>) {
  try { return { value: await task() } }
  catch (err) { return { error: err instanceof Error ? err.message : String(err) } }
}

async function runScan() {
  const agents = await collect(() => scanAgentFiles())
  const prompts = await collect(syncPromptsFromCustomPaths)
  const skills = await collect(syncAgentSkillsFromCustomPaths)
  return { agents, prompts, skills, time: Date.now() }
}

export type ScanReport = Awaited<ReturnType<typeof runScan>>
let latest: ScanReport | undefined
let pending: Promise<ScanReport> | undefined
export function lastScan() { return latest }
export function scanClient() {
  pending = (pending ?? Promise.resolve()).then(runScan, runScan).then(report => latest = report)
  return pending
}
