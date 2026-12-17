'use client';
import {
  Search,
  ChevronRight,
  FolderOpen,
  RefreshCw,
  Layers,
  X,
  FileCode2,
  Plug,
  Check,
} from 'lucide-react';
import { useEffect, useState, useRef } from 'react';
import { getElectronAPI } from '@/lib/electron';
import { agentSkillAPI } from '@/lib/seekdb/api';
import { generateExportFiles, toSkillSlug } from '@/lib/agentSkillTemplates';
import type { AgentSkillMetadata } from '@/lib/seekdb/types';
import type { Finding } from '../../electron/main/inspection';
import type {
  SkillInstallRequest,
  SkillInstallResult,
} from '../../electron/shared/skillInstall';
import { useLocale } from '@/lib/i18n';

import { diagnosis, InspectionHelp } from './InspectionHelp';
import InstallHistory, { labels } from './InstallHistory';
export async function submitInstall(
  items: SkillInstallRequest[],
): Promise<SkillInstallResult[]> {
  return getElectronAPI().invoke('install:submit', crypto.randomUUID(), items);
}
export default function CapabilityPanel({
  agent,
  skills,
}: {
  agent: string;
  skills: AgentSkillMetadata[];
}) {
  const zh = useLocale().locale === 'zh';
  const t = (a: string, b: string) => (zh ? a : b);
  const label = (s: string) => (zh ? (labels[s] ?? s) : s);
  const generation = useRef(0);
  const [rows, setRows] = useState<Finding[]>([]);
  const [project, setProject] = useState('');
  const [checkedAt, setCheckedAt] = useState('');
  const [checking, setChecking] = useState(false);
  const [query, setQuery] = useState('');
  const [batch, setBatch] = useState(false);
  const [skillQuery, setSkillQuery] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [filter, setFilter] = useState(false);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [hosts, setHosts] = useState([agent]);
  const [plan, setPlan] = useState<SkillInstallRequest[]>([]);
  const [page, setPage] = useState(0);
  const [scanId, setScanId] = useState('');
  const [diff, setDiff] = useState<{
    row: Finding;
    other: Finding;
    text: string[];
  }>();
  const comparing = useRef(0);
  async function compare(row: Finding, other: Finding) {
    const id = ++comparing.current;
    setDiff(undefined);
    setMessage('');
    try {
      const text = await getElectronAPI().invoke(
        'inspection:compare',
        scanId,
        rows.indexOf(row),
        rows.indexOf(other),
      );
      if (id === comparing.current) setDiff({ row, other, text });
    } catch {
      if (id === comparing.current)
        setMessage(
          t(
            '文件已变化、无法读取或超过 256 KiB，请重新检查',
            'Changed, unreadable or over 256 KiB. Refresh to check.',
          ),
        );
    }
  }
  const [busy, setBusy] = useState(false);
  async function scan(action = 'refresh') {
    const id = ++generation.current;
    setChecking(true);
    comparing.current++;
    setScanId('');
    setDiff(undefined);
    setMessage('');
    try {
      const result = await getElectronAPI().invoke(
        'inspection:read',
        agent,
        action,
      );
      if (generation.current !== id) return;
      if (action === 'cancel') {
        setMessage(
          t('已取消，旧结果可能已过期', 'Cancelled. Results may be stale.'),
        );
        return;
      }
      setRows(result.rows);
      setPage(0);
      setScanId(result.scanId);
      setCheckedAt(new Date().toLocaleString());
      setProject(result.project ?? '');
    } catch {
      if (id === generation.current)
        setMessage(t('检查失败，请重新检查', 'Check failed. Retry.'));
    } finally {
      if (id === generation.current) setChecking(false);
    }
  }
  useEffect(() => {
    void scan();
    const current = generation;
    return () => {
      current.current++;
      void getElectronAPI()
        .invoke('inspection:read', agent, 'cancel')
        .catch(() => {});
    };
    // Panel is keyed by host.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent]);
  async function execute(work: () => Promise<SkillInstallResult[]>) {
    setBusy(true);
    try {
      const results = await work();
      setPlan([]);
      setMessage(
        results.find((r) => r.error)?.error ??
          t('请查看下方安装记录', 'See install history below'),
      );

      window.dispatchEvent(new Event('promptman:distributions-changed'));
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function preview() {
    setBusy(true);
    setMessage('');
    setPlan([]);
    try {
      const items: SkillInstallRequest[] = [];
      for (const skill of skills.filter((s) => selected.includes(s.skillId))) {
        const source = {
          folderName: toSkillSlug(skill.name) || skill.skillId,
          skillId: skill.skillId,
          files: generateExportFiles(skill),
          version: skill.versionLabel,
        };
        const result = await agentSkillAPI.previewBatchInstall(source, hosts);
        for (const target of result.targets)
          items.push({
            source,
            target,
            sourceFingerprint: result.sourceFingerprint,
          });
      }
      setPlan(items);
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  const isIssue = (r: Finding) =>
    r.comparison === 'different' ||
    !['untracked', 'baseline'].includes(r.status);
  const issues = rows.filter(isIssue).length;
  const visible = rows.filter(
    (r) =>
      (!filter || isIssue(r)) &&
      [r.name, r.path, r.scope].some((v) =>
        v.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  );
  const matches = skills.filter(
    (s) =>
      (!selectedOnly || selected.includes(s.skillId)) &&
      [s.name, s.sourcePath].some((v) =>
        v?.toLowerCase().includes(skillQuery.trim().toLowerCase()),
      ),
  );
  const unresolved = plan.filter(
    (i) => i.target.state === 'conflict' && !i.decision,
  ).length;
  function toggle(values: string[], id: string) {
    setPlan([]);
    return values.includes(id)
      ? values.filter((v) => v !== id)
      : [...values, id];
  }
  return (
    <div className="pm-check">
      <header>
        <div className="pm-grow">
          <h3>
            {batch
              ? t('批量安装', 'Batch install')
              : t('检查结果', 'Inspection results')}
          </h3>
          <p>
            {batch
              ? t(
                  '安装到所选工具的全局技能目录，预览后再确认。',
                  'Preview changes before installing to global skill folders.',
                )
              : t(
                  '检查文件和分发记录，加载状态需在宿主中验证。',
                  'Checks files and distribution records. Verify loading in the host.',
                )}
          </p>
        </div>
        <button
          className={batch ? '' : 'pm-primary'}
          disabled={busy}
          onClick={() => {
            setBatch(!batch);
            setMessage('');
            setPlan([]);
          }}
        >
          {batch ? <X size={15} /> : <Layers size={15} />}
          {batch
            ? t('返回检查', 'Back to results')
            : t('批量安装', 'Batch install')}
        </button>
      </header>
      <div role="status">{message}</div>
      {!batch && (
        <>
          <div className="pm-scope">
            <FolderOpen size={19} />
            <div className="pm-grow">
              <strong title={project}>
                {project || t('仅用户目录', 'User folders only')}
              </strong>
              <p>
                {checking
                  ? t('正在检查…', 'Checking…')
                  : checkedAt
                    ? t('最近检查 ', 'Last check ') + checkedAt
                    : t(
                        '选择项目以检查项目目录',
                        'Choose a project to include its folders',
                      )}
              </p>
            </div>
            {project && (
              <button disabled={checking} onClick={() => void scan('release')}>
                {t('移除项目', 'Release project')}
              </button>
            )}
            <button disabled={checking} onClick={() => void scan('choose')}>
              {project
                ? t('切换项目', 'Choose project')
                : t('选择项目', 'Choose project')}
            </button>
            <button onClick={() => void scan(checking ? 'cancel' : 'refresh')}>
              <RefreshCw size={14} />
              {checking ? t('取消', 'Cancel') : t('重新检查', 'Check again')}
            </button>
          </div>
          <div className="pm-bar">
            <button
              aria-pressed={!filter}
              onClick={() => {
                setFilter(false);
                setPage(0);
              }}
            >
              {t('全部', 'All')} <b>{rows.length}</b>
            </button>
            <button
              aria-pressed={filter}
              onClick={() => {
                setFilter(true);
                setPage(0);
              }}
            >
              {t('只看问题', 'Issues only')}{' '}
              <b className={issues ? 'attention' : ''}>{issues}</b>
            </button>
            <label className="pm-search">
              <Search size={15} />
              <input
                type="search"
                aria-label={t('搜索检查结果', 'Search results')}
                placeholder={t('搜索名称或路径', 'Search name or path')}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
            </label>
          </div>
          {!visible.length && !checking && (
            <p className="pm-empty">
              {query
                ? t('没有匹配结果', 'No matches')
                : filter
                  ? t('没有需要处理的问题', 'No issues found')
                  : t('未发现匹配资源', 'No matching resources')}
            </p>
          )}
          {visible.length > 50 && (
            <nav>
              <button disabled={!page} onClick={() => setPage(page - 1)}>
                ←
              </button>{' '}
              {page + 1} / {Math.ceil(visible.length / 50)}{' '}
              <button
                disabled={(page + 1) * 50 >= visible.length}
                onClick={() => setPage(page + 1)}
              >
                →
              </button>
            </nav>
          )}
          <section>
            {visible.slice(page * 50, page * 50 + 50).map((r, i) => {
              const tip = diagnosis(r, zh);
              const key = JSON.stringify([
                agent,
                project,
                r.path,
                r.name,
                r.hash,
              ]);
              return (
                <details key={key + i}>
                  <summary>
                    <ChevronRight className="chevron" size={14} />
                    {r.scope === 'MCP' ? (
                      <Plug size={16} />
                    ) : (
                      <FileCode2 size={16} />
                    )}
                    <strong title={r.path}>
                      {r.name === '—' || r.name === '…' ? r.path : r.name}
                    </strong>
                    {marks[key] && <span className="verified">✓</span>}
                    <span className="scope">
                      {[r.scope, ...(r.aliases ?? [])].map(label).join(' / ')}
                    </span>
                    <span
                      className={
                        'state ' +
                        (isIssue(r)
                          ? 'attention'
                          : r.status === 'baseline' || r.comparison === 'same'
                            ? 'verified'
                            : '')
                      }
                    >
                      {tip ? tip[0] : label(r.status)}
                      {tip && (
                        <span className="pm-hint">
                          {t('查看建议', 'How to fix')}
                        </span>
                      )}
                    </span>
                  </summary>
                  <div className="pm-meta">
                    {r.comparison && (
                      <p>
                        {label(r.status)} · {label(r.comparison)}
                      </p>
                    )}
                    {tip ? (
                      <InspectionHelp
                        tip={tip}
                        path={r.problemPath ?? r.path}
                        zh={zh}
                        checking={checking}
                        retry={() => void scan()}
                        scanId={scanId}
                        index={rows.indexOf(r)}
                      />
                    ) : (
                      <p>{r.path}</p>
                    )}
                    {(r.hash || r.version) && (
                      <small>
                        {r.version || t('未声明版本', 'Unversioned')} {r.hash}
                      </small>
                    )}
                    <p>{r.files?.join(' · ')}</p>
                    {r.differences?.length ? (
                      <div>
                        {t(
                          '差异文件 · SHA256 前 12 位，— 表示缺失',
                          'Changed files · SHA256 prefix, — means missing',
                        )}
                        {r.differences.map((f) => (
                          <p key={f}>{f}</p>
                        ))}
                      </div>
                    ) : null}
                    {scanId &&
                      r.comparison === 'different' &&
                      rows
                        .filter(
                          (other) =>
                            other !== r &&
                            other.comparison === 'different' &&
                            other.name.toLowerCase() === r.name.toLowerCase(),
                        )
                        .map((other) => (
                          <button
                            key={other.path}
                            onClick={() => void compare(r, other)}
                          >
                            {t('对比', 'Compare')} SKILL.md · {other.path}
                          </button>
                        ))}
                    {diff && diff.row === r && (
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(2,minmax(0,1fr))',
                          gap: 8,
                          maxHeight: 300,
                          overflow: 'auto',
                        }}
                      >
                        {[r, diff.other].map((item, index) => (
                          <div key={item.path}>
                            <strong>{item.path}</strong>
                            <pre
                              style={{
                                whiteSpace: 'pre-wrap',
                                overflowWrap: 'anywhere',
                              }}
                            >
                              {diff.text[index]}
                            </pre>
                          </div>
                        ))}
                      </div>
                    )}
                    {r.hash && !marks[key] && (
                      <p>
                        {t(
                          '宿主状态未知，请重新加载后核对名称、路径和版本。',
                          'Host status unknown. Reload and verify name, path and version.',
                        )}
                      </p>
                    )}
                    {Object.entries(marks).map(([prior, time]) => {
                      if (!time || prior === key) return null;
                      const [host, root, path, name, hash] = JSON.parse(prior);
                      if (
                        host !== agent ||
                        root !== project ||
                        path !== r.path ||
                        name !== r.name
                      )
                        return null;
                      return (
                        <p key={prior}>
                          {t(
                            '旧版本手动确认 ',
                            'Previously verified manually ',
                          )}
                          {time} · {hash.slice(0, 12)}
                        </p>
                      );
                    })}
                    {r.hash && (
                      <button
                        onClick={() =>
                          setMarks({
                            ...marks,
                            [key]: marks[key]
                              ? ''
                              : new Date().toLocaleString(),
                          })
                        }
                      >
                        {marks[key]
                          ? t('撤销手动确认 ', 'Undo manual check ') +
                            marks[key]
                          : t(
                              '我已在宿主手动验证',
                              'Verified manually in host',
                            )}
                      </button>
                    )}
                  </div>
                </details>
              );
            })}
          </section>
        </>
      )}
      {batch && (
        <fieldset disabled={busy}>
          <div className="pm-bar">
            <strong>{t('目标工具', 'Install to')}</strong>
            {['claude', 'codex'].map((id) => (
              <button
                key={id}
                aria-pressed={hosts.includes(id)}
                onClick={() => setHosts(toggle(hosts, id))}
              >
                {hosts.includes(id) && <Check size={14} />}
                {id === 'claude' ? 'Claude Code' : 'Codex'}
              </button>
            ))}
          </div>
          <div className="pm-bar">
            <label className="pm-search">
              <Search size={15} />
              <input
                type="search"
                aria-label={t('搜索技能库', 'Search library')}
                placeholder={t('搜索技能名称或路径', 'Search skills or paths')}
                value={skillQuery}
                onChange={(e) => setSkillQuery(e.target.value)}
              />
            </label>
            <button
              aria-pressed={selectedOnly}
              onClick={() => setSelectedOnly(!selectedOnly)}
            >
              {t('仅看已选', 'Selected only')} · {selected.length}
            </button>
            <button
              disabled={!selected.length}
              onClick={() => {
                setSelected([]);
                setSelectedOnly(false);
                setPlan([]);
              }}
            >
              {t('清空', 'Clear')}
            </button>
          </div>
          <div className="pm-options">
            {!matches.length && (
              <p className="pm-empty">
                {t('暂无匹配技能', 'No matching skills')}
              </p>
            )}
            {matches.map((s) => (
              <label key={s.skillId}>
                <input
                  type="checkbox"
                  checked={selected.includes(s.skillId)}
                  onChange={() => setSelected(toggle(selected, s.skillId))}
                />
                <div className="pm-grow">
                  <strong title={s.name}>{s.name}</strong>
                  <p title={s.sourcePath || s.skillId}>
                    {s.sourcePath || s.versionLabel || s.skillId}
                  </p>
                </div>
              </label>
            ))}
          </div>
          <div className="pm-bar">
            <span className="pm-grow">
              {selected.length} {t('个技能', 'skills')} × {hosts.length}{' '}
              {t('个工具', 'agents')}
            </span>
            <button
              className="pm-primary"
              disabled={!selected.length || !hosts.length}
              onClick={() => void preview()}
            >
              {t('预览安装', 'Preview')}
            </button>
          </div>
          {plan.map((p, i) => (
            <div className="pm-plan" key={i}>
              {p.target.skillDir} · {p.target.error ?? label(p.target.state)}
              {p.target.state === 'conflict' && (
                <select
                  value={p.decision ?? ''}
                  onChange={(e) =>
                    setPlan(
                      plan.map((item) =>
                        item === p
                          ? {
                              ...p,
                              decision: e.target
                                .value as SkillInstallRequest['decision'],
                            }
                          : item,
                      ),
                    )
                  }
                >
                  <option value="">{t('待决定', 'Pending')}</option>
                  <option value="keep">{t('保留', 'Keep')}</option>
                  <option value="replace">
                    {t('备份并替换', 'Backup and replace')}
                  </option>
                </select>
              )}
            </div>
          ))}
          {!!plan.length && (
            <button
              className="pm-primary"
              disabled={unresolved === plan.length}
              onClick={() => {
                if (
                  !unresolved ||
                  confirm(
                    t(
                      '只执行已就绪项？待决定数量 ',
                      'Run ready items only? Pending ',
                    ) + unresolved,
                  )
                )
                  void execute(() => submitInstall(plan));
              }}
            >
              {unresolved
                ? t('仅执行已就绪项', 'Run ready only')
                : t('确认安装', 'Install')}
            </button>
          )}
        </fieldset>
      )}
      <InstallHistory disabled={busy} />
    </div>
  );
}
