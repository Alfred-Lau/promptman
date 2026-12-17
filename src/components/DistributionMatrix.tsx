"use client";

import InstallHistory from "./InstallHistory";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw, RotateCcw, Search, ShieldCheck } from "lucide-react";
import {
  agentSkillAPI,
  type DistributionRow,
  type InstallableAgentInfo,
} from "@/lib/seekdb/api";

interface ToolGroup {
  key: string;
  name: string;
  toolType: string;
  cells: Map<string, DistributionRow>;
}

function versionsOf(group: ToolGroup): string[] {
  const set = new Set<string>();
  for (const cell of group.cells.values()) {
    if (cell.version) set.add(cell.version);
  }
  return [...set];
}

function hasVersionMismatch(group: ToolGroup): boolean {
  return versionsOf(group).length > 1;
}

function hasDrift(group: ToolGroup): boolean {
  for (const cell of group.cells.values()) {
    if (cell.driftState === "drifted") return true;
  }
  return false;
}

function hasBrokenPath(group: ToolGroup): boolean {
  for (const cell of group.cells.values()) {
    if (!cell.dirExists) return true;
  }
  return false;
}

/**
 * 分发矩阵：工具 × Agent。
 *
 * 一屏回答三个问题：这个工具装到了哪些 Agent、版本是否一致、目录是否还在。
 * 数据源是 agent_distribution；本机已有但没经过 PromptMan 安装的技能，
 * 由「重新扫描」反向对账补登记。
 */
