"use client";

import { useCallback, useEffect, useState } from "react";
import { capabilities, type EndpointProfile, type EndpointState } from "../../electron/shared/apiEndpoints";

const empty = { name: "", baseUrl: "", model: "", capability: capabilities[0] as EndpointProfile["capability"], enabled: true };

export default function ApiEndpointProfiles({ zh }: { zh: boolean }) {
  const [state, setState] = useState<EndpointState>();
  const [draft, setDraft] = useState<Omit<EndpointProfile, "id"> & { id?: string }>(empty);
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const result = await window.electronAPI?.invoke("api-endpoints:list");
      if (result?.ok) setState(result.data);
      else setError(result?.error ?? "DESKTOP_REQUIRED");
    } catch { setError("STORAGE_ERROR"); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function change(operation: object) {
    if (!state || busy) return false;
    setBusy(true);
    setError("");
    try {
      const result = await window.electronAPI?.invoke("api-endpoints:change", state.revision, operation);
      if (result?.ok) { setState(result.data); return true; }
      if (result?.error === "CONFIG_CONFLICT") await load();
      setError(result?.error ?? "STORAGE_ERROR");
    } catch { setError("STORAGE_ERROR"); }
    finally { setBusy(false); }
    return false;
  }

  return <section className="endpoint-profiles">
    <h3>{zh ? "API 与模型" : "API and models"}</h3>
    <p>{zh ? "按能力单独保存默认模型，暂不用于任务调用。下方的提示词润色需另行配置。" : "Save and switch capability defaults. Task execution is not connected yet. Configure prompt polishing separately below."}</p>
    {error && <p role="alert">{error === "INVALID_CONFIG" ? (zh ? "请检查名称、服务地址和模型 ID。" : "Check the name, service URL and model ID.") : error}</p>}
    {state && <fieldset disabled={busy}>
      <legend>{draft.id ? (zh ? "编辑配置" : "Edit profile") : (zh ? "新增配置" : "Add profile")}</legend>
      {(["name", "baseUrl", "model"] as const).map((field, index) =>
        <label className="form-row" key={field}>
          <span>{(zh ? ["名称", "服务地址", "模型 ID"] : ["Name", "Service URL", "Model ID"])[index]}</span>
          <input placeholder={[(zh ? "例如，写作助手" : "e.g. Writing assistant"), "https://api.openai.com/v1", "gpt-4o"][index]} value={draft[field]} onChange={e => setDraft({ ...draft, [field]: e.target.value })} />
        </label>)}
      <label className="form-row">
        <span>{zh ? "能力" : "Capability"}</span>
        <select value={draft.capability} onChange={e => setDraft({ ...draft, capability: e.target.value as EndpointProfile["capability"] })}>
          {capabilities.map(capability => <option key={capability}>{capability}</option>)}
        </select>
      </label>
      <label className="form-row">
        <span>API Key</span>
        <input placeholder={draft.id ? (zh ? "服务同源时留空可保留原密钥" : "Leave blank to keep the key for the same origin") : (zh ? "可选" : "Optional")} type="password" autoComplete="new-password" value={key} onChange={e => setKey(e.target.value)} />
      </label>
      <div className="actions">
      <button className="primary" type="button" onClick={async () => {
        if (await change({ ...draft, type: "save", key })) { setDraft(empty); setKey(""); }
      }}>{zh ? "保存配置" : "Save profile"}</button>
      {draft.id && <button type="button" onClick={() => { setDraft(empty); setKey(""); }}>{zh ? "取消编辑" : "Cancel edit"}</button>}
      </div>
    </fieldset>}
    {state?.profiles.map(profile => <div className="profile" key={profile.id}>
      <strong>{profile.name}</strong>
      <span>{profile.model} · {profile.capability}</span>
      <button type="button" disabled={busy} onClick={() => { setDraft(profile); setKey(""); }}>{zh ? "编辑" : "Edit"}</button>
      <button type="button" disabled={busy} onClick={() => void change({ ...profile, type: "save", enabled: !profile.enabled })}>
        {profile.enabled ? (zh ? "禁用" : "Disable") : (zh ? "启用" : "Enable")}
      </button>
      <button type="button" disabled={busy || !profile.enabled || state.defaults[profile.capability] === profile.id}
        onClick={() => void change({ type: "default", id: profile.id })}>
        {state.defaults[profile.capability] === profile.id ? (zh ? "当前默认" : "Current default") : (zh ? "设为默认" : "Set default")}
      </button>
      <button type="button" disabled={busy} onClick={async () => {
        if (window.confirm(zh ? "删除此配置及其密钥？" : "Delete this profile and its key?") &&
            await change({ type: "delete", id: profile.id }) && draft.id === profile.id) {
          setDraft(empty); setKey("");
        }
      }}>{zh ? "删除" : "Delete"}</button>
    </div>)}
    <style jsx>{`
      .endpoint-profiles { margin-bottom: 28px; font-size: 13px; color: var(--text-primary); container-type: inline-size; }
      h3 { font-size: 16px; }
      p { margin: 6px 0 14px; color: var(--text-secondary); line-height: 1.5; }
      p[role="alert"] { color: var(--error-color, #dc5252); }
      fieldset {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 16px;
        min-width: 0;
        border: 1px solid var(--border-color);
        border-radius: 14px;
        background: var(--bg-card);
        padding: 18px;
        margin: 0;
      }
      legend { float: left; font-weight: 600; font-size: 14px; }
      legend, label:last-of-type, .actions { grid-column: 1 / -1; }
      label { display: grid; gap: 7px; min-width: 0; font-weight: 500; }
      input, select, button {
        font: inherit;
        color: inherit;
        border: 1px solid var(--border-color);
        border-radius: 9px;
        background: var(--bg-card);
        padding: 0 12px;
        height: 38px;
        min-width: 0;
      }
      input, select { width: 100%; font-weight: 400; }
      input:focus, select:focus, button:focus-visible { outline: 2px solid var(--accent-color); outline-offset: 1px; }
      button { cursor: pointer; height: 34px; font-weight: 500; }
      button:enabled:hover { border-color: var(--accent-color); }
      button:disabled { cursor: default; opacity: .55; }
      .primary { background: var(--accent-color); color: white; border: 0; padding: 0 18px; }
      .primary:enabled:hover { background: var(--accent-hover); }
      .actions, .profile { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .profile { margin-top: 12px; padding-block: 12px; border-bottom: 1px solid var(--border-color); overflow-wrap: anywhere; }
      .profile span { color: var(--text-secondary); margin-right: auto; }
      @container (max-width: 500px) { fieldset { grid-template-columns: minmax(0, 1fr); } }
    `}</style>
  </section>;
}
