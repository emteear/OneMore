import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import worker from "./app.js";
import { mapActivitySummary, mapStreams } from "./strava.js";
import { createMemoryStorage, createStravaAuth } from "./strava-tokens.js";

const origin = "https://onemore.example.com";
const readKey = "a".repeat(64);
const writeKey = "b".repeat(64);
const clientId = "12345";
const clientSecret = "strava-client-secret";

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function harness({ tokens, fetchImpl } = {}) {
  const storage = createMemoryStorage();
  const env = {
    MCP_READ_KEY: readKey,
    BACKUP_WRITE_KEY: writeKey,
    STRAVA_CLIENT_ID: clientId,
    STRAVA_CLIENT_SECRET: clientSecret,
  };
  const auth = createStravaAuth(storage, env);
  env.STRAVA_AUTH = { getByName: () => auth };
  if (tokens) storage.put("tokens", tokens);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl ?? originalFetch;
  const request = (url, options) => worker.fetch(new Request(url, options), env);
  return {
    auth, storage, request,
    restore() { globalThis.fetch = originalFetch; },
  };
}

const liveTokens = {
  accessToken: "access-token-value",
  refreshToken: "refresh-token-value",
  expiresAt: Math.floor(Date.now() / 1000) + 10_000,
  athleteId: "42",
  athleteName: "Ada Lovelace",
  scopes: ["read", "activity:read_all"],
};

test("activity and stream mapping use consistent metric units and string IDs", () => {
  const activity = mapActivitySummary({
    id: 9007199254740993, id_str: "9007199254740993", name: "Morning Run", sport_type: "Run",
    distance: 5012.3, moving_time: 1500, elapsed_time: 1600, average_speed: 3.34, total_elevation_gain: 42,
  });
  assert.equal(activity.id, "9007199254740993");
  assert.equal(activity.distanceMeters, 5012.3);
  assert.equal(activity.averageSpeedMetersPerSecond, 3.34);
  const streams = mapStreams({
    heartrate: { data: [120, 130, 140], original_size: 3, resolution: "high", series_type: "time" },
    velocity_smooth: { data: [0, 2.5], original_size: 2, resolution: "high", series_type: "time" },
    altitude: { data: [10, 12, 11], original_size: 3, resolution: "high", series_type: "distance" },
  }, 2);
  assert.deepEqual(streams.heartrate.data, [120, 140]);
  assert.equal(streams.heartrate.units, "bpm");
  assert.equal(streams.altitude.units, "meters");
  assert.deepEqual(streams.paceSecondsPerKm.data, [null, 400]);
});

