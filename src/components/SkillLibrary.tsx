"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  Blocks,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CodeXml,
  DownloadCloud,
  FileText,
  Files,
  Folder,
  FolderInput,
  Github,
  Globe,
  HardDrive,
  Palette,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { agentSkillAPI, libraryAPI, type CloudLibraryItem } from "@/lib/seekdb/api";
import { isExternalSyncedSkillId } from "@/lib/externalSyncIds";
import type { AgentSkillMetadata, LibraryItem } from "@/lib/seekdb/types";
import { useLocale } from "@/lib/i18n";
import type { skillActivity } from "../../electron/main/skillActivity";
import AgentIcon, { agentIconColorClass, isKnownAgentIcon } from "./AgentIcon";
import s from "./SkillLibrary.module.css";

type Activity = Awaited<ReturnType<typeof skillActivity>>;
type Skill = AgentSkillMetadata & { id: string };
interface Props {
  selectedId: string | null;
  editing: boolean;
  blocked: boolean;
  refreshKey: number;
  libraryId: string | null;
  libraries: LibraryItem[];
  tagIds: string[];
  query: string;
  setQuery: (q: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  filters: ReactNode;
  children: ReactNode;
  onMove: () => void;
  onSelect: (id: string) => void;
  onClose: () => void;
  onDelete: (id: string) => void;
  onReset: () => void;
  onImport: () => void;
  onCreate: () => void;
  onGenerate: () => void;
}
function source(r: Skill) {
  if (r.sourceType === "github" || r.sourceType === "market") return r.sourceType;
  if (r.sourcePath) return "folder";
  if (r.cloudId) return "cloud";
  return "local";
}
function glyph(r: Skill) {
  const hint = [r.name, r.category, ...(r.tags || [])].join(" ");
  if (/design|设计|前端/i.test(hint)) return Palette;
  if (/code|git|开发|代码/i.test(hint)) return CodeXml;
  if (/data|web|网页|数据/i.test(hint)) return Globe;
  if (/doc|write|文档|写作/i.test(hint)) return FileText;
  return r.packageDir ? Blocks : Sparkles;
}
function groupBy(items: { key: string; agent: string }[]) {
  const map = new Map<string, string[]>();
  for (const { key, agent } of items) {
    const ids = map.get(key) ?? [];
    if (!ids.includes(agent)) ids.push(agent);
    map.set(key, ids);
  }
  return map;
}
export default function SkillLibrary({ searchRef, ...p }: Props) {
  const { locale, t } = useLocale(),
    zh = locale === "zh";
  const label = (cn: string, en: string) => (zh ? cn : en);
  const sources = {
    github: "GitHub",
    market: label("发现", "Discover"),
    folder: label("本地目录", "Directory"),
    cloud: label("云端", "Cloud"),
    local: label("本地库", "Local"),
  };
  const [rows, setRows] = useState<Skill[]>([]);
  const [activity, setActivity] = useState<Activity | null>(null);
  const [failed, setFailed] = useState(false);
  const [cloud, setCloud] = useState<CloudLibraryItem[]>([]);
  const [refresh, reload] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState(0),
    [sort, setSort] = useState("recent");
  const [filters, showFilters] = useState(false);
  const [tag, setTag] = useState(""),
    [src, setSrc] = useState("");
  const [used, setUsed] = useState(""),
    [installed, setInstalled] = useState("");
  const [moving, move] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const cloudId = p.libraryId?.startsWith("cloud:") ? p.libraryId.slice(6) : null;
  useEffect(() => {
    const update = () => reload((n) => n + 1);
    window.addEventListener("promptman:distributions-changed", update);
    window.addEventListener("promptman:skill-package-changed", update);
    window.addEventListener("focus", update);
    return () => {
      window.removeEventListener("promptman:distributions-changed", update);
      window.removeEventListener("promptman:skill-package-changed", update);
      window.removeEventListener("focus", update);
    };
  }, []);
  useEffect(() => {
    let live = true;
    agentSkillAPI
      .getCurrent()
      .then((data) => {
        if (!live) return;
        setRows(data.ids.map((id, i) => ({ ...(data.metadatas[i] as unknown as AgentSkillMetadata), id })));
        setError("");
      })
      .catch((e) => {
        if (live) setError(String(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    window.electronAPI
      ?.invoke("skill:activity")
      .then((data) => {
        if (!live) return;
        if (!Array.isArray(data?.installed) || !Array.isArray(data.usage)) throw Error();
        setActivity(data);
        setFailed(false);
      })
      .catch(() => {
        if (live) {
          setActivity(null);
          setFailed(true);
        }
      });
    return () => {
      live = false;
    };
  }, [refresh, p.refreshKey]);
  useEffect(() => {
    let live = true;
    if (cloudId)
      libraryAPI
        .listCloudItems(cloudId)
        .then((items) => {
          if (live) setCloud(items.filter((x) => x.kind === "skill"));
        })
        .catch((e) => {
          if (live) setError(String(e));
        });
    return () => {
      live = false;
    };
  }, [cloudId, refresh, p.refreshKey]);
  const usage = useMemo(
    () => groupBy((activity?.usage ?? []).map((x) => ({ key: x.id, agent: x.agent }))),
    [activity],
  );
  const installs = useMemo(
    () => groupBy((activity?.installed ?? []).map((x) => ({ key: x.skill, agent: x.agent }))),
    [activity],
  );
  const agents = activity?.agents ?? [];
  const agentName = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const matches = (filter: string, ids: string[] = []) =>
    !filter || (filter === "-" ? activity !== null && !ids.length : ids.includes(filter));
  const counts = [
    rows.length,
    rows.filter((x) => x.isStarred).length,
    rows.filter((x) => (x.fileCount ?? 0) > 1).length,
  ];
  const query = p.query.trim().toLowerCase();
  const [semantic, setSemantic] = useState(false);
  const [results, setResults] = useState<{ query: string; ids: string[] }>();
  useEffect(() => {
    if (!semantic || !query) return;
    let live = true;
    const timer = setTimeout(() => {
      agentSkillAPI
        .search({ queryTexts: [query], nResults: 20, include: ["metadatas", "distances"] })
        .then((data) => {
          if (live) setResults({ query, ids: data.ids[0] ?? [] });
        })
        .catch((err) => {
          if (live) {
            setError(String(err));
            setSemantic(false);
          }
        });
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, semantic, refresh, p.refreshKey]);
  const ranked = semantic && query ? (results?.query === query ? results.ids : []) : null;
  const filtered = rows
    .filter(
      (r) =>
        (!p.libraryId || cloudId || p.libraryId === r.libraryId) &&
        p.tagIds.every((id) => r.tagIds?.includes(id)) &&
        (!tag || r.tags?.includes(tag)) &&
        (!src || source(r) === src) &&
        matches(used, usage.get(r.id)) &&
        matches(installed, installs.get(r.skillId)) &&
        (mode === 0 || (mode === 1 ? r.isStarred : (r.fileCount ?? 0) > 1)) &&
        (ranked
          ? ranked.includes(r.id)
          : !query ||
            [
              r.name,
              r.description,
              r.category,
              ...(r.tags ?? []),
              ...(usage.get(r.id) ?? []).map(agentName),
              r.template,
            ]
              .join(" ")
              .toLowerCase()
              .includes(query)),
    )
    .sort((a, b) =>
      ranked
        ? ranked.indexOf(a.id) - ranked.indexOf(b.id)
        : sort === "uses"
          ? (b.uses ?? 0) - (a.uses ?? 0)
          : sort === "name"
            ? a.name.localeCompare(b.name)
            : sort === "files"
              ? (b.fileCount ?? 0) - (a.fileCount ?? 0)
              : Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
    );
  const index = filtered.findIndex((r) => r.id === p.selectedId);
  const selected = rows.find((r) => r.id === p.selectedId);
  const count = [src, tag, used, installed, p.libraryId, ...p.tagIds].filter(Boolean).length;
  function close() {
    move(false);
    p.onClose();
  }
  function reset() {
    setSemantic(false);
    setTag("");
    setSrc("");
    setUsed("");
    setInstalled("");
    setMode(0);
    p.setQuery("");
    p.onReset();
    close();
  }
  function select(id: string) {
    move(false);
    showFilters(false);
    p.onSelect(id);
  }
  function step(delta: number) {
    const row = filtered[index + delta];
    if (row) select(row.id);
  }
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [mode, src, tag, used, installed, query, sort, p.libraryId, p.tagIds]);
  useEffect(() => {
    if (p.selectedId)
      scroller.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [p.selectedId, loading]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        p.editing ||
        p.blocked ||
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector('[role="dialog"], dialog[open]')
      )
        return;
      if (e.key === "Escape") {
        if (moving) move(false);
        else if (filters) showFilters(false);
        else if (p.selectedId) close();
        else p.setQuery("");
        return;
      }
      if (
        !p.selectedId ||
        index < 0 ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        (e.target as HTMLElement).closest("input,select,textarea,[contenteditable=true]")
      )
        return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        step(e.key === "ArrowDown" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  async function star(r: Skill) {
    try {
      const value = await agentSkillAPI.toggleStar(r.id);
      setRows((old) => old.map((x) => (x.id === r.id ? { ...x, isStarred: value } : x)));
      if (mode === 1 && !value && r.id === p.selectedId) close();
    } catch (e) {
      setError(String(e));
    }
  }
  async function remove(r: Skill) {
    const disk = isExternalSyncedSkillId(r.skillId) && !!r.sourcePath;
    if (
      !confirm(
        label("确认删除技能", "Delete skill") +
          " “" +
          r.name +
          "”?" +
          (disk
            ? "\n" +
              label(
                "将同时删除磁盘文件，影响使用它的 Agent。",
                "This will also delete the source file used by agents.",
              ) +
              "\n" +
              r.sourcePath
            : ""),
      )
    )
      return;
    try {
      await agentSkillAPI.delete(r.id, disk ? { confirmDisk: true } : undefined);
      p.onDelete(r.id);
    } catch (e) {
      setError(String(e));
    }
  }
  async function relocate(r: Skill, id: string) {
    try {
      await libraryAPI.moveSkill(r.skillId, id || null);
      p.onMove();
      reload((n) => n + 1);
      close();
    } catch (e) {
      setError(String(e));
    }
  }
  const reported = new Map(activity?.usage.filter((x) => x.id === p.selectedId).map((x) => [x.agent, x.uses]));
  function badges(ids: string[] = [], full = false, install = false) {
    if (!activity) return <span>{failed ? label("加载失败", "Unavailable") : "…"}</span>;
    if (!ids.length)
      return (
        <span className={s.dim}>
          {install ? label("未检测到", "Not detected") : label("暂无记录", "No record")}
        </span>
      );
    return (
      <div className={s.icons}>
        {ids.slice(0, full ? ids.length : 3).map((id) => (
          <button
            key={id}
            title={agentName(id)}
            aria-label={agentName(id)}
            onClick={() => {
              if (install) setInstalled(id);
              else setUsed(id);
              close();
            }}
          >
            {isKnownAgentIcon(id) ? (
              <AgentIcon agentId={id} size={17} className={agentIconColorClass(id)} />
            ) : (
              <Blocks size={15} />
            )}
            {full && agentName(id)}
            {full && !install && reported.get(id) && <small>×{reported.get(id)}</small>}
          </button>
        ))}
        {!full && ids.length > 3 && (
          <span title={ids.slice(3).map(agentName).join(", ")}>+{ids.length - 3}</span>
        )}
      </div>
    );
  }
  const agentSelect = (value: string, set: (v: string) => void, title: string) => (
    <label>
      {title}
      <select
        value={value}
        onChange={(e) => {
          set(e.target.value);
          close();
        }}
      >
        <option value="">{label("全部", "All")}</option>
        <option value="-">{label("暂无记录", "None")}</option>
        {agents.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    </label>
  );
  const usageLabel = label("使用的 Agent", "Used by");
  const installedLabel = label("已安装的 Agent", "Installed on");
  const refreshLabel = label("刷新", "Refresh");
  return (
    <section className={s.shell + " app-no-drag"}>
      <div hidden={p.editing} className={s.tools}>
        <header>
          <h1>{label("技能库", "Skills")}</h1>
          <b>{rows.length}</b>
          <div className={s.spacer} />
          <button title={refreshLabel} aria-label={refreshLabel} onClick={() => reload((n) => n + 1)}>
            <RefreshCw size={15} />
          </button>
          <button title={t.skillRemote.openButton} onClick={p.onImport}>
            <DownloadCloud size={16} />
            {label("导入", "Import")}
          </button>
          <button title={t.generate.btnGenerate} aria-label={t.generate.btnGenerate} onClick={p.onGenerate}>
            <Wand2 size={16} />
          </button>
          <button className={s.primary} onClick={p.onCreate}>
            <Plus size={16} />
            {t.newSkill}
          </button>
        </header>
        <div className={s.toolbar}>
          <div className={s.segment}>
            {(zh ? ["全部", "已收藏", "多文件包"] : ["All", "Starred", "Packages"]).map((x, i) => (
              <button
                key={x}
                aria-pressed={i === mode}
                onClick={() => {
                  setMode(i);
                  close();
                }}
              >
                {x} <small>{counts[i]}</small>
              </button>
            ))}
          </div>
          <div className={s.spacer} />
          <div className={s.search}>
            <button
              title={label("切换语义搜索", "Toggle semantic search")}
              aria-pressed={semantic}
              onClick={() => {
                setSemantic(!semantic);
                close();
              }}
            >
              {semantic ? <Sparkles size={16} /> : <Search size={16} />}
            </button>
            <input
              ref={searchRef}
              placeholder={
                semantic
                  ? label("语义搜索", "Semantic search")
                  : label("搜索技能、标签或 Agent", "Search skills, tags or agents")
              }
              value={p.query}
              onChange={(e) => {
                p.setQuery(e.target.value);
                close();
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && filtered[0]) {
                  e.preventDefault();
                  select(filtered[0].id);
                  e.currentTarget.blur();
                }
              }}
            />
            {p.query ? (
              <button aria-label={label("清空搜索", "Clear search")} onClick={() => p.setQuery("")}>
                <X size={14} />
              </button>
            ) : (
              <kbd>/</kbd>
            )}
          </div>
          <button
            aria-expanded={filters}
            aria-pressed={filters || !!count}
            onClick={() => showFilters(!filters)}
          >
            <SlidersHorizontal size={15} />
            {label("筛选", "Filter")}
            {count || ""}
          </button>
          <select
            disabled={!!ranked}
            aria-label={label("排序", "Sort")}
            value={ranked ? "relevance" : sort}
            onChange={(e) => {
              setSort(e.target.value);
              close();
            }}
          >
            {ranked && <option value="relevance">{label("相关度", "Relevance")}</option>}
            <option value="recent">{label("最近更新", "Recently updated")}</option>
            <option value="uses">{label("使用最多", "Most used")}</option>
            <option value="name">{label("名称 A–Z", "Name A–Z")}</option>
            <option value="files">{label("文件最多", "Most files")}</option>
          </select>
        </div>
      </div>
      {filters && !p.editing && (
        <div className={s.filters}>
          <div className={s.toolbar}>
            {agentSelect(used, setUsed, usageLabel)}
            {agentSelect(installed, setInstalled, installedLabel)}
            <label>
              {label("来源", "Source")}
              <select
                value={src}
                onChange={(e) => {
                  setSrc(e.target.value);
                  close();
                }}
              >
                <option value="">{label("全部", "All")}</option>
                {Object.entries(sources).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <button onClick={reset}>{label("重置", "Reset")}</button>
            <button onClick={() => showFilters(false)}>{label("完成", "Done")}</button>
          </div>
          {p.filters}
        </div>
      )}
      {error && (
        <div className={s.alert} role="alert">
          {error}
          <button onClick={() => setError("")}>
            <X size={14} />
          </button>
        </div>
      )}
      <div className={s.workspace}>
        <div className={s.list} hidden={p.editing}>
          <div className={s.scroll} ref={scroller} tabIndex={0}>
            <div className={s.row + " " + s.head}>
              <span />
              <span>{label("技能名称 / 描述", "Skill / Description")}</span>
              <span className={s.tags}>{label("标签", "Tags")}</span>
              <span
                title={label(
                  "当前版本的 Agent 使用上报，安装不会计入",
                  "Reported use of this version, excluding installations",
                )}
              >
                {usageLabel}
              </span>
              <span className={s.source}>{label("来源", "Source")}</span>
              <span className={s.uses}>{label("使用次数", "Uses")}</span>
              <span className={s.time}>{label("更新时间", "Updated")}</span>
              <span />
            </div>
            {cloudId &&
              cloud
                .filter((x) => x.name.toLowerCase().includes(query))
                .map((x) => (
                  <div className={s.cloud} key={x.id}>
                    <Cloud size={16} /> {x.name} · {x.description}
                  </div>
                ))}
            {!filtered.length && (
              <div className={s.empty}>
                {loading ? "…" : label("没有符合条件的技能", "No matching skills")}
                {!!(count || mode || query) && (
                  <button onClick={reset}>{label("清空筛选", "Clear filters")}</button>
                )}
              </div>
            )}
            {filtered.map((r) => {
              const Icon = glyph(r),
                key = source(r),
                Source = { github: Github, market: Globe, cloud: Cloud, folder: Folder, local: HardDrive }[key];
              const date = new Date(r.updatedAt);
              return (
                <div
                  key={r.id}
                  className={s.row}
                  aria-current={r.id === p.selectedId}
                  onClick={(e) => {
                    if (!(e.target as HTMLElement).closest("button")) select(r.id);
                  }}
                >
                  <button
                    className={s.star}
                    title={label("收藏", "Favorite")}
                    aria-pressed={!!r.isStarred}
                    onClick={() => star(r)}
                  >
                    <Star size={16} fill={r.isStarred ? "currentColor" : "none"} />
                  </button>
                  <button className={s.identity} onClick={() => select(r.id)}>
                    <span className={s.icon}>
                      <Icon size={21} />
                    </span>
                    <span className={s.text}>
                      <span className={s.name}>
                        <strong title={r.name}>{r.name}</strong>
                        <small>v{r.version}</small>
                        {(r.fileCount ?? 0) > 1 && (
                          <small>
                            <Files size={13} /> {r.fileCount}
                          </small>
                        )}
                      </span>
                      <span className={s.desc} title={r.description}>
                        {r.description || r.category || "—"}
                      </span>
                    </span>
                  </button>
                  <div className={s.tags}>
                    {r.tags?.slice(0, 2).map((x) => (
                      <button
                        title={x}
                        key={x}
                        onClick={() => {
                          setTag(x);
                          close();
                        }}
                      >
                        {x}
                      </button>
                    ))}
                  </div>
                  <div className={s.links}>
                    {badges(usage.get(r.id))}
                    {!!installs.get(r.skillId)?.length && (
                      <small title={installs.get(r.skillId)?.map(agentName).join(", ")}>
                        <Check size={12} />
                        {label("已安装", "Installed")} {installs.get(r.skillId)?.length}
                      </small>
                    )}
                  </div>
                  <span className={s.source} title={r.sourcePath || r.sourceRef || ""}>
                    <Source size={15} />
                    {sources[key]}
                  </span>
                  <span className={s.uses}>{r.uses ?? 0}</span>
                  <span className={s.time} title={r.updatedAt}>
                    {isNaN(+date)
                      ? "—"
                      : date.toLocaleDateString(zh ? "zh-CN" : "en-US", { month: "short", day: "numeric" })}
                  </span>
                  <button title={label("查看详情", "Details")} onClick={() => select(r.id)}>
                    <ChevronRight size={15} />
                  </button>
                </div>
              );
            })}
          </div>
          <footer>
            {filtered.length} {label("个技能", "skills")}
            {used && " · " + usageLabel + " " + (used === "-" ? "—" : agentName(used))}
            {installed && " · " + installedLabel + " " + (installed === "-" ? "—" : agentName(installed))}
            {tag && " · " + tag}
            {src && " · " + sources[src as keyof typeof sources]}
            {!!(count || mode || query) && (
              <button onClick={reset}>{label("清空筛选", "Clear filters")}</button>
            )}
            <div className={s.spacer} />
            <span>
              {p.selectedId
                ? label("↑ ↓ 切换 · Esc 关闭", "↑ ↓ Browse · Esc Close")
                : label("点击技能查看详情 · / 搜索", "Select for details · / Search")}
            </span>
          </footer>
        </div>
        {(p.selectedId || p.editing) && (
          <aside className={p.editing ? s.editor : s.detail}>
            {!p.editing && (
              <>
                <div className={s.bar}>
                  <strong>{label("技能详情", "Skill details")}</strong>
                  <div className={s.spacer} />
                  {selected && (
                    <>
                      <button title={label("移动到库", "Move to library")} onClick={() => move(!moving)}>
                        <FolderInput size={16} />
                      </button>
                      <button title={label("删除", "Delete")} onClick={() => remove(selected)}>
                        <Trash2 size={15} />
                      </button>
                    </>
                  )}
                  {index >= 0 && (
                    <>
                      <small>
                        {index + 1} / {filtered.length}
                      </small>
                      <button
                        disabled={index === 0}
                        title={label("上一个", "Previous")}
                        onClick={() => step(-1)}
                      >
                        <ChevronLeft size={16} />
                      </button>
                      <button
                        disabled={index === filtered.length - 1}
                        title={label("下一个", "Next")}
                        onClick={() => step(1)}
                      >
                        <ChevronRight size={16} />
                      </button>
                    </>
                  )}
                  <button aria-label={label("关闭详情", "Close details")} onClick={close}>
                    <X size={17} />
                  </button>
                </div>
                {moving && selected && (
                  <select
                    className={s.move}
                    value={selected.libraryId ?? ""}
                    onChange={(e) => relocate(selected, e.target.value)}
                  >
                    <option value="">{label("默认库", "Default")}</option>
                    {p.libraries.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                )}
                {selected && (
                  <div className={s.summary}>
                    <div>
                      <span
                        title={label(
                          "仅显示该版本明确上报使用的 Agent。",
                          "Only explicit reports for this version.",
                        )}
                      >
                        {usageLabel}
                      </span>
                      {badges(usage.get(selected.id), true)}
                    </div>
                    <div>
                      {installedLabel}
                      {badges(installs.get(selected.skillId), true, true)}
                    </div>
                  </div>
                )}
              </>
            )}
            {p.children}
          </aside>
        )}
      </div>
    </section>
  );
}
