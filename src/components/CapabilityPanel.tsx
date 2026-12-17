'use client';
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
  const visible = rows.filter(
    (r) =>
      !filter ||
      r.comparison === 'different' ||
      !['untracked', 'baseline'].includes(r.status),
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
    <div className="agent-panel checks">
      <p>
        {t(
          '检查文件和分发记录。宿主是否加载仍需手动验证。',
          'Checks files and distribution records. Verify host loading manually.',
        )}
      </p>
      <p>
        {project ||
          t(
            '未选择项目，仅检查用户目录',
            'No project selected. Checking user folders only.',
          )}
      </p>
      {checkedAt && (
        <small>
          {t('最近检查 ', 'Last check ')}
          {checkedAt}
        </small>
      )}
      {!checking && checkedAt && !rows.length && (
        <p>{t('未发现匹配资源', 'No matching resources')}</p>
      )}
      <button disabled={checking} onClick={() => void scan('choose')}>
        {t('选择项目', 'Choose project')}
      </button>
      {project && (
        <button disabled={checking} onClick={() => void scan('release')}>
          {t('移除项目', 'Release project')}
        </button>
      )}
      <button onClick={() => void scan(checking ? 'cancel' : 'refresh')}>
        {checking ? t('取消', 'Cancel') : t('重新检查', 'Check again')}
      </button>
      <label>
        <input
          type="checkbox"
          checked={filter}
          onChange={() => {
            setFilter(!filter);
            setPage(0);
          }}
        />
        {t('只看问题', 'Issues only')}
      </label>
      <div role="status">{message}</div>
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
          const key = JSON.stringify([agent, project, r.path, r.name, r.hash]);
          return (
            <details key={key + i}>
              <summary>
                {r.name} ·{' '}
                {[r.scope, ...(r.aliases ?? [])].map(label).join(' / ')} ·{' '}
                {label(r.status)} {r.comparison && label(r.comparison)}{' '}
                {marks[key] ? '✓' : ''}
              </summary>
              <p>{r.path}</p>
              <small>
                {r.version || t('未声明版本', 'Unversioned')} {r.hash}
              </small>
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
                    {t('旧版本手动确认 ', 'Previously verified manually ')}
                    {time} · {hash.slice(0, 12)}
                  </p>
                );
              })}
              {r.hash && (
                <button
                  onClick={() =>
                    setMarks({
                      ...marks,
                      [key]: marks[key] ? '' : new Date().toLocaleString(),
                    })
                  }
                >
                  {marks[key]
                    ? t('撤销手动确认 ', 'Undo manual check ') + marks[key]
                    : t('我已在宿主手动验证', 'Verified manually in host')}
                </button>
              )}
            </details>
          );
        })}
      </section>
      <h3>
        {t(
          '从技能库批量安装到全局目录',
          'Batch install from library to global folders',
        )}
      </h3>
      <fieldset disabled={busy}>
        <section>
          {skills.map((s) => (
            <label key={s.skillId}>
              <input
                type="checkbox"
                checked={selected.includes(s.skillId)}
                onChange={() => setSelected(toggle(selected, s.skillId))}
              />
              {s.name}
            </label>
          ))}
        </section>
        {['claude', 'codex'].map((id) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={hosts.includes(id)}
              onChange={() => setHosts(toggle(hosts, id))}
            />
            {id}
          </label>
        ))}
        <button
          disabled={!selected.length || !hosts.length}
          onClick={() => void preview()}
        >
          {t('预览', 'Preview')}
        </button>
        {plan.map((p, i) => (
          <div key={i}>
            {p.target.skillDir} · {p.target.error ?? p.target.state}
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
      <InstallHistory disabled={busy} />
      <style jsx>{`
        .checks {
          overflow-wrap: anywhere;
          font-size: 13px;
          line-height: 1.7;
        }
        section {
          max-height: 280px;
          overflow: auto;
          margin: 12px 0;
        }
        details {
          padding: 6px;
          border-bottom: 1px solid #8883;
        }
        summary,
        button {
          cursor: pointer;
        }
        button,
        select {
          border: 1px solid #8886;
          border-radius: 6px;
          padding: 4px 9px;
          margin: 4px;
        }
        button:hover {
          background: #8882;
        }
        button:disabled {
          opacity: 0.5;
        }
        label {
          margin-right: 12px;
          display: inline-flex;
          align-items: center;
          gap: 4px;
        }
        h3 {
          font-weight: 600;
          margin-top: 18px;
        }
      `}</style>
    </div>
  );
}
