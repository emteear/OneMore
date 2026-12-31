import { z } from "zod";
import { STRAVA_AUTH_NAME, STRAVA_SCOPES, timingSafeEqual } from "./strava-tokens.js";

const API_BASE = "https://www.strava.com/api/v3";
const AUTHORIZE_URL = "https://www.strava.com/oauth/authorize";
const STREAM_KEYS = ["time", "distance", "latlng", "altitude", "velocity_smooth", "heartrate", "cadence", "watts", "temp", "moving", "grade_smooth"];
const DEFAULT_STREAM_KEYS = ["time", "distance", "altitude", "velocity_smooth", "heartrate", "cadence"];
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const encoder = new TextEncoder();
const htmlHeaders = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

function authStub(env) {
  return env.STRAVA_AUTH?.getByName(STRAVA_AUTH_NAME);
}

function toolResult(result, isError = false) {
  return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result, ...(isError ? { isError: true } : {}) };
}

function toolError(error, extra = {}) {
  return toolResult({ error, ...extra }, true);
}

function idOf(value) {
  if (value == null) return null;
  return typeof value === "string" ? value : String(value);
}

export function mapAthlete(athlete) {
  return {
    id: idOf(athlete.id_str ?? athlete.id),
    firstName: athlete.firstname ?? null,
    lastName: athlete.lastname ?? null,
    city: athlete.city ?? null,
    state: athlete.state ?? null,
    country: athlete.country ?? null,
    sex: athlete.sex ?? null,
    summit: athlete.summit ?? athlete.premium ?? null,
    measurementPreference: athlete.measurement_preference ?? null,
    weightKg: athlete.weight ?? null,
    ftpWatts: athlete.ftp ?? null,
    createdAt: athlete.created_at ?? null,
    updatedAt: athlete.updated_at ?? null,
  };
}

export function mapActivitySummary(activity) {
  return {
    id: idOf(activity.id_str ?? activity.id),
    name: activity.name,
    sportType: activity.sport_type ?? activity.type ?? null,
    startDate: activity.start_date ?? null,
    startDateLocal: activity.start_date_local ?? null,
    timezone: activity.timezone ?? null,
    distanceMeters: activity.distance ?? null,
    movingTimeSeconds: activity.moving_time ?? null,
    elapsedTimeSeconds: activity.elapsed_time ?? null,
    elevationGainMeters: activity.total_elevation_gain ?? null,
    elevationHighMeters: activity.elev_high ?? null,
    elevationLowMeters: activity.elev_low ?? null,
    averageSpeedMetersPerSecond: activity.average_speed ?? null,
    maxSpeedMetersPerSecond: activity.max_speed ?? null,
    averageHeartrateBpm: activity.average_heartrate ?? null,
    maxHeartrateBpm: activity.max_heartrate ?? null,
    averageCadenceRpm: activity.average_cadence ?? null,
    averageWatts: activity.average_watts ?? null,
    kilojoules: activity.kilojoules ?? null,
    trainer: Boolean(activity.trainer),
    commute: Boolean(activity.commute),
    private: Boolean(activity.private),
    deviceName: activity.device_name ?? null,
  };
}

export function mapActivityDetail(activity) {
  return {
    ...mapActivitySummary(activity),
    description: activity.description ?? null,
    calories: activity.calories ?? null,
    gear: activity.gear?.name ?? null,
    maxWatts: activity.max_watts ?? null,
    weightedAverageWatts: activity.weighted_average_watts ?? null,
    deviceWatts: activity.device_watts ?? null,
    workoutType: activity.workout_type ?? null,
    laps: (activity.laps ?? []).map((lap) => ({
      name: lap.name ?? null,
      distanceMeters: lap.distance ?? null,
      movingTimeSeconds: lap.moving_time ?? null,
      elapsedTimeSeconds: lap.elapsed_time ?? null,
      elevationGainMeters: lap.total_elevation_gain ?? null,
      averageSpeedMetersPerSecond: lap.average_speed ?? null,
      averageHeartrateBpm: lap.average_heartrate ?? null,
      averageCadenceRpm: lap.average_cadence ?? null,
    })),
  };
}

function mapTotals(totals) {
  if (!totals) return null;
  return {
    count: totals.count ?? 0,
    distanceMeters: totals.distance ?? 0,
    movingTimeSeconds: totals.moving_time ?? 0,
    elapsedTimeSeconds: totals.elapsed_time ?? 0,
    elevationGainMeters: totals.elevation_gain ?? 0,
    achievementCount: totals.achievement_count ?? 0,
  };
}