export function DistributionMatrix({
  agents,
  onOpenAgent,
}: {
  agents: InstallableAgentInfo[];
  onOpenAgent?: (agentId: string) => void;
}) {
  const [rows, setRows] = useState<DistributionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [onlyIssue, setOnlyIssue] = useState(false);
  const [typeFilter, setTypeFilter] = useState<"all" | "skill" | "mcp">("all");
  const [pendingRollback, setPendingRollback] = useState<{
    id: string;
    agentName: string;
    toolName: string;
    toolType: string;
  } | null>(null);
  const [rollingBack, setRollingBack] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await agentSkillAPI.listAllDistributions();
      setRows(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取分发记录失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onDistributionChange = () => { void load(); };
    window.addEventListener('promptman:distributions-changed', onDistributionChange);
    return () => window.removeEventListener('promptman:distributions-changed', onDistributionChange);
  }, [load]);

  const reconcile = useCallback(async () => {
    setScanning(true);
    setNote(null);
    try {
      const result = await agentSkillAPI.reconcileDistributions();
      setNote(
        `已扫描 ${result.agentsScanned} 个 Agent、${result.dirsScanned} 个目录，新登记 ${result.registered} 条（已登记 ${result.alreadyTracked}，跳过 ${result.skipped}）`,
      );
      await load();
    } catch (err) {
      setNote(err instanceof Error ? err.message : "扫描失败");
    } finally {
      setScanning(false);
    }
  }, [load]);

  const verify = useCallback(async () => {
    setVerifying(true);
    setNote(null);
    try {
      // 技能按目录内容算指纹，MCP 按配置文件里的那一段算指纹，两套并行跑完再合并汇报
      const [skills, mcp] = await Promise.all([
        agentSkillAPI.verifyDistributions(),
        agentSkillAPI.verifyMcp(),
      ]);
      const extra = skills.unbaselined > 0 ? `、无基线 ${skills.unbaselined}` : "";
      const parts = [
        `技能 ${skills.checked} 条（一致 ${skills.clean}、内容漂移 ${skills.drifted}、目录丢失 ${skills.missing}${extra}）`,
      ];
      if (mcp.checked > 0) {
        parts.push(
          `MCP ${mcp.checked} 条（一致 ${mcp.clean}、配置漂移 ${mcp.drifted}、配置缺失 ${mcp.missing}）`,
        );
      }
      setNote(`校验完成 · ${parts.join(" · ")}`);
      await load();
    } catch (err) {
      setNote(err instanceof Error ? err.message : "校验失败");
    } finally {
      setVerifying(false);
    }
  }, [load]);

  const confirmRollback = useCallback(async () => {
    if (!pendingRollback) return;
    setRollingBack(true);
    setNote(null);
    try {
      const outcome = await agentSkillAPI.rollbackDistribution(pendingRollback.id);
      setNote(
        (outcome.ok
          ? `${outcome.name} · ${outcome.agentId}：${outcome.message}`
          : `还原失败 · ${outcome.message}`) +
          (outcome.backupPath ? ` · 备份路径 ${outcome.backupPath}` : ""),
      );
      setPendingRollback(null);
      await load();
    } catch (err) {
      setNote(`还原失败 · ${err instanceof Error ? err.message : "未知错误"}`);
    } finally {
      setRollingBack(false);
    }
  }, [pendingRollback, load]);

  const groups = useMemo<ToolGroup[]>(() => {
    const map = new Map<string, ToolGroup>();
    for (const row of rows) {
      const key = row.skillId || row.folderName;
      let group = map.get(key);
      if (!group) {
        group = { key, name: row.folderName, toolType: row.toolType || "skill", cells: new Map() };
        map.set(key, group);
      }
      group.cells.set(row.agentId, row);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  const columns = useMemo(() => {
    const present = new Set(rows.map((row) => row.agentId));
    const withData = agents.filter((agent) => present.has(agent.id));
    if (withData.length > 0) return withData;
    return agents.filter((agent) => agent.installed);
  }, [agents, rows]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups.filter((group) => {
      if (typeFilter !== "all" && (group.toolType || "skill") !== typeFilter) return false;
      if (q && !group.name.toLowerCase().includes(q)) return false;
      if (onlyIssue && !hasVersionMismatch(group) && !hasBrokenPath(group) && !hasDrift(group))
        return false;
      return true;
    });
  }, [groups, query, onlyIssue, typeFilter]);

  const stats = useMemo(() => {
    const mismatch = groups.filter(hasVersionMismatch).length;
    const broken = rows.filter((row) => !row.dirExists).length;
    const mcpRows = rows.filter((row) => row.toolType === "mcp");
    return {
      tools: groups.length,
      installs: rows.length,
      mismatch,
      broken,
      drifted: rows.filter((row) => row.driftState === "drifted").length,
      mcpTools: groups.filter((group) => group.toolType === "mcp").length,
      mcpInstalls: mcpRows.length,
    };
  }, [groups, rows]);

  return (
    <div className="matrix-shell">
      <header className="matrix-head">
        <div className="matrix-title">
          <h2>分发矩阵</h2>
          <p>
            跨 {columns.length} 个 Agent 的工具安装与版本一致性
            {stats.tools > 0 ? ` · ${stats.tools} 个工具 / ${stats.installs} 处分发` : ""}
            {stats.mcpTools > 0
              ? `（含 MCP ${stats.mcpTools} 个服务、${stats.mcpInstalls} 处配置）`
              : ""}
          </p>
        </div>
        <div className="matrix-actions">
          <div className="matrix-seg" role="group" aria-label="按类型筛选">
            {(
              [
                ["all", "全部"],
                ["skill", "技能"],
                ["mcp", "MCP"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={typeFilter === key ? "active" : ""}
                onClick={() => setTypeFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="matrix-search">
            <Search size={13} />
            <input
              type="text"
              value={query}
              placeholder="搜索工具"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label className="matrix-toggle">
            <input
              type="checkbox"
              checked={onlyIssue}
              onChange={(event) => setOnlyIssue(event.target.checked)}
            />
            只看问题
          </label>
          <button
            type="button"
            className="matrix-scan"
            onClick={verify}
            disabled={verifying || rows.length === 0}
          >
            {verifying ? <Loader2 size={13} className="spin" /> : <ShieldCheck size={13} />}
            {verifying ? "校验中" : "重新校验"}
          </button>
          <button type="button" className="matrix-scan" onClick={reconcile} disabled={scanning}>
            {scanning ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            {scanning ? "扫描中" : "重新扫描"}
          </button>
        </div>
      </header>

      <InstallHistory />
      <div className="matrix-stats">
        <div className="matrix-stat">
          <span>技能</span>
          <strong>{stats.tools - stats.mcpTools}</strong>
        </div>
        <div className="matrix-stat">
          <span>MCP 服务</span>
          <strong>{stats.mcpTools}</strong>
        </div>
        <div className="matrix-stat">
          <span>分发</span>
          <strong>{stats.installs}</strong>
        </div>
        <div className={`matrix-stat${stats.mismatch > 0 ? " warn" : ""}`}>
          <span>版本不一致</span>
          <strong>{stats.mismatch}</strong>
        </div>
        <div className={`matrix-stat${stats.drifted > 0 ? " warn" : ""}`}>
          <span>内容漂移</span>
          <strong>{stats.drifted}</strong>
        </div>
        <div className={`matrix-stat${stats.broken > 0 ? " danger" : ""}`}>
          <span>路径失效</span>
          <strong>{stats.broken}</strong>
        </div>
      </div>

      {note && <p className="matrix-note">{note}</p>}

      {pendingRollback && (
        <div className="matrix-rollback" role="alertdialog" aria-label="还原确认">
          <AlertTriangle size={14} />
          <span className="matrix-rollback-text">
            <strong>{pendingRollback.toolName}</strong> 在 {pendingRollback.agentName} 的
            {pendingRollback.toolType === "mcp" ? "配置" : "目录"}被改过，要还原到基线内容吗？
            <em>还原前会先把当前状态备份一份。</em>
          </span>
          <span className="matrix-rollback-actions">
            <button
              type="button"
              className="rb-cancel"
              onClick={() => setPendingRollback(null)}
              disabled={rollingBack}
            >
              取消
            </button>
            <button type="button" className="rb-confirm" onClick={confirmRollback} disabled={rollingBack}>
              {rollingBack ? <Loader2 size={13} className="spin" /> : <RotateCcw size={13} />}
              还原
            </button>
          </span>
        </div>
      )}

      {loading ? (
        <div className="matrix-empty">
          <Loader2 size={16} className="spin" />
          读取分发记录…
        </div>
      ) : error ? (
        <div className="matrix-empty danger">{error}</div>
      ) : groups.length === 0 ? (
        <div className="matrix-empty">
          <p>还没有分发记录。</p>
          <p className="hint">
            本机 Agent 目录里已有的技能不会被自动发现，先扫描一次做反向对账。
          </p>
          <button type="button" className="matrix-scan" onClick={reconcile} disabled={scanning}>
            {scanning ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            扫描本机已安装
          </button>
        </div>
      ) : (
        <div className="matrix-scroll">
          <table className="matrix-table">
            <thead>
              <tr>
                <th className="col-tool">工具</th>
                {columns.map((agent) => (
                  <th key={agent.id} className="col-agent">
                    <button
                      type="button"
                      className="agent-head"
                      onClick={() => onOpenAgent?.(agent.id)}
                      title={agent.skillsPath}
                    >
                      {agent.name}
                    </button>
                  </th>
                ))}
                <th className="col-cover">覆盖</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((group) => {
                const mismatch = hasVersionMismatch(group);
                const versions = versionsOf(group);
                return (
                  <tr key={group.key}>
                    <td className="col-tool">
                      <span className="tool-name">
                        {mismatch && (
                          <AlertTriangle
                            size={12}
                            className="tool-warn"
                            aria-label={`版本不一致：${versions.join(" / ")}`}
                          />
                        )}
                        <strong>{group.name}</strong>
                      </span>
                      <small className={group.toolType === "mcp" ? "mcp-tag" : undefined}>
                        {group.toolType === "mcp" ? "MCP 配置" : group.toolType}
                      </small>
                    </td>
                    {columns.map((agent) => {
                      const cell = group.cells.get(agent.id);
                      if (!cell) {
                        return (
                          <td key={agent.id} className="col-agent">
                            <span className="cell-empty" aria-label="未安装" />
                          </td>
                        );
                      }
                      const drifted = cell.driftState === "drifted";
                      const missing = cell.driftState === "missing";
                      const canRollback = drifted || missing;
                      const isMcp = cell.toolType === "mcp";
                      const tip = [
                        cell.skillDir,
                        isMcp ? "MCP 服务（写在该配置文件里）" : `版本：${cell.version || "未知"}`,
                        `来源：${cell.sourceRef === "fs-scan" ? "本机已有（扫描发现）" : cell.sourceRef || "PromptMan 安装"}`,
                        drifted
                          ? isMcp
                            ? "配置被手工改过（与写入基线不一致）"
                            : "内容已被修改（与安装基线不一致）"
                          : "",
                        missing ? "记录还在，但目标已经不在了" : "",
                        canRollback ? "点击可还原到基线内容" : "",
                        !cell.dirExists
                          ? isMcp
                            ? "配置文件已不存在"
                            : "目录已丢失"
                          : isMcp
                            ? "点击打开配置文件"
                            : "点击打开目录",
                        `最近检查：${cell.lastCheckedAt || "未检查"}`,
                      ]
                        .filter(Boolean)
                        .join("\n");
                      return (
                        <td key={agent.id} className="col-agent">
                          <button
                            type="button"
                            className={`cell-badge${cell.dirExists ? "" : " broken"}${drifted ? " drifted" : ""}`}
                            title={tip}
                            disabled={!cell.dirExists && !canRollback}
                            onClick={() => {
                              if (canRollback) {
                                setPendingRollback({
                                  id: cell.id,
                                  agentName: agent.name,
                                  toolName: group.name,
                                  toolType: cell.toolType || "skill",
                                });
                                return;
                              }
                              if (cell.dirExists) void agentSkillAPI.openDistributionPath(cell.skillDir);
                            }}
                          >
                            {cell.dirExists ? (isMcp ? "已配" : cell.version || "已装") : "失效"}
                          </button>
                        </td>
                      );
                    })}
                    <td className="col-cover">
                      {group.cells.size}/{columns.length}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visible.length === 0 && <p className="matrix-note">没有匹配的工具。</p>}
        </div>
      )}

      <style jsx>{`
        .matrix-shell {
          height: 100%;
          display: flex;
          flex-direction: column;
          gap: 14px;
          padding: 18px 22px 24px;
          overflow: hidden;
        }
        .matrix-head {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 16px;
          flex-wrap: wrap;
        }
        .matrix-title h2 {
          font-size: 17px;
          margin: 0 0 3px;
        }
        .matrix-title p {
          margin: 0;
          font-size: 12px;
          color: var(--text-tertiary);
        }
        .matrix-actions {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
        }
        .matrix-search {
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 0 9px;
          height: 30px;
          border: 1px solid var(--border-color);
          border-radius: 8px;
          background: var(--bg-card);
          color: var(--text-tertiary);
        }
        .matrix-search input {
          border: 0;
          outline: 0;
          background: transparent;
          color: var(--text-primary);
          font-size: 12px;
          width: 130px;
        }
        .matrix-seg {
          display: inline-flex;
          gap: 2px;
          padding: 2px;
          border-radius: 7px;
          background: var(--bg-item-hover);
        }
        .matrix-seg button {
          border: 0;
          background: transparent;
          color: var(--text-tertiary);
          font-size: 12px;
          line-height: 1.4;
          padding: 3px 9px;
          border-radius: 5px;
          cursor: pointer;
        }
        .matrix-seg button:hover {
          color: var(--text-primary);
        }
        .matrix-seg button.active {
          background: var(--bg-card);
          color: var(--text-primary);
          box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
        }
        .matrix-toggle {
          display: flex;
          align-items: center;
          gap: 5px;
          font-size: 12px;
          color: var(--text-secondary);          cursor: pointer;
        }
        .matrix-scan {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          height: 30px;
          padding: 0 12px;
          border-radius: 8px;
          border: 1px solid var(--border-color);
          background: var(--bg-card);
          color: var(--text-primary);
          font-size: 12px;
          cursor: pointer;
        }
        .matrix-scan:hover:not(:disabled) {
          border-color: var(--accent-color);
          color: var(--accent-color);
        }
        .matrix-scan:disabled {
          opacity: 0.6;
          cursor: default;
        }
        .matrix-stats {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(112px, 1fr));
          gap: 10px;
        }
        .matrix-stat {
          border: 1px solid var(--border-color);
          border-radius: 10px;
          padding: 9px 12px;
          background: var(--bg-card);
          display: flex;
          align-items: baseline;
          justify-content: space-between;
        }
        .matrix-stat span {
          font-size: 11px;
          color: var(--text-tertiary);
        }
        .matrix-stat strong {
          font-size: 18px;
          font-variant-numeric: tabular-nums;
        }
        .matrix-stat.warn strong {
          color: #d97706;
        }
        .matrix-stat.danger strong {
          color: var(--danger-color);
        }
        .matrix-note {
          overflow-wrap: anywhere;
          margin: 0;
          font-size: 12px;
          color: var(--text-tertiary);
        }
        .matrix-rollback {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 9px 12px;
          border-radius: 8px;
          border: 1px solid rgba(217, 119, 6, 0.4);
          background: rgba(217, 119, 6, 0.09);
          color: var(--text-primary);
          font-size: 12px;
          line-height: 1.5;
        }
        .matrix-rollback > svg {
          flex: none;
          color: #d97706;
        }
        .matrix-rollback-text {
          flex: 1;
          min-width: 0;
        }
        .matrix-rollback-text em {
          display: block;
          font-style: normal;
          color: var(--text-tertiary);
          font-size: 11px;
          margin-top: 1px;
        }
        .matrix-rollback-actions {
          display: inline-flex;
          gap: 6px;
          flex: none;
        }
        .matrix-rollback-actions button {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          font-size: 12px;
          padding: 4px 10px;
          border-radius: 6px;
          cursor: pointer;
          border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.12));
          background: transparent;
          color: var(--text-secondary, #9ca3af);
        }
        .matrix-rollback-actions button:disabled {
          opacity: 0.6;
          cursor: default;
        }
        .matrix-rollback-actions .rb-confirm {
          border-color: transparent;
          background: #d97706;
          color: #fff;
        }
        .matrix-empty {
          flex: 1;
          min-height: 200px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 8px;
          color: var(--text-tertiary);
          font-size: 13px;
          text-align: center;
        }
        .matrix-empty.danger {
          color: var(--danger-color);
        }
        .matrix-empty .hint {
          margin: 0;
          font-size: 12px;
          max-width: 340px;
        }
        .matrix-scroll {
          flex: 1;
          overflow: auto;
          border: 1px solid var(--border-color);
          border-radius: 12px;
          background: var(--bg-card);
        }
        .matrix-table {
          border-collapse: separate;
          border-spacing: 0;
          width: 100%;
          min-width: 560px;
          font-size: 12px;
        }
        .matrix-table th,
        .matrix-table td {
          border-bottom: 1px solid var(--border-light, var(--border-color));
          padding: 7px 8px;
          text-align: left;
          white-space: nowrap;
        }
        .matrix-table thead th {
          position: sticky;
          top: 0;
          z-index: 2;
          background: var(--bg-elevated, var(--bg-card));
          font-weight: 600;
          color: var(--text-secondary);
          font-size: 11px;
        }
        .col-tool {
          position: sticky;
          left: 0;
          z-index: 1;
          background: var(--bg-card);
          min-width: 190px;
          max-width: 260px;
        }
        .matrix-table thead .col-tool {
          z-index: 3;
          background: var(--bg-elevated, var(--bg-card));
        }
        .col-tool strong {
          font-size: 12px;
          font-weight: 600;
        }
        .col-tool small {
          display: block;
          color: var(--text-tertiary);
          font-size: 10px;
          margin-top: 1px;
        }
        .col-tool small.mcp-tag {
          color: #8b5cf6;
          font-weight: 600;
        }
        .tool-name {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          max-width: 240px;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .tool-warn {
          color: #d97706;
          flex-shrink: 0;
        }
        .col-agent {
          width: 92px;
          text-align: center !important;
        }
        .agent-head {
          border: 0;
          background: transparent;
          color: inherit;
          font: inherit;
          cursor: pointer;
          max-width: 86px;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .agent-head:hover {
          color: var(--accent-color);
        }
        .col-cover {
          width: 64px;
          text-align: center !important;
          color: var(--text-tertiary);
          font-variant-numeric: tabular-nums;
        }
        .cell-badge {
          display: inline-block;
          padding: 2px 6px;
          border-radius: 6px;
          border: 1px solid transparent;
          background: var(--bg-item-hover);
          color: var(--text-secondary);
          font-size: 10px;
          font-variant-numeric: tabular-nums;
          cursor: pointer;
        }
        .cell-badge:hover:not(:disabled) {
          border-color: var(--accent-color);
          color: var(--accent-color);
        }
        .cell-badge:disabled {
          cursor: default;
        }
        .cell-badge.drifted {
          background: rgba(217, 119, 6, 0.16);
          color: #b45309;
          box-shadow: inset 0 0 0 1px rgba(217, 119, 6, 0.35);
        }
        .cell-badge.broken {
          background: var(--danger-muted, rgba(220, 38, 38, 0.12));
          color: var(--danger-color);
        }
        .cell-empty {
          display: inline-block;
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: var(--border-color);
        }
        .spin {
          animation: matrix-spin 0.9s linear infinite;
        }
        @keyframes matrix-spin {
          to {
            transform: rotate(360deg);
          }
        }
        @media (max-width: 900px) {
          .matrix-shell {
            padding: 14px;
          }
          .matrix-stats {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }
      `}</style>
    </div>
  );
}
