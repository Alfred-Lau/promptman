import { randomUUID } from 'crypto';
import type { getDB } from './sqlitedb';
import type {
  SkillInstallRequest,
  SkillInstallResult,
} from '../shared/skillInstall';
import type { createSkillBatchInstaller } from './skillBatchInstall';

export function createInstallQueue(
  db: ReturnType<typeof getDB>,
  installer: ReturnType<typeof createSkillBatchInstaller>,
  loadSource?: (id: string) => Promise<SkillInstallRequest['source'] | null>,
) {
  // A resolved conflict or successful retry supersedes the original attempt.
  // Retain all attempts as long as any item in this batch is unresolved.
  const finished = `batch NOT IN (
    SELECT batch FROM install_attempt WHERE rowid IN
      (SELECT max(rowid) FROM install_attempt GROUP BY batch,item)
      AND status NOT IN ('installed','updated','same','kept')
  )`;
  db.exec(`CREATE TABLE IF NOT EXISTS install_attempt(
 id TEXT PRIMARY KEY,batch TEXT NOT NULL,item TEXT NOT NULL,folder TEXT,agent TEXT,source_hash TEXT,previous_hash TEXT,
 status TEXT,phase TEXT,backup TEXT,created INTEGER);
 CREATE TABLE IF NOT EXISTS install_origin(
 item TEXT PRIMARY KEY REFERENCES install_attempt(id) ON DELETE CASCADE,
 skill_id TEXT NOT NULL, target TEXT NOT NULL, decision TEXT);
 CREATE INDEX IF NOT EXISTS install_by_item ON install_attempt(item);
 CREATE INDEX IF NOT EXISTS install_by_batch ON install_attempt(batch,created);
 UPDATE install_attempt SET status='interrupted' WHERE status IN ('queued','running');
 DELETE FROM install_attempt WHERE ${finished} AND batch IN (
    SELECT batch FROM install_attempt GROUP BY batch HAVING MAX(created)<(unixepoch()-2592000)*1000
 );`);
  // Keep source identity, never the user's skill text. Old attempts without an
  // origin require a new preview, as do temporary imports.
  const saveOrigin = db.prepare('INSERT INTO install_origin VALUES(?,?,?,?)');
  const pending = new Map<string, SkillInstallRequest>();
  const active = new Map<string, Promise<SkillInstallResult[]>>();
  const insert = db.prepare(
    'INSERT INTO install_attempt VALUES(?,?,?,?,?,?,?,?,?,?,?)',
  );
  const update = db.prepare(
    'UPDATE install_attempt SET status=?,phase=?,backup=? WHERE id=?',
  );
  async function execute(rows: { id: string; request: SkillInstallRequest }[]) {
    const results: SkillInstallResult[] = [];
    for (const { id, request } of rows) {
      const { target, decision } = request;
      if (target.state === 'conflict' && !decision) {
        pending.set(id, request);
        continue;
      }
      const journal = (phase: string, backup?: string) =>
        update.run('running', phase, backup ?? null, id);
      journal('start');
      let recorded = false;
      const result = await installer
        .install(request, journal, (record, result) => {
          db.transaction(() => {
            record();
            update.run(result.status, 'complete', result.backupDir ?? null, id);
          })();
          recorded = true;
        })
        .catch(() => ({
          agentId: target.agentId,
          skillDir: target.skillDir,
          status: 'error' as const,
          error: 'INSTALL_FAILED',
        }));
      if (!recorded)
        db.prepare(
          'UPDATE install_attempt SET status=?, backup=? WHERE id=?',
        ).run(
          result.status,
          'backupDir' in result ? (result.backupDir ?? null) : null,
          id,
        );
      if (result.status === 'error') {
        pending.set(id, request);
        if (pending.size > 500) pending.delete(pending.keys().next().value!);
      }
      results.push(result);
    }
    return results;
  }
  function submit(batch: string, requests: SkillInstallRequest[]) {
    if (
      typeof batch !== 'string' ||
      !/^[-a-f0-9]{36}$/.test(batch) ||
      !Array.isArray(requests) ||
      !requests.length ||
      requests.length > 200
    )
      throw new Error('Invalid batch');
    if (active.has(batch)) return active.get(batch)!;
    if (db.prepare('SELECT 1 FROM install_attempt WHERE batch=?').get(batch))
      throw new Error('Already submitted');
    const keys = new Set<string>();
    const rows = requests.map((request) => {
      const { source, target } = request;
      if (
        !/^[a-zA-Z0-9一-鿿][a-zA-Z0-9一-鿿._-]{0,254}$/.test(
          source.folderName,
        ) ||
        !/^[-a-z0-9_]+$/i.test(target.agentId) ||
        !/^([0-9a-f]{64})$/.test(request.sourceFingerprint) ||
        (target.fingerprint !== null &&
          !/^[0-9a-f]{64}$/.test(target.fingerprint))
      )
        throw new Error('Invalid source or target');
      const key = target.agentId + '/' + source.folderName.toLowerCase();
      if (keys.has(key) || !source.folderName || !target.agentId)
        throw new Error('Duplicate or invalid target');
      keys.add(key);
      return { request, id: randomUUID() };
    });
    db.transaction(() => {
      for (const { request: r, id } of rows) {
        insert.run(
          id,
          batch,
          id,
          r.source.folderName,
          r.target.agentId,
          r.sourceFingerprint,
          r.target.fingerprint,
          r.target.state === 'conflict' && !r.decision ? 'pending' : 'queued',
          'preview',
          null,
          Date.now(),
        );
        if (r.source.skillId && r.target.state !== 'error')
          saveOrigin.run(
            id,
            r.source.skillId,
            r.target.skillDir,
            r.decision ?? null,
          );
      }
    })();
    const job = execute(rows).finally(() => active.delete(batch));
    active.set(batch, job);
    return job;
  }
  const restoring = new Set<string>();
  async function restoreRequest(id: string, decision?: 'keep' | 'replace') {
    if (!loadSource || restoring.has(id)) throw new Error('请从技能库重新预览');
    const saved = db
      .prepare(
        `SELECT a.*,o.skill_id,o.target,o.decision FROM install_attempt a
        JOIN install_origin o ON o.item=a.item WHERE a.id=? AND a.status IN ('pending','error')
        AND NOT EXISTS (SELECT 1 FROM install_attempt newer WHERE newer.item=a.item AND newer.rowid>a.rowid)`,
      )
      .get(id) as
      | {
          skill_id: string;
          agent: string;
          folder: string;
          target: string;
          source_hash: string;
          previous_hash: string | null;
          decision: 'keep' | 'replace' | null;
        }
      | undefined;
    if (!saved) throw new Error('请从技能库重新预览');
    restoring.add(id);
    try {
      const source = await loadSource(saved.skill_id);
      if (
        !source ||
        source.skillId !== saved.skill_id ||
        source.folderName !== saved.folder
      )
        throw new Error('来源已变化，请重新预览');
      const {
        targets: [target],
        sourceFingerprint,
      } = await installer.preview(source, [saved.agent]);
      if (
        sourceFingerprint !== saved.source_hash ||
        target.state === 'error' ||
        target.skillDir !== saved.target ||
        target.fingerprint !== saved.previous_hash
      )
        throw new Error('来源或目标已变化，请重新预览');
      return await retryRequest(
        id,
        {
          source,
          target,
          sourceFingerprint,
          decision: saved.decision ?? undefined,
        },
        decision,
      );
    } finally {
      restoring.delete(id);
    }
  }
  function retry(id: string, decision?: 'keep' | 'replace') {
    const request = pending.get(id);
    if (!request) {
      if (loadSource) return restoreRequest(id, decision);
      throw new Error('请从技能库重新预览');
    }
    return retryRequest(id, request, decision);
  }
  function retryRequest(
    id: string,
    request: SkillInstallRequest,
    decision?: 'keep' | 'replace',
  ) {
    const row = db
      .prepare('SELECT batch,item,status FROM install_attempt WHERE id=?')
      .get(id) as { batch: string; item: string; status: string };
    if (
      !row ||
      !['pending', 'error'].includes(row.status) ||
      (row.status === 'pending' &&
        !['keep', 'replace'].includes(decision ?? ''))
    )
      throw new Error('Invalid retry');
    const next = randomUUID();
    db.transaction(() => {
      if (row.status === 'pending')
        db.prepare('UPDATE install_origin SET decision=? WHERE item=?').run(
          decision,
          row.item,
        );
      insert.run(
        next,
        row.batch,
        row.item,
        request.source.folderName,
        request.target.agentId,
        request.sourceFingerprint,
        request.target.fingerprint,
        'queued',
        'retry',
        null,
        Date.now(),
      );
    })();
    pending.delete(id);
    return execute([
      {
        request: {
          ...request,
          decision: row.status === 'pending' ? decision : request.decision,
        },
        id: next,
      },
    ]);
  }
  function history(offset?: number) {
    const rows = db
      .prepare(
        `SELECT id,batch,item,folder,agent,source_hash,status,phase,backup,created,
          EXISTS(SELECT 1 FROM install_origin o WHERE o.item=a.item)
          AND NOT EXISTS (SELECT 1 FROM install_attempt newer WHERE newer.item=a.item AND newer.rowid>a.rowid)
          AS resumable FROM install_attempt a ${
            offset === undefined
              ? 'ORDER BY rowid DESC LIMIT 200'
              : 'WHERE batch IN (SELECT batch FROM install_attempt GROUP BY batch ORDER BY MAX(rowid) DESC LIMIT 5 OFFSET ?) ORDER BY rowid DESC'
          }`,
      )
      .all(...(offset === undefined ? [] : [offset])) as {
      id: string;
      status: string;
      resumable: number;
    }[];
    return rows.map((row) => ({
      ...row,
      canRetry:
        pending.has(row.id) ||
        !!(
          loadSource &&
          row.resumable &&
          ['pending', 'error'].includes(row.status) &&
          !restoring.has(row.id)
        ),
    }));
  }
  function clear() {
    db.exec(`DELETE FROM install_attempt WHERE ${finished}`);
  }
  function page(index: number) {
    const total = db
      .prepare('SELECT COUNT(DISTINCT batch) FROM install_attempt')
      .pluck()
      .get() as number;
    const pages = Math.max(1, Math.ceil(total / 5));
    const current = Number.isSafeInteger(index)
      ? Math.max(0, Math.min(index, pages - 1))
      : 0;
    return { current, pages, total, rows: history(current * 5) };
  }
  return { submit, retry, history, clear, page };
}
