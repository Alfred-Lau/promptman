import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createInstructionJobs } from '../electron/main/agentInstructionJobs'
import type { InstructionExecutor } from '../electron/shared/agentInstruction'
const target = { agent: 'codex' as const, name: 'core', repo: 'owner/repo', kind: 'plugin' as const }
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test('desktop jobs run once, survive closing the form, and are window-scoped', async () => {
  let runs = 0
  let finish!: () => void
  const executor: InstructionExecutor = {
    parseRequest: () => target,
    installTarget: async (_target, options) => {
      runs++; options.progress('Installing')
      await new Promise<void>((resolve) => { finish = resolve })
      return { ...target, verified: true, status: 'installed', restartRequired: true }
    },
  }
  const jobs = createInstructionJobs(executor)
  const input = { id: randomUUID(), request: 'install core Plugin', agent: 'codex' as const }
  assert.equal(jobs.start(1, input).state, 'running')
  assert.equal(jobs.start(1, input).id, input.id)
  assert.throws(() => jobs.start(2, input), /不匹配/)
  assert.throws(() => jobs.start(1, { ...input, request: 'other' }), /不匹配/)
  assert.throws(() => jobs.start(1, { ...input, id: randomUUID() }), /正在运行/)
  await tick()
  assert.equal(runs, 1)
  assert.equal(jobs.status(2, input.id), null)
  assert.equal(jobs.status(1)?.message, 'Installing')
  finish(); await tick()
  assert.equal(jobs.status(1)?.state, 'completed')
  assert.equal(jobs.status(1)?.result?.verified, true)
})

test('failed verification stays failed and frees the installer for retry', async () => {
  const jobs = createInstructionJobs({ parseRequest: () => target, installTarget: async () => ({ ...target, verified: false, status: 'installed', restartRequired: true }) })
  const input = { id: randomUUID(), request: 'install core Plugin', agent: 'codex' as const }
  jobs.start(1, input); await tick()
  assert.equal(jobs.status(1)?.state, 'failed')
  assert.match(jobs.status(1)?.error || '', /未确认/)
  assert.equal(jobs.start(1, { ...input, id: randomUUID() }).state, 'running')
})

test('bad instructions never start a native command', () => {
  const jobs = createInstructionJobs({ parseRequest: () => { throw new Error('bad request') }, installTarget: async () => { throw new Error('must not run') } })
  assert.throws(() => jobs.start(1, { id: randomUUID(), request: 'bad', agent: 'codex' }), /bad request/)
  assert.equal(jobs.status(1), null)
})
