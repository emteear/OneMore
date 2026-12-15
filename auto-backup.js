export const BACKUP_SETTINGS_KEY = "onemore.workerBackup.v1";
export const validBackupKey = /^[a-f\d]{64}$/i;

export function parseBackupUrl(value) {
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
    if (url.username || url.password || url.search || url.hash || !/^\/(?:backup\/?)?$/.test(url.pathname)) return null;
    return `${url.origin}/backup`;
  } catch {
    return null;
  }
}

export class BackupError extends Error {
  constructor(message, retryMs = null) {
    super(message);
    this.retryMs = retryMs;
  }
}

export async function uploadWorker(config, readSnapshot, { request = fetch, signal } = {}) {
  const url = parseBackupUrl(config.url);
  if (!url || !validBackupKey.test(config.token)) throw new BackupError("Check the Worker URL and upload key.");
  const snapshot = readSnapshot();
  if (snapshot === null) return null;
  const response = await request(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.token}` },
    signal, cache: "no-store", credentials: "omit", redirect: "error", body: snapshot,
  });
  if (response.status === 204) return snapshot;
  const { status } = response;
  if (status === 429 || status >= 500) {
    const retry = Math.max(30_000, Number(response.headers.get("Retry-After")) * 1000 || 0);
    throw new BackupError("Cloud backup is temporarily unavailable. OneMore will retry.", retry);
  }
  if ([401, 403, 404].includes(status)) throw new BackupError("The Worker refused the backup. Check its URL and upload key.");
  if (status === 413) throw new BackupError("This backup is too large for the Worker.");
  throw new BackupError(`The Worker rejected the backup (HTTP ${status}).`);
}

export function createAutoBackup({
  readSnapshot, onStatus, upload = uploadWorker,
  online = () => navigator.onLine,
  withLock = (id, signal, run) => globalThis.navigator?.locks?.request(`onemore.backup:${id}`, { signal }, run) ?? run(),
  schedule = setTimeout, cancel = clearTimeout,
}) {
  let config, timer, active;
  let pending = false;
  let paused = false;
  let retryAt = 0;

  function queue({ immediate = false, manual = false } = {}) {
    if (!config || (paused && !manual)) return;
    pending = true;
    if (manual) paused = false;
    if (active) return;
    cancel(timer);
    if (!online()) {
      onStatus("Offline. OneMore will back up when you reconnect.");
      return;
    }
    if (retryAt <= Date.now()) onStatus("Checking backup…");
    timer = schedule(run, Math.max(retryAt - Date.now(), immediate ? 0 : 1500));
  }

  async function run() {
    if (!config || !pending || active) return;
    if (!online()) {
      onStatus("Offline. OneMore will back up when you reconnect.");
      return;
    }
    const current = config;
    const controller = new AbortController();
    active = controller;
    pending = false;
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      await withLock(current.url, controller.signal, async () => {
        if (readSnapshot() === null) {
          onStatus("No local data to back up yet.");
          return;
        }
        onStatus("Backing up…");
        const uploaded = await upload(current, readSnapshot, { signal: controller.signal });
        if (current === config) onStatus(uploaded === null ? "No local data to back up yet." : "Backup is up to date.");
      });
      if (current === config) retryAt = 0;
    } catch (error) {
      if (current !== config) return;
      const recoverable = !(error instanceof BackupError) || error.retryMs !== null;
      paused = !recoverable;
      pending = recoverable;
      if (recoverable) retryAt = Date.now() + (error.retryMs ?? 30_000);
      onStatus(error instanceof BackupError ? error.message : "Couldn’t reach the backup Worker. OneMore will retry.");
    } finally {
      clearTimeout(timeout);
      active = null;
      if (pending && !paused) queue();
    }
  }

  return {
    queue,
    resume() {
      if (pending) queue({ immediate: true });
    },
    configure(next) {
      if (config?.url === next?.url && config?.token === next?.token) return;
      cancel(timer);
      active?.abort();
      config = next;
      pending = paused = false;
      retryAt = 0;
      if (config) queue({ immediate: true });
      else onStatus("Off");
    },
  };
}