export function mapStats(stats) {
  return {
    biggestRideDistanceMeters: stats.biggest_ride_distance ?? null,
    biggestClimbElevationGainMeters: stats.biggest_climb_elevation_gain ?? null,
    recent: { ride: mapTotals(stats.recent_ride_totals), run: mapTotals(stats.recent_run_totals), swim: mapTotals(stats.recent_swim_totals) },
    yearToDate: { ride: mapTotals(stats.ytd_ride_totals), run: mapTotals(stats.ytd_run_totals), swim: mapTotals(stats.ytd_swim_totals) },
    allTime: { ride: mapTotals(stats.all_ride_totals), run: mapTotals(stats.all_run_totals), swim: mapTotals(stats.all_swim_totals) },
  };
}

function downsample(data, maxPoints) {
  if (!Array.isArray(data) || data.length <= maxPoints) return data ?? [];
  const last = data.length - 1;
  return Array.from({ length: maxPoints }, (_, index) => data[Math.round(index * last / (maxPoints - 1))]);
}

function paceSecondsPerKm(velocity) {
  return typeof velocity === "number" && velocity > 0 ? Math.round(1000 / velocity) : null;
}

export function mapStreams(payload, maxPoints) {
  const streams = {};
  for (const key of STREAM_KEYS) {
    const stream = payload?.[key];
    if (!stream) continue;
    const data = downsample(stream.data, maxPoints);
    streams[key] = {
      originalSize: stream.original_size ?? stream.data?.length ?? 0,
      resolution: stream.resolution ?? null,
      seriesType: stream.series_type ?? null,
      units: {
        time: "seconds", distance: "meters", latlng: "degrees", altitude: "meters",
        velocity_smooth: "metersPerSecond", heartrate: "bpm", cadence: "rpm", watts: "watts",
        temp: "celsius", moving: "boolean", grade_smooth: "percent",
      }[key],
      data,
    };
    if (key === "velocity_smooth") streams.paceSecondsPerKm = { units: "secondsPerKm", data: data.map(paceSecondsPerKm) };
  }
  return streams;
}

function parseInstant(value, endOfDay) {
  if (!value) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return Math.floor(Date.parse(`${value}T${endOfDay ? "23:59:59" : "00:00:00"}Z`) / 1000);
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

function rateLimit(headers) {
  return {
    limit: headers.get("X-RateLimit-Limit") ?? headers.get("X-ReadRateLimit-Limit"),
    usage: headers.get("X-RateLimit-Usage") ?? headers.get("X-ReadRateLimit-Usage"),
    readLimit: headers.get("X-ReadRateLimit-Limit"),
    readUsage: headers.get("X-ReadRateLimit-Usage"),
  };
}

function retryAfterSeconds() {
  const now = new Date();
  const minutes = now.getUTCMinutes();
  const next = (Math.floor(minutes / 15) + 1) * 15;
  const reset = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), next, 0);
  return Math.max(1, Math.ceil((reset - now.getTime()) / 1000));
}

async function stravaGet(env, path, query = {}) {
  const stub = authStub(env);
  if (!stub) return { error: "Strava token storage is not configured" };
  let session = await stub.getAccessToken();
  if (session.error) return sessionError(session.error);
  const url = new URL(`${API_BASE}${path}`);
  for (const [key, value] of Object.entries(query)) {
    if (value != null && value !== "") url.searchParams.set(key, String(value));
  }

  const request = (token) => fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  let response = await request(session.accessToken);
  if (response.status === 401) {
    session = await stub.getAccessToken({ forceRefresh: true });
    if (session.error) return sessionError(session.error);
    response = await request(session.accessToken);
  }

  const limits = rateLimit(response.headers);
  if (response.status === 429) {
    return { error: "Strava rate limit exceeded", status: 429, retryAfterSeconds: retryAfterSeconds(), rateLimit: limits };
  }
  if (response.status === 404) return { error: "Strava resource not found", status: 404 };
  if (response.status === 401) return { error: "Strava authorization expired. Reconnect the account.", status: 401 };
  if (!response.ok) {
    let message = `Strava API error (${response.status})`;
    try {
      const fault = await response.json();
      if (fault?.message) message = `Strava API error: ${fault.message}`;
    } catch { /* keep the status message */ }
    return { error: message, status: response.status, rateLimit: limits };
  }
  return { data: await response.json(), athleteId: session.athleteId, rateLimit: limits };
}

function sessionError(code) {
  if (code === "not_configured") return { error: "Strava client credentials are not configured" };
  if (code === "not_connected") return { error: "Strava is not connected. Open the Worker Strava page to authorize." };
  if (code === "reauthorize") return { error: "Strava authorization expired. Reconnect the account." };
  return { error: "Could not refresh the Strava access token" };
}

async function withStrava(env, run) {
  const result = await run();
  if (result.error) return toolError(result.error, result);
  return toolResult(result);
}

