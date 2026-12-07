'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { useLocale } from '@/lib/i18n'
import { agentInstructionAPI, InstructionRequestError, DesktopRestartRequiredError } from '@/lib/agentInstruction'
import { agentSkillAPI, type InstallableAgentInfo, type RemoteSkillPreview } from '@/lib/seekdb/api'
import AgentIcon, { agentIconColorClass } from '@/components/AgentIcon'
import type { InstructionAgent, InstructionJob } from '../../electron/shared/agentInstruction'
import styles from './SkillInstructionCreate.module.css'

type RowOutcome = { state: 'running' | 'completed' | 'failed'; detail: string }

function isInstructionAgent(id: string): id is InstructionAgent {
  return id === 'claude' || id === 'codex'
}

function describeJob(job: InstructionJob, zh: boolean): string {
  if (job.state === 'failed') return job.error || (zh ? '安装失败' : 'Installation failed')
  if (job.state === 'completed' && job.result) {
    const status = job.result.status === 'already-installed'
      ? (zh ? '已安装，验证通过' : 'Already installed and verified')
      : (zh ? '安装成功，验证通过' : 'Installed and verified')
    return `${job.result.name} · ${status}`
  }
  return job.message
}

export default function SkillInstructionCreate({ onManual, onCancel, onDone }: {
  onManual: () => void; onCancel?: () => void; onDone?: () => void;
}) {
  const { locale } = useLocale()
  const zh = locale === 'zh'
  const agentLabelId = useId()
  const [request, setRequest] = useState('')
  const [agents, setAgents] = useState<InstallableAgentInfo[]>([])
  const [cliReady, setCliReady] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [outcomes, setOutcomes] = useState<Record<string, RowOutcome>>({})
  const [loading, setLoading] = useState(true)
  const [restartRequired, setRestartRequired] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [job, setJob] = useState<InstructionJob | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [finished, setFinished] = useState(false)
  const [preview, setPreview] = useState<RemoteSkillPreview | null>(null)
  const [skill, setSkill] = useState('')
  const pending = useRef<Map<InstructionAgent, { id: string; request: string }>>(new Map())
  const selectAll = useRef<HTMLInputElement>(null)
  const mounted = useRef(false)
  const locked = useRef(false)
  const watchToken = useRef(0)
  const running = job?.state === 'running'
  const busy = submitting || running
  const selectable = agents.filter((agent) => isInstructionAgent(agent.id))
  const chosen = selectable.filter((agent) => selected.has(agent.id))
  const failed = chosen.filter((agent) => outcomes[agent.id]?.state === 'failed')
  const allDone = finished && chosen.length > 0 && failed.length === 0 && chosen.every((agent) => outcomes[agent.id]?.state === 'completed')
  const selectedCount = chosen.length

  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = selectedCount > 0 && selectedCount < selectable.length
  }, [selectedCount, selectable.length])

  useEffect(() => {
    mounted.current = true
    const token = ++watchToken.current
    void (async () => {
      const [localResult, cliResult, previous] = await Promise.all([
        agentSkillAPI.listInstallableAgents().then((value) => ({ ok: true as const, value })).catch((error: unknown) => ({ ok: false as const, error })),
        agentInstructionAPI.agents().then((value) => ({ ok: true as const, value })).catch((error: unknown) => ({ ok: false as const, error })),
        agentInstructionAPI.status().catch(() => null),
      ])
      if (!mounted.current) return
      const cliError = cliResult.ok ? null : cliResult.error
      const localError = localResult.ok ? null : localResult.error
      if (cliError instanceof DesktopRestartRequiredError || localError instanceof DesktopRestartRequiredError) setRestartRequired(true)
      if (localResult.ok) setAgents(localResult.value.filter((agent) => agent.installed))
      if (cliResult.ok) setCliReady(new Set(cliResult.value.map((agent) => agent.id)))
      if (!localResult.ok && !cliResult.ok) {
        const cause = cliError ?? localError
        setError(cause instanceof Error ? cause.message : String(cause))
      }
      if (previous?.state === 'running') {
        setJob(previous)
        setRequest(previous.request)
        setSelected(new Set([previous.agent]))
        setActiveId(previous.agent)
        setLoading(false)
        try {
          const finalJob = await watchJob(previous.id, token)
          if (finalJob && mounted.current) setFinished(true)
        } catch (cause) {
          if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
        }
        return
      }
      if (cliResult.ok && localResult.ok) {
        const preset = localResult.value.filter((agent) => agent.installed && cliResult.value.some((item) => item.id === agent.id))
        setSelected(new Set(preset.map((agent) => agent.id)))
      }
      setLoading(false)
    })()
    return () => { mounted.current = false; watchToken.current += 1 }
    // Locale is read when a job message is rendered; detection itself is locale-independent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function watchJob(jobId: string, token: number): Promise<InstructionJob | null> {
    while (mounted.current && watchToken.current === token) {
      const next = await agentInstructionAPI.status(jobId)
      if (!mounted.current || watchToken.current !== token) return null
      if (!next) throw new Error(zh ? '安装任务不存在，请检查桌面应用是否重启' : 'Installation task not found. The app may have restarted.')
      setJob(next)
      setOutcomes((current) => ({
        ...current,
        [next.agent]: { state: next.state === 'running' ? 'running' : next.state === 'completed' ? 'completed' : 'failed', detail: describeJob(next, zh) },
      }))
      if (next.state !== 'running') return next
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    return null
  }

  function resetProgress() {
    setJob(null)
    setFinished(false)
    setOutcomes({})
    setError(null)
    pending.current.clear()
  }

  function toggle(id: string, checked: boolean) {
    if (busy || !isInstructionAgent(id)) return
    setFinished(false)
    setOutcomes((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
    setSelected((current) => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  async function resolveRequest(): Promise<string | null> {
    const text = request.trim()
    const literal = /^(?:https:\/\/github\.com\/)?[\w.-]+\/[\w.-]+\/?$/.test(text)
    if (!literal) return text
    const data = preview || await agentSkillAPI.previewRemoteSkills(text)
    if (!mounted.current) return null
    setPreview(data)
    if (data.skills.length !== 1 && !skill) return null
    const name = skill || data.skills[0]?.name
    if (!name) throw new Error(zh ? '仓库中没有可安装的 Skill' : 'No installable Skill found')
    return `https://github.com/${data.source.display} ${name} Skill`
  }

  async function submit(targets: string[]) {
    const ids = targets.filter(isInstructionAgent)
    if (locked.current || running || ids.length === 0) return
    locked.current = true
    setSubmitting(true)
    setError(null)
    setFinished(false)
    const token = watchToken.current
    try {
      const text = await resolveRequest()
      if (!mounted.current || !text) return
      for (const id of ids) {
        if (!mounted.current) return
        const remembered = pending.current.get(id)
        if (remembered && remembered.request !== text) {
          throw new Error(zh ? '上次提交状态未确认，请恢复原指令与 Agent 后重试' : 'Restore the previous request and agent to resolve the pending submission.')
        }
        const jobId = remembered?.id ?? crypto.randomUUID()
        pending.current.set(id, { id: jobId, request: text })
        setActiveId(id)
        setOutcomes((current) => ({ ...current, [id]: { state: 'running', detail: zh ? '准备安装' : 'Preparing installation' } }))
        try {
          const started = await agentInstructionAPI.start({ id: jobId, request: text, agent: id })
          pending.current.delete(id)
          if (!mounted.current) return
          setJob(started)
          const finalJob = await watchJob(started.id, token)
          if (!finalJob) return
        } catch (cause) {
          if (cause instanceof InstructionRequestError) pending.current.delete(id)
          if (mounted.current) {
            setOutcomes((current) => ({
              ...current,
              [id]: { state: 'failed', detail: cause instanceof Error ? cause.message : String(cause) },
            }))
          }
          throw cause
        }
      }
      if (mounted.current) setFinished(true)
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      locked.current = false
      if (mounted.current) { setSubmitting(false); setActiveId(null) }
    }
  }

  function rowStatus(agent: InstallableAgentInfo): { text: string; tone: 'muted' | 'ok' | 'danger' } {
    const outcome = outcomes[agent.id]
    if (outcome?.state === 'running') return { text: activeId === agent.id && job?.message ? job.message : outcome.detail, tone: 'muted' }
    if (outcome?.state === 'completed') return { text: outcome.detail, tone: 'ok' }
    if (outcome?.state === 'failed') return { text: outcome.detail, tone: 'danger' }
    if (!isInstructionAgent(agent.id)) return { text: zh ? '一句话安装支持 Claude Code、Codex' : 'One-shot install supports Claude Code and Codex', tone: 'muted' }
    if (!cliReady.has(agent.id)) return { text: zh ? '未检测到 CLI' : 'CLI not detected', tone: 'muted' }
    return { text: zh ? '可安装' : 'Ready', tone: 'muted' }
  }

  const retrying = finished && failed.length > 0
  const installTargets = retrying ? failed.map((agent) => agent.id).filter(isInstructionAgent) : chosen.map((agent) => agent.id)

  return <section className={styles.panel} aria-busy={!!busy}>
    <h2>{zh ? '一句话添加技能' : 'Add skills with one request'}</h2>
    <p className={styles.hint}>{zh ? '粘贴安装指令或 GitHub 仓库链接，直接安装到这台电脑上的 Agent。Plugin 会完整安装，无需填写技能名称、描述等表单。' : 'Paste an installation request or GitHub repository link to install into an agent on this computer. Plugins are installed in full without filling out a skill form.'}</p>
    <label className={styles.field}>{zh ? '安装指令或仓库链接' : 'Installation request or repository link'}
      <textarea autoFocus maxLength={4000} value={request} disabled={!!busy} onChange={(e) => { setRequest(e.target.value); setPreview(null); setSkill(''); resetProgress() }}
        placeholder={zh ? '请按 https://github.com/volcengine/volcengine-agent-toolkit 的官方说明，为当前 Agent 安装 volcengine-core Plugin' : 'Install volcengine-core Plugin from https://github.com/volcengine/volcengine-agent-toolkit'} />
    </label>
    <div className={styles.field}>
      <span id={agentLabelId}>{zh ? '安装到' : 'Install into'}</span>
      {loading ? <p className={styles.hint}>{zh ? '正在读取本机已安装的 Agent…' : 'Reading installed agents…'}</p> : agents.length === 0 ? <p className={styles.hint}>{zh ? '本机 Agent 模块里还没有已安装的 Agent。安装 Claude Code、Cursor、Codex 等工具后重新打开此入口。' : 'The local agent module has no installed agents yet. Install a tool such as Claude Code, Cursor, or Codex, then reopen this form.'}</p> : <>
        <div className={styles.tableWrap}>
          <div className={styles.toolbar}>
            <label>
              <input
                ref={selectAll}
                type="checkbox"
                checked={selectable.length > 0 && selectedCount === selectable.length}
                disabled={!!busy || selectable.length === 0}
                aria-label={zh ? '全选可安装的 Agent' : 'Select all installable agents'}
                onChange={(event) => {
                  const checked = event.target.checked
                  resetProgress()
                  setSelected(checked ? new Set(selectable.map((agent) => agent.id)) : new Set())
                }}
              />
              {zh ? '全选可安装的 Agent' : 'Select all installable agents'}
            </label>
            <span>{zh ? `已选 ${selectedCount} 个` : `${selectedCount} selected`}</span>
          </div>
          <table className={styles.table} aria-labelledby={agentLabelId}>
            <thead>
              <tr>
                <th scope="col" className={styles.checkCol} />
                <th scope="col">Agent</th>
                <th scope="col">{zh ? '目录' : 'Directory'}</th>
                <th scope="col">{zh ? '状态' : 'Status'}</th>
              </tr>
            </thead>
            <tbody>
              {agents.map((agent) => {
                const enabled = isInstructionAgent(agent.id)
                const status = rowStatus(agent)
                return <tr
                  key={agent.id}
                  className={`${selected.has(agent.id) ? styles.selected : ''} ${enabled ? '' : styles.disabled}`}
                  aria-selected={selected.has(agent.id)}
                  onClick={() => toggle(agent.id, !selected.has(agent.id))}
                >
                  <td>
                    <input
                      type="checkbox"
                      checked={selected.has(agent.id)}
                      disabled={!!busy || !enabled}
                      aria-label={agent.name}
                      onClick={(event) => event.stopPropagation()}
                      onChange={(event) => toggle(agent.id, event.target.checked)}
                    />
                  </td>
                  <td>
                    <span className={styles.agentName}>
                      <span className={`${styles.mark} ${agentIconColorClass(agent.id)}`}><AgentIcon agentId={agent.id} size={16} /></span>
                      {agent.name}
                    </span>
                  </td>
                  <td className={styles.path} title={agent.parentPath}>{agent.parent}</td>
                  <td className={status.tone === 'ok' ? styles.ok : status.tone === 'danger' ? styles.error : styles.muted}>{status.text}</td>
                </tr>
              })}
            </tbody>
          </table>
        </div>
        <p className={styles.hint}>{zh ? '列表来自本机 Agent 模块里已安装的 Agent，支持多选。一句话安装会依次写入 Claude Code 与 Codex。' : 'The list comes from agents installed in the local agent module and supports multiple selection. One-shot install writes to Claude Code and Codex in order.'}</p>
      </>}
    </div>
    {preview && preview.skills.length > 1 && <label className={styles.field}>{zh ? '仓库包含多个技能，请选择目标' : 'Choose a skill from this repository'}
      <select value={skill} disabled={!!busy} onChange={(e) => setSkill(e.target.value)}><option value="">{zh ? '请选择 Skill' : 'Select a Skill'}</option>{preview.skills.map((item) => <option key={item.rootPath} value={item.name}>{item.name}</option>)}</select>
    </label>}
    <p className={styles.hint}>{zh ? '安装位置是所选 Agent 的用户级目录。需要编写新技能内容时可切换到“手动创建”。' : 'Installs at user scope in the selected agent. Use “Create manually” to author a new skill.'}</p>
    {busy && <p role="status" className={styles.progress}><Loader2 size={15} className={styles.spinner} />{activeId ? `${agents.find((agent) => agent.id === activeId)?.name ?? activeId} · ` : ''}{job?.message || (zh ? '正在解析并提交安装…' : 'Resolving and starting installation…')}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {finished && <div role="status" className={styles.result}>
      <strong><CheckCircle2 size={17} />{allDone ? (zh ? '所选 Agent 已处理完成' : 'Selected agents are done') : (zh ? '部分 Agent 未完成' : 'Some agents did not finish')}</strong>
      <ul className={styles.summary}>
        {chosen.map((agent) => <li key={agent.id}>{agent.name}：{outcomes[agent.id]?.detail || (zh ? '未执行' : 'Not run')}</li>)}
      </ul>
      {allDone && <p>{zh ? '在目标 Agent 中新开对话以加载技能；如仍未显示，请重启宿主。' : 'Start a new conversation in the target agent. Restart the host if the skill is still unavailable.'}</p>}
    </div>}
    <div className={styles.actions}>
      <button type="button" className={styles.link} disabled={!!busy} onClick={onManual}>{zh ? '手动创建到技能库' : 'Create manually in library'}</button>
      <span className={styles.spacer} />
      <button type="button" disabled={submitting} onClick={onCancel}>{running ? (zh ? '后台继续' : 'Continue in background') : (zh ? '返回' : 'Back')}</button>
      {allDone ? <button type="button" className={styles.primary} onClick={onDone}>{zh ? '完成' : 'Done'}</button> :
        <button type="button" className={styles.primary} disabled={!!busy || loading || restartRequired || installTargets.length === 0 || !request.trim() || (!!preview && preview.skills.length > 1 && !skill)} onClick={() => void submit(installTargets)}>{retrying ? (zh ? `重试失败项 (${failed.length})` : `Retry failed (${failed.length})`) : (zh ? `安装到 ${selectedCount} 个 Agent` : `Install into ${selectedCount} agents`)}</button>}
    </div>
  </section>
}
