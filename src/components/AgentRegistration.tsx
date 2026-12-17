"use client";

import { useEffect, useRef, useState } from "react";
import { FolderOpen, X } from "lucide-react";
import { useLocale } from "@/lib/i18n";
import type { InstallableAgentInfo } from "@/lib/seekdb/api";

export default function AgentRegistration({ agent, close, changed }: {
  agent: InstallableAgentInfo | null;
  close: () => void;
  changed: (id?: string) => Promise<void>;
}) {
  const zh = useLocale().locale === "zh";
  const modal = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(agent?.name ?? "");
  const [parent, setParent] = useState(agent?.parentPath ?? "");
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState("");
  const title = remove ? (zh ? "移除 Agent？" : "Remove agent?") : agent
    ? (zh ? "编辑 Agent" : "Edit agent") : (zh ? "导入 Agent" : "Import agent");
  const errors: Record<string, string> = {
    NAME: zh ? "请输入有效的名称。" : "Enter a valid name.",
    PATH: zh ? "请选择可读取的目录，或输入绝对路径。" : "Select a readable folder or enter an absolute path.",
    ROOT: zh ? "请选择具体的 Agent 配置目录。" : "Choose a specific agent configuration folder.",
    DUPLICATE: zh ? "该目录已关联其他 Agent，请选择不同的目录。" : "This directory is already registered.",
  };
  const failure = zh ? "操作失败，请检查目录权限后重试。" : "Check folder permissions and retry.";
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  async function choose() {
    setError("");
    try {
      const path = await window.electronAPI?.invoke("agent:chooseConfig");
      if (typeof path !== "string") return;
      setParent(path);
      if (!name.trim()) setName((path.split(/[\\/]/).pop() || "").replace(/^\./, "").slice(0,64));
    } catch { setError(failure); }
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const response = await window.electronAPI?.invoke("agent:registration", remove ? "remove" : "save", { id: agent?.id, name, parent });
      if (!response?.success) return setError(errors[response?.error] || failure);
      await changed(response.id);
      if (response.warning) window.alert(zh ? "已保存，请在设置中重新扫描。" : "Saved. Run Scan again in Settings.");
      close();
    } catch { setError(failure); }
    finally { setBusy(false); }
  }

  return <dialog ref={modal} aria-labelledby="registration-title" onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <header><h2 id="registration-title">{title}</h2>
        <button type="button" disabled={busy} onClick={close} aria-label={zh ? "关闭" : "Close"}><X size={16}/></button>
      </header>
      {remove ? <p>{agent?.name} · {agent?.parentPath}<br/>{zh ? "仅移除本地关联，保留原目录、配置文件和已导入的技能。" : "Only the registration will be removed. Files and indexed skills are kept."}</p> : <>
        <p>{zh ? "选择 Agent 的配置根目录。自动识别目录内的配置、规则文件，并将 skills/ 下的技能导入本机技能库。" : "Choose the configuration root to discover config and rule files and import skills from skills/."}</p>
        <label htmlFor="agent-dir">{zh ? "配置目录" : "Configuration directory"}</label>
        <div className="path">
          <input id="agent-dir" value={parent} onChange={e=>setParent(e.target.value)} placeholder="~/.my-agent" required disabled={busy}/>
          <button type="button" onClick={choose} disabled={busy}><FolderOpen size={15}/>{zh ? "选择目录" : "Browse"}</button>
        </div>
        <label htmlFor="agent-name">{zh ? "Agent 名称" : "Agent name"}</label>
        <input id="agent-name" value={name} onChange={e=>setName(e.target.value)} placeholder="My Agent" required maxLength={64} disabled={busy}/>
      </>}
      {error && <p role="alert">{error}</p>}
      <footer>
        {agent && !remove && <button type="button" disabled={busy} className="remove" onClick={()=>{setError("");setRemove(true);}}>{zh ? "移除" : "Remove"}</button>}
        <button type="button" disabled={busy} onClick={close}>{zh ? "取消" : "Cancel"}</button>
        <button type="submit" className={remove ? "danger" : "primary"} disabled={busy || (!remove && (!name.trim() || !parent.trim()))}>
          {busy ? "…" : remove ? (zh ? "确认移除" : "Confirm removal") : agent ? (zh ? "保存" : "Save") : title}
        </button>
      </footer>
    </form>
    <style jsx>{`
      dialog{margin:auto;width:min(460px,92vw);border:1px solid var(--border-color);border-radius:18px;padding:24px;background:rgb(from var(--bg-elevated) r g b / 1);color:var(--text-primary);box-shadow:0 20px 80px #10102030}
      dialog::backdrop{background:#10102055}
      header,footer,.path,button{display:flex;align-items:center;gap:8px}
      header{justify-content:space-between}h2{font-size:18px;margin:0}
      label{display:block;margin:18px 0 7px;font-size:13px;font-weight:600}
      p{font-size:13px;line-height:1.65;color:var(--text-secondary);margin:12px 0;overflow-wrap:anywhere}
      input,button{font:inherit;color:inherit;border:1px solid var(--border-color);border-radius:9px;padding:9px 12px;background:var(--bg-item-hover);font-size:13px}
      input{width:100%;min-width:0;box-sizing:border-box}input:focus{outline:2px solid var(--accent-color)}
      button{white-space:nowrap;cursor:pointer}button:disabled{opacity:.5;cursor:default}
      footer{margin-top:24px;justify-content:flex-end}.primary{background:var(--accent-color);color:white}
      .remove,[role=alert]{color:#d44}.remove{margin-right:auto}.danger{color:white;background:#c33}
    `}</style>
  </dialog>;
}
