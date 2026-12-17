import { lstat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { getInstallableAgent, listInstallableAgents } from "./agentInstallPaths";
import { getDB } from "./sqlitedb/db";

// Only an explicit report for this version can attribute a use to an agent.
// Installations, searches, downloads and anonymous counters are independent.
export function reportSkillUse(id: string, agent: unknown) {
  if (typeof agent !== "string" || !getInstallableAgent(agent)) return 400;
  const db = getDB();
  return db.transaction(() => {
    const now = new Date().toISOString();
    const result = db.prepare("UPDATE agent_skills SET uses=uses+1, last_used_at=? WHERE id=?").run(now, id);
    if (!result.changes) return 404;
    db.prepare(
      `INSERT INTO skill_agent_usage(version_id,agent_id,uses,last_used_at)
      VALUES(?,?,1,?) ON CONFLICT(version_id,agent_id)
      DO UPDATE SET uses=uses+1,last_used_at=excluded.last_used_at`,
    ).run(id, agent, now);
    return 200;
  })();
}

export async function skillActivity() {
  const db = getDB();
  const agents = listInstallableAgents();
  const usage = db
    .prepare(
      `SELECT version_id AS id,agent_id AS agent,uses,last_used_at AS last
    FROM skill_agent_usage ORDER BY last_used_at DESC`,
    )
    .all() as { id: string; agent: string; uses: number; last: string }[];
  const paths = db
    .prepare(
      `SELECT skill_id AS skill,agent_id AS agent,skill_dir AS dir
    FROM agent_distribution WHERE status='applied' AND tool_type='skill' AND skill_id<>'' AND removed_at IS NULL`,
    )
    .all() as { skill: string; agent: string; dir: string }[];
  const scanned = db
    .prepare(
      `SELECT skill_id AS skill,source_path AS file FROM agent_skills
    WHERE is_current_version=1 AND source_path IS NOT NULL AND source_path<>''`,
    )
    .all() as { skill: string; file: string }[];
  const roots = new Map(agents.map((a) => [resolve(a.skillsPath), a.id]));
  for (const { skill, file } of scanned) {
    const dir = dirname(file);
    const agent = roots.get(resolve(dirname(dir)));
    if (agent && basename(file) === "SKILL.md") paths.push({ skill, agent, dir });
  }
  const installed: { skill: string; agent: string }[] = [];
  const checked = new Set<string>();
  // Bound concurrent disk reads. A stale distribution alone is not an installation.
  for (let i = 0; i < paths.length; i += 24) {
    await Promise.all(
      paths.slice(i, i + 24).map(async ({ skill, agent, dir }) => {
        if (!dir || !agent) return;
        if (agent.startsWith("custom-") && roots.get(resolve(dirname(dir))) !== agent) return;
        try {
          if (!(await lstat(dir)).isDirectory() || !(await lstat(join(dir, "SKILL.md"))).isFile()) return;
          const key = JSON.stringify([skill, agent]);
          if (!checked.has(key)) installed.push({ skill, agent });
          checked.add(key);
        } catch {
          /* Removed or inaccessible since the last scan. */
        }
      }),
    );
  }
  return { agents: agents.map(({ id, name }) => ({ id, name })), installed, usage };
}
