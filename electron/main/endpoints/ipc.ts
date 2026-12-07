import { app, ipcMain, safeStorage, type IpcMainInvokeEvent } from "electron";
import { join } from "node:path";
import { getMainWindow } from "../window";
import { EndpointRepository } from "./repository";

export function setupEndpointIPC(): void {
  const repository = new EndpointRepository(join(app.getPath("userData"), "api-endpoint-profiles.json"), key => {
    if (!safeStorage.isEncryptionAvailable() || (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")) {
      throw new Error("VAULT_LOCKED");
    }
    return safeStorage.encryptString(key);
  });
  function handle(event: IpcMainInvokeEvent, action: () => unknown) {
    const contents = getMainWindow()?.webContents;
    const frame = event.senderFrame;
    if (!contents || event.sender !== contents || frame !== contents.mainFrame || !frame ||
        !/^http:\/\/(localhost|127\.0\.0\.1):\d+\//.test(frame.url)) {
      return { ok: false, error: "FORBIDDEN" };
    }
    try {
      return { ok: true, data: action() };
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      return { ok: false, error: ["CONFIG_CONFLICT", "INVALID_CONFIG", "VAULT_LOCKED"].includes(code) ? code : "STORAGE_ERROR" };
    }
  }
  ipcMain.handle("api-endpoints:list", event => handle(event, () => repository.list()));
  ipcMain.handle("api-endpoints:change", (event, revision, operation) =>
    handle(event, () => repository.change(revision, operation)));
}
