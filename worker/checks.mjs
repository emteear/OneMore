import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { uploadWorker } from "../auto-backup.js";
import worker from "./app.js";
import { activityStats } from "./onemore.js";

const origin = "https://onemore.example.com";
const readKey = "a".repeat(64);
const writeKey = "b".repeat(64);
const config = { url: origin, token: writeKey };
const snapshot = {
  version: 1,
  timeZone: "America/Los_Angeles",
  groups: { blue: "Wellness" },
  activities: [{ id: "water", name: "Water", icon: "💧", color: "blue", step: 1, target: 8, period: "day" }],
  logs: [
    { id: "previous", activityId: "water", amount: 1, at: Date.parse("2026-12-01T07:59:59Z") },
    { id: "start", activityId: "water", amount: 2, at: Date.parse("2026-12-01T08:00:00Z") },
    { id: "last", activityId: "water", amount: 3, at: Date.parse("2027-01-01T07:59:59Z") },
    { id: "next", activityId: "water", amount: 4, at: Date.parse("2027-01-01T08:00:00Z") },
  ],
  notes: [
    { id: "november", date: "2026-11-30", text: "Previous month", at: Date.parse("2026-11-30T20:00:00Z") },
    { id: "day", date: "2026-12-07", text: "Skipping day due to plague", at: Date.parse("2026-12-07T20:00:00Z") },
    { id: "water-note", activityId: "water", date: "2026-12-07", text: "Upped target as getting too easy", at: Date.parse("2026-12-07T21:00:00Z") },
    { id: "january", date: "2027-01-01", text: "Next month", at: Date.parse("2027-01-01T20:00:00Z") },
  ],
};

function harness({ storage = true } = {}) {
  const saved = new Map();
  let writes = 0;
  const env = {
    MCP_READ_KEY: readKey,
    BACKUP_WRITE_KEY: writeKey,
    BACKUPS: storage ? {
      async get(key, format) {
        return format === "json" ? JSON.parse(saved.get(key) ?? "null") : saved.get(key);
      },
      async put(key, value) { saved.set(key, value); writes++; },
    } : undefined,
  };
  const request = (url, options) => worker.fetch(new Request(url, options), env);
  return { request, writes: () => writes };
}

test("the MCP client can discover a read-only tool and run the connection probe without KV", async () => {
  const { request } = harness({ storage: false });
  const client = new Client({ name: "test", version: "1.0.0" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/${readKey}/mcp`), { fetch: request }));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(({ name }) => name), [
      "get_activity", "get_activity_stats",
      "strava_get_athlete", "strava_get_activities", "strava_get_activity", "strava_get_stats", "strava_get_activity_streams",
    ]);
    assert.equal(tools[0].annotations.readOnlyHint, true);
    assert.equal(tools[1].annotations.readOnlyHint, true);
    assert.equal(tools.find(({ name }) => name === "strava_get_athlete").annotations.readOnlyHint, true);
    const result = await client.callTool({ name: "get_activity", arguments: {} });
    assert.equal(result.structuredContent.connectionProbe, "mcp-orchid-51283");
    const stats = await client.callTool({ name: "get_activity_stats", arguments: {} });
    assert.equal(stats.structuredContent.connectionProbe, "mcp-orchid-51283");
  } finally {
    await client.close();
  }
});

test("OneMore can retrieve a restorable backup and MCP can read a paged month in the device's time zone", async () => {
  const { request, writes } = harness();
  await uploadWorker(config, () => JSON.stringify(snapshot), { request });
  assert.equal(writes(), 1);
  const download = await request(`${origin}/backup`, { headers: { Authorization: `Bearer ${writeKey}` } });
  assert.match(download.headers.get("Content-Disposition"), /attachment/);
  assert.deepEqual((await download.json()).logs, snapshot.logs);
  const client = new Client({ name: "test", version: "1.0.0" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/${readKey}/mcp`), { fetch: request }));
    const callPage = async (offset = 0) => (await client.callTool({
      name: "get_activity", arguments: { month: "2026-12", offset, limit: 1 },
    })).structuredContent;
    const page = await callPage();
    assert.equal(page.totalEntries, 2);
    assert.equal(page.nextOffset, 1);
    assert.equal(page.entries[0].id, "start");
    assert.equal(page.entries[0].group, "Wellness");
    assert.deepEqual(page.notes.map(({ id }) => id), ["day", "water-note"]);
    assert.equal(page.notes[0].text, "Skipping day due to plague");
    assert.equal(page.notes[1].activity, "Water");
    const last = await callPage(page.nextOffset);
    assert.equal(last.entries[0].id, "last");
    assert.equal(last.nextOffset, null);
    assert.deepEqual(last.notes.map(({ id }) => id), ["day", "water-note"]);
    const stats = (await client.callTool({ name: "get_activity_stats", arguments: {} })).structuredContent;
    const expected = activityStats(snapshot);
    assert.equal(stats.timeZone, "America/Los_Angeles");
    assert.equal(stats.today, expected.today);
    assert.deepEqual(stats.activities, expected.activities);
    assert.equal(stats.activities[0].name, "Water");
    assert.equal(stats.activities[0].group, "Wellness");
  } finally {
    await client.close();
  }
});

test("activity stats use the backup time zone and the same gap rules as the tiles", () => {
  const now = new Date("2026-12-25T07:30:00Z");
  const stats = activityStats({
    ...snapshot,
    activities: [
      { id: "water", name: "Water", icon: "💧", color: "blue", step: 1, target: 8, period: "day", targetType: "goal", createdAt: Date.parse("2026-12-20T20:00:00Z") },
      { id: "wine", name: "Wine", icon: "🍷", color: "rose", step: 1, target: 2, period: "day", targetType: "limit", createdAt: Date.parse("2026-12-20T20:00:00Z") },
    ],
    logs: [{ id: "water-log", activityId: "water", amount: 8, at: Date.parse("2026-12-24T07:30:00Z") }],
  }, now);
  assert.equal(stats.today, "2026-12-24");
  assert.deepEqual(stats.activities.map(({ id, gapDays, longestGapDays, badge, amount, status }) => (
    { id, gapDays, longestGapDays, badge, amount, status }
  )), [
    { id: "water", gapDays: 0, longestGapDays: 3, badge: null, amount: 0, status: "in-progress" },
    { id: "wine", gapDays: 5, longestGapDays: 5, badge: null, amount: 0, status: "under" },
  ]);
});

test("read and write use separate keys, CORS permits browser uploads, and invalid backups are not stored", async () => {
  const { request, writes } = harness();
  assert.equal((await request(`${origin}/${writeKey}/mcp`, { method: "POST" })).status, 404);
  const put = (token, body) => request(`${origin}/backup`, {
    method: "PUT", headers: { Authorization: `Bearer ${token}` }, body,
  });
  assert.equal((await put(readKey, JSON.stringify(snapshot))).status, 401);
  assert.equal((await request(`${origin}/backup`, { headers: { Authorization: `Bearer ${readKey}` } })).status, 401);
  assert.equal((await put(writeKey, "{}")).status, 400);
  assert.equal((await put(writeKey, JSON.stringify({ ...snapshot, timeZone: "invalid" }))).status, 400);
  assert.equal(writes(), 0);
  const preflight = await request(`${origin}/backup`, { method: "OPTIONS" });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("Access-Control-Allow-Headers"), /Authorization/i);
});
