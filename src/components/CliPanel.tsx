"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  Copy,
  RefreshCw,
  Terminal,
} from "lucide-react";
import type { cliStatus } from "../../electron/main/cliManager";

type Status = Awaited<ReturnType<typeof cliStatus>>;

export default function CliPanel({
  agent,
  name,
  zh,
}: {
  agent: string;
  name: string;
  zh: boolean;
}) {
  const [info, setInfo] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(0);
  const run = useCallback(
    async (action: string) => {
      setBusy(true);
      setMessage("");
      try {
        const result = await window.electronAPI.invoke(
          "cli:manage",
          agent,
          action,
        );
        if (!result?.skill) throw new Error();
        setInfo(result);
        setNow(Date.now());
        if (action === "repair")
          setMessage(
            result.link && result.token
              ? zh
                ? "命令入口与令牌已就绪"
                : "Launcher and token ready"
              : zh
                ? "无法修复，请检查文件权限或同名命令。"
                : "Check permissions or a conflicting launcher.",
          );
      } catch {
        setMessage(
          zh
            ? "操作失败，请检查目录权限和同名文件后重试。"
            : "Check permissions and file conflicts, then retry.",
        );
      } finally {
        setBusy(false);
      }
    },
    [agent, zh],
  );
  useEffect(() => {
    const task = setTimeout(() => void run("status"), 0);
    return () => clearTimeout(task);
  }, [run]);
  useEffect(() => {
    if (!info?.writeUntil) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [info?.writeUntil]);

  const minutes = Math.ceil(((info?.writeUntil || 0) - now) / 60000);
  const writable = minutes > 0;
  const nodeOk = Number(info?.node.replace(/^v/, "").split(".")[0]) >= 20;
  const checks =
    info &&
    ([
      [
        !!info.version,
        "CLI",
        info.version || (zh ? "请重新安装桌面端" : "Reinstall desktop app"),
      ],
      [
        info.listening,
        zh ? "本地服务" : "Local API",
        info.listening
          ? "127.0.0.1:38472"
          : zh
            ? "检查端口占用并重启"
            : "Check port 38472 and restart",
      ],
      [
        nodeOk,
        "Node.js",
        nodeOk
          ? info.node
          : zh
            ? "请安装 Node.js 20+ 并检查 PATH"
            : "Install Node.js 20+ and check PATH",
      ],
      [
        info.token,
        zh ? "本机令牌" : "Local token",
        info.token
          ? zh
            ? "已生成"
            : "Ready"
          : zh
            ? "请修复"
            : "Repair required",
      ],
      [
        info.link && info.onPath,
        "PATH",
        !info.link
          ? zh
            ? "请修复命令入口"
            : "Repair launcher"
          : info.onPath
            ? "promptman"
            : zh
              ? "请将 ~/.local/bin 加入 PATH 或使用完整路径"
              : "Add ~/.local/bin to PATH or use full path",
      ],
    ] as const);
  // Use shell-safe paths for POSIX shells and PowerShell.
  const quote = (path: string) =>
    "'" + path.replaceAll("'", info?.windows ? "''" : "'\\''") + "'";
  const command =
    info &&
    (info.link && info.onPath
      ? "promptman"
      : info.link
        ? (info.windows ? "& " : "") + quote(info.command)
        : "node " + quote(info.script)) + " health --no-launch --json";
  return (
    <section>
      <header>
        <h3>
          <Terminal size={18} />
          PromptMan CLI
        </h3>
        <button disabled={busy} onClick={() => run("status")}>
          <RefreshCw size={14} />
          {zh ? "重新检测" : "Refresh"}
        </button>
      </header>
      {message && <p role="status">{message}</p>}
      {info && (
        <>
          <article>
            <header>
              <strong>{zh ? "运行环境" : "Environment"}</strong>
              <button disabled={busy} onClick={() => run("repair")}>
                {zh ? "修复入口与令牌" : "Repair launcher and token"}
              </button>
            </header>
            <dl>
              {checks?.map(([ok, label, value]) => (
                <div className="row" key={label}>
                  <dt>
                    {ok ? (
                      <CheckCircle2 size={15} color="#16a077" />
                    ) : (
                      <CircleAlert size={15} color="#d97706" />
                    )}
                    {label}
                  </dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <div className="sample">
              <code>{command}</code>
              <button
                aria-label={zh ? "复制检测命令" : "Copy command"}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(command!);
                    setMessage(zh ? "命令已复制" : "Copied");
                  } catch {
                    setMessage(
                      zh ? "请手动复制命令" : "Copy the command manually",
                    );
                  }
                }}
              >
                <Copy size={14} />
              </button>
            </div>
          </article>
          <article>
            <header>
              <strong>{name} · PromptMan Skill</strong>
              {(info.skill.status === "missing" || info.skill.status === "outdated") && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => run("install")}
                >
                  {info.skill.status === "outdated" ? (zh ? "更新 Skill" : "Update Skill") : (zh ? "安装 Skill" : "Install Skill")}
                </button>
              )}
            </header>
            <p>
              {
                {
                  outdated: zh ? "更新后，Agent 可在写入授权期间上报技能使用记录。" : "Update to allow skill usage reports during write grants.",
                  missing: zh
                    ? "安装后可请 Agent 搜索本机提示词、读取技能和查看历史版本。"
                    : "Teach this agent to search prompts, read skills and view versions.",
                  installed: zh
                    ? "已安装。请在新的 Agent 会话中尝试「用 PromptMan 搜索代码审查提示词」。"
                    : "Installed. Start a new session and ask PromptMan to find code review prompts.",
                  conflict: zh
                    ? "存在同名目录或链接，未覆盖。请先检查下方路径。"
                    : "Existing folder or link left intact. Check the path below.",
                  unavailable: zh
                    ? "请先启动一次目标 Agent，再重新检测。"
                    : "Launch this agent once and refresh.",
                }[info.skill.status]
              }
            </p>
            <code>{info.skill.path}</code>
          </article>
          <article>
            <header>
              <strong>
                {zh ? "CLI 权限" : "CLI permissions"} ·{" "}
                {writable
                  ? zh
                    ? "可写，剩余 " + minutes + " 分钟"
                    : "Write enabled · " + minutes + " min"
                  : zh
                    ? "只读"
                    : "Read only"}
              </strong>
              <button
                disabled={busy}
                onClick={() => run(writable ? "revoke" : "grant")}
              >
                {writable
                  ? zh
                    ? "立即撤销"
                    : "Revoke"
                  : zh
                    ? "允许写入 15 分钟"
                    : "Allow writes for 15 min"}
              </button>
            </header>
            <p>
              {zh
                ? "所有使用本机令牌的客户端共享权限，包括修改、删除、回滚及调用 AI 服务。重启后恢复只读。浏览器扩展单独接入。"
                : "All local token clients share access to edits, deletion, rollback and AI calls. Restart resets to read-only. Browser extension access is separate."}
            </p>
          </article>
        </>
      )}
      <style jsx>{`
        section {
          padding: 20px;
          display: grid;
          gap: 14px;
          font-size: 13px;
          color: var(--text-primary);
          grid-template-columns: minmax(0, 1fr);
        }
        article {
          background: var(--bg-card);
          border: 1px solid var(--border-color);
          border-radius: 14px;
          padding: 16px;
          display: grid;
          gap: 12px;
          grid-template-columns: minmax(0, 1fr);
        }
        header,
        .row,
        .sample {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          flex-wrap: wrap;
        }
        h3,
        button,
        dt {
          display: flex;
          gap: 8px;
          align-items: center;
        }
        h3 {
          font-size: 17px;
        }
        button {
          background: var(--bg-card);
          border: 1px solid var(--border-color);
          color: inherit;
          font: inherit;
          cursor: pointer;
          border-radius: 9px;
          min-height: 32px;
          padding: 6px 11px;
        }
        button:hover {
          border-color: var(--accent-color);
        }
        button:disabled {
          opacity: 0.5;
          cursor: wait;
        }
        .primary {
          background: var(--accent-color);
          color: white;
        }
        .row {
          padding: 8px 0;
          border-top: 1px solid var(--border-color);
        }
        p,
        dd,
        code {
          color: var(--pm-muted);
          line-height: 1.6;
          overflow-wrap: anywhere;
        }
        code {
          font-size: 12px;
        }
        .sample {
          background: var(--bg-item-hover);
          padding: 8px 12px;
          border-radius: 9px;
        }
        .sample code {
          color: inherit;
          flex: 1;
          min-width: 0;
        }
        @container (max-width:500px) {
          section {
            padding: 12px;
          }
          article {
            padding: 12px;
          }
        }
      `}</style>
    </section>
  );
}
