"use client";

import { useRef, useCallback, useEffect, useMemo, useState } from "react";
import CliPanel from "./CliPanel";
import { Terminal, LayoutDashboard, ScanSearch, FileCog, ScrollText, Copy, FolderOpen, ShieldCheck, PencilLine, Activity, Coins, PlugZap, Grid3x3, Plug } from "lucide-react";
import CapabilityPanel from "./CapabilityPanel";
import AgentIcon, { agentIconColorClass, isKnownAgentIcon } from "@/components/AgentIcon";
import { useLocale } from "@/lib/i18n";
import { agentSkillAPI, agentFileAPI, ruleFileAPI, gatewayUsageAPI, type InstallableAgentInfo, type ConfigFileContentResult, type RuleFileInfo, type ConfigBackup, type GatewayUsageSummary, type GatewayAgentStatus } from "@/lib/seekdb/api";
import type { AgentSkillMetadata } from "@/lib/seekdb/types";
import { generateExportFiles, toSkillSlug } from "@/lib/agentSkillTemplates";
import { formatUsd } from "@/lib/usd";

type IndexedSkill = AgentSkillMetadata & { id: string };

export type AgentDetailTab = "check" | "overview" | "skills" | "rules" | "config" | "gateway" | "cli";

const tabIcons = { cli: Terminal, overview: LayoutDashboard, check: ScanSearch, skills: Grid3x3, rules: ScrollText, config: FileCog, gateway: PlugZap };

function agentStatus(agent: InstallableAgentInfo, zh: boolean, copy: { installed: string; notInstalled: string }) {
  if (!agent.custom) return agent.installed ? copy.installed : copy.notInstalled;
  return agent.installed ? (zh ? "已关联" : "Linked") : (zh ? "目录不可用" : "Folder unavailable");
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/$/, "");
}

export function skillBelongsToAgent(sourcePath: string | null | undefined, agent: InstallableAgentInfo): boolean {
  if (!sourcePath) return false;
  const src = normalizePath(sourcePath);
  const root = normalizePath(agent.skillsPath);
  if (src === root || src.startsWith(`${root}/`)) return true;
  // Plugin cache files are indexed for this host, but do not imply installation or use.
  return ["claude", "cursor"].includes(agent.id) &&
    src.startsWith(`${normalizePath(agent.parentPath)}/plugins/cache/`);

}

function asSkill(row: unknown): AgentSkillMetadata | null {
  if (!row || typeof row !== "object" || !("name" in row) || !("skillId" in row)) return null;
  return row as AgentSkillMetadata;
}

/** 分发矩阵 / MCP 视图不是真实 Agent，用哨兵 id 复用左侧选中态 */
export const MATRIX_SELECTION_ID = "__matrix__";
export const MCP_SELECTION_ID = "__mcp__";
/** 哨兵 id 统一以双下划线开头，选中态重置逻辑需要放行 */
function isVirtualSelection(id: string | null): boolean {
  return !!id && id.startsWith("__");
}

export function useLocalAgents(enabled: boolean, refreshKey: number) {
  const generation = useRef(0);
  const [agents, setAgents] = useState<InstallableAgentInfo[]>([]);
  const [skills, setSkills] = useState<IndexedSkill[]>([]);
  const [loading, setLoading] = useState(false);
  const [desktopOnly, setDesktopOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<AgentDetailTab>("overview");

  const refresh = useCallback(async () => {
    if (typeof window === "undefined" || !window.electronAPI) {
      setDesktopOnly(true);
      setAgents([]);
      setSkills([]);
      return;
    }
    const request = ++generation.current;
    setLoading(true);
    setDesktopOnly(false);
    try {
      const [agentRows, skillRows] = await Promise.all([
        agentSkillAPI.listInstallableAgents(true),
        agentSkillAPI.getCurrent(),
      ]);
      if (request !== generation.current) return;
      setAgents(agentRows);
      setSkills(skillRows.ids.flatMap((id, index) => {
        const skill = asSkill(skillRows.metadatas[index]);
        return skill ? [{ ...skill, id }] : [];
      }));
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
  }, [enabled, refresh, refreshKey]);

  useEffect(() => {
    const onDistributionChange = () => { if (enabled) void refresh(); };
    window.addEventListener('promptman:distributions-changed', onDistributionChange);
    return () => window.removeEventListener('promptman:distributions-changed', onDistributionChange);
  }, [enabled, refresh]);

  useEffect(() => {
    if (agents.length === 0) return;
    if (isVirtualSelection(selectedId)) return;
    if (selectedId && agents.some((agent) => agent.id === selectedId)) return;
    setSelectedId((agents.find((agent) => agent.installed) ?? agents[0]).id);
  }, [agents, selectedId]);

  const visibleAgents = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? agents.filter((agent) =>
          `${agent.name} ${agent.parent} ${agent.parentPath}`.toLowerCase().includes(q),
        )
      : agents;
    return [...filtered].sort((a, b) => Number(b.installed) - Number(a.installed) || Number(!!b.custom) - Number(!!a.custom));
  }, [agents, query]);

  const selected = agents.find((agent) => agent.id === selectedId) ?? null;

  return {
    agents: visibleAgents,
    skills,
    loading,
    desktopOnly,
    query,
    setQuery,
    selected,
    selectedId,
    setSelectedId,
    tab,
    setTab,
    refresh,
  };
}

