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

  return <section className="settings-group">
    <h3>{zh ? "API 与模型" : "API and models"}</h3>
    <p>{zh ? "保存并切换能力默认配置。此处保存的配置暂未接入任务调用。" : "Save and switch capability defaults. These profiles are not yet used by task execution."}</p>
    {error && <p role="alert">{error}</p>}
    {state && <fieldset disabled={busy}>
      <legend>{draft.id ? (zh ? "编辑配置" : "Edit profile") : (zh ? "新增配置" : "Add profile")}</legend>
      {(["name", "baseUrl", "model"] as const).map((field, index) =>
        <label className="form-row" key={field}>
          <span>{(zh ? ["名称", "服务地址", "模型 ID"] : ["Name", "Service URL", "Model ID"])[index]}</span>
          <input value={draft[field]} onChange={e => setDraft({ ...draft, [field]: e.target.value })} />
        </label>)}
      <label className="form-row">
        <span>{zh ? "能力" : "Capability"}</span>
        <select value={draft.capability} onChange={e => setDraft({ ...draft, capability: e.target.value as EndpointProfile["capability"] })}>
          {capabilities.map(capability => <option key={capability}>{capability}</option>)}
        </select>
      </label>
      <label className="form-row">
        <span>{zh ? "API Key（编辑时留空可保留同源密钥）" : "API key (leave blank to keep a key for the same origin)"}</span>
        <input type="password" autoComplete="new-password" value={key} onChange={e => setKey(e.target.value)} />
      </label>
      <button type="button" onClick={async () => {
        if (await change({ ...draft, type: "save", key })) { setDraft(empty); setKey(""); }
      }}>{zh ? "保存配置" : "Save profile"}</button>
      {draft.id && <button type="button" onClick={() => { setDraft(empty); setKey(""); }}>{zh ? "取消编辑" : "Cancel edit"}</button>}
    </fieldset>}
    {state?.profiles.map(profile => <div className="form-row" key={profile.id}>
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
  </section>;
}
