export type InstructionAgent = 'codex' | 'claude'
export interface InstructionTarget { agent: InstructionAgent; repo: string; name: string; kind: 'plugin' | 'skill' }
export interface InstructionResult extends InstructionTarget {
  verified: boolean
  status: 'installed' | 'already-installed'
  restartRequired: boolean
}
export interface InstructionJob {
  id: string
  request: string
  agent: InstructionAgent
  state: 'running' | 'completed' | 'failed'
  message: string
  result?: InstructionResult
  error?: string
}
export interface InstructionExecutor {
  parseRequest(text: string, agent: InstructionAgent): InstructionTarget
  installTarget(target: InstructionTarget, options: { progress(message: string): void }): Promise<InstructionResult>
}