test("concurrent token refresh is serialized and stores the rotated refresh token", async () => {
  let refreshes = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), "https://www.strava.com/oauth/token");
    const body = new URLSearchParams(options.body);
    assert.equal(body.get("grant_type"), "refresh_token");
    assert.equal(body.get("refresh_token"), refreshes === 0 ? "refresh-token-value" : "refresh-token-next");
    refreshes++;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return json({
      access_token: `access-${refreshes}`,
      refresh_token: "refresh-token-next",
      expires_at: Math.floor(Date.now() / 1000) + 21_600,
    });
  };
  try {
    const storage = createMemoryStorage();
    await storage.put("tokens", { ...liveTokens, expiresAt: Math.floor(Date.now() / 1000) + 30 });
    const auth = createStravaAuth(storage, { STRAVA_CLIENT_ID: clientId, STRAVA_CLIENT_SECRET: clientSecret });
    const [first, second] = await Promise.all([auth.getAccessToken(), auth.getAccessToken()]);
    assert.equal(refreshes, 1);
    assert.equal(first.accessToken, "access-1");
    assert.equal(second.accessToken, "access-1");
    assert.equal((await storage.get("tokens")).refreshToken, "refresh-token-next");
    const status = await auth.status();
    assert.equal(status.connected, true);
    assert.equal(JSON.stringify(status).includes("access-"), false);
    assert.equal(JSON.stringify(status).includes("refresh-"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Strava MCP tools return mapped data and hide credentials", async () => {
  const calls = [];
  const { request, restore } = harness({
    tokens: liveTokens,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), authorization: options.headers.Authorization });
      const path = new URL(url).pathname;
      if (path.endsWith("/athlete")) {
        return json({ id: 42, id_str: "42", firstname: "Ada", lastname: "Lovelace", city: "London", weight: 60 });
      }
      if (path.endsWith("/athlete/activities")) {
        return json([
          { id: 1, id_str: "1", name: "Morning Run", sport_type: "Run", distance: 5000, moving_time: 1500, elapsed_time: 1500, average_speed: 3.3 },
          { id: 2, id_str: "2", name: "Evening Ride", sport_type: "Ride", distance: 20000, moving_time: 3600, elapsed_time: 3700, average_speed: 5.5 },
        ]);
      }
      if (path.endsWith("/activities/1")) {
        return json({
          id: 1, id_str: "1", name: "Morning Run", sport_type: "Run", distance: 5000, moving_time: 1500,
          elapsed_time: 1500, calories: 320, description: "Easy", laps: [{ name: "Lap 1", distance: 1000, moving_time: 300, elapsed_time: 300 }],
        });
      }
      if (path.endsWith("/athletes/42/stats")) {
        return json({
          biggest_ride_distance: 100000, biggest_climb_elevation_gain: 800,
          recent_run_totals: { count: 3, distance: 15000, moving_time: 4500, elapsed_time: 4600, elevation_gain: 80, achievement_count: 1 },
        });
      }
      if (path.endsWith("/activities/1/streams")) {
        return json({
          heartrate: { data: [140, 142], original_size: 2, resolution: "high", series_type: "time" },
          cadence: { data: [80, 82], original_size: 2, resolution: "high", series_type: "time" },
          altitude: { data: [12, 14], original_size: 2, resolution: "high", series_type: "distance" },
          velocity_smooth: { data: [3, 3.2], original_size: 2, resolution: "high", series_type: "time" },
        });
      }
      return json({ message: "not mocked" }, 500);
    },
  });
  const client = new Client({ name: "test", version: "1.0.0" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/${readKey}/mcp`), { fetch: request }));
    const athlete = (await client.callTool({ name: "strava_get_athlete", arguments: {} })).structuredContent;
    assert.equal(athlete.athlete.firstName, "Ada");
    assert.equal(athlete.athlete.weightKg, 60);
    const activities = (await client.callTool({
      name: "strava_get_activities", arguments: { sportType: "Run", after: "2026-12-01", perPage: 30 },
    })).structuredContent;
    assert.equal(activities.activities.length, 1);
    assert.equal(activities.activities[0].sportType, "Run");
    assert.equal(activities.activities[0].distanceMeters, 5000);
    const activity = (await client.callTool({ name: "strava_get_activity", arguments: { id: "1" } })).structuredContent;
    assert.equal(activity.activity.calories, 320);
    assert.equal(activity.activity.laps[0].distanceMeters, 1000);
    const stats = (await client.callTool({ name: "strava_get_stats", arguments: {} })).structuredContent;
    assert.equal(stats.stats.recent.run.distanceMeters, 15000);
    const streams = (await client.callTool({ name: "strava_get_activity_streams", arguments: { id: "1" } })).structuredContent;
    assert.equal(streams.streams.heartrate.units, "bpm");
    assert.equal(streams.streams.cadence.units, "rpm");
    const dumped = JSON.stringify({ athlete, activities, activity, stats, streams });
    assert.equal(dumped.includes("access-token-value"), false);
    assert.equal(dumped.includes("refresh-token-value"), false);
    assert.equal(dumped.includes(clientSecret), false);
    assert.ok(calls.every(({ authorization }) => authorization === "Bearer access-token-value"));
  } finally {
    await client.close();
    restore();
  }
});

test("Strava tools report a missing connection and rate limits", async () => {
  const disconnected = harness({
    fetchImpl: async () => json({ message: "should not be called" }, 500),
  });
  const client = new Client({ name: "test", version: "1.0.0" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/${readKey}/mcp`), { fetch: disconnected.request }));
    const missing = await client.callTool({ name: "strava_get_athlete", arguments: {} });
    assert.equal(missing.isError, true);
    assert.match(missing.structuredContent.error, /not connected/i);
  } finally {
    await client.close();
    disconnected.restore();
  }

  const limited = harness({
    tokens: liveTokens,
    fetchImpl: async () => json({ message: "Rate Limit Exceeded" }, 429, {
      "X-RateLimit-Limit": "200,2000", "X-RateLimit-Usage": "200,200",
    }),
  });
  const limitedClient = new Client({ name: "test", version: "1.0.0" });
  try {
    await limitedClient.connect(new StreamableHTTPClientTransport(new URL(`${origin}/${readKey}/mcp`), { fetch: limited.request }));
    const result = await limitedClient.callTool({ name: "strava_get_athlete", arguments: {} });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.status, 429);
    assert.ok(result.structuredContent.retryAfterSeconds >= 1);
  } finally {
    await limitedClient.close();
    limited.restore();
  }
});

