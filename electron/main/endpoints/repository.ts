import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { capabilities, type Capability, type EndpointProfile, type EndpointState } from "../../shared/apiEndpoints";

type Snapshot = Omit<EndpointState, "profiles"> & {
  profiles: (EndpointProfile & { ciphertext?: string })[];
};

export class EndpointRepository {
  constructor(private readonly path: string, private readonly encrypt: (key: string) => Buffer) {}

  private read(): Snapshot {
    try {
      return JSON.parse(readFileSync(this.path, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return { revision: 0, profiles: [], defaults: {} };
    }
  }

  list(): EndpointState {
    const state = this.read();
    return { ...state, profiles: state.profiles.map(({ ciphertext, ...profile }) => profile) };
  }

  change(revision: number, operation: unknown): EndpointState {
    const state = this.read();
    if (revision !== state.revision) throw new Error("CONFIG_CONFLICT");
    if (!operation || typeof operation !== "object") throw new Error("INVALID_CONFIG");
    const input = operation as Record<string, unknown>;
    const existing = state.profiles.find(profile => profile.id === input.id);
    if (input.type === "save") {
      if (input.id !== undefined && !existing) throw new Error("INVALID_CONFIG");
      const name = field(input.name, 80);
      const model = field(input.model, 250);
      const capability = input.capability as Capability;
      if (!capabilities.includes(capability) || typeof input.enabled !== "boolean") throw new Error("INVALID_CONFIG");
      const baseUrl = connectionUrl(field(input.baseUrl, 2048));
      const key = input.key === undefined || input.key === "" ? undefined : field(input.key, 8192);
      const ciphertext = key ? this.encrypt(key).toString("base64")
        : existing && new URL(existing.baseUrl).origin === new URL(baseUrl).origin ? existing.ciphertext : undefined;
      const profile = { id: existing?.id ?? randomUUID(), name, model, capability, baseUrl, enabled: input.enabled, ciphertext };
      state.profiles = state.profiles.filter(item => item.id !== profile.id).concat(profile);
    } else if (input.type === "delete" && existing) {
      state.profiles = state.profiles.filter(item => item.id !== existing.id);
    } else if (input.type === "default" && existing?.enabled) {
      state.defaults[existing.capability] = existing.id;
    } else {
      throw new Error("INVALID_CONFIG");
    }
    for (const capability of capabilities) {
      if (!state.profiles.some(profile => profile.id === state.defaults[capability] && profile.capability === capability && profile.enabled)) {
        delete state.defaults[capability];
      }
    }
    state.revision++;
    const temp = this.path + "." + randomUUID();
    try {
      writeFileSync(temp, JSON.stringify(state), { mode: 0o600, flag: "wx", flush: true });
      renameSync(temp, this.path);
    } finally {
      rmSync(temp, { force: true });
    }
    return this.list();
  }
}

function field(input: unknown, max: number): string {
  if (typeof input !== "string" || !input.trim() || input.length > max || /[\x00-\x1f\x7f]/.test(input)) {
    throw new Error("INVALID_CONFIG");
  }
  return input.trim();
}

function connectionUrl(input: string): string {
  let url: URL;
  try { url = new URL(input); } catch { throw new Error("INVALID_CONFIG"); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) || url.username || url.password || url.search || url.hash) {
    throw new Error("INVALID_CONFIG");
  }
  return url.href;
}
