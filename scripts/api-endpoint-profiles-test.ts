import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { EndpointRepository } from "../electron/main/endpoints/repository";

test("profiles persist without exposing credentials and keep independent capability defaults", () => {
  const dir = mkdtempSync(join(tmpdir(), "promptman-endpoints-"));
  try {
    const file = join(dir, "profiles.json");
    const encrypt = (key: string) => {
      assert.equal(key, "fixture-secret");
      return Buffer.from("encrypted-fixture");
    };
    const repo = new EndpointRepository(file, encrypt);
    const draft = { type: "save", name: "Work", model: "model", baseUrl: "https://example.test/v1", enabled: true };
    let state = repo.change(0, { ...draft, capability: "vision.understand", key: "fixture-secret" });
    const vision = state.profiles[0];
    assert.equal("ciphertext" in vision, false);
    assert.doesNotMatch(readFileSync(file, "utf8"), /fixture-secret/);
    state = repo.change(state.revision, { ...draft, capability: "audio.transcribe" });
    const audio = state.profiles[1];
    state = repo.change(state.revision, { type: "default", id: vision.id });
    state = repo.change(state.revision, { type: "default", id: audio.id });
    assert.deepEqual(new EndpointRepository(file, encrypt).list().defaults, {
      "vision.understand": vision.id, "audio.transcribe": audio.id,
    });
    assert.throws(() => repo.change(0, { type: "delete", id: vision.id }), /CONFIG_CONFLICT/);
    assert.throws(() => repo.change(state.revision, { ...draft, capability: "vision.understand", baseUrl: "http://example.test" }), /INVALID_CONFIG/);
    state = repo.change(state.revision, { ...vision, type: "save", enabled: false, baseUrl: "https://other.test" });
    assert.deepEqual(state.defaults, { "audio.transcribe": audio.id });
    assert.doesNotMatch(readFileSync(file, "utf8"), new RegExp(Buffer.from("encrypted-fixture").toString("base64")));
    state = repo.change(state.revision, { type: "delete", id: audio.id });
    assert.deepEqual(state.defaults, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