test("the Strava connect page starts OAuth, the callback stores tokens, and disconnect clears them", async () => {
  const { request, auth, storage, restore } = harness({
    fetchImpl: async (url, options) => {
      const href = String(url);
      if (href === "https://www.strava.com/oauth/token") {
        const body = new URLSearchParams(options.body);
        assert.equal(body.get("grant_type"), "authorization_code");
        assert.equal(body.get("code"), "auth-code");
        assert.equal(body.get("client_secret"), clientSecret);
        return json({
          access_token: "access-token-value",
          refresh_token: "refresh-token-value",
          expires_at: Math.floor(Date.now() / 1000) + 21_600,
          scope: "read activity:read_all",
          athlete: { id: 42, id_str: "42", firstname: "Ada", lastname: "Lovelace" },
        });
      }
      if (href === "https://www.strava.com/oauth/revoke") {
        assert.match(options.headers.Authorization, /^Basic /);
        return new Response(null, { status: 200 });
      }
      return json({ message: "not mocked" }, 500);
    },
  });
  try {
    assert.equal((await request(`${origin}/${writeKey}/strava`)).status, 404);
    const page = await request(`${origin}/${readKey}/strava`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Connect Strava/);

    const start = await request(`${origin}/${readKey}/strava/connect`, { redirect: "manual" });
    assert.equal(start.status, 302);
    const authorize = new URL(start.headers.get("Location"));
    assert.equal(authorize.origin + authorize.pathname, "https://www.strava.com/oauth/authorize");
    assert.equal(authorize.searchParams.get("scope"), "read,activity:read_all");
    assert.equal(authorize.searchParams.get("redirect_uri"), `${origin}/strava/callback`);
    assert.equal(authorize.searchParams.get("client_id"), clientId);
    assert.equal(authorize.href.includes(clientSecret), false);

    const callback = await request(`${origin}/strava/callback?code=auth-code&scope=read,activity:read_all&state=${authorize.searchParams.get("state")}`);
    assert.equal(callback.status, 200);
    assert.match(await callback.text(), /Strava connected/);
    const saved = await storage.get("tokens");
    assert.equal(saved.athleteName, "Ada Lovelace");
    const status = await auth.status();
    assert.equal(status.connected, true);
    assert.equal(JSON.stringify(status).includes("access-token-value"), false);

    const connected = await request(`${origin}/${readKey}/strava`);
    assert.match(await connected.text(), /Ada Lovelace/);
    const disconnect = await request(`${origin}/${readKey}/strava/disconnect`, { method: "POST", redirect: "manual" });
    assert.equal(disconnect.status, 303);
    assert.equal((await auth.status()).connected, false);
    assert.equal(await storage.get("tokens"), undefined);
  } finally {
    restore();
  }
});

test("OAuth callback rejects a forged state and MCP still hides Strava secrets when tools fail", async () => {
  const { request, restore } = harness();
  try {
    const forged = await request(`${origin}/strava/callback?code=auth-code&state=deadbeefdeadbeefdeadbeefdeadbeef.9999999999.${"ab".repeat(32)}`);
    assert.equal(forged.status, 400);
    const client = new Client({ name: "test", version: "1.0.0" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/${readKey}/mcp`), { fetch: request }));
      const result = await client.callTool({ name: "strava_get_athlete", arguments: {} });
      const text = JSON.stringify(result);
      assert.equal(text.includes(clientSecret), false);
      assert.equal(text.includes("refresh-token"), false);
    } finally {
      await client.close();
    }
  } finally {
    restore();
  }
});
