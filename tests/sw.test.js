import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = await readFile(new URL("../sw.js", import.meta.url), "utf8");

function worker(scope) {
  const listeners = new Map();
  const files = new Map();
  const foreignCache = "onemore:https://example.test/unrelated/:v1";
  const oldCache = `onemore:${scope}:v1`;
  const legacyCache = `daymark:${scope}:v5`;
  const deleted = []; 
  let claimed = false;
  let skippedWaiting = false;
  runInNewContext(source, {
    self: {
      registration: { scope },
      addEventListener: (type, handler) => listeners.set(type, handler),
      clients: { claim: async () => { claimed = true; } },
      skipWaiting: async () => { skippedWaiting = true; },
    },
    URL, Request,
    fetch: async () => { throw new Error("offline"); },
    caches: {
      open: async () => ({
        addAll: async (requests) => { for (const { url } of requests) files.set(url, `cached ${url}`); },
        match: async (url) => files.get(url),
      }),
      keys: async () => [oldCache, legacyCache, foreignCache],
      delete: async (key) => { deleted.push(key); },
    },
  });
  return {
    files, deleted, oldCache, legacyCache, claimed: () => claimed, skippedWaiting: () => skippedWaiting,
    lifecycle: (type) => new Promise((resolve) => listeners.get(type)({ waitUntil: resolve })),
    request: (url, mode = "navigate", method = "GET") => {
      let response;
      listeners.get("fetch")({ request: { url, mode, method }, respondWith: (value) => { response = value; } });
      return response;
    },
  };
}

for (const scope of ["https://example.test/", "https://example.test/track/"]) {
  test(`offline app shell and deep links at ${scope}`, async () => {
    const sw = worker(scope);
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    assert.ok(sw.skippedWaiting());
    assert.ok(sw.claimed());
    assert.deepEqual(sw.deleted, [sw.oldCache, sw.legacyCache]);
    assert.ok(sw.files.has(`${scope}manifest.webmanifest`));
    assert.ok(sw.files.has(`${scope}icons/icon-512.png`));
    const cachedPage = `cached ${scope}index.html`;
    assert.equal(await sw.request(scope), cachedPage);
    assert.equal(await sw.request(`${scope}?offline=1#progress`), cachedPage);
    assert.equal(await sw.request(`${scope}index.html#history/abc`), cachedPage);
    assert.equal(await sw.request(`${scope}app.js?v=2`, "same-origin"), `cached ${scope}app.js`);
    assert.equal(await sw.request(`${scope}emoji.js`, "same-origin"), `cached ${scope}emoji.js`);
    assert.equal(await sw.request(`${scope}emoji-data.js`, "same-origin"), `cached ${scope}emoji-data.js`);
    assert.equal(await sw.request(`${scope}auto-backup.js`, "same-origin"), `cached ${scope}auto-backup.js`);
    assert.equal(sw.request(`${scope}unknown`), undefined);
    assert.equal(sw.request(`https://unrelated.test/`), undefined);
    assert.equal(sw.request(scope, "navigate", "POST"), undefined);
  });
}
