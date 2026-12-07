"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  FileText,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Star,
} from "lucide-react";
import { useLocale } from "@/lib/i18n";
import {
  agentSkillAPI,
  promptAPI,
  gatewayUsageAPI,
  type DistributionRow,
  type GatewayUsageSummary,
  type InstallableAgentInfo,
} from "@/lib/seekdb/api";
import {
  homeAssets,
  recentAssets,
  distributionIssues,
  type HomeAsset,
} from "@/lib/homeOverview";
import { extractVariables, fillTemplate } from "@/lib/promptVariables";
import type { PromptMetadata } from "@/lib/seekdb/types";
import { generateExportFiles, toSkillSlug } from "@/lib/agentSkillTemplates";
import type { SkillInstallSource } from "../../electron/shared/skillInstall";
import VariableFillModal from "./VariableFillModal";
import SkillInstallDialog from "./SkillInstallDialog";
import AgentIcon from "./AgentIcon";
import { formatUsd } from "@/lib/usd";
import styles from "./HomeOverview.module.css";

export interface HomeOverviewProps {
  onOpenAsset: (kind: "prompt" | "skill", id: string, edit?: boolean) => void;
  onCreatePrompt: () => void;
  onImportSkill: () => void;
  onOpenAgent: (id?: string, tab?: "overview" | "gateway") => void;
  onOpenDistributions: () => void;
  onOpenLibrary: (kind: "prompt" | "skill") => void;
  onOpenUpdates: () => void;
}

