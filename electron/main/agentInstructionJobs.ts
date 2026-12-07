import type { InstructionAgent, InstructionExecutor, InstructionJob } from '../shared/agentInstruction'

/** Main-process jobs outlive the creation form; scoped to the originating window. */
export function createInstructionJobs(executor: InstructionExecutor) {
  const jobs = new Map<string, { owner: number; job: InstructionJob }>()
  let running = false
  return {
    start(owner: number, input: { id: string; request: string; agent: InstructionAgent }): InstructionJob {
      if (!input || !/^[a-f0-9-]{36}$/.test(input.id) || typeof input.request !== 'string' || input.request.length > 4000) throw new Error('安装请求无效')
      const previous = jobs.get(input.id)
      if (previous) {
        if (previous.owner !== owner || previous.job.request !== input.request || previous.job.agent !== input.agent) throw new Error('任务 ID 与安装请求不匹配')
        return { ...previous.job }
      }
      if (running) throw new Error('已有本地安装任务正在运行，请先查看当前任务')
      const target = executor.parseRequest(input.request, input.agent)
      if (jobs.size >= 100) {
        const oldest = [...jobs].find(([, value]) => value.job.state !== 'running')
        if (oldest) jobs.delete(oldest[0])
      }
      const job: InstructionJob = { ...input, state: 'running', message: '准备安装' }
      jobs.set(input.id, { owner, job }); running = true
      Promise.resolve().then(() => executor.installTarget(target, { progress: (message) => { job.message = message } }))
        .then((result) => {
          if (!result.verified) throw new Error('宿主未确认安装成功')
          job.state = 'completed'; job.result = result; job.message = '本地安装已验证'
        })
        .catch((error: unknown) => { job.state = 'failed'; job.error = error instanceof Error ? error.message : String(error); job.message = '安装失败' })
        .finally(() => { running = false })
      return { ...job }
    },
    status(owner: number, id?: string): InstructionJob | null {
      const entry = id ? jobs.get(id) : [...jobs.values()].reverse().find((value) => value.owner === owner)
      if (!entry || entry.owner !== owner) return null
      return { ...entry.job }
    },
  }
}