export function AgentCards({
  agents,
  selectedId,
  onSelect,
  loading,
  desktopOnly,
  matrixActive = false,
  matrixSummary,
  onOpenMatrix,
  mcpActive = false,
  onOpenMcp,
}: {
  agents: InstallableAgentInfo[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  loading: boolean;
  desktopOnly: boolean;
  matrixActive?: boolean;
  matrixSummary?: string;
  onOpenMatrix?: () => void;
  mcpActive?: boolean;
  onOpenMcp?: () => void;
}) {
  const { t, locale } = useLocale();
  const copy = t.localAgents;
  return (
    <div className="agent-list">
      {onOpenMatrix && (
        <button
          type="button"
          className={`agent-card matrix-entry${matrixActive ? " active" : ""}`}
          onClick={onOpenMatrix}
        >
          <span className="agent-mark">
            <Grid3x3 size={18} />
          </span>
          <span className="agent-copy">
            <strong>分发矩阵</strong>
            <small>{matrixSummary || "跨 Agent 查看工具安装"}</small>
          </span>
        </button>
      )}
      {onOpenMcp && (
        <button
          type="button"
          className={`agent-card matrix-entry mcp-entry${mcpActive ? " active" : ""}`}
          onClick={onOpenMcp}
        >
          <span className="agent-mark">
            <Plug size={18} />
          </span>
          <span className="agent-copy">
            <strong>MCP 服务</strong>
            <small>把一条服务写进各家配置</small>
          </span>
        </button>
      )}
      {desktopOnly ? (
        <p className="agent-empty">{copy.desktopOnly}</p>
      ) : (
        agents.map((agent) => (
          <button
            key={agent.id}
            type="button"
            className={`agent-card${agent.id === selectedId ? " active" : ""}${agent.installed ? "" : " faded"}`}
            onClick={() => onSelect(agent.id)}
          >
            <span className={`agent-mark${agentIconColorClass(agent.id) ? ` ${agentIconColorClass(agent.id)}` : ""}`}>
              {isKnownAgentIcon(agent.id) ? (
                <AgentIcon agentId={agent.id} size={18} />
              ) : (
                agent.name.slice(0, 1)
              )}
            </span>
            <span className="agent-copy">
              <strong>{agent.name}</strong>
              <small>{agent.custom && (locale === "zh" ? "自定义 · " : "Custom · ")}{agentStatus(agent, locale === "zh", copy)}</small>
              <small className="agent-path">{agent.parent}</small>
            </span>
          </button>
        ))
      )}
      {loading && <p className="agent-empty">…</p>}
      <style jsx>{`
        .agent-list {
          height: 100%;
          overflow: auto;
          display: flex;
          flex-direction: column;
          gap: 4px;
          padding: 0 8px 12px;
        }
        .agent-card {
          width: 100%;
          display: flex;
          gap: 10px;
          text-align: left;
          border: 1px solid transparent;
          background: transparent;
          color: inherit;
          border-radius: 10px;
          padding: 8px;
          cursor: pointer;
        }
        .agent-card.active {
          box-shadow: 0 0 0 1px var(--accent-color);
          background: var(--bg-item-hover);
        }
        .agent-card.faded { opacity: 0.55; }
        .agent-card.matrix-entry {
          margin-bottom: 6px;
          border-bottom: 1px solid var(--border-light, var(--border-color));
          border-radius: 10px 10px 0 0;
          padding-bottom: 10px;
        }
        .agent-card.matrix-entry .agent-mark {
          background: var(--accent-muted, var(--bg-item-hover));
          color: var(--accent-color);
        }
        .agent-mark {
          width: 32px;
          height: 32px;
          border-radius: 8px;
          display: grid;
          place-items: center;
          background: var(--bg-item-hover);
          font-weight: 700;
          flex-shrink: 0;
        }
        .agent-copy { min-width: 0; display: flex; flex-direction: column; }
        .agent-copy strong { font-size: 13px; }
        .agent-copy small { color: var(--text-tertiary); font-size: 11px; }
        .agent-path {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .agent-empty {
          padding: 16px 8px;
          color: var(--text-tertiary);
          font-size: 12px;
        }
      `}</style>
    </div>
  );
}

/** 只读展示时的敏感值脱敏（仅在展示层，编辑态用真实内容） */
function desensitize(text: string): string {
  const keyRe =
    /("?(?:api[_-]?key|token|secret|password|client[_-]?secret|auth[_-]?token|access[_-]?token|session[_-]?key|sk-[A-Za-z0-9_-]+)"?\s*[:=]\s*)(["']?)([^",}\s]\S*?)\2/gi;
  return text.replace(keyRe, (_m, prefix: string, quote: string) => {
    const masked = quote ? `${quote}••••••••••${quote}` : "••••••••••";
    return `${prefix}${masked}`;
  });
}

function isRulesFile(label: string): boolean {
  return /\.md$/i.test(label) || /AGENTS|RULES/i.test(label);
}

function gwLevelLabel(copy: { gwConnectable: string; gwExperimental: string; gwUnsupported: string }, level: string): string {
  if (level === "connectable") return copy.gwConnectable
  if (level === "experimental") return copy.gwExperimental
  return copy.gwUnsupported
}

