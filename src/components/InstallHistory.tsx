'use client';
import { useEffect, useState } from 'react';
import { getElectronAPI } from '@/lib/electron';
import { useLocale } from '@/lib/i18n';
type Attempt = {
  id: string;
  item: string;
  batch: string;
  folder: string;
  agent: string;
  status: string;
  backup?: string;
  phase: string;
  created: number;
  canRetry: boolean;
};
export const labels: Record<string, string> = {
  new: '新增',
  conflict: '存在冲突',
  untracked: '无基线',
  unknown: '待核对',
  changed: '与基线不同',
  baseline: '历史摘要一致',
  unavailable: '无法读取或含链接',
  missing: '目录不存在',
  limit: '超出检查上限',
  different: '同名内容不同',
  same: '内容一致',
  pending: '待决定',
  running: '执行中',
  queued: '排队中',
  error: '失败',
  installed: '已安装',
  updated: '已更新',
  kept: '保留原版',
  interrupted: '已中断，请核对现场',
  current: '磁盘与安装来源一致，请核对分发记录',
  previous: '仍为原状态，请重新预览',
  checkBackup: '目标缺失，请核对备份后手动恢复',
  external: '内容变化，请手动检查，未写入',
  project: '项目候选',
  global: '全局',
  candidate: '用户候选',
};
export default function InstallHistory({
  disabled = false,
}: {
  disabled?: boolean;
}) {
  const zh = useLocale().locale === 'zh';
  const t = (a: string, b: string) => (zh ? a : b);
  const label = (s: string) => (zh ? (labels[s] ?? s) : s);
  const [data, setData] = useState<{
    rows: Attempt[];
    pages: number;
    current: number;
    total: number;
  }>({ rows: [], pages: 1, current: 0, total: 0 });
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [issues, setIssues] = useState(false);
  useEffect(() => {
    let seq = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const id = ++seq;
      clearTimeout(timer);
      try {
        const result = await getElectronAPI().invoke('install:page', page);
        if (seq !== id) return;
        setData(result);
        if (result.current !== page) setPage(result.current);
        if (
          result.rows.some((r: Attempt) =>
            ['queued', 'running'].includes(r.status),
          )
        )
          timer = setTimeout(refresh, 2000);
      } catch {
        if (seq === id)
          setMessage(zh ? '读取安装历史失败' : 'Install history unavailable');
      }
    }
    void refresh();
    window.addEventListener('promptman:distributions-changed', refresh);
    return () => {
      seq++;
      clearTimeout(timer);
      window.removeEventListener('promptman:distributions-changed', refresh);
    };
  }, [page, zh]);
  async function action(channel: string, row?: Attempt, choice?: string) {
    setBusy(true);
    setMessage('');
    try {
      const result = await getElectronAPI().invoke(channel, row?.id, choice);
      if (channel === 'install:inspect')
        setMessage(row?.folder + ' · ' + label(result));
      else {
        if (channel === 'install:retry')
          setMessage(
            result.find((r: { error?: string }) => r.error)?.error ?? '',
          );
        setPage(0);
        window.dispatchEvent(new Event('promptman:distributions-changed'));
      }
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  const batches = new Map<string, Map<string, Attempt[]>>();
  for (const row of data.rows) {
    if (!batches.has(row.batch)) batches.set(row.batch, new Map());
    const items = batches.get(row.batch)!;
    if (!items.has(row.item)) items.set(row.item, []);
    items.get(row.item)!.push(row);
  }
  return (
    <div className="pm-history">
      <div className="pm-bar">
        <strong className="pm-grow">
          {t('安装记录 · 所有宿主', 'Install history · All hosts')} (
          {data.total})
        </strong>
        <button
          disabled={disabled || busy}
          onClick={() => void actionRefresh()}
        >
          {t('刷新记录', 'Refresh history')}
        </button>
        {!!data.total && (
          <>
            <label>
              <input
                type="checkbox"
                checked={issues}
                onChange={() => setIssues(!issues)}
              />
              {t('仅看未完成', 'Unresolved only')}
            </label>
            <button
              disabled={disabled || busy}
              onClick={() => {
                if (
                  confirm(
                    t(
                      '清除成功批次记录？备份文件保留。',
                      'Clear successful batches? Backup files will remain.',
                    ),
                  )
                )
                  void action('install:clear');
              }}
            >
              {t('清除成功批次', 'Clear successful batches')}
            </button>
          </>
        )}
      </div>
      {data.pages > 1 && (
        <nav>
          <button disabled={!page} onClick={() => setPage(page - 1)}>
            ←
          </button>
          {data.current + 1} / {data.pages}
          <button
            disabled={page + 1 >= data.pages}
            onClick={() => setPage(page + 1)}
          >
            →
          </button>
        </nav>
      )}
      <div role="status">{message}</div>
      {[...batches].map(([batch, items]) => {
        const all = [...items.values()];
        const pending = all.filter(
          ([r]) => !['installed', 'updated', 'kept', 'same'].includes(r.status),
        );
        if (issues && !pending.length) return null;
        return (
          <details key={batch}>
            <summary>
              {new Date(all[0][0].created).toLocaleString()} ·{' '}
              {batch.slice(0, 8)} · {t('已完成', 'Completed')}{' '}
              {all.length - pending.length}/{all.length}
            </summary>
            {(issues ? pending : all).map(([r, ...prior]) => (
              <div key={r.id}>
                {r.agent}/{r.folder} · {label(r.status)} · {r.phase} {r.backup}
                {r.status === 'interrupted' && (
                  <button
                    disabled={disabled || busy}
                    onClick={() => void action('install:inspect', r)}
                  >
                    {t('只读核对', 'Check disk')}
                  </button>
                )}
                {r.canRetry &&
                  (r.status === 'pending'
                    ? ['keep', 'replace']
                    : ['retry']
                  ).map((choice) => (
                    <button
                      disabled={disabled || busy}
                      key={choice}
                      onClick={() => void action('install:retry', r, choice)}
                    >
                      {choice === 'replace'
                        ? t('备份并替换', 'Backup and replace')
                        : choice === 'keep'
                          ? t('保留', 'Keep')
                          : t('重试', 'Retry')}
                    </button>
                  ))}
                {prior.map((old) => (
                  <div key={old.id}>
                    <small>
                      {t('此前', 'Earlier')} ·{' '}
                      {new Date(old.created).toLocaleString()} ·{' '}
                      {label(old.status)} · {old.phase} {old.backup}
                    </small>
                  </div>
                ))}
              </div>
            ))}
          </details>
        );
      })}
    </div>
  );
  function actionRefresh() {
    window.dispatchEvent(new Event('promptman:distributions-changed'));
  }
}
