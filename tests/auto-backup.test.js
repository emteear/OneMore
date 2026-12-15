import assert from "node:assert/strict";
import test from "node:test";
import { BackupError, createAutoBackup, parseBackupUrl, uploadWorker } from "../auto-backup.js";

const config = { url: "https://onemore.example.com/backup", token: "a".repeat(64) };
const snapshot = '{"version":1,"groups":{},"activities":[],"logs":[]}';

test("derives the upload URL without accepting insecure or unrelated routes", () => {
  assert.equal(parseBackupUrl("https://onemore.example.com"), config.url);
  assert.equal(parseBackupUrl("https://onemore.example.com/backup/"), config.url);
  assert.equal(parseBackupUrl("http://onemore.example.com/backup"), null);
  assert.equal(parseBackupUrl("https://onemore.example.com/something/mcp"), null);
  assert.equal(parseBackupUrl("http://localhost:8787"), "http://localhost:8787/backup");
});

test("uploads the snapshot to the Worker without putting the key in the URL or body", async () => {
  const calls = [];
  const result = await uploadWorker(config, () => snapshot, {
    async request(url, options) {
      calls.push({ url, options });
      return new Response(null, { status: 204 });
    },
  });
  assert.equal(result, snapshot);
  assert.equal(calls.length, 1);
  const [{ url, options }] = calls;
  assert.equal(url, config.url);
  assert.equal(options.headers.Authorization, `Bearer ${config.token}`);
  assert.equal(options.redirect, "error");
  assert.equal(options.method, "PUT");
  assert.equal(options.body, snapshot);
});

test("does not upload missing local data", async () => {
  assert.equal(await uploadWorker(config, () => null, {
    request: async () => assert.fail("Missing data must not replace the remote backup"),
  }), null);
});

test("honors Worker retry delays and reports invalid credentials", async () => {
  await assert.rejects(uploadWorker(config, () => snapshot, {
    request: async () => new Response(null, { status: 429, headers: { "Retry-After": "100" } }),
  }), (error) => error.retryMs === 100_000);
  await assert.rejects(uploadWorker(config, () => snapshot, {
    request: async () => new Response(null, { status: 401 }),
  }), /Check its URL and upload key/);
});

function harness(overrides = {}) {
  const status = [];
  const timers = new Map();
  const uploaded = [];
  let nextTimer = 0;
  const browser = { online: true, snapshot: null };
  const backup = createAutoBackup({
    readSnapshot: () => browser.snapshot,
    onStatus: (message) => status.push(message),
    upload: async (_config, read) => {
      const current = read();
      uploaded.push(current);
      return current;
    },
    online: () => browser.online,
    withLock: (_id, _signal, run) => run(),
    schedule(fn, delay) {
      timers.set(++nextTimer, { fn, delay });
      return nextTimer;
    },
    cancel: (id) => timers.delete(id),
    ...overrides,
  });
  return {
    status, uploaded, browser, backup, timers,
    run() {
      const [id, timer] = timers.entries().next().value;
      timers.delete(id);
      return timer.fn();
    },
  };
}

test("backs up only after opt-in and resumes with the newest local data when online", async () => {
  const { backup, browser, timers, uploaded, status, run } = harness();
  backup.queue();
  assert.equal(timers.size, 0);
  backup.configure(config);
  await run();
  assert.match(status.at(-1), /No local data/);
  browser.online = false;
  browser.snapshot = "first";
  backup.queue();
  browser.snapshot = "second";
  backup.queue();
  assert.equal(timers.size, 0);
  assert.match(status.at(-1), /Offline/);
  browser.online = true;
  backup.resume();
  await run();
  assert.deepEqual(uploaded, ["second"]);
  assert.match(status.at(-1), /up to date/);
});

test("queues a follow-up when data changes during an upload", async () => {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  const copies = [];
  const { backup, browser, run } = harness({
    async upload(_config, read) {
      const copy = read();
      copies.push(copy);
      if (copies.length === 1) await waiting;
      return copy;
    },
  });
  browser.snapshot = "first";
  backup.configure(config);
  const first = run();
  browser.snapshot = "second";
  backup.queue();
  release();
  await first;
  await run();
  assert.deepEqual(copies, ["first", "second"]);
});

test("delays transient retries and stops retrying after backup is turned off", async () => {
  const { backup, browser, timers, status, run } = harness({
    upload: async () => { throw new BackupError("Try again later", 30_000); },
  });
  browser.snapshot = snapshot;
  backup.configure(config);
  await run();
  assert.equal(status.at(-1), "Try again later");
  backup.queue();
  assert.ok([...timers.values()][0].delay > 20_000);
  backup.configure(null);
  backup.resume();
  assert.equal(status.at(-1), "Off");
  assert.equal(timers.size, 0);
});
