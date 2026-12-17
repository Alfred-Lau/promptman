// Local registration only. Never copy the selected directory into app data.
import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, lstatSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

type Registration = { id: string; name: string; parent: string }
let file = ''
let entries: Registration[] = []

export function loadCustomAgents(root: string) {
  file = join(root, 'custom-agents.json')
  entries = []
  if (!existsSync(file)) return
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(data) || !data.every(a => a && typeof a.id === 'string' &&
      /^custom-[a-f0-9-]{36}$/.test(a.id) && typeof a.name === 'string' && typeof a.parent === 'string' &&
      isAbsolute(a.parent) && dirname(a.parent) !== a.parent)) throw Error('Invalid agent registry')
    entries = data
  } catch (error) {
    file = '' // do not overwrite an unreadable registry
    console.warn('[CustomAgents] Could not load registrations', error)
  }
}

function persist(next: Registration[]) {
  if (!file) throw Error('REGISTRY')
  const temp = file + '.tmp-' + randomUUID()
  writeFileSync(temp, JSON.stringify(next, null, 2), { mode: 0o600, flag: 'wx' })
  renameSync(temp, file)
  entries = next
}

function key(path: string) {
  let canonical = resolve(path)
  try { canonical = realpathSync(canonical) } catch { /* missing built-in directory */ }
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical
}

export function saveCustomAgent(input: { id?: string; name: string; parent: string }, reserved: string[]) {
  const name = input.name.trim()
  const raw = input.parent.trim()
  if (!name || name.length > 64 || [...name].some(c => c.charCodeAt(0) < 32)) throw Error('NAME')
  if (input.id !== undefined && !entries.some(a => a.id === input.id)) throw Error('UNKNOWN')
  const path = raw.startsWith('~/') ? join(homedir(), raw.slice(2)) : raw
  if (!isAbsolute(path)) throw Error('PATH')
  let parent: string
  try {
    parent = realpathSync(path)
    if (!lstatSync(parent).isDirectory()) throw Error()
    accessSync(parent, constants.R_OK | constants.X_OK)
  } catch { throw Error('PATH') }
  if (dirname(parent) === parent || key(parent) === key(homedir()) || key(parent) === key(dirname(file))) throw Error('ROOT')
  if (reserved.some(p => key(p) === key(parent)) ||
      entries.some(a => a.id !== input.id && key(a.parent) === key(parent))) throw Error('DUPLICATE')
  const agent = { id: input.id ?? 'custom-' + randomUUID(), name, parent }
  persist([...entries.filter(a => a.id !== input.id), agent])
  return agent.id
}

export function removeCustomAgent(id: string) {
  if (!entries.some(a => a.id === id)) throw Error('UNKNOWN')
  persist(entries.filter(a => a.id !== id))
}

function directory(path: string) {
  try { return !!lstatSync(path, { throwIfNoEntry: false })?.isDirectory() } catch { return false }
}

export function customSkillPaths() {
  return entries.filter(a => directory(a.parent)).map(a => join(a.parent, 'skills')).filter(directory)
}

export function customAgentDefinitions() {
  return entries.map(a => {
    const available = directory(a.parent)
    const configFiles: { label: string; relativePath: string }[] = []
    if (available) {
      try {
        for (const f of readdirSync(a.parent, { withFileTypes: true })) {
          if (!f.isFile() || !/\.(jsonc?|toml|ya?ml|ini|conf)$|^(CLAUDE|AGENTS|GEMINI|RULES)\.md$/i.test(f.name)) continue
          if (/token|secret|credential|password|auth|private|apikey/i.test(f.name)) continue
          configFiles.push({ label: f.name, relativePath: f.name })
        }
      } catch { /* Keep missing/unreadable registrations editable. */ }
    }
    return { ...a, custom: true, available, skillsSubdir: 'skills', configFiles }
  })
}
