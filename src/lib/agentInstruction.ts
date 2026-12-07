import { getElectronAPI } from './electron'
import type { InstructionAgent, InstructionJob } from '../../electron/shared/agentInstruction'

export class InstructionRequestError extends Error {}
export class DesktopRestartRequiredError extends Error {
  constructor() {
    super('桌面主进程尚未加载一句话安装功能。请保存内容，完整退出 PromptMan 后重新启动；仅刷新界面无效。开发环境请停止原进程后重新运行 pnpm dev。')
    this.name = 'DesktopRestartRequiredError'
  }
}
let incompatibleBridge: ReturnType<typeof getElectronAPI> | null = null

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const bridge = getElectronAPI()
  if (!bridge.capabilities?.agentInstruction || incompatibleBridge === bridge) throw new DesktopRestartRequiredError()
  let result: { success: boolean; data: T; error?: string }
  try {
    result = await bridge.invoke(channel, ...args)
  } catch (error) {
    if (/No handler registered for ['"]skill:instruction:/.test(error instanceof Error ? error.message : String(error))) {
      incompatibleBridge = bridge
      throw new DesktopRestartRequiredError()
    }
    throw error
  }
  if (!result.success) throw new InstructionRequestError(result.error || '本地安装请求失败')
  return result.data
}
export const agentInstructionAPI = {
  agents: () => invoke<{ id: InstructionAgent; label: string }[]>('skill:instruction:agents'),
  start: (input: { id: string; request: string; agent: InstructionAgent }) => invoke<InstructionJob>('skill:instruction:start', input),
  status: (id?: string) => invoke<InstructionJob | null>('skill:instruction:status', id),
}
