import assert from "node:assert/strict";
import { test } from "node:test";
import {
  homeAssets,
  recentAssets,
  distributionIssues,
} from "../src/lib/homeOverview";
import type { DistributionRow } from "../src/lib/seekdb/api";

const prompt = (name: string, extra = {}) => ({
  promptId: name,
  title: name,
  content: "content",
  updatedAt: "2026-11-13T12:00:00Z",
  ...extra,
});
const skill = {
  skillId: "group-1",
  name: "Review",
  template: "review",
  updatedAt: "2026-11-14T12:00:00Z",
  isStarred: true,
};
const assets = homeAssets(
  {
    ids: ["row-1", "bad", "row-2"],
    metadatas: [
      prompt("first", { lastUsedAt: "2026-11-14T12:00:00Z" }),
      null,
      prompt("second", { lastUsedAt: "2026-11-12T12:00:00Z" }),
    ],
  },
  { ids: ["skill-row"], metadatas: [skill] },
);

test("keeps version row IDs aligned across invalid metadata; skills retain logical group", () => {
  assert.deepEqual(
    assets.map((asset) => asset.id),
    ["row-1", "row-2", "skill-row"],
  );
  assert.equal(assets[0].kind, "prompt");
  if (assets[0].kind === "prompt") assert.equal(assets[0].data.id, "row-1");
  assert.equal(assets[2].kind, "skill");
  assert.equal(assets[2].data.isStarred, true);
});
test("sorts actual usage separately from edits and excludes never-used assets", () => {
  assert.deepEqual(
    recentAssets(assets, "used").map((asset) => asset.id),
    ["row-1", "row-2"],
  );
  assert.equal(recentAssets(assets, "edited")[0].id, "skill-row");
  assert.equal(recentAssets(assets, "used", "review")[0].id, "skill-row");
  assert.equal(recentAssets(assets, "edited", "missing").length, 0);
  assert.equal(recentAssets(assets, "edited", "", 1).length, 1);
});
const row = (
  id: string,
  extra: Partial<DistributionRow> = {},
): DistributionRow => ({
  id,
  agentId: id,
  skillId: "group",
  folderName: "review",
  toolType: "skill",
  version: "1",
  status: "applied",
  skillDir: "/test",
  sourceRef: "",
  backupDir: null,
  checksum: "",
  targetScope: "global",
  lastCheckedAt: null,
  installedAt: "",
  updatedAt: "",
  removedAt: null,
  dirExists: true,
  ...extra,
});
test("prioritizes missing and drifted targets, reports mismatches and ignores removed records", () => {
  const issues = distributionIssues([
    row("old"),
    row("new", { version: "2" }),
    row("drift", { driftState: "drifted" }),
    row("missing", { dirExists: false }),
    row("gone", { status: "removed", dirExists: false }),
  ]);
  assert.deepEqual(
    issues.map((issue) => issue.reason),
    ["missing", "drifted", "versions", "versions"],
  );
  assert.equal(
    issues.some((issue) => issue.row.id === "gone"),
    false,
  );
});
test("does not mistake unknown, unverified or equivalent versions for a conflict", () => {
  assert.equal(
    distributionIssues([
      row("a", { version: "v1" }),
      row("b", { version: "1" }),
      row("c", { version: "" }),
    ]).length,
    0,
  );
  assert.equal(
    distributionIssues([
      row("a", { version: "1" }),
      row("b", { version: "2", skillId: "different" }),
    ]).length,
    0,
  );
});
