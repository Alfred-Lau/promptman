import type { AgentSkillMetadata, PromptMetadata } from "./seekdb/types";
import type { DistributionRow } from "./seekdb/api";

export type HomeAsset =
  | { id: string; kind: "prompt"; title: string; data: PromptMetadata }
  | { id: string; kind: "skill"; title: string; data: AgentSkillMetadata };
export function homeAssets(
  prompts: { ids: string[]; metadatas: unknown[] },
  skills: { ids: string[]; metadatas: unknown[] },
): HomeAsset[] {
  const result: HomeAsset[] = [];
  prompts.metadatas.forEach((value, index) => {
    if (
      !value ||
      typeof value !== "object" ||
      !("promptId" in value) ||
      !prompts.ids[index]
    )
      return;
    const data = value as PromptMetadata;
    result.push({
      kind: "prompt",
      id: prompts.ids[index],
      title: data.title,
      data: { ...data, id: prompts.ids[index] },
    });
  });
  skills.metadatas.forEach((value, index) => {
    if (
      !value ||
      typeof value !== "object" ||
      !("skillId" in value) ||
      !skills.ids[index]
    )
      return;
    const data = value as AgentSkillMetadata;
    result.push({
      kind: "skill",
      id: skills.ids[index],
      title: data.name,
      data,
    });
  });
  return result;
}
const time = (value?: string) =>
  value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
export function recentAssets(
  assets: HomeAsset[],
  mode: "used" | "edited",
  query = "",
  limit = 6,
): HomeAsset[] {
  const q = query.trim().toLocaleLowerCase();
  return assets
    .filter(
      (item) =>
        (!q ||
          `${item.title} ${item.data.description ?? ""} ${(item.data.tags ?? []).join(" ")}`
            .toLocaleLowerCase()
            .includes(q)) &&
        (!!q || mode !== "used" || time(item.data.lastUsedAt) > 0),
    )
    .sort(
      (a, b) =>
        (mode === "used"
          ? time(b.data.lastUsedAt) - time(a.data.lastUsedAt)
          : time(b.data.updatedAt) - time(a.data.updatedAt)) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, limit);
}
export type HomeIssue = {
  row: DistributionRow;
  reason: "missing" | "drifted" | "versions";
};
export function distributionIssues(rows: DistributionRow[]): HomeIssue[] {
  const active = rows.filter((row) => row.status !== "removed");
  const versions = new Map<string, Set<string>>();
  const key = (row: DistributionRow) =>
    `${row.toolType}:${row.skillId || row.folderName}`;
  for (const row of active) {
    if (!row.version.trim()) continue;
    const set = versions.get(key(row)) ?? new Set<string>();
    set.add(row.version.trim().replace(/^v(?=\d)/, ""));
    versions.set(key(row), set);
  }
  return active
    .flatMap((row): HomeIssue[] => {
      if (!row.dirExists || row.driftState === "missing")
        return [{ row, reason: "missing" }];
      if (row.driftState === "drifted") return [{ row, reason: "drifted" }];
      if ((versions.get(key(row))?.size ?? 0) > 1)
        return [{ row, reason: "versions" }];
      return [];
    })
    .sort(
      (a, b) =>
        ["missing", "drifted", "versions"].indexOf(a.reason) -
        ["missing", "drifted", "versions"].indexOf(b.reason),
    );
}
