import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agentInstructionAPI, DesktopRestartRequiredError } from '../src/lib/agentInstruction'

const runtime = globalThis as unknown as { window: { electronAPI: unknown } }
test('old preload never sends unregistered IPC requests', async () => {
  let calls = 0
  runtime.window = { electronAPI: { invoke: async () => { calls++; throw new Error('must not call') } } }
  await assert.rejects(agentInstructionAPI.agents(), DesktopRestartRequiredError)
  await assert.rejects(agentInstructionAPI.status(), DesktopRestartRequiredError)
  assert.equal(calls, 0)
})
test('new preload with an old main process stops after first missing handler', async () => {
  let calls = 0
  runtime.window = { electronAPI: { capabilities: { agentInstruction: 1 }, invoke: async () => {
    calls++; throw new Error("Error invoking remote method: No handler registered for 'skill:instruction:agents'")
  } } }
  await assert.rejects(agentInstructionAPI.agents(), DesktopRestartRequiredError)
  await assert.rejects(agentInstructionAPI.status(), DesktopRestartRequiredError)
  assert.equal(calls, 1)
})
test('a compatible new bridge works after restarting', async () => {
  runtime.window = { electronAPI: { capabilities: { agentInstruction: 1 }, invoke: async () => ({ success: true, data: [{ id: 'codex', label: 'Codex' }] }) } }
  assert.deepEqual(await agentInstructionAPI.agents(), [{ id: 'codex', label: 'Codex' }])
})
