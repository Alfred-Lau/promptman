"use client";

/**
 * MCP 服务视图
 *
 * 和「分发矩阵」（Skill × Agent）并列：这里是 MCP 服务 × Agent。
 * 目标不是做 MCP 市场，而是把「一条服务定义翻译成各家配置格式并安全落盘」这件事做对：
 * - 每格显示该 Agent 配置里是否已有这条服务
 * - 点空格子 → 表单预填该 Agent
 * - 点已装的格子 → 看配置路径 / 移除
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plug, Plus, RefreshCw, Trash2, X, AlertTriangle, Check, ShieldCheck } from "lucide-react";
import {
  agentSkillAPI,
  type McpServerEntryView,
  type McpServerSpecInput,
  type RegistryServerCandidateView,
  type McpTargetView,
} from "@/lib/seekdb/api";

interface McpServersProps {
  onOpenAgent?: (agentId: string) => void;
}

interface FormState {
  name: string;
  transport: "stdio" | "http";
  command: string;
  args: string;
  env: string;
  url: string;
  headers: string;
  agentIds: string[];
}

const EMPTY_FORM: FormState = {
  name: "",
  transport: "stdio",
  command: "",
  args: "",
  env: "",
  url: "",
  headers: "",
  agentIds: [],
};

function parseEnv(text: string): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx <= 0) continue;
    out[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function buildSpec(form: FormState): McpServerSpecInput {
  const spec: McpServerSpecInput = {
    name: form.name.trim(),
    transport: form.transport,
  };
  if (form.transport === "stdio") {
    spec.command = form.command.trim();
    const args = form.args.trim() ? form.args.trim().split(/\s+/) : [];
    if (args.length > 0) spec.args = args;
    const env = parseEnv(form.env);
    if (env) spec.env = env;
  } else {
    spec.url = form.url.trim();
    const headers = parseEnv(form.headers);
    if (headers) spec.headers = headers;
  }
  return spec;
}

export function McpServers({ onOpenAgent }: McpServersProps) {
  const [targets, setTargets] = useState<McpTargetView[]>([]);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [preview, setPreview] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);

  // 注册表搜索
  const [registryQuery, setRegistryQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<RegistryServerCandidateView[]>([]);
  const [picked, setPicked] = useState<RegistryServerCandidateView | null>(null);
  const [verifying, setVerifying] = useState(false);

  const runRegistrySearch = useCallback(async () => {
    setSearching(true);
    setSearchError(null);
    try {
      const result = await agentSkillAPI.searchMcpRegistry(registryQuery.trim(), 20);
      setCandidates(result.items);
      if (result.items.length === 0) setSearchError("没有匹配的服务，换个关键词试试");
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : "查询注册表失败");
      setCandidates([]);
    } finally {
      setSearching(false);
    }
  }, [registryQuery]);

  const applyCandidate = useCallback((candidate: RegistryServerCandidateView) => {
    setPicked(candidate);
    setPreview(null);
    const requiredEnv = candidate.envVars
      .filter((env) => env.required || env.defaultValue)
      .map((env) => `${env.name}=${env.defaultValue ?? ""}`);
    setForm((prev) => ({
      ...prev,
      name: candidate.suggestedName,
      transport: candidate.transport,
      command: candidate.command ?? "",
      args: (candidate.args ?? []).join(" "),
      url: candidate.url ?? "",
      env: requiredEnv.length > 0 ? requiredEnv.join("\n") : prev.env,
    }));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await agentSkillAPI.listMcpTargets();
      setTargets(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取 MCP 配置失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const verify = useCallback(async () => {
    setVerifying(true);
    setError(null);
    try {
      const result = await agentSkillAPI.verifyMcp();
      if (result.checked === 0) {
        setNote("还没有基线记录，先写入一条服务再来校验");
      } else {
        const extra =
          result.drifted + result.missing > 0
            ? `，问题 ${result.drifted + result.missing} 条`
            : "";
        setNote(
          `校验 ${result.checked} 条：一致 ${result.clean}、被改过 ${result.drifted}、已删除 ${result.missing}${extra}`,
        );
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "校验 MCP 配置失败");
    } finally {
      setVerifying(false);
    }
  }, [load]);


  const columns = useMemo(
    () => targets.filter((t) => t.agentInstalled || t.servers.length > 0),
    [targets],
  );

  const rows = useMemo(() => {
    const map = new Map<string, Map<string, McpServerEntryView>>();
    for (const target of targets) {
      for (const server of target.servers) {
        if (!map.has(server.name)) map.set(server.name, new Map());
        map.get(server.name)!.set(target.agentId, server);
      }
    }
    return Array.from(map.entries())
      .map(([name, cells]) => ({ name, cells }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [targets]);

  const writableCount = columns.filter((t) => t.writable).length;
  const missing = targets
    .filter((t) => !t.agentInstalled && t.servers.length === 0)
    .map((t) => t.agentName);
  const totalServers = rows.length;

  const openForm = (preset?: { name?: string; agentId?: string }) => {
    setForm({
      ...EMPTY_FORM,
      name: preset?.name ?? "",
      agentIds: preset?.agentId ? [preset.agentId] : [],
    });
    setPreview(null);
    setFormOpen(true);
  };

  const toggleAgent = (agentId: string) => {
    setForm((prev) => ({
      ...prev,
      agentIds: prev.agentIds.includes(agentId)
        ? prev.agentIds.filter((id) => id !== agentId)
        : [...prev.agentIds, agentId],
    }));
  };

  const handlePreview = async () => {
    const target = form.agentIds[0];
    if (!target) {
      setPreview("先选一个目标 Agent 才能预览");
      return;
    }
    try {
      const result = await agentSkillAPI.previewMcpInstall(target, buildSpec(form));
      setPreview(`# ${result.configPath}\n${result.fragment}`);
    } catch (err) {
      setPreview(err instanceof Error ? err.message : "预览失败");
    }
  };

  const handleInstall = async () => {
    if (form.agentIds.length === 0) {
      setNote("请至少选择一个 Agent");
      return;
    }
    setInstalling(true);
    setNote(null);
    try {
      const outcome = await agentSkillAPI.installMcp(form.agentIds, buildSpec(form), {
        sourceRef: picked?.name,
        version: picked?.version,
      });
      const failed = outcome.results.filter((r) => !r.ok);
      if (failed.length === 0) {
        setNote(`已写入 ${outcome.succeeded} 个 Agent，全部回读校验通过`);
        setFormOpen(false);
      } else {
        setNote(
          `成功 ${outcome.succeeded} 个，失败 ${outcome.failed} 个：${failed
            .map((r) => `${r.agentName}(${r.error ?? "未知"})`)
            .join("；")}`,
        );
      }
      await load();
    } catch (err) {
      setNote(err instanceof Error ? err.message : "安装失败");
    } finally {
      setInstalling(false);
    }
  };

  const handleRemove = async (agentId: string, name: string, agentName: string) => {
    setNote(null);
    try {
      const result = await agentSkillAPI.removeMcp(agentId, name);
      setNote(
        result.removed
          ? `已从 ${agentName} 移除 ${name}${result.backupPath ? `（备份：${result.backupPath}）` : ""}`
          : `${agentName} 里没有 ${name}`,
      );
      await load();
    } catch (err) {
      setNote(err instanceof Error ? err.message : "移除失败");
    }
  };

  return (
    <div className="mcp-shell">
      <header className="mcp-head">
        <div className="mcp-title">
          <Plug size={16} />
          <h2>MCP 服务</h2>
          <span className="mcp-sub">
            {totalServers} 个服务 · {columns.length} 个 Agent · {writableCount} 个支持自动写入
          </span>
        </div>
        <div className="mcp-actions">
          <button type="button" className="btn-ghost" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={13} className={loading ? "spin" : undefined} />
            重新读取
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => void verify()}
            disabled={verifying || loading}
            title="对比写入时记下的指纹，找出被手工改过或删掉的配置"
          >
            <ShieldCheck size={13} />
            {verifying ? "校验中…" : "校验配置"}
          </button>
          <button type="button" className="btn-primary" onClick={() => openForm()}>
            <Plus size={13} />
            添加服务
          </button>
        </div>
      </header>

      {note && <div className="mcp-note">{note}</div>}
      {error && (
        <div className="mcp-error">
          <AlertTriangle size={13} />
          {error}
        </div>
      )}

      {loading && rows.length === 0 ? (
        <div className="mcp-empty">正在读取各 Agent 的 MCP 配置…</div>
      ) : rows.length === 0 ? (
        <div className="mcp-empty">
          本机还没装任何 MCP 服务。点「添加服务」写第一条，或到各 Agent 里装完再回来读取。
        </div>
      ) : (
        <div className="mcp-table-wrap">
          <table className="mcp-table">
            <thead>
              <tr>
                <th className="col-name">服务</th>
                {columns.map((t) => (
                  <th key={t.agentId} className="col-agent" title={t.absolutePath}>
                    <button
                      type="button"
                      className="agent-head"
                      onClick={() => onOpenAgent?.(t.agentId)}
                      disabled={!onOpenAgent}
                    >
                      {t.agentName}
                    </button>
                    {!t.writable && <span className="ro-badge">只读</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.name}>
                  <td className="col-name">
                    <span className="svc-name">{row.name}</span>
                    <span className="svc-count">
                      {row.cells.size}/{columns.length}
                    </span>
                  </td>
                  {columns.map((t) => {
                    const cell = row.cells.get(t.agentId);
                    if (!cell) {
                      return (
                        <td key={t.agentId} className="col-cell">
                          <button
                            type="button"
                            className="cell-add"
                            title={t.writable ? `把 ${row.name} 装到 ${t.agentName}` : `${t.agentName} 暂只读`}
                            disabled={!t.writable}
                            onClick={() => openForm({ name: row.name, agentId: t.agentId })}
                          >
                            +
                          </button>
                        </td>
                      );
                    }
                    return (
                      <td key={t.agentId} className="col-cell">
                        <div
                          className={`cell-filled${cell.driftState === "drifted" ? " drifted" : ""}${cell.driftState === "missing" ? " missing" : ""}`}
                          title={
                            cell.driftState === "drifted"
                              ? `配置被手工改过（写入时 ${cell.version || "无版本号"}）`
                              : cell.driftState === "missing"
                                ? "记录里有，但配置里找不到这条了"
                                : cell.command || cell.url || cell.name
                          }
                        >
                          <Check size={11} />
                          <span className="cell-kind">{cell.transport}</span>
                          {t.writable && (
                            <button
                              type="button"
                              className="cell-del"
                              title={`从 ${t.agentName} 移除`}
                              onClick={() => void handleRemove(t.agentId, row.name, t.agentName)}
                            >
                              <Trash2 size={11} />
                            </button>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <footer className="mcp-foot">
        {missing.length > 0 && <span className="mcp-muted">未检测到：{missing.join("、")}</span>}
        <span className="mcp-muted">写入前都会备份为 *.pmbak-时间戳，原文件解析失败时直接中止</span>
      </footer>

      {formOpen && (
        <div className="mcp-drawer-backdrop" onClick={() => setFormOpen(false)}>
          <div className="mcp-drawer" onClick={(e) => e.stopPropagation()}>
            <header className="drawer-head">
              <h3>{form.name ? `配置 ${form.name}` : "添加 MCP 服务"}</h3>
              <button type="button" className="icon-btn" onClick={() => setFormOpen(false)}>
                <X size={14} />
              </button>
            </header>

            <div className="drawer-body">
              <div className="field">
                <span>从官方注册表搜索</span>
                <div className="search-row">
                  <input
                    value={registryQuery}
                    placeholder="filesystem / github / playwright"
                    onChange={(e) => setRegistryQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void runRegistrySearch();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={searching}
                    onClick={() => void runRegistrySearch()}
                  >
                    {searching ? "搜索中…" : "搜索"}
                  </button>
                </div>
                {searchError && <p className="search-hint">{searchError}</p>}
                {candidates.length > 0 && (
                  <ul className="registry-list">
                    {candidates.map((candidate) => (
                      <li key={`${candidate.name}@${candidate.version}`}>
                        <button
                          type="button"
                          className={
                            picked?.name === candidate.name && picked?.version === candidate.version
                              ? "reg-item active"
                              : "reg-item"
                          }
                          onClick={() => applyCandidate(candidate)}
                        >
                          <strong title={candidate.name}>{candidate.suggestedName}</strong>
                          <em>{candidate.source}</em>
                          <small title={candidate.description}>{candidate.name}</small>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {picked && (
                  <p className="search-hint">
                    已套用 {picked.name}@{picked.version}
                    {picked.envVars.length > 0 &&
                      `，注册表标注 ${picked.envVars.length} 个环境变量`}
                  </p>
                )}
              </div>

              <label className="field">
                <span>服务名</span>
                <input
                  value={form.name}
                  placeholder="例如 fetch / github / playwright"
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                />
              </label>

              <label className="field">
                <span>类型</span>
                <div className="seg">
                  {(["stdio", "http"] as const).map((tp) => (
                    <button
                      key={tp}
                      type="button"
                      className={form.transport === tp ? "seg-item active" : "seg-item"}
                      onClick={() => setForm((p) => ({ ...p, transport: tp }))}
                    >
                      {tp}
                    </button>
                  ))}
                </div>
              </label>

              {form.transport === "stdio" ? (
                <>
                  <label className="field">
                    <span>启动命令</span>
                    <input
                      value={form.command}
                      placeholder="npx / uvx / /usr/local/bin/xxx"
                      onChange={(e) => setForm((p) => ({ ...p, command: e.target.value }))}
                    />
                  </label>
                  <label className="field">
                    <span>参数（空格分隔）</span>
                    <input
                      value={form.args}
                      placeholder="-y @modelcontextprotocol/server-fetch"
                      onChange={(e) => setForm((p) => ({ ...p, args: e.target.value }))}
                    />
                  </label>
                  <label className="field">
                    <span>环境变量（每行 KEY=VALUE）</span>
                    <textarea
                      rows={3}
                      value={form.env}
                      placeholder="API_KEY=xxx"
                      onChange={(e) => setForm((p) => ({ ...p, env: e.target.value }))}
                    />
                  </label>
                </>
              ) : (
                <>
                  <label className="field">
                    <span>服务地址</span>
                    <input
                      value={form.url}
                      placeholder="https://mcp.example.com/sse"
                      onChange={(e) => setForm((p) => ({ ...p, url: e.target.value }))}
                    />
                  </label>
                  <label className="field">
                    <span>请求头（每行 KEY=VALUE）</span>
                    <textarea
                      rows={3}
                      value={form.headers}
                      placeholder="Authorization=Bearer xxx"
                      onChange={(e) => setForm((p) => ({ ...p, headers: e.target.value }))}
                    />
                  </label>
                </>
              )}

              <div className="field">
                <span>写入哪些 Agent</span>
                <div className="agent-picker">
                  {columns.map((t) => (
                    <button
                      key={t.agentId}
                      type="button"
                      className={form.agentIds.includes(t.agentId) ? "pick active" : "pick"}
                      disabled={!t.writable}
                      title={t.writable ? t.absolutePath : t.note}
                      onClick={() => toggleAgent(t.agentId)}
                    >
                      {t.agentName}
                      {!t.writable && <em>只读</em>}
                    </button>
                  ))}
                </div>
              </div>

              {preview && <pre className="preview">{preview}</pre>}
            </div>

            <footer className="drawer-foot">
              <button type="button" className="btn-ghost" onClick={() => void handlePreview()}>
                预览写入内容
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={installing || !form.name.trim()}
                onClick={() => void handleInstall()}
              >
                {installing ? "写入中…" : `写入 ${form.agentIds.length} 个 Agent`}
              </button>
            </footer>
          </div>
        </div>
      )}

      <style jsx>{`
        .mcp-shell {
          display: flex;
          flex-direction: column;
          height: 100%;
          min-height: 0;
          padding: 16px 20px;
          gap: 12px;
          overflow: hidden;
        }
        .mcp-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          flex-wrap: wrap;
        }
        .mcp-title {
          display: flex;
          align-items: center;
          gap: 8px;
          color: var(--text-secondary);
        }
        .mcp-title h2 {
          margin: 0;
          font-size: 15px;
          font-weight: 600;
          color: var(--text-primary);
        }
        .mcp-sub {
          font-size: 12px;
          color: var(--text-tertiary);
        }
        .mcp-actions {
          display: flex;
          gap: 8px;
        }
        .btn-ghost,
        .btn-primary {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          height: 30px;
          padding: 0 11px;
          border-radius: 7px;
          font-size: 12.5px;
          cursor: pointer;
          border: 1px solid var(--border-color);
          background: transparent;
          color: var(--text-secondary);
          transition: background 0.15s ease, border-color 0.15s ease;
        }
        .btn-ghost:hover:not(:disabled) {
          background: var(--bg-item-hover);
        }
        .btn-primary {
          background: var(--accent-color);
          border-color: var(--accent-color);
          color: #fff;
        }
        .btn-primary:disabled,
        .btn-ghost:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .spin {
          animation: spin 0.9s linear infinite;
        }
        @keyframes spin {
          to {
            transform: rotate(360deg);
          }
        }
        .mcp-note,
        .mcp-error {
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 8px 11px;
          border-radius: 7px;
          font-size: 12.5px;
          line-height: 1.5;
        }
        .mcp-note {
          background: var(--bg-item-hover);
          color: var(--text-secondary);
        }
        .mcp-error {
          background: color-mix(in srgb, var(--danger-color) 12%, transparent);
          color: var(--danger-color);
        }
        .mcp-empty {
          flex: 1;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 13px;
          color: var(--text-tertiary);
          text-align: center;
          padding: 40px 20px;
        }
        .mcp-table-wrap {
          flex: 1;
          min-height: 0;
          overflow: auto;
          border: 1px solid var(--border-color);
          border-radius: 9px;
        }
        .mcp-table {
          width: 100%;
          border-collapse: separate;
          border-spacing: 0;
          font-size: 12.5px;
        }
        .mcp-table thead th {
          position: sticky;
          top: 0;
          z-index: 1;
          background: var(--bg-app, #0f0f12);
          text-align: left;
          font-weight: 500;
          color: var(--text-tertiary);
          padding: 8px 10px;
          border-bottom: 1px solid var(--border-color);
          white-space: nowrap;
        }
        .col-name {
          position: sticky;
          left: 0;
          z-index: 2;
          background: var(--bg-app, #0f0f12);
          min-width: 190px;
        }
        .col-agent {
          text-align: center !important;
          width: 118px;
          min-width: 118px;
        }
        .agent-head {
          background: none;
          border: none;
          color: inherit;
          font: inherit;
          cursor: pointer;
          padding: 0;
        }
        .agent-head:hover {
          color: var(--text-primary);
        }
        .ro-badge {
          display: inline-block;
          margin-left: 4px;
          padding: 0 4px;
          border-radius: 4px;
          font-size: 10px;
          background: var(--bg-item-hover);
          color: var(--text-tertiary);
        }
        .mcp-table tbody td {
          padding: 7px 10px;
          border-bottom: 1px solid var(--border-color);
        }
        .mcp-table tbody tr:hover td {
          background: var(--bg-item-hover);
        }
        .col-cell {
          text-align: center;
        }
        .svc-name {
          color: var(--text-primary);
          font-family: var(--font-mono, ui-monospace, monospace);
          font-size: 12px;
        }
        .svc-count {
          margin-left: 7px;
          font-size: 11px;
          color: var(--text-tertiary);
        }
        .cell-add {
          width: 24px;
          height: 24px;
          border-radius: 6px;
          border: 1px dashed var(--border-color);
          background: transparent;
          color: var(--text-tertiary);
          cursor: pointer;
          line-height: 1;
          font-size: 14px;
        }
        .cell-add:hover:not(:disabled) {
          border-color: var(--accent-color);
          color: var(--accent-color);
        }
        .cell-add:disabled {
          opacity: 0.25;
          cursor: not-allowed;
        }
        .cell-filled {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 3px 7px;
          border-radius: 6px;
          background: color-mix(in srgb, var(--accent-color) 12%, transparent);
          color: var(--accent-color);
          font-size: 11.5px;
        }
        .cell-filled.drifted {
          background: color-mix(in srgb, #f59e0b 16%, transparent);
          color: #f59e0b;
          box-shadow: inset 0 0 0 1px color-mix(in srgb, #f59e0b 45%, transparent);
        }
        .cell-filled.missing {
          background: color-mix(in srgb, var(--danger-color, #ef4444) 14%, transparent);
          color: var(--danger-color, #ef4444);
          box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--danger-color, #ef4444) 40%, transparent);
        }
        .cell-kind {
          color: var(--text-secondary);
        }
        .cell-del {
          display: inline-flex;
          align-items: center;
          border: none;
          background: none;
          color: var(--text-tertiary);
          cursor: pointer;
          padding: 0;
        }
        .cell-del:hover {
          color: var(--danger-color);
        }
        .mcp-foot {
          display: flex;
          gap: 12px;
          flex-wrap: wrap;
          font-size: 11.5px;
        }
        .mcp-muted {
          color: var(--text-tertiary);
        }
        .mcp-drawer-backdrop {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.55);
          display: flex;
          justify-content: flex-end;
          z-index: 60;
        }
        .mcp-drawer {
          width: min(460px, 92vw);
          height: 100%;
          background: var(--bg-app, #0f0f12);
          border-left: 1px solid var(--border-color);
          display: flex;
          flex-direction: column;
          box-shadow: -8px 0 24px rgba(0, 0, 0, 0.12);
        }
        .drawer-head,
        .drawer-foot {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 12px 16px;
          border-bottom: 1px solid var(--border-color);
        }
        .drawer-foot {
          border-bottom: none;
          border-top: 1px solid var(--border-color);
          gap: 8px;
        }
        .drawer-head h3 {
          margin: 0;
          font-size: 14px;
          font-weight: 600;
          color: var(--text-primary);
        }
        .icon-btn {
          border: none;
          background: none;
          color: var(--text-tertiary);
          cursor: pointer;
          padding: 4px;
          border-radius: 5px;
        }
        .icon-btn:hover {
          background: var(--bg-item-hover);
        }
        .drawer-body {
          flex: 1;
          overflow: auto;
          padding: 14px 16px;
          display: flex;
          flex-direction: column;
          gap: 12px;
        }
        .field {
          display: flex;
          flex-direction: column;
          gap: 5px;
          font-size: 12px;
          color: var(--text-secondary);
        }
        .search-row {
          display: flex;
          gap: 6px;
          align-items: center;
        }
        .search-row input {
          flex: 1;
          min-width: 0;
        }
        .search-hint {
          margin: 4px 0 0;
          font-size: 11px;
          line-height: 1.5;
          color: var(--text-tertiary);
        }
        .registry-list {
          list-style: none;
          margin: 6px 0 0;
          padding: 0;
          max-height: 246px;
          overflow: auto;
          border: 1px solid var(--border-color);
          border-radius: 8px;
        }
        .reg-item {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: 4px 8px;
          width: 100%;
          padding: 7px 9px;
          background: none;
          border: 0;
          border-bottom: 1px solid var(--border-color);
          text-align: left;
          cursor: pointer;
        }
        .reg-item:last-child {
          border-bottom: 0;
        }
        .reg-item:hover,
        .reg-item.active {
          background: var(--bg-item-hover);
        }
        .reg-item strong {
          flex: 1 1 auto;
          min-width: 0;
          font-size: 12px;
          font-weight: 600;
          color: var(--text-primary);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .reg-item em {
          flex: none;
          font-style: normal;
          font-size: 10px;
          padding: 1px 5px;
          border-radius: 4px;
          background: var(--bg-item-hover);
          color: var(--text-tertiary);
          white-space: nowrap;
        }
        .reg-item small {
          flex: 1 0 100%;
          min-width: 0;
          font-size: 11px;
          color: var(--text-tertiary);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .field input,
        .field textarea {
          width: 100%;
          box-sizing: border-box;
          padding: 7px 9px;
          border-radius: 7px;
          border: 1px solid var(--border-color);
          background: transparent;
          color: var(--text-primary);
          font-size: 12.5px;
          font-family: inherit;
          resize: vertical;
        }
        .field input:focus,
        .field textarea:focus {
          outline: none;
          border-color: var(--accent-color);
        }
        .seg {
          display: inline-flex;
          border: 1px solid var(--border-color);
          border-radius: 7px;
          overflow: hidden;
          width: fit-content;
        }
        .seg-item {
          padding: 5px 14px;
          border: none;
          background: transparent;
          color: var(--text-secondary);
          font-size: 12px;
          cursor: pointer;
        }
        .seg-item.active {
          background: var(--accent-color);
          color: #fff;
        }
        .agent-picker {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }
        .pick {
          padding: 4px 9px;
          border-radius: 6px;
          border: 1px solid var(--border-color);
          background: transparent;
          color: var(--text-secondary);
          font-size: 12px;
          cursor: pointer;
        }
        .pick.active {
          border-color: var(--accent-color);
          background: color-mix(in srgb, var(--accent-color) 12%, transparent);
          color: var(--accent-color);
        }
        .pick:disabled {
          opacity: 0.4;
          cursor: not-allowed;
        }
        .pick em {
          font-style: normal;
          margin-left: 4px;
          font-size: 10px;
          color: var(--text-tertiary);
        }
        .preview {
          margin: 0;
          padding: 10px;
          border-radius: 7px;
          background: var(--bg-item-hover);
          color: var(--text-secondary);
          font-size: 11.5px;
          line-height: 1.55;
          overflow: auto;
          max-height: 220px;
          white-space: pre-wrap;
          word-break: break-all;
        }
      `}</style>
    </div>
  );
}