export function registerStravaTools(server, env) {
  server.registerTool("strava_get_athlete", {
    title: "Read Strava athlete",
    description: "Read the connected Strava athlete profile. Distances are not included. Weight is kilograms when Strava returns it.",
    inputSchema: {},
    annotations: readOnly,
  }, async () => withStrava(env, async () => {
    const result = await stravaGet(env, "/athlete");
    return result.error ? result : { athlete: mapAthlete(result.data) };
  }));

  server.registerTool("strava_get_activities", {
    title: "List Strava activities",
    description: "List the connected athlete's activities, newest first. Filter by ISO date or date-time and by sport type such as Run or Ride. Follow nextPage while it is not null. Distances are meters, times are seconds, and speeds are meters per second.",
    inputSchema: {
      after: z.string().optional().describe("Include activities after this ISO date or date-time"),
      before: z.string().optional().describe("Include activities before this ISO date or date-time"),
      sportType: z.string().optional().describe("Filter by Strava sport_type, for example Run, Ride, or Swim"),
      page: z.number().int().min(1).default(1),
      perPage: z.number().int().min(1).max(200).default(30),
    },
    annotations: readOnly,
  }, async ({ after, before, sportType, page, perPage }) => withStrava(env, async () => {
    const afterEpoch = parseInstant(after, false);
    const beforeEpoch = parseInstant(before, true);
    if (after && afterEpoch == null) return { error: "after must be an ISO date or date-time" };
    if (before && beforeEpoch == null) return { error: "before must be an ISO date or date-time" };
    const result = await stravaGet(env, "/athlete/activities", { after: afterEpoch, before: beforeEpoch, page, per_page: perPage });
    if (result.error) return result;
    const wanted = sportType?.trim().toLowerCase();
    const activities = result.data
      .map(mapActivitySummary)
      .filter((activity) => !wanted || activity.sportType?.toLowerCase() === wanted);
    return {
      page, perPage, nextPage: result.data.length === perPage ? page + 1 : null,
      sportType: sportType ?? null, after: after ?? null, before: before ?? null,
      activities,
    };
  }));

  server.registerTool("strava_get_activity", {
    title: "Read Strava activity",
    description: "Read one Strava activity by ID, including laps when present. Distances are meters, times are seconds, and speeds are meters per second.",
    inputSchema: { id: z.string().regex(/^\d+$/).describe("Strava activity ID") },
    annotations: readOnly,
  }, async ({ id }) => withStrava(env, async () => {
    const result = await stravaGet(env, `/activities/${id}`);
    return result.error ? result : { activity: mapActivityDetail(result.data) };
  }));

  server.registerTool("strava_get_stats", {
    title: "Read Strava athlete stats",
    description: "Read recent (4 weeks), year-to-date, and all-time ride, run, and swim totals. Strava includes only activities visible to Everyone. Distances are meters and times are seconds.",
    inputSchema: {},
    annotations: readOnly,
  }, async () => withStrava(env, async () => {
    const athlete = await stravaGet(env, "/athlete");
    if (athlete.error) return athlete;
    const id = idOf(athlete.data.id_str ?? athlete.data.id);
    const result = await stravaGet(env, `/athletes/${id}/stats`);
    return result.error ? result : { athleteId: id, stats: mapStats(result.data) };
  }));

  server.registerTool("strava_get_activity_streams", {
    title: "Read Strava activity streams",
    description: "Read time-series data for one activity, including heart rate, pace, elevation, and cadence when recorded. Streams are downsampled to maxPoints. Pace is seconds per kilometer derived from velocity.",
    inputSchema: {
      id: z.string().regex(/^\d+$/).describe("Strava activity ID"),
      keys: z.array(z.enum(STREAM_KEYS)).min(1).max(STREAM_KEYS.length).optional()
        .describe("Stream types to fetch. Defaults to time, distance, altitude, velocity_smooth, heartrate, and cadence."),
      maxPoints: z.number().int().min(2).max(2000).default(500),
    },
    annotations: readOnly,
  }, async ({ id, keys, maxPoints }) => withStrava(env, async () => {
    const requested = keys?.length ? keys : DEFAULT_STREAM_KEYS;
    const result = await stravaGet(env, `/activities/${id}/streams`, { keys: requested.join(","), key_by_type: true });
    return result.error ? result : { activityId: id, keys: requested, maxPoints, streams: mapStreams(result.data, maxPoints) };
  }));
}

function page(title, body) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;line-height:1.5;color:#211a38}a,button{font:inherit}button,a.button{display:inline-block;margin:.25rem .5rem .25rem 0;padding:.5rem .9rem;border:0;border-radius:.6rem;background:#5839bd;color:#fff;text-decoration:none}button.secondary,a.secondary{background:#e8e4f0;color:#211a38}p.muted{color:#625a73}</style></head><body>${body}</body></html>`;
}

