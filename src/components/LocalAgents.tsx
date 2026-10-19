"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, FolderOpen } from "lucide-react";
import AgentIcon, { agentIconColorClass, isKnownAgentIcon } from "@/components/AgentIcon";
import { useLocale } from "@/lib/i18n";
import { agentSkillAPI, type InstallableAgentInfo } from "@/lib/seekdb/api";
import type { AgentSkillMetadata } from "@/lib/seekdb/types";
import { generateExportFiles, toSkillSlug } from "@/lib/agentSkillTemplates";

type IndexedSkill = AgentSkillMetadata & { id: string };

export type AgentDetailTab = "overview" | "skills" | "config";

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/$/, "");
}

export function skillBelongsToAgent(sourcePath: string | null | undefined, agent: InstallableAgentInfo): boolean {
  if (!sourcePath) return false;
  const src = normalizePath(sourcePath);
  const root = normalizePath(agent.skillsPath);
  return src === root || src.startsWith(`${root}/`);
}

function asSkill(row: unknown): AgentSkillMetadata | null {
  if (!row || typeof row !== "object" || !("name" in row) || !("skillId" in row)) return null;
  return row as AgentSkillMetadata;
}

export function useLocalAgents(enabled: boolean) {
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
    setLoading(true);
    setDesktopOnly(false);
    try {
      const [agentRows, skillRows] = await Promise.all([
        agentSkillAPI.listInstallableAgents(),
        agentSkillAPI.getCurrent(),
      ]);
      setAgents(agentRows);
      setSkills(skillRows.ids.flatMap((id, index) => {
        const skill = asSkill(skillRows.metadatas[index]);
        return skill ? [{ ...skill, id }] : [];
      }));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
  }, [enabled, refresh]);

  useEffect(() => {
    if (agents.length === 0) return;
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
    return [...filtered].sort((a, b) => Number(b.installed) - Number(a.installed));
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
}: {
  agents: InstallableAgentInfo[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  loading: boolean;
  desktopOnly: boolean;
}) {
  const { t } = useLocale();
  const copy = t.localAgents;
  return (
    <div className="agent-list">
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
              <small>{agent.installed ? copy.installed : copy.notInstalled}</small>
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

export function AgentDetail({
  agent,
  skills,
  tab,
  onTab,
  onOpenSkill,
  onInstalled,
}: {
  agent: InstallableAgentInfo | null;
  skills: IndexedSkill[];
  tab: AgentDetailTab;
  onTab: (tab: AgentDetailTab) => void;
  onOpenSkill: (skillId: string) => void;
  onInstalled: () => void;
}) {
  const { t } = useLocale();
  const copy = t.localAgents;
  const [copied, setCopied] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [installMessage, setInstallMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const owned = agent ? skills.filter((skill) => skillBelongsToAgent(skill.sourcePath, agent)) : [];
  const librarySkills = agent
    ? skills.filter((skill) => !skillBelongsToAgent(skill.sourcePath, agent))
    : [];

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

  const installSkill = async (skill: IndexedSkill) => {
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
      const written = await agentSkillAPI.installToAgent({
        agentId: agent.id,
        folderName,
        files,
        skillId: skill.skillId,
      });
      setInstallMessage(written);
      onInstalled();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : copy.installing);
    } finally {
      setInstallingId(null);
    }
  };

  if (!agent) {
    return <div className="agent-detail-empty">{copy.emptySelect}</div>;
  }

  return (
    <div className="agent-detail">
      <header className="agent-detail-head">
        <div>
          <h2>{agent.name}</h2>
          <p>{agent.installed ? copy.installed : copy.notInstalled}</p>
        </div>
        <div className="agent-detail-actions">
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
      <div className="agent-tabs">
        {(["overview", "skills", "config"] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={tab === item ? "active" : ""}
            onClick={() => onTab(item)}
          >
            {item === "overview" ? copy.overview : item === "skills" ? copy.skills : copy.config}
          </button>
        ))}
      </div>
      <div className="agent-detail-body">
        {actionError && <p className="agent-error">{actionError}</p>}
        {tab === "overview" && (
          <div className="agent-panel">
            <p>{agent.installed ? copy.installedHint : copy.notInstalledHint}</p>
            <dl>
              <div>
                <dt>{copy.pathLabel}</dt>
                <dd>{agent.parentPath}</dd>
              </div>
              <div>
                <dt>{copy.skillsDir}</dt>
                <dd>{agent.skillsDirExists ? copy.present : copy.missing}</dd>
              </div>
              <div>
                <dt>{copy.skills}</dt>
                <dd>{copy.skillCount(owned.length)}</dd>
              </div>
            </dl>
            <button
              type="button"
              className="agent-primary"
              disabled={!agent.installed}
              onClick={() => setPickerOpen((open) => !open)}
            >
              {copy.installSkill}
            </button>
            {pickerOpen && (
              <div className="agent-picker">
                <p>{copy.installPick}</p>
                {librarySkills.length === 0 && <p>{copy.noLibrarySkills}</p>}
                {librarySkills.map((skill) => (
                  <button key={skill.id} type="button" disabled={installingId === skill.id} onClick={() => void installSkill(skill)}>
                    {installingId === skill.id ? copy.installing : skill.name}
                  </button>
                ))}
                {installMessage && <p>{copy.installedTo} {installMessage}</p>}
              </div>
            )}
          </div>
        )}
        {tab === "skills" && (
          <div className="agent-panel">
            <p>{agent.skillsPath}</p>
            {owned.length === 0 ? (
              <p>{copy.noSkills}</p>
            ) : (
              <ul>
                {owned.map((skill) => (
                  <li key={skill.id}>
                    <button type="button" onClick={() => onOpenSkill(skill.id)}>
                      <strong>{skill.name}</strong>
                      <span>{copy.openSkill}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {tab === "config" && (
          <div className="agent-panel">
            <p>{copy.configHint}</p>
            {(agent.configFiles ?? []).length === 0 ? (
              <p>{copy.noConfig}</p>
            ) : (
              <ul>
                {(agent.configFiles ?? []).map((file) => (
                  <li key={file.relativePath}>
                    <div>
                      <strong>{file.label}</strong>
                      <span>{file.exists ? copy.present : copy.configMissing}</span>
                      <small>{file.exists ? file.absolutePath : `${copy.expected}: ${file.absolutePath}`}</small>
                    </div>
                    <button type="button" disabled={!file.exists} onClick={() => void openPath(file.absolutePath)}>
                      {copy.openFile}
                    </button>
                  </li>
                ))}
              </ul>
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
        .agent-detail-head, .agent-detail-actions, .agent-tabs {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .agent-detail-head {
          justify-content: space-between;
          padding: 18px 20px 8px;
        }
        .agent-detail-head h2 { margin: 0; font-size: 20px; }
        .agent-detail-head p, .agent-panel p, .agent-panel small, .agent-panel span {
          color: var(--text-tertiary);
          font-size: 12px;
        }
        .agent-detail-actions button, .agent-panel button, .agent-tabs button {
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
        .agent-detail-actions button:disabled, .agent-panel button:disabled { opacity: 0.45; cursor: default; }
        .agent-tabs {
          padding: 0 12px;
          border-bottom: 1px solid var(--border-color);
        }
        .agent-tabs button {
          border: none;
          border-bottom: 2px solid transparent;
          border-radius: 0;
          height: 36px;
          color: var(--text-tertiary);
        }
        .agent-tabs button.active {
          color: var(--accent-color);
          border-bottom-color: var(--accent-color);
        }
        .agent-detail-body { flex: 1; min-height: 0; overflow: auto; }
        .agent-panel { padding: 16px 20px 28px; }
        .agent-panel dl { margin: 12px 0; display: flex; flex-direction: column; gap: 8px; }
        .agent-panel dt { font-size: 11px; color: var(--text-tertiary); }
        .agent-panel dd { margin: 2px 0 0; font-size: 13px; word-break: break-all; }
        .agent-primary { background: var(--accent-color) !important; color: #fff !important; border-color: transparent !important; }
        .agent-picker, .agent-panel ul { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
        .agent-panel ul { list-style: none; padding: 0; }
        .agent-panel li, .agent-panel li button {
          width: 100%;
          justify-content: space-between;
          text-align: left;
        }
        .agent-panel li { display: flex; gap: 8px; align-items: center; }
        .agent-error { color: var(--danger, #e11d48); }
      `}</style>
    </div>
  );
}
