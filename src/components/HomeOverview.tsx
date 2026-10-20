"use client";

import { useCallback, useEffect, useState } from "react";
import { Bot, Coins, ExternalLink, FileText, Newspaper, RefreshCw, Sparkles, Tag, TrendingUp } from "lucide-react";
import { useLocale } from "@/lib/i18n";
import { agentSkillAPI, promptAPI, gatewayUsageAPI } from "@/lib/seekdb/api";
import type { PromptMetadata } from "@/lib/seekdb/types";
import type { GatewayUsageSummary } from "@/lib/seekdb/api";
import { formatUsd } from "@/lib/usd";
import {
  PROMPTMAN_GITHUB_URL,
  PROMPTMAN_NEWS_URL,
  PROMPTMAN_RELEASES_API,
} from "@/lib/productLinks";

type ReleaseItem = {
  tag: string;
  name: string;
  body: string;
  publishedAt: string;
  htmlUrl: string;
  prerelease: boolean;
};

type NewsItem = {
  title: string;
  url: string;
  date: string;
  source: string;
  summary: string;
};

type OverviewCache = {
  releases: ReleaseItem[];
  news: NewsItem[];
  syncedAt: string;
};

type UpdaterStatus = {
  status: string;
  version?: string;
  error?: string;
};

const CACHE_KEY = "promptman.homeOverview.v1";

function normalizeVersion(value: string): string {
  return value.trim().replace(/^v/i, "");
}

function compareVersions(left: string, right: string): number {
  const parse = (value: string) =>
    normalizeVersion(value).split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
  const a = parse(left);
  const b = parse(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function readCache(): OverviewCache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OverviewCache;
    if (!Array.isArray(parsed.releases) || !Array.isArray(parsed.news)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseReleases(data: unknown): ReleaseItem[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const tag = typeof row.tag_name === "string" ? row.tag_name : "";
    if (!tag) return [];
    return [
      {
        tag,
        name: typeof row.name === "string" && row.name ? row.name : tag,
        body: typeof row.body === "string" ? row.body : "",
        publishedAt: typeof row.published_at === "string" ? row.published_at : "",
        htmlUrl: typeof row.html_url === "string" ? row.html_url : "",
        prerelease: row.prerelease === true,
      },
    ];
  });
}

function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.toString();
  } catch {
    return null;
  }
  return null;
}

function parseNews(data: unknown): NewsItem[] {
  const raw = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray((data as { items?: unknown }).items)
      ? (data as { items: unknown[] }).items
      : [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const title = typeof row.title === "string" ? row.title.trim() : "";
    const url = typeof row.url === "string" ? safeHttpUrl(row.url) : null;
    if (!title || !url) return [];
    return [
      {
        title,
        url,
        date: typeof row.date === "string" ? row.date : "",
        source: typeof row.source === "string" ? row.source : "",
        summary: typeof row.summary === "string" ? row.summary : "",
      },
    ];
  });
}