function html(title, body, status = 200) {
  return new Response(page(title, body), { status, headers: htmlHeaders });
}

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function signState(secret, nonce, expiresAt) {
  const payload = `${nonce}.${expiresAt}`;
  return `${payload}.${await hmac(secret, payload)}`;
}

async function readState(secret, state) {
  const match = String(state ?? "").match(/^([a-f\d]{32})\.(\d+)\.([a-f\d]{64})$/i);
  if (!match) return null;
  const [, nonce, expiresAt, signature] = match;
  if (Number(expiresAt) < Math.floor(Date.now() / 1000)) return null;
  const expected = await hmac(secret, `${nonce}.${expiresAt}`);
  return timingSafeEqual(signature, expected) ? nonce : null;
}

function randomNonce() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function redirectUri(request) {
  return `${new URL(request.url).origin}/strava/callback`;
}

export async function handleStravaHttp(request, env, readKey) {
  const url = new URL(request.url);
  const stub = authStub(env);
  if (url.pathname === "/strava/callback") return oauthCallback(request, env, stub);

  const prefix = `/${readKey}/strava`;
  const path = url.pathname.toLowerCase();
  const base = prefix.toLowerCase();
  if (path !== base && !path.startsWith(`${base}/`)) return null;
  if (!stub) return html("Strava", "<h1>Strava</h1><p>Token storage is not configured on this Worker.</p>", 503);
  if (!env.STRAVA_CLIENT_ID || !env.STRAVA_CLIENT_SECRET) {
    return html("Strava", "<h1>Strava</h1><p>Set the STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET Worker secrets, then reload this page.</p>", 503);
  }

  if (path === base && request.method === "GET") {
    const status = await stub.status();
    const connected = status.connected
      ? `<p>Connected as <strong>${escapeHtml(status.athleteName || status.athleteId || "athlete")}</strong>.</p><p class="muted">Granted scopes: ${escapeHtml((status.scopes ?? []).join(", ") || "unknown")}</p>`
      : "<p>No Strava account is connected.</p>";
    return html("Strava", `<h1>Strava</h1>${connected}
<p><a class="button" href="${base}/connect">${status.connected ? "Reauthorise" : "Connect Strava"}</a>
${status.connected ? `<form method="post" action="${base}/disconnect" style="display:inline"><button class="secondary" type="submit">Disconnect</button></form>` : ""}</p>
<p class="muted">This page uses the same secret path as MCP. Do not share the URL.</p>`);
  }

  if (path === `${base}/connect` && request.method === "GET") {
    const nonce = randomNonce();
    const expiresAt = Math.floor(Date.now() / 1000) + 600;
    await stub.putOAuthState({ nonce, expiresAt });
    const authorize = new URL(AUTHORIZE_URL);
    authorize.searchParams.set("client_id", env.STRAVA_CLIENT_ID);
    authorize.searchParams.set("redirect_uri", redirectUri(request));
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set("approval_prompt", "force");
    authorize.searchParams.set("scope", STRAVA_SCOPES);
    authorize.searchParams.set("state", await signState(env.STRAVA_CLIENT_SECRET, nonce, expiresAt));
    return Response.redirect(authorize.href, 302);
  }

  if (path === `${base}/disconnect` && request.method === "POST") {
    await stub.disconnect();
    return Response.redirect(`${url.origin}${base}`, 303);
  }

  return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}

async function oauthCallback(request, env, stub) {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  if (!stub || !env.STRAVA_CLIENT_SECRET) return html("Strava", "<h1>Strava</h1><p>Strava is not configured on this Worker.</p>", 503);
  const url = new URL(request.url);
  if (url.searchParams.get("error") === "access_denied") {
    return html("Strava", "<h1>Strava</h1><p>Authorization was cancelled. You can close this page.</p>", 400);
  }
  const nonce = await readState(env.STRAVA_CLIENT_SECRET, url.searchParams.get("state"));
  const code = url.searchParams.get("code");
  if (!nonce || !code || !(await stub.takeOAuthState(nonce))) {
    return html("Strava", "<h1>Strava</h1><p>This authorization response is invalid or expired. Start again from the Strava connect page.</p>", 400);
  }
  const saved = await stub.saveFromCode(code, url.searchParams.get("scope"));
  if (saved.error === "missing_scope") {
    return html("Strava", "<h1>Strava</h1><p>Activity read access is required. Reconnect and leave activity permissions enabled.</p>", 400);
  }
  if (saved.error) return html("Strava", "<h1>Strava</h1><p>Could not complete Strava authorization. Try connecting again.</p>", 502);
  return html("Strava", `<h1>Strava connected</h1><p>${escapeHtml(saved.athleteName || "Your account")} is ready for MCP tools.</p><p class="muted">You can close this page.</p>`);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