export function AgentDetail({
  agent,
  skills,
  tab: requestedTab,
  onTab,
  onOpenSkill,
  onInstalled,
  onEdit,
}: {
  agent: InstallableAgentInfo | null;
  skills: IndexedSkill[];
  tab: AgentDetailTab;
  onTab: (tab: AgentDetailTab) => void;
  onOpenSkill: (skillId: string) => void;
  onInstalled: () => void;
  onEdit: () => void;
}) {
  const { t, locale } = useLocale();
  const tab = agent?.custom && ["gateway","cli"].includes(requestedTab) ? "overview" : requestedTab === "check" && !["claude", "codex"].includes(agent?.id ?? "") ? "overview" : requestedTab;
  const copy = t.localAgents;
  const [copied, setCopied] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // 技能安装 / 分发对账
  const [skillQuery, setSkillQuery] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [installMessage, setInstallMessage] = useState<string | null>(null);
  const [confirmSkill, setConfirmSkill] = useState<IndexedSkill | null>(null);

  // 配置 tab：内容化 + 受控编辑
  const [cfgOpen, setCfgOpen] = useState<string | null>(null);
  const [cfgData, setCfgData] = useState<ConfigFileContentResult | null>(null);
  const [cfgLoading, setCfgLoading] = useState(false);
  const [cfgEditing, setCfgEditing] = useState(false);
  const [cfgDraft, setCfgDraft] = useState("");
  const [cfgMsg, setCfgMsg] = useState<string | null>(null);
  const [cfgBackup, setCfgBackup] = useState<string | null>(null);

  // 规则 tab（R4）：草稿编辑器 + 版本快照 + AI 优化
  const [ruleFiles, setRuleFiles] = useState<RuleFileInfo[]>([]);
  const [ruleOpen, setRuleOpen] = useState<string | null>(null);
  const [ruleData, setRuleData] = useState<ConfigFileContentResult | null>(null);
  const [ruleDraft, setRuleDraft] = useState("");
  const [ruleDirty, setRuleDirty] = useState(false);
  const [ruleBackups, setRuleBackups] = useState<ConfigBackup[]>([]);
  const [ruleLoading, setRuleLoading] = useState(false);
  const [ruleSaving, setRuleSaving] = useState(false);
  const [rulePolishing, setRulePolishing] = useState(false);
  const [ruleMsg, setRuleMsg] = useState<string | null>(null);
  const [ruleBackup, setRuleBackup] = useState<string | null>(null);

  // 网关（Gateway tab / 2a）
  const [gwSummary, setGwSummary] = useState<GatewayUsageSummary | null>(null);
  const [gwMatrix, setGwMatrix] = useState<GatewayAgentStatus[]>([]);
  const [gwLoading, setGwLoading] = useState(false);

  // —— G1 接入面板 ——
  type ConnectPanel = { agentId: string; name: string; key: string; port: number; snippet: string; loading: boolean; msg: string | null; copied: boolean };
  const [gwConnectPanel, setGwConnectPanel] = useState<ConnectPanel | null>(null);

  const onShowConnect = async (a: { agentId: string; name: string }) => {
    setGwConnectPanel({ agentId: a.agentId, name: a.name, key: "", port: 0, snippet: "", loading: true, msg: null, copied: false });
    try {
      const r = await gatewayUsageAPI.snippet(a.agentId);
      setGwConnectPanel((p) => (p ? { ...p, key: r.key, port: r.port, snippet: r.snippet, loading: false } : p));
    } catch (e) {
      setGwConnectPanel((p) => (p ? { ...p, loading: false, msg: `${copy.gwConnectErr}: ${(e as Error).message}` } : p));
    }
  };
  const onCopySnippet = async () => {
    if (!gwConnectPanel) return;
    try {
      await navigator.clipboard.writeText(gwConnectPanel.snippet);
      setGwConnectPanel((p) => (p ? { ...p, copied: true, msg: copy.gwCopied } : p));
    } catch (e) {
      setGwConnectPanel((p) => (p ? { ...p, msg: `${copy.gwConnectErr}: ${(e as Error).message}` } : p));
    }
  };
  const onConnectClaude = async () => {
    setGwConnectPanel((p) => (p ? { ...p, loading: true, msg: null } : p));
    try {
      const r = await gatewayUsageAPI.connectClaude();
      setGwConnectPanel((p) =>
        p
          ? {
              ...p,
              loading: false,
              msg: `${copy.gwWriteDone} (${r.settingsPath})${r.backupPath ? ` · ${copy.gwBackups}: ${r.backupPath}` : ""}`,
            }
          : p,
      );
      await loadGateway();
    } catch (e) {
      setGwConnectPanel((p) => (p ? { ...p, loading: false, msg: `${copy.gwConnectErr}: ${(e as Error).message}` } : p));
    }
  };

  const loadGateway = async () => {
    setGwLoading(true);
    try {
      const [s, m] = await Promise.all([
        gatewayUsageAPI.usageSummary(agent?.id),
        gatewayUsageAPI.agentMatrix(),
      ]);
      setGwSummary(s);
      setGwMatrix(m);
    } catch {
      setGwSummary(null);
      setGwMatrix([]);
    } finally {
      setGwLoading(false);
    }
  };

  const owned = agent ? skills.filter((skill) => skillBelongsToAgent(skill.sourcePath, agent)) : [];
  const matchesSkill = (skill: IndexedSkill) => [skill.name,skill.sourcePath].some(value=>value?.toLowerCase().includes(skillQuery.trim().toLowerCase()));
  const librarySkills = agent
    ? skills.filter((skill) => !skill.sourcePath || !normalizePath(skill.sourcePath).startsWith(normalizePath(agent.skillsPath) + "/"))
    : [];
  const rulesFiles = agent ? (agent.configFiles ?? []).filter((f) => isRulesFile(f.label)) : [];
  const configFiles = agent ? (agent.configFiles ?? []) : [];

  useEffect(() => {
    // 切换 Agent 时重置配置 tab 状态
    if (!agent) return;
    setPickerOpen(false); setSkillQuery(""); setInstallMessage(null);
    setCfgOpen(null); setCfgData(null); setCfgEditing(false); setCfgMsg(null); setCfgBackup(null); setConfirmSkill(null);
    setRuleOpen(null); setRuleData(null); setRuleDraft(""); setRuleDirty(false); setRuleBackups([]); setRuleMsg(null); setRuleBackup(null);

    void loadGateway();
  }, [agent?.id]);

  useEffect(() => {
    if (!agent) return;
    let live = true;
    ruleFileAPI.listRules(agent.id).then(files => {
      if (live) setRuleFiles(files);
    }).catch(() => { if (live) setRuleFiles([]); });
    return () => { live = false; };
  }, [agent]);

  // 切到网关 tab 时刷新计量数据（网关开关/流量变化后能即时看到）
  useEffect(() => {
    if (tab === "gateway" && agent) {
      void loadGateway();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, agent?.id]);

  const loadRuleList = async (agentId: string) => {
    try {
      const files = await ruleFileAPI.listRules(agentId);
      setRuleFiles(files);
    } catch {
      setRuleFiles([]);
    }
  };

  const openRule = async (abs: string) => {
    setRuleOpen(abs);
    setRuleLoading(true);
    setRuleMsg(null); setRuleBackup(null);
    try {
      let data: ConfigFileContentResult;
      try {
        data = await agentFileAPI.readConfigFile(abs);
      } catch (err) {
        // 文件不存在：打开空白草稿用于新建
        data = { absolutePath: abs, content: "", size: 0, modifiedAt: "", maxBytes: 0, truncated: false };
      }
      setRuleData(data);
      setRuleDraft(data.content);
      setRuleDirty(false);
      const backups = await ruleFileAPI.listConfigBackups(abs);
      setRuleBackups(backups);
    } catch (e) {
      setRuleMsg(e instanceof Error ? e.message : (copy.rulesHint || "读取失败"));
    } finally {
      setRuleLoading(false);
    }
  };

  const saveRule = async () => {
    if (!ruleOpen) return;
    setRuleSaving(true); setRuleMsg(null);
    try {
      const res = await agentFileAPI.backupWriteConfig(ruleOpen, ruleDraft);
      setRuleDirty(false);
      setRuleBackup(res.backupPath);
      setRuleMsg(null);
      const backups = await ruleFileAPI.listConfigBackups(ruleOpen);
      setRuleBackups(backups);
      void loadRuleList(agent!.id);
    } catch (e) {
      setRuleMsg(e instanceof Error ? e.message : (copy.saveConfig || "写入失败"));
    } finally {
      setRuleSaving(false);
    }
  };

  const restoreRule = async (bak: string) => {
    if (!ruleOpen) return;
    setRuleLoading(true); setRuleMsg(null);
    try {
      const res = await agentFileAPI.revertConfig(bak, ruleOpen);
      const data = await agentFileAPI.readConfigFile(ruleOpen);
      setRuleData(data); setRuleDraft(data.content); setRuleDirty(false);
      setRuleBackup(res.backupPath);
      void loadRuleList(agent!.id);
    } catch (e) {
      setRuleMsg(e instanceof Error ? e.message : (copy.rulesHint || "还原失败"));
    } finally {
      setRuleLoading(false);
    }
  };

  const polishRule = async () => {
    if (!agent) return;
    setRulePolishing(true); setRuleMsg(null);
    try {
      const polished = await ruleFileAPI.polishRules(ruleDraft, agent.name);
      setRuleDraft(polished);
      setRuleDirty(true);
    } catch (e) {
      setRuleMsg(e instanceof Error ? e.message : (copy.rulesHint || "优化失败"));
    } finally {
      setRulePolishing(false);
    }
  };

  const openPath = async (target: string) => {
    if (!window.electronAPI) return;
    setActionError(null);
    const result = (await window.electronAPI.invoke("app:openPath", target)) as { success?: boolean; error?: string };
    if (result && result.success === false && result.error) setActionError(result.error);
  };

  const copyPath = async (target: string) => {
    await navigator.clipboard.writeText(target);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const installSkill = async (skill: IndexedSkill, force = false) => {
    if (!agent) return;
    setInstallingId(skill.id);
    setActionError(null);
    try {
      const folderName = toSkillSlug(skill.name) || skill.skillId;
      const files = generateExportFiles({
        name: skill.name,
        description: skill.description,
        template: skill.template,
        examples: skill.examples,
        tags: skill.tags,
        category: skill.category,
      });
      const result = await agentSkillAPI.installToAgent({
        agentId: agent.id,
        folderName,
        files,
        skillId: skill.skillId,
        force,
      });
      if (result.conflicted) {
        setConfirmSkill(skill);
        return;
      }
      setConfirmSkill(null);
      setInstallMessage(result.skillDir);
      onInstalled();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : copy.installing);
    } finally {
      setInstallingId(null);
    }
  };

  const openConfig = async (fp: string) => {
    if (!fp) return;
    setActionError(null);
    setCfgLoading(true);
    setCfgEditing(false);
    try {
      const data = await agentFileAPI.readConfigFile(fp);
      setCfgData(data);
      setCfgDraft(data.content);
      setCfgOpen(fp);
      setCfgMsg(null);
      setCfgBackup(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : copy.readFailed);
    } finally {
      setCfgLoading(false);
    }
  };

  const enterEdit = () => {
    if (!cfgData) return;
    setCfgDraft(cfgData.content);
    setCfgEditing(true);
    setCfgMsg(null);
  };

  const cancelEdit = () => {
    setCfgEditing(false);
    if (cfgData) setCfgDraft(cfgData.content);
    setCfgMsg(null);
  };

  const saveConfig = async () => {
    if (!cfgOpen) return;
    setCfgMsg(copy.savingConfig);
    try {
      const result = await agentFileAPI.backupWriteConfig(cfgOpen, cfgDraft);
      setCfgBackup(result.backupPath);
      setCfgData((prev) => (prev ? { ...prev, content: cfgDraft } : prev));
      setCfgEditing(false);
      setCfgMsg(copy.configSaved);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : copy.saveConfig);
    }
  };

  const revertConfig = async () => {
    if (!cfgBackup || !cfgOpen) return;
    setCfgMsg(copy.savingConfig);
    try {
      await agentFileAPI.revertConfig(cfgBackup, cfgOpen);
      const data = await agentFileAPI.readConfigFile(cfgOpen);
      setCfgData(data);
      setCfgDraft(data.content);
      setCfgEditing(false);
      setCfgMsg(copy.revert);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : copy.revert);
    }
  };

  if (!agent) {
    return <div className="agent-detail-empty">{copy.emptySelect}</div>;
  }

  return (
    <div className="agent-detail">
      <header className="agent-detail-head">
        <div className="agent-detail-title">
          <h2>{agent.name}</h2>
          <p>
            {agentStatus(agent, locale === "zh", copy)}
            {agent.installed ? " · " : ""}{agent.installed ? copy.skillCount(owned.length) : ""}
          </p>
        </div>
        <div className="agent-detail-actions">
          {agent.custom && <button type="button" onClick={onEdit}><PencilLine size={14}/>{locale === "zh" ? "编辑 Agent" : "Edit agent"}</button>}
          <button type="button" onClick={() => void copyPath(agent.parentPath)}>
            <Copy size={14} />
            {copied ? copy.copied : copy.copyPath}
          </button>
          <button type="button" onClick={() => void openPath(agent.parentPath)} disabled={!agent.installed}>
            <FolderOpen size={14} />
            {copy.openFolder}
          </button>
        </div>
      </header>
      <div className="agent-tabs" role="tablist" aria-label={agent.name} onKeyDown={(event) => {
        const tabs = Array.from(event.currentTarget.querySelectorAll("button"));
        const index = tabs.indexOf(event.target as HTMLButtonElement);
        const next = {ArrowRight:index+1,ArrowLeft:index-1,Home:0,End:tabs.length-1}[event.key];
        if (typeof next !== "number") return;
        event.preventDefault();
        const button=tabs[(next+tabs.length)%tabs.length];
        button.focus();
        button.click();
      }}>
        {(["overview", "check","skills", "rules", "config", "gateway", "cli"] as const).filter(i=>agent.custom ? !["gateway","cli","check"].includes(i) : i!=="check"||["claude","codex"].includes(agent.id)).map((item) => { const Icon=tabIcons[item]; return (
          <button
            key={item}
            type="button"
            role="tab"
            id={`agent-tab-${item}`}
            aria-controls="agent-panel"
            tabIndex={tab===item?0:-1}
            aria-selected={tab === item}
            className={tab === item ? "active" : ""}
            onClick={() => onTab(item)}
          >
            <Icon size={15} aria-hidden />
            {item==="cli"?"CLI":item==="check"?(locale==="zh"?"能力检查":"Capabilities"):item === "overview" ? copy.overview
              : item === "skills" ? copy.skills
              : item === "rules" ? copy.rules
              : item === "config" ? copy.config
              : copy.gateway}
          </button>
        )})}
      </div>
      <div key={agent.id+tab} className="agent-detail-body" role="tabpanel" id="agent-panel" aria-labelledby={`agent-tab-${tab}`}>
        {actionError && <p className="agent-error">{actionError}</p>}

        {tab==="cli" && <CliPanel key={agent.id} agent={agent.id} name={agent.name} zh={locale==="zh"}/>}
        {tab==="check"&&<CapabilityPanel key={agent.id} agent={agent.id} skills={skills}/>}
        {tab === "overview" && (
          <div className="agent-panel agent-overview">
            <div className={`ov-status ${agent.installed ? "is-ok" : "is-off"}`}>
              <span className="ov-status-dot" aria-hidden />
              <div className="ov-status-text">
                <strong>{agentStatus(agent, locale === "zh", copy)}</strong>
                <small>{agent.custom ? (agent.installed
                  ? (locale === "zh" ? "已关联本地配置目录。实际使用情况以技能调用记录为准。" : "Linked to a local configuration folder. Skill usage depends on reported calls.")
                  : (locale === "zh" ? "请在「编辑 Agent」中重新选择配置目录。" : "Choose a new directory in Edit agent."))
                  : agent.installed ? copy.installedHint : copy.notInstalledHint}</small>
              </div>
            </div>

            <div className="ov-metrics">
              <button type="button" className="ov-metric" onClick={() => onTab("skills")}>
                <span className="ov-metric-icon"><Grid3x3 size={15} /></span>
                <span className="ov-metric-value">{owned.length}</span>
                <span className="ov-metric-label">{copy.skills}</span>
              </button>
              <button type="button" className="ov-metric" onClick={() => onTab("rules")}>
                <span className="ov-metric-icon"><ShieldCheck size={15} /></span>
                <span className="ov-metric-value">{rulesFiles.length}</span>
                <span className="ov-metric-label">{copy.rules}</span>
              </button>
              {agent.custom ? <button type="button" className="ov-metric" onClick={() => onTab("config")}>
                <span className="ov-metric-icon"><FileCog size={15} /></span>
                <span className="ov-metric-value">{configFiles.length}</span>
                <span className="ov-metric-label">{copy.config}</span>
              </button> : <button type="button" className="ov-metric" onClick={() => onTab("gateway")}>
                <span className="ov-metric-icon"><Plug size={15} /></span>
                <span className="ov-metric-value is-text">{gwSummary?.enabled ? copy.gwConnected : copy.gatewayNotReady}</span>
                <span className="ov-metric-label">{copy.gateway}</span>
              </button>}
            </div>

            <div className="ov-paths">
              <div className="ov-path-row">
                <div className="ov-path-main">
                  <small>{copy.pathLabel}</small>
                  <code title={agent.parentPath}>{agent.parentPath}</code>
                </div>
                <button type="button" className="ov-path-action" onClick={() => void copyPath(agent.parentPath)}>
                  <Copy size={13} />
                  {copied ? copy.copied : copy.copyPath}
                </button>
              </div>
              <div className="ov-path-row">
                <div className="ov-path-main">
                  <small>{copy.skillsDir}</small>
                  <span className={`ov-pill ${agent.skillsDirExists ? "is-ok" : "is-off"}`}>
                    {agent.skillsDirExists ? copy.present : copy.missing}
                  </span>
                </div>
                <button type="button" className="ov-path-action" onClick={() => void openPath(agent.skillsPath)} disabled={!agent.skillsDirExists}>
                  <FolderOpen size={13} />
                  {copy.openFolder}
                </button>
              </div>
            </div>

            <div className="agent-quick">
              <button type="button" className="agent-primary" onClick={() => {setPickerOpen(true);setSkillQuery("");onTab("skills")}}>
                {copy.installSkill}
              </button>
              <button type="button" className="agent-ghost" onClick={() => onTab("config")}>
                {copy.config}
              </button>
            </div>
          </div>
        )}

        {tab === "skills" && (
          <div className="agent-panel agent-overview">
            <div className="sec-head">
              <h4>{copy.skills}</h4>
              <span className="ov-pill is-ok">{owned.length}</span>
              <span className="sec-hint">{copy.distributeHint}</span>
              <button type="button" className="agent-primary sec-action" onClick={() => {setPickerOpen(!pickerOpen); setConfirmSkill(null);setSkillQuery("")}}>
                {pickerOpen ? copy.cancelEdit : copy.installSkill}
              </button>
            </div>

            <input type="search" className="skill-search" aria-label={locale==="zh"?"搜索技能":"Search skills"} value={skillQuery} onChange={e=>setSkillQuery(e.target.value)}
              placeholder={locale==="zh"?(pickerOpen?"搜索技能库":"搜索已索引技能或路径"):(pickerOpen?"Search library":"Search indexed skills or paths")} />
            {skillQuery && !(pickerOpen?librarySkills:owned).some(matchesSkill) && <p className="agent-muted">{locale==="zh"?"未找到匹配的技能":"No matching skills"}</p>}
            {!pickerOpen && (owned.length === 0 ? (
              <div className="empty-block">
                <Grid3x3 size={22} />
                <p>{copy.noSkills}</p>
                <button type="button" className="agent-primary" onClick={() => setPickerOpen(true)}>
                  {copy.installSkill}
                </button>
              </div>
            ) : (
              <ul className="agent-files">
                {owned.filter(matchesSkill).map((skill) => (
                  <li key={skill.id}>
                    <button type="button" className="agent-file-row" onClick={() => onOpenSkill(skill.id)}>
                      <span className="file-glyph"><Grid3x3 size={14} /></span>
                      <span className="agent-file-main">
                        <strong>{skill.name}{skill.sourcePath && !normalizePath(skill.sourcePath).startsWith(normalizePath(agent.skillsPath) + "/") && (locale === "zh" ? " · 插件缓存" : " · Plugin cache")}</strong>
                        <small title={skill.sourcePath ?? undefined}>{skill.sourcePath}</small>
                      </span>
                      <span className="agent-file-action">{copy.openSkill}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ))}
            {pickerOpen && (
              <div className="agent-picker">
                <div className="picker-head">
                  <strong>{copy.installPick}</strong>
                  <button type="button" className="ov-path-action" aria-label={copy.cancelEdit} onClick={() => {setPickerOpen(false);setConfirmSkill(null);setSkillQuery("")}}>✕</button>
                </div>
                {librarySkills.length === 0 ? (
                  <p className="agent-muted">{copy.noLibrarySkills}</p>
                ) : (
                  <div className="picker-grid">
                    {librarySkills.filter(matchesSkill).map((skill) => (
                      <button key={skill.id} type="button" disabled={installingId === skill.id} onClick={() => void installSkill(skill)}>
                        {installingId === skill.id ? copy.installing : skill.name}
                      </button>
                    ))}
                  </div>
                )}
                {installMessage && <p className="picker-ok"><ShieldCheck size={12} />{copy.installedTo} {installMessage}</p>}
              </div>
            )}

            {confirmSkill && (
              <div className="agent-confirm">
                <strong>{copy.conflictTitle}</strong>
                <p>{copy.conflictBody(toSkillSlug(confirmSkill.name) || confirmSkill.skillId)}</p>
                <div className="agent-quick">
                  <button type="button" className="agent-danger" onClick={() => void installSkill(confirmSkill, true)}>
                    {copy.overwrite}
                  </button>
                  <button type="button" className="agent-ghost" onClick={() => setConfirmSkill(null)}>
                    {copy.keepExternal}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "rules" && (
          <div className="agent-rules">
            <div className="cfg-list">
              <div className="cfg-list-head">
                <h4>{copy.rules}</h4>
                <span className="cfg-count">{ruleFiles.length}</span>
              </div>
              {ruleFiles.length === 0 ? (
                <p className="agent-muted">{copy.noRules}</p>
              ) : (
                ruleFiles.map((file) => (
                  <button
                    key={file.absolutePath}
                    type="button"
                    className={`cfg-item${ruleOpen === file.absolutePath ? " active" : ""}`}
                    onClick={() => void openRule(file.absolutePath)}
                  >
                    <span className={`cfg-dot ${file.exists ? "is-ok" : "is-off"}`} aria-hidden />
                    <span className="cfg-item-main">
                      <strong>{file.label}</strong>
                      <small>{file.exists ? `${file.size} B` : copy.missing}</small>
                    </span>
                  </button>
                ))
              )}
            </div>
            <div className="cfg-view">
              {!ruleOpen ? (
                <div className="empty-block">
                  <ShieldCheck size={22} />
                  <p>{copy.rulesHint}</p>
                </div>
              ) : ruleLoading ? (
                <p className="agent-muted">…</p>
              ) : (
                <>
                  <div className="cfg-toolbar">
                    <span className="cfg-mounted">
                      {ruleDirty ? (
                        <span className="agent-danger">{copy.rulesDraft}</span>
                      ) : (
                        <span className="agent-ok"><ShieldCheck size={12} />{copy.masked}</span>
                      )}
                    </span>
                    <span className="cfg-msg">{ruleMsg || (ruleBackup ? copy.ruleSaved : "")}</span>
                    <div className="agent-quick">
                      <button type="button" className="agent-ghost" disabled={rulePolishing} onClick={() => void polishRule()}>
                        {rulePolishing ? "…" : copy.aiPolish}
                      </button>
                      <button type="button" className="agent-primary" disabled={ruleSaving || !ruleDirty} onClick={() => void saveRule()}>
                        {ruleSaving ? "…" : copy.writeFile}
                      </button>
                    </div>
                  </div>
                  <textarea
                    className="cfg-editor"
                    value={ruleDraft}
                    rows={18}
                    spellCheck={false}
                    onChange={(e) => { setRuleDraft(e.target.value); setRuleDirty(true); }}
                  />
                  <div className="cfg-toolbar">
                    <span className="cfg-mounted">{copy.historyVersions} ({ruleBackups.length})</span>
                    {ruleBackups.slice(0, 5).map((b) => (
                      <button
                        key={b.backupPath}
                        type="button"
                        className="agent-ghost"
                        onClick={() => void restoreRule(b.backupPath)}
                        title={b.fileName}
                      >
                        {new Date(b.createdAt).toLocaleString()}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {tab === "config" && (
          <div className="agent-config">
            <div className="cfg-list">
              <div className="cfg-list-head">
                <h4>{copy.config}</h4>
                <span className="cfg-count">{configFiles.length}</span>
              </div>
              {configFiles.length === 0 ? (
                <p className="agent-muted">{copy.noConfig}</p>
              ) : (
                configFiles.map((file) => (
                  <button
                    key={file.relativePath}
                    type="button"
                    className={`cfg-item${cfgOpen === file.absolutePath ? " active" : ""}`}
                    disabled={!file.exists}
                    onClick={() => void openConfig(file.absolutePath)}
                  >
                    <span className={`cfg-dot ${file.exists ? "is-ok" : "is-off"}`} aria-hidden />
                    <span className="cfg-item-main"><strong>{file.label}</strong><small>{file.exists ? file.relativePath : copy.missing}</small></span>
                  </button>
                ))
              )}
            </div>
            <div className="cfg-view">
              {!cfgOpen ? (
                <div className="empty-block">
                  <PencilLine size={22} />
                  <p>{copy.configHint}</p>
                </div>
              ) : cfgLoading ? (
                <p className="agent-muted">…</p>
              ) : cfgData ? (
                <>
                  <div className="cfg-toolbar">
                    <span className="cfg-mounted">
                      {cfgEditing ? (
                        <span className="agent-ok"><span className="dot" />{copy.editScope}</span>
                      ) : (
                        <span className="agent-ok"><ShieldCheck size={12} />{copy.masked}</span>
                      )}
                    </span>
                    <span className="cfg-msg">{cfgMsg || (cfgBackup ? copy.backedUp : "")}</span>
                    <div className="agent-quick">
                      {cfgEditing ? (
                        <>
                          <button type="button" className="agent-primary" onClick={() => void saveConfig()}>{copy.saveConfig}</button>
                          <button type="button" className="agent-ghost" onClick={cancelEdit}>{copy.cancelEdit}</button>
                        </>
                      ) : (
                        <>
                          <button type="button" className="agent-ghost" onClick={enterEdit}><PencilLine size={12} />{copy.edit}</button>
                          {cfgBackup && <button type="button" className="agent-ghost" onClick={() => void revertConfig()}>{copy.revert}</button>}
                        </>
                      )}
                    </div>
                  </div>
                  {cfgEditing ? (
                    <textarea
                      className="cfg-editor"
                      value={cfgDraft}
                      spellCheck={false}
                      onChange={(e) => setCfgDraft(e.target.value)}
                    />
                  ) : (
                    <pre className="cfg-code">{desensitize(cfgData.content)}</pre>
                  )}
                  <p className="cfg-meta"><code>{cfgData.absolutePath}</code><span>{cfgData.size} B</span><span>{copy.readFailed ? "" : cfgData.modifiedAt.slice(0, 19).replace("T", " ")}</span></p>
                </>
              ) : null}
            </div>
          </div>
        )}

        {tab === "gateway" && (
          <div className="agent-panel gw-panel">
            {gwLoading && !gwSummary ? (
              <p className="agent-muted">{copy.computing}…</p>
            ) : !gwSummary ? (
              <p className="agent-muted">{copy.gatewayNotReady}</p>
            ) : (
              <>
                {/* 顶部指标卡 */}
                <div className="sec-head">
                  <h4>{copy.gateway}</h4>
                  <span className={`ov-pill ${gwSummary.enabled ? "is-ok" : "is-off"}`}>
                    {gwSummary.enabled ? copy.gwConnected : copy.gatewayNotReady}
                  </span>
                  <span className="sec-hint">{!gwSummary.enabled ? copy.gwDisabledHint : copy.gwCmdHint}</span>
                </div>
                <div className="gw-stats">
                  <div className="gw-stat">
                    <span className="ov-glyph" aria-hidden><Coins size={18} /></span>
                    <div className="gw-stat-text">
                      <strong>
                        {gwSummary.window.monthCost === null
                          ? "—"
                          : formatUsd(gwSummary.window.monthCost)}
                      </strong>
                      <span>{copy.gwMonthCost}</span>
                    </div>
                  </div>
                  <div className="gw-stat">
                    <span className="ov-glyph" aria-hidden><Activity size={18} /></span>
                    <div className="gw-stat-text">
                      <strong>{gwSummary.window.callCount}</strong>
                      <span>{copy.gwCalls}</span>
                    </div>
                  </div>
                  <div className="gw-stat">
                    <span className="ov-glyph" aria-hidden><ShieldCheck size={18} /></span>
                    <div className="gw-stat-text">
                      <strong>{gwSummary.connectedCount} / {gwSummary.agentCount}</strong>
                      <span>{copy.gwByAgent}</span>
                    </div>
                  </div>
                </div>

                {/* 接入矩阵 */}
                {gwMatrix.length > 0 && (
                  <div className="gw-block">
                    <h4>{copy.gwMatrix}</h4>
                    <table className="gw-table">
                      <thead>
                        <tr><th>Agent</th><th>{copy.gwCmd}</th><th></th></tr>
                      </thead>
                      <tbody>
                        {gwMatrix.map((a) => (
                          <tr key={a.agentId}>
                            <td><strong>{a.name}</strong></td>
                            <td className="gw-method">{a.installed ? a.method : "—"}</td>
                            <td className="gw-level">
                              <span className={`gw-badge ${a.level}`}>
                                {gwLevelLabel(copy, a.level)}
                              </span>
                              {a.level === "connectable" && (
                                <button
                                  className="cfg-btn"
                                  onClick={() => onShowConnect({ agentId: a.agentId, name: a.name })}
                                >
                                  {copy.gwConnect}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* 接入面板：配置片段 + 一键写入 + 回退 */}
                {gwConnectPanel && (
                  <div className="gw-block">
                    <h4>
                      {copy.gwConnectTitle} · {gwConnectPanel.name}
                    </h4>
                    <div className="gw-connect-tools">
                      <button className="cfg-btn" disabled={gwConnectPanel.loading || !gwConnectPanel.snippet} onClick={onCopySnippet}>
                        {gwConnectPanel.copied ? copy.gwCopied : copy.gwCopy}
                      </button>
                      {gwConnectPanel.agentId === "claude" && (
                        <button className="cfg-btn cfg-btn-primary" disabled={gwConnectPanel.loading} onClick={onConnectClaude}>
                          {copy.gwOneClick}
                        </button>
                      )}
                      <button className="cfg-btn" onClick={() => setGwConnectPanel(null)}>✕</button>
                    </div>
                    {gwConnectPanel.loading ? (
                      <div className="gw-connect-loading">…</div>
                    ) : gwConnectPanel.snippet ? (
                      <pre className="gw-connect-pre">{gwConnectPanel.snippet}</pre>
                    ) : (
                      <div className="cfg-msg">{copy.gwNoSnippet}</div>
                    )}
                    {gwConnectPanel.msg && <div className="cfg-msg">{gwConnectPanel.msg}</div>}
                  </div>
                )}

                {/* 最近请求统计：按月模型分组 */}
                {gwSummary.window.callCount > 0 && (
                  <div className="gw-block">
                    <h4>{copy.gwByModel}</h4>
                    <table className="gw-table">
                      <thead>
                        <tr><th>Model</th><th>{copy.gwCalls}</th><th>{copy.gwMonthCost}</th></tr>
                      </thead>
                      <tbody>
                        {gwSummary.byModel.slice(0, 8).map((m) => (
                          <tr key={m.model}>
                            <td>{m.model}</td>
                            <td>{m.callCount}</td>
                            <td>{m.costUsd === null ? "—" : formatUsd(m.costUsd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* 近 30 天趋势（迷你柱状） */}
                {gwSummary.daily.some((d) => d.callCount > 0) && (
                  <div className="gw-block">
                    <h4>{copy.gwTrend}</h4>
                    <div className="gw-bars">
                      {gwSummary.daily.map((d) => {
                        const max = Math.max(1, ...gwSummary.daily.map((x) => x.callCount));
                        return (
                          <div key={d.day} className="gw-bar-col" title={`${d.day} · ${d.callCount}`}>
                            <div
                              className="gw-bar"
                              style={{ height: `${Math.max(4, (d.callCount / max) * 40)}px` }}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {!gwSummary.enabled && (
                  <p className="agent-muted">{copy.gwDisabledHint}</p>
                )}
                {gwSummary.enabled && gwSummary.window.callCount === 0 && (
                  <p className="agent-muted">{copy.gwNotConnected}</p>
                )}
              </>
            )}
          </div>
        )}
      </div>
      <style jsx>{`
        .agent-detail, .agent-detail-empty {
          height: 100%;
          min-height: 0;
          display: flex;
          flex-direction: column;
        }
        .agent-detail-empty {
          align-items: center;
          justify-content: center;
          color: var(--text-tertiary);
        }
        .agent-detail {container-type:inline-size}
        .agent-detail-head, .agent-detail-actions, .agent-tabs {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .agent-detail-head {
          justify-content: space-between;
          padding: 18px 20px 8px;
        }
        .agent-detail-title { min-width: 0; }
        .agent-detail-title h2 { margin: 0; font-size: 20px; }
        .agent-detail-head p, .agent-muted, .agent-panel small, .agent-sub {
          color: var(--text-tertiary);
          font-size: 12px;
        }
        .agent-detail-actions button, .agent-tabs button, .agent-detail-body button {
          border: 1px solid var(--border-color);
          background: transparent;
          color: var(--text-primary);
          border-radius: 8px;
          height: 30px;
          padding: 0 10px;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          cursor: pointer;
          font-size: 12px;
        }
        .agent-detail-actions button:disabled, .agent-detail-body button:disabled { opacity: 0.5; cursor: default; }
        .agent-tabs {
          margin: 6px 20px 0;
          padding: 4px;
          flex: none;
          gap: 3px;
          background: var(--bg-item-hover);
          border: 1px solid var(--border-color);
          border-radius: 12px;
          overflow-x: auto;
          scrollbar-width: thin;
        }
        .agent-tabs button {
          border: none;
          height: 34px;
          flex: 1 0 auto;
          justify-content: center;
          font-weight: 500;
          font-size: 13px;
          color: var(--pm-muted);
        }
        .agent-tabs button.active {
          background: var(--bg-elevated);
          box-shadow: 0 1px 4px #10182818;
          color: var(--pm-accent);
          font-weight: 650;
        }
        .agent-detail-body { container-type:inline-size; flex: 1; min-height: 0; overflow: auto; }
        .agent-panel { padding: 20px 20px 28px; }
        .agent-overview { display: flex; flex-direction: column; gap: 14px; padding-top: 16px; }
        .ov-status { display: flex; align-items: flex-start; gap: 10px; padding: 12px 14px; border: 1px solid var(--border-color); border-radius: var(--radius-md); background: var(--bg-item, rgba(255,255,255,0.02)); }
        .ov-status.is-ok { border-color: rgba(16,185,129,0.28); background: rgba(16,185,129,0.07); }
        .ov-status.is-off { border-color: rgba(244,63,94,0.26); background: rgba(244,63,94,0.06); }
        .ov-status-dot { width: 7px; height: 7px; border-radius: 50%; margin-top: 5px; flex-shrink: 0; background: var(--text-tertiary); }
        .ov-status.is-ok .ov-status-dot { background: var(--success-color); box-shadow: 0 0 0 3px rgba(16,185,129,0.18); }
        .ov-status.is-off .ov-status-dot { background: var(--danger-color); box-shadow: 0 0 0 3px rgba(244,63,94,0.16); }
        .ov-status-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
        .ov-status-text strong { font-size: 13px; font-weight: 600; color: var(--text-primary); }
        .ov-status-text small { font-size: 11.5px; line-height: 1.5; color: var(--text-secondary); }
        .ov-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
        .agent-detail-body .ov-metric { height:auto; display: flex; flex-direction: column; align-items: flex-start; gap: 4px; padding: 12px 14px; border: 1px solid var(--border-color); border-radius: var(--radius-md); background: var(--bg-card); text-align: left; cursor: pointer; transition: border-color .15s ease, background .15s ease; }
        .ov-metric:hover:not(:disabled) { border-color: rgba(99,102,241,0.4); background: rgba(99,102,241,0.06); }
        .ov-metric:disabled { cursor: default; opacity: 1; }
        .ov-metric-icon { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 7px; background: rgba(99,102,241,0.12); color: var(--accent-color); }
        .ov-metric.is-off .ov-metric-icon { background: rgba(255,255,255,0.05); color: var(--text-tertiary); }
        .ov-metric-value { font-size: 20px; font-weight: 650; line-height: 1.15; color: var(--text-primary); font-variant-numeric: tabular-nums; }
        .ov-metric-value.is-text { font-size: 12.5px; font-weight: 500; color: var(--text-tertiary); padding: 4px 0; }
        .ov-metric-label { font-size: 11px; color: var(--text-tertiary); }
        .ov-paths { display: flex; flex-direction: column; border: 1px solid var(--border-color); border-radius: var(--radius-md); overflow: hidden; }
        .ov-path-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; background: var(--bg-item, rgba(255,255,255,0.02)); }
        .ov-path-row + .ov-path-row { border-top: 1px solid var(--border-color); }
        .ov-path-main { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1; }
        .ov-path-main small { font-size: 11px; color: var(--text-tertiary); flex-shrink: 0; width: 62px; }
        .ov-path-main code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ov-path-action { display: inline-flex; align-items: center; gap: 5px; flex-shrink: 0; padding: 4px 8px; border: 1px solid var(--border-color); border-radius: 6px; background: transparent; color: var(--text-secondary); font-size: 11px; cursor: pointer; }
        .ov-path-action:hover:not(:disabled) { color: var(--text-primary); border-color: rgba(255,255,255,0.16); }
        .ov-path-action:disabled { opacity: 0.4; cursor: default; }
        .ov-pill { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: var(--radius-full); font-size: 11px; }
        .ov-pill.is-ok { background: var(--success-muted); color: var(--success-color); }
        .ov-pill.is-off { background: var(--danger-muted); color: var(--danger-color); }
        .sec-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .sec-head h4 { margin: 0; font-size: 12px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--text-secondary); }
        .sec-hint { font-size: 11.5px; color: var(--text-tertiary); }
        .sec-action { margin-left: auto; }
        .empty-block { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 40px 20px; border: 1px dashed var(--border-color); border-radius: var(--radius-md); color: var(--text-tertiary); text-align: center; }
        .empty-block p { margin: 0; font-size: 12px; max-width: 340px; line-height: 1.6; }
        .file-glyph { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 7px; background: rgba(99,102,241,0.12); color: var(--accent-color); flex-shrink: 0; }
        .agent-file-row:hover { background: var(--bg-item-hover) !important; border-color: var(--border-light) !important; }
        .agent-file-action { opacity: .55; transition: opacity .15s ease; }
        .agent-file-row:hover .agent-file-action { opacity: 1; }
        .picker-head { display: flex; align-items: center; justify-content: space-between; }
        .picker-head strong { font-size: 12px; color: var(--text-secondary); }
        .picker-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; max-height: 220px; overflow: auto; padding: 2px; }
        .picker-grid button { text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .picker-grid button:hover:not(:disabled) { border-color: rgba(99,102,241,0.4); color: var(--text-primary); }
        .picker-ok { display: inline-flex; align-items: center; gap: 5px; margin: 0; font-size: 11.5px; color: var(--success-color); }
        .cfg-list-head { display: flex; align-items: center; gap: 6px; padding: 0 2px 6px; }
        .cfg-list-head h4 { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--text-tertiary); }
        .cfg-count { font-size: 10px; padding: 0 6px; border-radius: var(--radius-full); background: var(--bg-item-hover); color: var(--text-tertiary); }
        .cfg-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; margin-top: 5px; }
        .cfg-dot.is-ok { background: var(--success-color); }
        .cfg-dot.is-off { background: var(--danger-color); }
        .ov-glyph { display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; border-radius: 9px; background: rgba(99,102,241,0.12); color: var(--accent-color); flex-shrink: 0; }
        .gw-stat-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
        .agent-quick { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
        .agent-primary { background: var(--accent-color) !important; color: #fff !important; border-color: transparent !important; }
        .agent-ghost { background: transparent !important; }
        .agent-danger { background: var(--danger, #e11d48) !important; color: #fff !important; border-color: transparent !important; }
        .agent-error { color: var(--danger, #e11d48); }
        .agent-ok { color: var(--text-tertiary); display: inline-flex; align-items: center; gap: 4px; }
        .badge-gray { color: var(--text-tertiary); }
        .dist-bar { display: flex; align-items: center; gap: 10px; margin: 4px 0 10px; padding: 8px 10px; border: 1px solid var(--border-color); border-radius: 8px; }
        .dist-note { font-weight: 700; font-size: 13px; }
        .dist-hint { color: var(--text-tertiary); font-size: 11px; }
        .agent-picker { display: flex; flex-direction: column; gap: 8px; margin-top: 4px; padding: 12px 14px; border: 1px solid var(--border-color); border-radius: var(--radius-md); background: var(--bg-card); }
        .agent-files { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
        .agent-file-main strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .agent-file-row {
          width: 100%; justify-content: space-between; text-align: left; padding: 10px; height: auto !important;
          display: flex; align-items: center; gap: 10px;
        }
        .agent-file-main { min-width: 0; flex: 1; display: flex; flex-direction: column; align-items: stretch; text-align: left; }
        .agent-file-main strong { font-size: 13px; font-weight: 600; max-width: 100%; }
        .agent-file-main small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
        .agent-file-action { color: var(--accent-color); font-size: 12px; flex-shrink: 0; }
        .agent-confirm { margin-top: 12px; padding: 12px; border: 1px solid var(--danger, #e11d48); border-radius: 8px; }
        .agent-confirm strong { font-size: 13px; }
        .agent-confirm p { margin: 6px 0 0; font-size: 12px; color: var(--text-tertiary); }
        .agent-sub { margin: 12px 0 6px; font-weight: 600; color: var(--text-secondary, inherit); }
        .agent-config, .agent-rules { box-sizing:border-box; padding:16px 20px 20px; gap:12px; }
        .agent-config { flex: 1; min-height: 0; display: flex; height: 100%; }
        .agent-rules { flex: 1; min-height: 0; display: flex; height: 100%; }
        .cfg-list { width: clamp(155px,26%,240px); flex-shrink: 0; border-right: 1px solid var(--border-color); padding: 12px; overflow: auto; display: flex; flex-direction: column; gap: 6px; }
        .cfg-item { width: 100%; justify-content: flex-start; align-items: flex-start; gap: 8px; text-align: left; height: auto !important; padding: 8px 10px; }
        .cfg-item:hover:not(:disabled):not(.active) { background: var(--bg-item-hover) !important; }
        .cfg-item.active { background: rgba(99,102,241,0.1) !important; border-color: rgba(99,102,241,0.35) !important; }
        .cfg-item-main { min-width: 0; display: flex; flex-direction: column; }
        .cfg-item-main strong { font-size: 13px; }
        .cfg-item-main small { color: var(--text-tertiary); font-size: 11px; }
        .cfg-view { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 12px 16px; }
        .cfg-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .cfg-mounted, .cfg-msg { font-size: 12px; color: var(--text-tertiary); display: inline-flex; align-items: center; gap: 4px; }
        .cfg-msg { margin-left: auto; }
        .cfg-toolbar .agent-quick { margin: 0 0 0 auto; }
        .cfg-editor, .cfg-code {
          flex: 1; min-height: 220px; margin-top: 10px; width: 100%;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 12px; line-height: 1.55; border-radius: 8px; padding: 12px;
          box-sizing: border-box; overflow: auto;
        }
        .cfg-editor { background: var(--bg-item); color: var(--text-primary); border: 1px solid var(--border-color); resize: none; }
        .cfg-code { background: var(--bg-item); color: var(--text-primary); margin-bottom: 8px; white-space: pre-wrap; word-break: break-word; }
        .cfg-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 8px 0 0; color: var(--text-tertiary); font-size: 11px; }
        .cfg-meta code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .cfg-meta span + span::before { content: "·"; margin-right: 8px; }
        .dot { width: 6px; height: 6px; border-radius: 50%; background: #4ade80; display: inline-block; }
        .agent-detail-title h2 { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .gw-panel { padding: 18px 20px; }
        .agent-detail-head {flex-wrap:wrap}
        .agent-detail-actions {flex-wrap:wrap}
        .agent-detail-body .ov-path-row {flex-wrap:wrap}
        .agent-detail-body .ov-path-main {min-width:0;max-width:100%}
        .agent-detail-body .empty-block {color:var(--pm-muted);border:0;flex:1}
        .agent-detail-body .ov-metric-label, .agent-detail-body .ov-metric-value.is-text, .agent-detail-body .gw-stat-text span, .agent-detail-body .cfg-list-head h4 {color:var(--pm-muted)}
        @container (max-width:640px){
          .agent-tabs {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin-inline:12px}
          .agent-tabs button {padding:0 3px;gap:4px;font-size:12px}
          .agent-detail-head {padding:14px 14px 6px}
        }
        .agent-tabs button:hover:not(.active), .agent-detail-actions button:hover, .agent-file-row:hover {background:var(--bg-item-active)}
        .agent-detail-body .cfg-list, .agent-detail-body .cfg-view, .gw-block {background:var(--bg-card); border:1px solid var(--border-color);border-radius:12px; padding:12px; overflow:auto}
        .agent-detail-body .cfg-item {padding:10px; border-color:transparent; overflow-wrap:anywhere; flex-shrink:0}
        .agent-detail-body .cfg-item.active {color:var(--pm-accent)}
        .agent-detail-body .agent-file-row {background:var(--bg-card);padding:12px; border-radius:10px}
        .agent-detail-body .agent-file-row:hover {border-color:var(--pm-accent)}
        .agent-file-row .agent-file-main strong {color:var(--text-primary)}
        .agent-detail-body .sec-head h4 {color:var(--text-primary);font-size:14px;letter-spacing:0;text-transform:none}
        .agent-detail-body .sec-hint, .agent-detail-head p, .agent-file-main small, .agent-detail-body .agent-muted {color:var(--pm-muted)}
        .agent-detail-body .picker-grid button {overflow-wrap:anywhere;min-height:34px;height:auto;padding:8px; text-align:left}
        @container (max-width:580px){
          .agent-config,.agent-rules {flex-direction:column}
          .agent-detail-body .cfg-list {width:100%;max-height:160px;box-sizing:border-box}
          .agent-detail-body .ov-metrics {grid-template-columns:repeat(3,minmax(0,1fr))}
          .agent-detail-body .ov-metric {padding:10px 6px;align-items:center}
        }
        .gw-head { margin-bottom: 10px; }
        .gw-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin: 8px 0 16px; }
        .gw-stat { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid var(--border-color); border-radius: var(--radius-md); background: var(--bg-card); }
        .gw-stat-text strong { font-size: 20px; font-weight: 650; line-height: 1.15; font-variant-numeric: tabular-nums; }
        .gw-stat-text span { font-size: 11px; color: var(--text-tertiary); }
        .gw-block { margin-top: 12px; }
        .gw-block h4 { font-size: 13px; margin: 0 0 8px; color: var(--text-secondary, inherit); }
        .gw-table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .gw-table th, .gw-table td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border-color); }
        .gw-table th { color: var(--text-tertiary); font-weight: 500; }
        .gw-method { color: var(--text-tertiary); font-size: 11px; }
        .gw-level { text-align: right; white-space: nowrap; }
        .gw-level .gw-badge { margin-right: 6px; }
        .gw-badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; }
        .gw-badge.connectable { background: var(--success-muted); color: var(--success-color); }
        .gw-badge.experimental { background: rgba(245,158,11,0.14); color: var(--warning-color); }
        .gw-badge.unsupported { background: var(--danger-muted); color: var(--danger-color); }
        .gw-connect-tools { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
        .gw-connect-tools .cfg-btn { padding: 4px 10px; font-size: 12px; }
        .cfg-btn { cursor: pointer; border: 1px solid var(--border-color, #d0d7de); background: var(--bg, #fff); color: inherit; border-radius: 6px; }
        .cfg-btn:hover:not(:disabled) { border-color: var(--accent, #0969da); color: var(--accent, #0969da); }
        .cfg-btn:disabled { opacity: .5; cursor: not-allowed; }
        .cfg-btn-primary { background: var(--accent, #0969da); border-color: var(--accent, #0969da); color: #fff; }
        .cfg-btn-primary:hover:not(:disabled) { background: #0550ae; color: #fff; }
        .gw-connect-pre { background: var(--code-bg, #0d1117); color: var(--code-fg, #e6edf3); padding: 10px 12px; border-radius: 8px; font-size: 11px; overflow-x: auto; white-space: pre-wrap; word-break: break-all; margin: 0 0 8px; }
        .gw-connect-loading { color: var(--text-tertiary); padding: 8px 0; }
        .gw-bars { display: flex; align-items: flex-end; gap: 2px; height: 44px; }
        .gw-bar-col { flex: 1; display: flex; align-items: flex-end; justify-content: center; }
        .gw-bar { width: 100%; max-width: 10px; background: var(--accent-color, #6366f1); border-radius: 2px 2px 0 0; }
      `}</style>
    </div>
  );
}