function excerpt(body: string): string {
  const plain = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/full changelog\s*:?/gi, " ")
    .replace(/[#>*_`[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length < 12) return "";
  return plain.length > 160 ? `${plain.slice(0, 160)}…` : plain;
}

export default function HomeOverview() {
  const { t, locale } = useLocale();
  const copy = t.homeOverview;
  const [cache, setCache] = useState<OverviewCache | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [version, setVersion] = useState<string | null>(null);
  const [updateStatus, setUpdateStatus] = useState("idle");
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [promptCount, setPromptCount] = useState<number | null>(null);
  const [skillCount, setSkillCount] = useState<number | null>(null);
  const [agentCount, setAgentCount] = useState<number | null>(null);
  /** 使用统计（prompts.uses 聚合）：累计次数 + 近 7 天使用过几条 */
  const [useStats, setUseStats] = useState<{ totalUses: number; weekUses: number } | null>(null);
  const [gwSummary, setGwSummary] = useState<GatewayUsageSummary | null>(null);
  const [topUsed, setTopUsed] = useState<PromptMetadata[]>([]);

  const formatWhen = useCallback(
    (iso: string) => {
      if (!iso) return "";
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return iso;
      return date.toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    },
    [locale],
  );

  const loadStats = useCallback(async () => {
    if (typeof window === "undefined" || !window.electronAPI) {
      setPromptCount(null);
      setSkillCount(null);
      setAgentCount(null);
      return;
    }
    const [prompts, skills, agents] = await Promise.allSettled([
      promptAPI.getCurrent(),
      agentSkillAPI.getCurrent(),
      agentSkillAPI.listInstallableAgents(),
    ]);
    // metadatas 是多实体联合数组，用 promptId 字段收窄出 Prompt
    const isPrompt = (p: unknown): p is PromptMetadata =>
      !!p && typeof p === "object" && "promptId" in (p as Record<string, unknown>);
    const promptMetas =
      prompts.status === "fulfilled" ? prompts.value.metadatas.filter(isPrompt) : null;
    setPromptCount(promptMetas ? promptMetas.length : null);
    setSkillCount(skills.status === "fulfilled" ? skills.value.metadatas.length : null);
    setAgentCount(
      agents.status === "fulfilled" ? agents.value.filter((agent) => agent.installed).length : null,
    );
    // 使用统计聚合（复制 Prompt 时 incrementUses 计数）
    if (promptMetas) {
      const totalUses = promptMetas.reduce((sum, p) => sum + (p.uses ?? 0), 0);
      const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
      const weekUses = promptMetas.filter(
        (p) => p.lastUsedAt && new Date(p.lastUsedAt).getTime() >= weekAgo
      ).length;
      setUseStats({ totalUses, weekUses });
      setTopUsed(
        promptMetas
          .filter((p) => (p.uses ?? 0) > 0)
          .sort((a, b) => (b.uses ?? 0) - (a.uses ?? 0))
          .slice(0, 3)
      );
    } else {
      setUseStats(null);
      setTopUsed([]);
    }
  }, []);

  const refreshFeed = useCallback(async () => {
    setRefreshing(true);
    const previous = readCache();
    let nextReleases = previous?.releases ?? [];
    let nextNews = previous?.news ?? [];
    let releasesOk = false;
    try {
      const releaseRes = await fetch(PROMPTMAN_RELEASES_API, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!releaseRes.ok) throw new Error(String(releaseRes.status));
      nextReleases = parseReleases(await releaseRes.json());
      releasesOk = true;
    } catch {
      releasesOk = false;
    }
    try {
      const newsRes = await fetch(PROMPTMAN_NEWS_URL);
      if (!newsRes.ok) throw new Error(String(newsRes.status));
      nextNews = parseNews(await newsRes.json());
    } catch {
      try {
        const localNews = await fetch("/news.json");
        if (localNews.ok) nextNews = parseNews(await localNews.json());
      } catch {
        nextNews = previous?.news ?? [];
      }
    }
    const next: OverviewCache = {
      releases: nextReleases,
      news: nextNews,
      syncedAt: releasesOk ? new Date().toISOString() : (previous?.syncedAt ?? ""),
    };
    setCache(next);
    if (releasesOk) {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(next));
      } catch {
        /* cache is optional */
      }
    }
    setOffline(!releasesOk);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    const stored = readCache();
    if (stored) setCache(stored);
    void loadStats();
    void gatewayUsageAPI.usageSummary().then((s) => {
      if (s && typeof s.enabled === "boolean") setGwSummary(s);
    }).catch(() => setGwSummary(null));
  }, [loadStats]);

  useEffect(() => {
    void refreshFeed();
  }, [refreshFeed]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.electronAPI) return;
    const api = window.electronAPI;
    void api.invoke("updater:getVersion").then((result: { success?: boolean; data?: string }) => {
      if (result?.success && typeof result.data === "string") setVersion(result.data);
    });
    void api.invoke("updater:getState").then((result: { success?: boolean; data?: { status?: string; version?: string | null; error?: string | null } }) => {
      const data = result?.data;
      if (!data?.status) return;
      setUpdateStatus(data.status);
      if (data.version) setUpdateVersion(data.version);
      if (data.error) setUpdateError(data.error);
    });
    const onStatus = (payload: UpdaterStatus) => {
      setUpdateStatus(payload.status);
      if (payload.version) setUpdateVersion(payload.version);
      setUpdateError(payload.error ?? null);
    };
    api.on("updater:status", onStatus);
    return () => {
      api.removeListener("updater:status", onStatus);
    };
  }, []);

  const runUpdate = async (channel: "updater:check" | "updater:download" | "updater:install") => {
    if (!window.electronAPI) return;
    if (channel === "updater:check") setUpdateStatus("checking");
    if (channel === "updater:download") setUpdateStatus("downloading");
    const result = (await window.electronAPI.invoke(channel)) as {
      success?: boolean;
      data?: { version?: string } | null;
      error?: string;
    };
    if (result?.error) setUpdateError(result.error);
    if (channel === "updater:check" && result?.data?.version) {
      setUpdateVersion(result.data.version);
      if (version && normalizeVersion(result.data.version) !== normalizeVersion(version)) {
        setUpdateStatus("available");
      }
    }
  };

  const releases = cache?.releases ?? [];
  const news = cache?.news ?? [];
  const latest = releases.find((item) => !item.prerelease) ?? releases[0];
  const listedNewer = Boolean(latest && version && compareVersions(latest.tag, version) > 0);
  const updaterNewer = updateStatus === "available" || updateStatus === "downloading" || updateStatus === "downloaded";

  const updateLabel = (() => {
    if (updateStatus === "checking") return copy.checking;
    if (updateStatus === "downloading") return copy.downloading;
    if (updateStatus === "downloaded") return copy.install;
    if (updateStatus === "available") return copy.download;
    if (updateStatus === "not-available" && !listedNewer) return copy.upToDate;
    return copy.check;
  })();

  const onUpdateClick = () => {
    if (updateStatus === "downloaded") {
      void runUpdate("updater:install");
      return;
    }
    if (updateStatus === "available") {
      void runUpdate("updater:download");
      return;
    }
    if (updateStatus === "checking" || updateStatus === "downloading") return;
    void runUpdate("updater:check");
  };

  const statusText = !version
    ? copy.unknownVersion
    : updaterNewer || listedNewer
      ? `${copy.updateAvailable}${updateVersion ? ` ${updateVersion}` : latest ? ` ${latest.tag}` : ""}`
      : updateStatus === "not-available"
        ? copy.upToDate
        : updateError || "";
  const statusTone = updaterNewer || listedNewer ? "accent" : updateStatus === "not-available" ? "ok" : "neutral";
  const syncLine = offline && cache
    ? copy.offline
    : cache?.syncedAt
      ? copy.syncedAt(formatWhen(cache.syncedAt))
      : copy.neverSynced;

  return (
    <div className="ov-root">
      <header className="ov-head">
        <div>
          <h1>{copy.title}</h1>
          <p>{syncLine}</p>
        </div>
        <button
          type="button"
          className="ov-tonal"
          onClick={() => { void refreshFeed(); void loadStats(); }}
          disabled={refreshing}
        >
          <RefreshCw size={16} className={refreshing ? "spin" : ""} />
          <span>{copy.refresh}</span>
        </button>
      </header>

      <section className="ov-hero">
        <span className="ov-glyph" aria-hidden>
          <Tag size={22} />
        </span>
        <div className="ov-hero-copy">
          <span className="ov-label">{copy.version}</span>
          <strong>{version ?? "—"}</strong>
          {statusText && statusText.length <= 28 ? (
            <span className={`ov-chip ${statusTone}`}>{statusText}</span>
          ) : statusText ? (
            <span className="ov-support">{statusText}</span>
          ) : null}
        </div>
        {version && (
          <button
            type="button"
            className="ov-filled"
            onClick={onUpdateClick}
            disabled={updateStatus === "checking" || updateStatus === "downloading"}
          >
            {updateLabel}
          </button>
        )}
      </section>

      <section className="ov-stats" aria-label={copy.title}>
        <article className="ov-stat">
          <span className="ov-glyph" aria-hidden><FileText size={18} /></span>
          <div>
            <strong>{promptCount ?? "—"}</strong>
            <span>{copy.prompts}</span>
          </div>
        </article>
        <article className="ov-stat">
          <span className="ov-glyph" aria-hidden><Sparkles size={18} /></span>
          <div>
            <strong>{skillCount ?? "—"}</strong>
            <span>{copy.skills}</span>
          </div>
        </article>
        <article className="ov-stat">
          <span className="ov-glyph" aria-hidden><Bot size={18} /></span>
          <div>
            <strong>{agentCount ?? "—"}</strong>
            <span>{copy.agents}</span>
          </div>
        </article>
        <article className="ov-stat">
          <span className="ov-glyph" aria-hidden><TrendingUp size={18} /></span>
          <div>
            <strong>{useStats ? copy.usesUnit(useStats.totalUses) : "—"}</strong>
            <span>{useStats ? `${copy.useWeek} · ${useStats.weekUses}` : copy.useTotal}</span>
          </div>
        </article>
        <article className="ov-stat" title={copy.gwHomePer}>
          <span className="ov-glyph" aria-hidden><Coins size={18} /></span>
          <div>
            <strong>
              {gwSummary ? (
                gwSummary.window.monthCost === null
                  ? "—"
                  : formatUsd(gwSummary.window.monthCost)
              ) : (
                "—"
              )}
            </strong>
            <span>{copy.gwHomeCost}</span>
          </div>
        </article>
      </section>
      {promptCount === null && <p className="ov-note">{copy.statsUnavailable}</p>}

      <div className="ov-grid">
        <section className="ov-card">
          <div className="ov-card-head">
            <h2>{copy.releases}</h2>
            <a className="ov-text" href={`${PROMPTMAN_GITHUB_URL}/releases`} target="_blank" rel="noopener noreferrer">
              {copy.openRelease}
              <ExternalLink size={14} />
            </a>
          </div>
          {releases.length === 0 ? (
            <div className="ov-empty">
              <Tag size={28} />
              <p>{copy.noReleases}</p>
            </div>
          ) : (
            <ul>
              {releases.map((item) => {
                const current = version ? normalizeVersion(item.tag) === normalizeVersion(version) : false;
                const href = safeHttpUrl(item.htmlUrl);
                const summary = item.body ? excerpt(item.body) : "";
                return (
                  <li key={item.tag}>
                    <div className="ov-item">
                      <div className="ov-item-main">
                        <div className="ov-item-title">
                          <strong>{item.name}</strong>
                          {current && <span className="ov-chip ok">{copy.current}</span>}
                        </div>
                        <span className="ov-meta">{formatWhen(item.publishedAt)}</span>
                        {summary && <p>{summary}</p>}
                      </div>
                      {href && (
                        <a className="ov-text" href={href} target="_blank" rel="noopener noreferrer">
                          {copy.openRelease}
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="ov-card">
          <div className="ov-card-head">
            <h2>{copy.news}</h2>
          </div>
          {news.length === 0 ? (
            <div className="ov-empty">
              <Newspaper size={28} />
              <p>{copy.noNews}</p>
            </div>
          ) : (
            <ul>
              {news.map((item) => (
                <li key={item.url}>
                  <div className="ov-item">
                    <div className="ov-item-main">
                      <a className="ov-item-title" href={item.url} target="_blank" rel="noopener noreferrer">
                        <strong>{item.title}</strong>
                      </a>
                      <span className="ov-meta">{[item.source, formatWhen(item.date)].filter(Boolean).join(" · ")}</span>
                      {item.summary && <p>{item.summary}</p>}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="ov-card">
          <div className="ov-card-head">
            <h2>{copy.topUsed}</h2>
          </div>
          {(!useStats || useStats.totalUses === 0) ? (
            <div className="ov-empty">
              <TrendingUp size={28} />
              <p>{copy.noUsage}</p>
            </div>
          ) : (
            <ul>
              {topUsed.map((p) => (
                <li key={p.id}>
                  <div className="ov-item">
                    <div className="ov-item-main">
                      <strong>{p.title}</strong>
                      <span className="ov-meta">
                        {copy.usesUnit(p.uses ?? 0)}
                        {p.lastUsedAt ? ` · ${formatWhen(p.lastUsedAt)}` : ""}
                      </span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <style jsx>{`
        .ov-root {
          height: 100%;
          overflow: auto;
          padding: 24px 24px 40px;
          display: flex;
          flex-direction: column;
          gap: 16px;
          width: 100%;
          max-width: 1400px;
          margin: 0 auto;
        }
        .ov-head, .ov-hero, .ov-stat, .ov-card-head, .ov-item, .ov-item-title, .ov-tonal, .ov-filled, .ov-text {
          display: flex;
          align-items: center;
        }
        .ov-head, .ov-hero, .ov-card-head, .ov-item {
          justify-content: space-between;
          gap: 16px;
        }
        .ov-head h1, .ov-card h2, .ov-hero-copy strong, .ov-stat strong {
          margin: 0;
          color: var(--text-primary);
          font-weight: 500;
        }
        .ov-head h1 {
          font-size: 28px;
          line-height: 36px;
          letter-spacing: 0;
        }
        .ov-head p, .ov-note, .ov-meta, .ov-label, .ov-stat > div > span, .ov-empty p {
          margin: 0;
          color: var(--text-secondary);
          font-size: 13px;
          line-height: 18px;
          letter-spacing: 0.1px;
        }
        .ov-note { margin-top: -8px; }
        .ov-tonal, .ov-filled, .ov-text {
          border: none;
          background: transparent;
          cursor: pointer;
          text-decoration: none;
          font-size: 14px;
          font-weight: 500;
          letter-spacing: 0.1px;
          gap: 8px;
          white-space: nowrap;
        }
        .ov-tonal {
          height: 40px;
          padding: 0 16px;
          border-radius: 20px;
          background: var(--accent-muted);
          color: var(--accent-hover);
        }
        .ov-tonal:hover { background: var(--accent-glow); }
        .ov-tonal:disabled { opacity: 0.5; cursor: default; }
        .ov-filled {
          height: 40px;
          padding: 0 24px;
          border-radius: 20px;
          background: var(--accent-color);
          color: var(--text-inverse);
          flex-shrink: 0;
        }
        .ov-filled:hover { background: var(--accent-hover); }
        .ov-filled:disabled { opacity: 0.6; cursor: default; }
        .ov-text { color: var(--accent-color); height: 40px; padding: 0 8px; border-radius: 20px; }
        .ov-text:hover { background: var(--accent-muted); }
        .ov-hero, .ov-stat, .ov-card {
          background: var(--bg-elevated);
          border: 1px solid var(--border-color);
          border-radius: 16px;
        }
        .ov-support {
          color: var(--text-secondary);
          font-size: 13px;
          line-height: 18px;
          font-weight: 400;
          letter-spacing: 0.1px;
          text-transform: none;
        }
        .ov-hero { padding: 20px 20px 20px 16px; }
        .ov-hero-copy {
          flex: 1;
          min-width: 0;
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 4px;
        }
        .ov-hero-copy strong {
          font-size: 32px;
          line-height: 40px;
          letter-spacing: 0;
        }
        .ov-label {
          font-size: 12px;
          font-weight: 500;
          letter-spacing: 0.5px;
          text-transform: uppercase;
        }
        .ov-glyph {
          width: 48px;
          height: 48px;
          border-radius: 16px;
          background: var(--accent-muted);
          color: var(--accent-color);
          display: grid;
          place-items: center;
          flex-shrink: 0;
        }
        .ov-chip {
          display: inline-flex;
          align-items: center;
          height: 28px;
          padding: 0 12px;
          border-radius: 8px;
          font-size: 12px;
          font-weight: 500;
          letter-spacing: 0.1px;
          background: var(--bg-item-active);
          color: var(--text-secondary);
        }
        .ov-chip.ok {
          background: var(--badge-current-bg);
          color: var(--badge-current-color);
        }
        .ov-chip.accent {
          background: var(--badge-version-bg);
          color: var(--badge-version-color);
        }
        .ov-stats {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 12px;
        }
        .ov-stat {
          gap: 16px;
          justify-content: flex-start;
          padding: 16px;
        }
        .ov-stat div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
        .ov-stat strong { font-size: 28px; line-height: 36px; }
        .ov-stat .ov-glyph { width: 40px; height: 40px; border-radius: 12px; }
        .ov-grid {
          display: grid;
          grid-template-columns: minmax(0, 1.35fr) minmax(280px, 0.85fr);
          gap: 16px;
          align-items: stretch;
        }
        .ov-card {
          min-height: 280px;
          padding: 8px 8px 12px;
          display: flex;
          flex-direction: column;
        }
        .ov-card-head { padding: 8px 8px 4px 16px; }
        .ov-card h2 { font-size: 16px; line-height: 24px; letter-spacing: 0.15px; }
        .ov-card ul {
          list-style: none;
          margin: 0;
          padding: 0;
          display: flex;
          flex-direction: column;
        }
        .ov-card li + li { border-top: 1px solid var(--border-color); }
        .ov-item {
          align-items: flex-start;
          padding: 12px 8px 12px 16px;
          border-radius: 12px;
        }
        .ov-item:hover { background: var(--bg-item-hover); }
        .ov-item-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; flex: 1; }
        .ov-item-title { gap: 8px; flex-wrap: wrap; text-decoration: none; color: inherit; }
        .ov-item-title strong { font-size: 15px; line-height: 22px; font-weight: 500; }
        .ov-item p {
          margin: 4px 0 0;
          color: var(--text-secondary);
          font-size: 13px;
          line-height: 18px;
        }
        .ov-empty {
          flex: 1;
          min-height: 180px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 12px;
          padding: 24px;
          text-align: center;
          color: var(--text-tertiary);
        }
        .ov-empty p { max-width: 36ch; }
        .ov-tonal:focus-visible, .ov-filled:focus-visible, .ov-text:focus-visible {
          outline: 2px solid var(--border-focus);
          outline-offset: 2px;
        }
        .spin { animation: ov-spin 0.8s linear infinite; }
        @keyframes ov-spin { to { transform: rotate(360deg); } }
        @media (max-width: 900px) {
          .ov-grid, .ov-stats { grid-template-columns: 1fr; }
          .ov-hero { flex-wrap: wrap; }
        }
      `}</style>
    </div>
  );
}
