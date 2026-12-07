"use client";

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, X, LoaderCircle, AlertCircle, FolderOpen } from 'lucide-react';
import AgentIcon from './AgentIcon';
import { useLocale } from '@/lib/i18n';
import { agentSkillAPI, type InstallableAgentInfo } from '@/lib/seekdb/api';
import type { SkillInstallPreview, SkillInstallResult, SkillInstallSource, SkillInstallTarget } from '../../electron/shared/skillInstall';
import styles from './SkillInstallDialog.module.css';

export default function SkillInstallDialog({ skillName, source, sourceError, exporting, onExport, onClose }: {
  skillName: string;
  source: SkillInstallSource | null;
  sourceError: string | null;
  exporting: boolean;
  onExport: () => void;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const zh = locale === 'zh';
  const text = (cn: string, en: string) => zh ? cn : en;
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const selectAll = useRef<HTMLInputElement>(null);
  const [agents, setAgents] = useState<InstallableAgentInfo[]>([]);
  const [preview, setPreview] = useState<SkillInstallPreview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [decisions, setDecisions] = useState<Record<string, 'keep' | 'replace'>>({});
  const [results, setResults] = useState<Record<string, SkillInstallResult>>({});
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const busy = running || exporting;
  const busyRef = useRef(busy);
  const closeRef = useRef(onClose);
  busyRef.current = busy;
  closeRef.current = onClose;

  const load = useCallback(async (initial: boolean) => {
    if (!source) return;
    setLoading(true);
    setError(null);
    try {
      const list = await agentSkillAPI.listInstallableAgents();
      const next = await agentSkillAPI.previewBatchInstall(source, list.map((agent) => agent.id));
      setAgents(list);
      setPreview(next);
      if (initial) setSelected(new Set(list.filter((agent) => agent.installed).map((agent) => agent.id)));
      setDecisions({});
      setResults({});
      setFinished(false);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setLoading(false); }
  }, [source]);

  useEffect(() => { void load(true); }, [load]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busyRef.current) closeRef.current();
      }
      if (event.key !== 'Tab') return;
      const nodes = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]') ?? []).filter((node) => node.getClientRects().length > 0);
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (!first) { event.preventDefault(); dialog.current?.focus(); }
      else if (!nodes.includes(document.activeElement as HTMLElement)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
      else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', keydown);
    return () => { document.removeEventListener('keydown', keydown); previous?.focus(); };
  }, []);

  const detected = agents.filter((agent) => agent.installed);
  const other = agents.filter((agent) => !agent.installed);
  const detectedCount = detected.filter((agent) => selected.has(agent.id)).length;
  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = detectedCount > 0 && detectedCount < detected.length;
  }, [detectedCount, detected.length]);
  const targets = preview?.targets.filter((target) => selected.has(target.agentId)) ?? [];
  const unresolved = targets.some((target) => target.state === 'conflict' && !decisions[target.agentId]);
  const blocked = targets.some((target) => target.state === 'error');
  const failures = Object.values(results).filter((result) => result.status === 'error');
  const counts = {
    added: targets.filter((target) => target.state === 'new').length,
    replaced: targets.filter((target) => target.state === 'conflict' && decisions[target.agentId] === 'replace').length,
    skipped: targets.filter((target) => target.state === 'same' || decisions[target.agentId] === 'keep').length,
  };

  async function run(retry = false) {
    if (!source || !preview || busyRef.current) return;
    busyRef.current = true;
    setRunning(true);
    setError(null);
    let anyWritten = false;
    try {
      const batch = retry ? targets.filter((target) => results[target.agentId]?.status === 'error') : targets;
      for (const target of batch) {
        setActiveId(target.agentId);
        let result: SkillInstallResult;
        try {
          result = await agentSkillAPI.applyBatchTarget({ source, sourceFingerprint: preview.sourceFingerprint, target, decision: decisions[target.agentId] });
        } catch (err) {
          result = { agentId: target.agentId, skillDir: target.skillDir, status: 'error', error: err instanceof Error ? err.message : String(err) };
        }
        anyWritten ||= result.status === 'installed' || result.status === 'updated';
        setResults((current) => ({ ...current, [target.agentId]: result }));
      }
      setFinished(true);
    } finally {
      setActiveId(null);
      setRunning(false);
      busyRef.current = false;
      if (anyWritten) window.dispatchEvent(new Event('promptman:distributions-changed'));
    }
  }

  async function openPath(path: string) {
    try {
      const response = await window.electronAPI?.invoke('app:openPath', path);
      if (response?.success === false) throw new Error(response.error);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }
  function status(target?: SkillInstallTarget, result?: SkillInstallResult) {
    if (result) return ({ installed: text('已写入', 'Installed'), updated: text('已替换', 'Replaced'), same: text('内容一致，已跳过', 'Already current'), kept: text('已保留现有', 'Kept existing'), error: text('安装失败', 'Failed') })[result.status];
    if (!target) return text('检查中', 'Checking');
    return ({ new: text('待安装', 'New'), same: text('已是当前内容', 'Already current'), conflict: text('内容不同，需要处理', 'Different content'), error: text('无法检查', 'Cannot inspect') })[target.state];
  }
  function row(agent: InstallableAgentInfo) {
    const target = preview?.targets.find((item) => item.agentId === agent.id);
    const result = results[agent.id];
    const active = activeId === agent.id;
    const warning = result?.status === 'error' || (!result && (target?.state === 'conflict' || target?.state === 'error'));
    return <li key={agent.id} className={`${styles.row} ${selected.has(agent.id) ? styles.selected : ''}`}>
      <label className={styles.choice}>
        <input type="checkbox" checked={selected.has(agent.id)} disabled={busy || finished} onChange={(event) => {
          const checked = event.target.checked;
          setSelected((current) => { const next = new Set(current); if (checked) next.add(agent.id); else next.delete(agent.id); return next; });
        }} />
        <AgentIcon agentId={agent.id} size={24} />
        <span className={styles.agent}><strong>{agent.name}</strong><span className={styles.path} title={target?.skillDir}>{target?.skillDir ?? agent.skillsPath}</span></span>
        <span className={`${styles.status} ${warning ? styles.warning : ''}`}>
          {active ? <LoaderCircle size={14} className={styles.spinner} /> : warning ? <AlertCircle size={14} /> : result ? <Check size={14} /> : null}
          {active ? text('安装中', 'Installing') : status(target, result)}
        </span>
      </label>
      {!agent.installed && selected.has(agent.id) && !finished && <p className={styles.hint}>{text('未检测到配置目录，安装时将创建技能目录。', 'No configuration directory detected. Installation will create the skills directory.')}</p>}
      {selected.has(agent.id) && target?.state === 'conflict' && !finished && <div className={styles.conflict}>
        <span>{text('同名目录内容不同，请选择：', 'An existing folder differs:')}</span>
        <select aria-label={`${agent.name} ${text('冲突处理', 'conflict action')}`} value={decisions[agent.id] ?? ''} disabled={busy} onChange={(event) => setDecisions((current) => ({ ...current, [agent.id]: event.target.value as 'keep' | 'replace' }))}>
          <option value="" disabled>{text('选择处理方式', 'Choose an action')}</option>
          <option value="keep">{text('保留现有', 'Keep existing')}</option>
          <option value="replace">{text('备份并替换', 'Back up and replace')}</option>
        </select>
      </div>}
      {(result?.error || target?.error) && <p className={styles.error}>{result?.error ?? target?.error}</p>}
      {result && result.status !== 'error' && <div className={styles.links}>
        <button onClick={() => void openPath(result.skillDir)}><FolderOpen size={13} />{text('打开目录', 'Open folder')}</button>
        {result.backupDir && <button onClick={() => void openPath(result.backupDir!)}>{text('查看备份', 'View backup')}</button>}
      </div>}
    </li>;
  }

  return <div className={styles.backdrop} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div ref={dialog} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} tabIndex={-1}>
      <header className={styles.header}>
        <div><h2 id={titleId}>{text('安装到 Agents', 'Install to Agents')}</h2><p>{skillName}{source?.version ? ` · v${source.version}` : ''}</p></div>
        <button className={styles.close} onClick={onClose} disabled={busy} aria-label={text('关闭', 'Close')}><X size={18} /></button>
      </header>
      <div className={styles.body}>
        <p id={descriptionId} className={styles.description}>{text('安装到当前用户的技能目录，供对应 Agent 的各项目使用。', 'Install to your user skills directories for use across projects.')}</p>
        {(sourceError || error) && <p role="alert" className={styles.error}>{sourceError ?? error}</p>}
        {loading && !sourceError ? <p role="status">{text('正在检查 Agent 和技能目录…', 'Checking Agents and skill folders…')}</p> : <>
          <div className={styles.toolbar}>
            <label><input ref={selectAll} type="checkbox" checked={detected.length > 0 && detectedCount === detected.length} disabled={busy || finished || !detected.length} onChange={(event) => {
              const checked = event.target.checked;
              setSelected((current) => { const next = new Set(current); for (const agent of detected) { if (checked) next.add(agent.id); else next.delete(agent.id); } return next; });
            }} />{text('全选本机检测到的 Agent', 'Select all detected Agents')}</label>
            <span>{text(`已选 ${selected.size} 个`, `${selected.size} selected`)}</span>
          </div>
          {!detected.length && <p className={styles.hint}>{text('未检测到 Agent 配置目录。可以手动选择下方目标，或导出技能包。', 'No Agent configuration directories detected. Select a target below or export the skill.')}</p>}
          <ul className={styles.list}>{detected.map(row)}</ul>
          {other.length > 0 && <details open={!detected.length || undefined} className={styles.other}><summary>{text('其他 Agent（未检测到）', 'Other Agents (not detected)')} · {other.length}</summary><ul className={styles.list}>{other.map(row)}</ul></details>}
        </>}
      </div>
      <footer className={styles.footer}>
        <p role="status" aria-live="polite">{running ? text(`正在安装：${agents.find((agent) => agent.id === activeId)?.name ?? ''}`, `Installing: ${agents.find((agent) => agent.id === activeId)?.name ?? ''}`) : finished
          ? text(`处理完成：${Object.values(results).filter((r) => ['installed', 'updated'].includes(r.status)).length} 项写入，${Object.values(results).filter((r) => ['same', 'kept'].includes(r.status)).length} 项跳过，${failures.length} 项失败`, `Finished: ${Object.values(results).filter((r) => ['installed', 'updated'].includes(r.status)).length} written, ${Object.values(results).filter((r) => ['same', 'kept'].includes(r.status)).length} skipped, ${failures.length} failed`)
          : !selected.size ? text('请选择至少一个 Agent。', 'Select at least one Agent.')
          : unresolved ? text('请先处理已选目标的内容冲突。', 'Resolve conflicts for the selected targets first.')
          : text(`将新增 ${counts.added} 项、替换 ${counts.replaced} 项、跳过 ${counts.skipped} 项`, `${counts.added} new, ${counts.replaced} replacements, ${counts.skipped} skipped`)}</p>
        <div className={styles.actions}>
          <button className={styles.link} disabled={busy || !source} onClick={onExport}>{text('导出到文件夹', 'Export to folder')}</button>
          <button className={styles.link} disabled={busy || loading || !source} onClick={() => void load(false)}>{text('重新检查', 'Refresh')}</button>
          <span className={styles.spacer} />
          <button disabled={busy} onClick={onClose}>{finished ? text('完成', 'Done') : text('取消', 'Cancel')}</button>
          {(!finished || failures.length > 0) && <button className={styles.primary} disabled={busy || loading || !source || !!sourceError || !!error || !targets.length || (!finished && (unresolved || blocked))} onClick={() => void run(finished)}>
            {running ? text('安装中…', 'Installing…') : finished ? text(`重试失败项 (${failures.length})`, `Retry failed (${failures.length})`) : text(`安装到 ${selected.size} 个 Agent`, `Install to ${selected.size} Agents`)}
          </button>}
        </div>
      </footer>
    </div>
  </div>;
}
