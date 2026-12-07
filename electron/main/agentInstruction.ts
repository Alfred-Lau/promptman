import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { join, delimiter } from 'path'
import { homedir } from 'os'
import { readdirSync } from 'fs'
import { getMainWindow } from './window'
import { createInstructionJobs } from './agentInstructionJobs'
import type { InstructionAgent, InstructionExecutor } from '../shared/agentInstruction'

type Execute = (command: string, args: string[], timeout?: number) => Promise<string>
type Installer = InstructionExecutor & {
  run(command: string, args: string[], timeout?: number, environment?: Partial<NodeJS.ProcessEnv>): Promise<string>
  detectAgents(execute: Execute): Promise<{ id: InstructionAgent; label: string }[]>
  installTarget: (target: ReturnType<InstructionExecutor['parseRequest']>, options: { execute?: Execute; progress(message: string): void }) => ReturnType<InstructionExecutor['installTarget']>
}

/** Finder-launched macOS apps often lack the terminal PATH, especially nvm. */
export function agentCommandPath(): string {
  const paths = [process.env.PATH || '', join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
  try {
    const root = join(homedir(), '.nvm', 'versions', 'node')
    for (const version of readdirSync(root).filter((name) => /^v\d+\.\d+\.\d+$/.test(name)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))) paths.push(join(root, version, 'bin'))
  } catch { /* nvm is optional */ }
  return paths.filter(Boolean).join(delimiter)
}

export function registerAgentInstructionIPC() {
  let installer: Installer | undefined
  const load = () => {
    if (!installer) {
      const filename = app.isPackaged ? join(process.resourcesPath, 'cli', 'agent-install.js') : join(app.getAppPath(), 'cli', 'agent-install.js')
      // Shared with the bundled CLI; no HTTP bridge or extra process is required.
      installer = require(filename) as Installer
    }
    return installer
  }
  const execute: Execute = (command, args, timeout) => load().run(command, args, timeout, { PATH: agentCommandPath() })
  const jobs = createInstructionJobs({
    parseRequest: (text, agent) => load().parseRequest(text, agent),
    installTarget: (target, options) => load().installTarget(target, { ...options, execute }),
  })
  function owner(event: IpcMainInvokeEvent) {
    const main = getMainWindow()
    if (!main || main.webContents !== event.sender || event.senderFrame !== event.sender.mainFrame) throw new Error('只允许桌面主窗口执行本地安装')
    return event.sender.id
  }
  ipcMain.handle('skill:instruction:agents', async (event) => {
    try { owner(event); return { success: true, data: await load().detectAgents(execute) } }
    catch (error) { return { success: false, error: error instanceof Error ? error.message : String(error) } }
  })
  ipcMain.handle('skill:instruction:start', (event, input) => {
    try { return { success: true, data: jobs.start(owner(event), input) } }
    catch (error) { return { success: false, error: error instanceof Error ? error.message : String(error) } }
  })
  ipcMain.handle('skill:instruction:status', (event, id?: string) => {
    try { return { success: true, data: jobs.status(owner(event), id) } }
    catch (error) { return { success: false, error: error instanceof Error ? error.message : String(error) } }
  })
}