export default function HomeOverview(props: HomeOverviewProps) {
  const { locale } = useLocale();
  const zh = locale === "zh";
  const text = (cn: string, en: string) => (zh ? cn : en);
  const [assets, setAssets] = useState<HomeAsset[]>([]);
  const [agents, setAgents] = useState<InstallableAgentInfo[]>([]);
  const [rows, setRows] = useState<DistributionRow[]>([]);
  const [gateway, setGateway] = useState<GatewayUsageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [failures, setFailures] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [mode, setMode] = useState<"used" | "edited" | null>(null);
  const [query, setQuery] = useState("");
  const [fillTarget, setFillTarget] = useState<PromptMetadata | null>(null);
  const [install, setInstall] = useState<{
    name: string;
    source: SkillInstallSource;
  } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [update, setUpdate] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    if (!window.electronAPI) {
      setFailures(["desktop"]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const data = await Promise.allSettled([
      promptAPI.getCurrent(),
      agentSkillAPI.getCurrent(),
      agentSkillAPI.listInstallableAgents(),
      agentSkillAPI.listAllDistributions(),
      gatewayUsageAPI.usageSummary(),
    ]);
    if (id !== request.current) return;
    const [prompts, skills, agentData, distributionData, usage] = data;
    setAssets(
      homeAssets(
        prompts.status === "fulfilled"
          ? prompts.value
          : { ids: [], metadatas: [] },
        skills.status === "fulfilled"
          ? skills.value
          : { ids: [], metadatas: [] },
      ),
    );
    setAgents(agentData.status === "fulfilled" ? agentData.value : []);
    setRows(
      distributionData.status === "fulfilled"
        ? distributionData.value.filter((row) => row.status !== "removed")
        : [],
    );
    setGateway(usage.status === "fulfilled" ? usage.value : null);
    setFailures(
      data.flatMap((result, i) =>
        result.status === "rejected"
          ? [["prompts", "skills", "agents", "distributions", "gateway"][i]]
          : [],
      ),
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    const generation = request;
    void load();
    const refresh = () => {
      void load();
    };
    window.addEventListener("promptman:distributions-changed", refresh);
    return () => {
      generation.current++;
      window.removeEventListener("promptman:distributions-changed", refresh);
    };
  }, [load]);
  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;
    const onStatus = (state: { status?: string; version?: string | null }) => {
      setUpdate(
        ["available", "downloaded", "downloading"].includes(state.status ?? "")
          ? state.version || ""
          : null,
      );
    };
    void api
      .invoke("updater:getState")
      .then(
        (result: { data?: { status?: string; version?: string | null } }) => {
          if (result.data) onStatus(result.data);
        },
      )
      .catch(() => {});
    api.on("updater:status", onStatus);
    return () => api.removeListener("updater:status", onStatus);
  }, []);

  async function copyPrompt(prompt: PromptMetadata, content: string) {
    setActionError("");
    try {
      await navigator.clipboard.writeText(content);
      setMessage(text(`已复制「${prompt.title}」`, `Copied “${prompt.title}”`));
      try {
        await promptAPI.incrementUses(prompt.id);
        await load();
      } catch {
        setMessage(
          text(
            "已复制，但使用记录保存失败。",
            "Copied, but usage could not be saved.",
          ),
        );
      }
    } catch {
      setActionError(
        text("无法复制，请重试。", "Could not copy. Please retry."),
      );
    }
  }
  function handleUseAsset(item: HomeAsset) {
    setMessage("");
    setActionError("");
    if (item.kind === "prompt") {
      if (extractVariables(item.data.content).length) setFillTarget(item.data);
      else void copyPrompt(item.data, item.data.content);
    } else {
      setInstall({
        name: item.title,
        source: {
          folderName: toSkillSlug(item.title) || item.data.skillId,
          skillId: item.data.skillId,
          version: String(item.data.version),
          files: generateExportFiles(item.data),
        },
      });
    }
  }
  async function checkInstallations() {
    setChecking(true);
    setActionError("");
    try {
      const checks = await Promise.allSettled([
        agentSkillAPI.verifyDistributions(),
        agentSkillAPI.verifyMcp(),
      ]);
      if (checks.some((check) => check.status === "rejected"))
        setActionError(
          text(
            "部分安装状态检查失败，保留上次记录。",
            "Some checks failed; previous records remain.",
          ),
        );
      else
        setMessage(
          text(
            "检查完成，安装记录已刷新。",
            "Check complete. Installation records refreshed.",
          ),
        );
      await load();
    } finally {
      setChecking(false);
    }
  }
  const recentMode =
    mode ?? (assets.some((asset) => asset.data.lastUsedAt) ? "used" : "edited");
  const recent = recentAssets(assets, recentMode, query, query ? 30 : 6);
  const favorites = assets
    .filter((asset) => asset.data.isStarred)
    .sort((a, b) => a.title.localeCompare(b.title));
  const issues = distributionIssues(rows);
  const detected = agents.filter((agent) => agent.installed);
  const assetFailed = failures.some((failure) =>
    ["prompts", "skills", "desktop"].includes(failure),
  );
  const empty = !loading && !assetFailed && !assets.length;
  const variables = fillTarget
    ? extractVariables(fillTarget.content).map((name) => ({
        name,
        ...fillTarget.variables?.find((variable) => variable.name === name),
      }))
    : [];
  const date = (value?: string) =>
    value && Number.isFinite(Date.parse(value))
      ? new Date(value).toLocaleDateString(zh ? "zh-CN" : "en-US", {
          month: "short",
          day: "numeric",
        })
      : "—";
  const labels: Record<string, string> = {
    desktop: text("本机连接", "Desktop connection"),
    prompts: text("提示词", "Prompts"),
    skills: text("技能", "Skills"),
    agents: "Agents",
    distributions: text("安装记录", "Installations"),
    gateway: text("网关用量", "Gateway usage"),
  };
  function assetRow(item: HomeAsset, starred = false) {
    const Icon = item.kind === "prompt" ? FileText : Sparkles;
    return (
      <li key={`${item.kind}:${item.id}`} className={styles.assetRow}>
        <span className={styles.assetIcon}>
          <Icon size={18} />
        </span>
        <button
          className={styles.assetName}
          onClick={() => props.onOpenAsset(item.kind, item.id)}
        >
          <strong>{item.title}</strong>
          <span>
            {item.kind === "prompt" ? text("提示词", "Prompt") : "Skill"} ·{" "}
            {item.data.category || text("未分类", "Uncategorized")}
            {!starred &&
              ` · ${recentMode === "used" ? text("使用于", "Used") : text("编辑于", "Edited")} ${date(recentMode === "used" ? item.data.lastUsedAt : item.data.updatedAt)}`}
          </span>
        </button>
        <button
          className={styles.quiet}
          onClick={() => props.onOpenAsset(item.kind, item.id, true)}
          aria-label={`${text("编辑", "Edit")} ${item.title}`}
        >
          {text("编辑", "Edit")}
        </button>
        <button
          className={styles.use}
          onClick={() => handleUseAsset(item)}
          aria-label={`${item.kind === "prompt" ? text("复制", "Copy") : text("安装", "Install")} ${item.title}`}
        >
          {item.kind === "prompt" ? (
            <Copy size={14} />
          ) : (
            <ArrowUpRight size={14} />
          )}
          {item.kind === "prompt"
            ? extractVariables(item.data.content).length
              ? text("填写并复制", "Fill & copy")
              : text("复制", "Copy")
            : text("安装", "Install")}
        </button>
      </li>
    );
  }

  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <div>
          <span className={styles.eyebrow}>PROMPTMAN / WORKSPACE</span>
          <h1>{text("我的工作台", "My workspace")}</h1>
          <p>
            {text(
              "继续手头的工作，让常用内容随手可用。",
              "Pick up where you left off. Keep useful work within reach.",
            )}
          </p>
        </div>
        <div className={styles.headerActions}>
          <button
            onClick={() => void load()}
            disabled={loading || checking}
            aria-label={text("刷新工作台", "Refresh workspace")}
          >
            <RefreshCw size={16} />
          </button>
          <button className={styles.primary} onClick={props.onCreatePrompt}>
            <Plus size={16} />
            {text("新建提示词", "New prompt")}
          </button>
        </div>
      </header>
      {update !== null && (
        <button className={styles.update} onClick={props.onOpenUpdates}>
          {text("有新版本可用", "An update is available")} {update}
          <ArrowUpRight size={14} />
        </button>
      )}
      {failures.length > 0 && (
        <p role="alert" className={styles.error}>
          {failures.includes("desktop")
            ? text(
                "请在桌面应用中查看本机内容。",
                "Open the desktop app to view your local content.",
              )
            : text(
                `暂时无法读取：${failures.map((failure) => labels[failure]).join("、")}。可点击刷新重试。`,
                `Could not load: ${failures.map((failure) => labels[failure]).join(", ")}. Refresh to retry.`,
              )}
        </p>
      )}
      {actionError && (
        <p role="alert" className={styles.error}>
          {actionError}
        </p>
      )}
      {message && (
        <p role="status" className={styles.notice}>
          <Check size={14} />
          {message}
        </p>
      )}
      {loading && !assets.length ? (
        <p role="status" className={styles.empty}>
          {text("正在读取本机工作区…", "Loading your local workspace…")}
        </p>
      ) : (
        <>
          {empty ? (
            <section className={styles.welcome}>
              <span className={styles.eyebrow}>
                {text(
                  "从第一份可复用的内容开始",
                  "MAKE YOUR FIRST REUSABLE ASSET",
                )}
              </span>
              <h2>
                {text(
                  "把好用的提示词和技能，留在手边。",
                  "Keep your best prompts and skills close.",
                )}
              </h2>
              <p>
                {text(
                  "创建一条提示词，导入已有技能，或者先看看本机的 Agent。",
                  "Create a prompt, import a skill, or explore your local Agents.",
                )}
              </p>
              <div className={styles.quickLinks}>
                <button
                  className={styles.primary}
                  onClick={props.onCreatePrompt}
                >
                  {text("创建提示词", "Create prompt")}
                </button>
                <button onClick={props.onImportSkill}>
                  {text("导入技能", "Import skill")}
                </button>
                <button onClick={() => props.onOpenAgent()}>
                  {text("查看本机 Agent", "Explore local Agents")}
                </button>
              </div>
            </section>
          ) : (
            <section className={styles.section}>
              <div className={styles.sectionHead}>
                <h2>{text("继续使用", "Continue working")}</h2>
                <div className={styles.quickLinks}>
                  <button
                    className={styles.quiet}
                    onClick={() => props.onOpenLibrary("prompt")}
                  >
                    {text("提示词库", "Prompts")}{" "}
                    {!failures.includes("prompts") &&
                      assets.filter((asset) => asset.kind === "prompt").length}
                  </button>
                  <button
                    className={styles.quiet}
                    onClick={() => props.onOpenLibrary("skill")}
                  >
                    {text("技能库", "Skills")}{" "}
                    {!failures.includes("skills") &&
                      assets.filter((asset) => asset.kind === "skill").length}
                  </button>
                </div>
              </div>
              <div className={styles.filters}>
                <div className={styles.tabs}>
                  <button
                    aria-pressed={recentMode === "used"}
                    onClick={() => setMode("used")}
                  >
                    {text("最近使用", "Recently used")}
                  </button>
                  <button
                    aria-pressed={recentMode === "edited"}
                    onClick={() => setMode("edited")}
                  >
                    {text("最近编辑", "Recently edited")}
                  </button>
                </div>
                <label className={styles.search}>
                  <Search size={15} />
                  <input
                    aria-label={text("搜索本机资产", "Search local assets")}
                    placeholder={text(
                      "搜索名称、描述或标签",
                      "Search name, description or tags",
                    )}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
              </div>
              {recent.length ? (
                <ul className={styles.assetList}>
                  {recent.map((item) => assetRow(item))}
                </ul>
              ) : (
                <p className={styles.empty}>
                  {query
                    ? text("没有匹配的内容。", "No matching assets.")
                    : assetFailed
                      ? text(
                          "内容暂不可用，请刷新重试。",
                          "Content is unavailable. Refresh to retry.",
                        )
                      : text(
                          "还没有使用记录，可以切换到最近编辑，或从资料库选择内容。",
                          "No usage recorded yet. Try recently edited or browse your library.",
                        )}
                </p>
              )}
            </section>
          )}
          <div className={styles.columns}>
            {!empty && (
              <section className={styles.section}>
                <div className={styles.sectionHead}>
                  <h2>
                    <Star size={16} />
                    {text("收藏快捷入口", "Favorites")}
                  </h2>
                  <span>{favorites.length}</span>
                </div>
                {favorites.length ? (
                  <ul className={`${styles.assetList} ${styles.favorites}`}>
                    {favorites.map((item) => assetRow(item, true))}
                  </ul>
                ) : (
                  <p className={styles.empty}>
                    {assetFailed
                      ? text(
                          "收藏内容暂不可用，请刷新重试。",
                          "Favorites are unavailable. Refresh to retry.",
                        )
                      : text(
                          "在提示词或技能上点亮星标，就能从这里直接使用。",
                          "Star a prompt or skill to use it directly from here.",
                        )}
                  </p>
                )}
              </section>
            )}
            <section className={styles.section}>
              <div className={styles.sectionHead}>
                <h2>
                  {text("需要处理", "Needs attention")}
                  {issues.length > 0 && (
                    <span className={styles.badge}>{issues.length}</span>
                  )}
                </h2>
                <button
                  className={styles.quiet}
                  disabled={checking || loading || failures.includes("desktop")}
                  onClick={() => void checkInstallations()}
                >
                  {checking
                    ? text("检查中…", "Checking…")
                    : text("检查安装状态", "Check installations")}
                </button>
              </div>
              <p className={styles.caption}>
                {text(
                  "基于已登记的安装记录；内容变化采用上次检查结果。",
                  "Registered installations only; content changes reflect the last check.",
                )}
              </p>
              {failures.includes("distributions") ||
              failures.includes("desktop") ? (
                <p className={styles.empty}>
                  {text(
                    "安装状态暂不可用。",
                    "Installation status is unavailable.",
                  )}
                </p>
              ) : issues.length ? (
                <ul className={styles.issues}>
                  {issues.slice(0, 4).map(({ row, reason }) => (
                    <li key={row.id}>
                      <button onClick={props.onOpenDistributions}>
                        <strong>{row.folderName}</strong>
                        <span>
                          {agents.find((agent) => agent.id === row.agentId)
                            ?.name ?? row.agentId}{" "}
                          ·{" "}
                          {reason === "missing"
                            ? text("目标已丢失", "Target missing")
                            : reason === "drifted"
                              ? text("内容有变化", "Content changed")
                              : text(
                                  "已登记版本不一致",
                                  "Recorded versions differ",
                                )}
                        </span>
                        <ArrowUpRight size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.empty}>
                  {rows.length
                    ? text(
                        "现有记录未发现待处理问题。可检查安装状态获取最新结果。",
                        "No issues in existing records. Run a check for current results.",
                      )
                    : text(
                        "还没有安装记录。安装技能后，可以在这里跟踪变化。",
                        "No installation records yet. Install a skill to track changes here.",
                      )}
                </p>
              )}
              <button
                className={styles.quiet}
                onClick={props.onOpenDistributions}
              >
                {text("查看全部分发记录", "View all distributions")}{" "}
                <ArrowUpRight size={14} />
              </button>
            </section>
          </div>
          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <h2>{text("我的 Agents", "My Agents")}</h2>
              <button
                className={styles.quiet}
                onClick={() => props.onOpenAgent()}
              >
                {text("管理 Agents", "Manage Agents")}{" "}
                <ArrowUpRight size={14} />
              </button>
            </div>
            <p className={styles.caption}>
              {text(
                "按本机配置目录识别；技能数量仅统计已登记的分发。",
                "Detected by local configuration directories. Skill counts include registered distributions only.",
              )}
            </p>
            <div className={styles.agentGrid}>
              {detected.map((agent) => {
                const count = rows.filter(
                  (row) =>
                    row.agentId === agent.id &&
                    row.toolType === "skill" &&
                    row.dirExists,
                ).length;
                const issueCount = issues.filter(
                  (issue) => issue.row.agentId === agent.id,
                ).length;
                return (
                  <button
                    key={agent.id}
                    className={styles.agentCard}
                    onClick={() => props.onOpenAgent(agent.id)}
                  >
                    <AgentIcon agentId={agent.id} size={26} />
                    <span>
                      <strong>{agent.name}</strong>
                      <small>
                        {failures.includes("distributions")
                          ? text("安装记录不可用", "Records unavailable")
                          : text(
                              `${count} 个已登记技能`,
                              `${count} registered skills`,
                            )}
                      </small>
                    </span>
                    {issueCount > 0 ? (
                      <span className={styles.badge}>{issueCount}</span>
                    ) : (
                      <ArrowUpRight size={15} />
                    )}
                  </button>
                );
              })}
            </div>
            {!detected.length && (
              <p className={styles.empty}>
                {failures.includes("agents") || failures.includes("desktop")
                  ? text("Agent 列表暂不可用。", "Agent list is unavailable.")
                  : text(
                      "未检测到 Agent 配置目录。可进入管理页查看支持的工具。",
                      "No configuration directories detected. Open management to see supported tools.",
                    )}
              </p>
            )}
          </section>
          {gateway?.enabled && (
            <section className={styles.section}>
              <div className={styles.sectionHead}>
                <h2>{text("本地网关用量", "Local gateway usage")}</h2>
                <button
                  className={styles.quiet}
                  onClick={() => props.onOpenAgent(undefined, "gateway")}
                >
                  {text("查看 Agent 用量", "View Agent usage")}{" "}
                  <ArrowUpRight size={14} />
                </button>
              </div>
              <p className={styles.caption}>
                {text(
                  "仅统计本地网关请求；费用为已定价请求的估算合计，不是实际账单。",
                  "Local gateway requests only. Costs sum priced requests and are estimates, not bills.",
                )}
              </p>
              <div className={styles.usage}>
                <div>
                  <span>{text("本月估算费用", "Estimated this month")}</span>
                  <strong>
                    {gateway.window.monthCost === null
                      ? text("暂无定价", "Unpriced")
                      : formatUsd(gateway.window.monthCost)}
                  </strong>
                </div>
                <div>
                  <span>
                    {text("本月失败请求", "Failed requests this month")}
                  </span>
                  <strong>{gateway.window.errorCount}</strong>
                </div>
                <div>
                  <span>{text("本月请求", "Requests this month")}</span>
                  <strong>{gateway.window.callCount}</strong>
                </div>
              </div>
              {gateway.byAgent.length > 0 && (
                <ul className={styles.costs}>
                  {[...gateway.byAgent]
                    .sort((a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1))
                    .slice(0, 3)
                    .map((entry) => (
                      <li key={`${entry.agentId}:${entry.model}`}>
                        <button
                          className={styles.quiet}
                          onClick={() =>
                            props.onOpenAgent(
                              agents.some((agent) => agent.id === entry.agentId)
                                ? entry.agentId
                                : undefined,
                              "gateway",
                            )
                          }
                        >
                          {agents.find((agent) => agent.id === entry.agentId)
                            ?.name ?? entry.agentId}
                        </button>
                        <span>
                          {entry.costUsd === null
                            ? text("暂无定价", "Unpriced")
                            : formatUsd(entry.costUsd)}
                        </span>
                      </li>
                    ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
      {fillTarget && (
        <VariableFillModal
          promptTitle={fillTarget.title}
          variables={variables}
          onClose={() => setFillTarget(null)}
          onConfirm={(values) => {
            const target = fillTarget;
            setFillTarget(null);
            void copyPrompt(target, fillTemplate(target.content, values));
          }}
        />
      )}
      {install && (
        <SkillInstallDialog
          skillName={install.name}
          source={install.source}
          sourceError={null}
          exporting={exporting}
          onClose={() => setInstall(null)}
          onExport={async () => {
            setExporting(true);
            try {
              const path = await agentSkillAPI.exportToFolder(install.source);
              if (path) {
                setMessage(text("技能已导出。", "Skill exported."));
                setInstall(null);
              }
            } catch (error) {
              setActionError(String(error));
              setInstall(null);
            } finally {
              setExporting(false);
            }
          }}
        />
      )}
    </div>
  );
}
