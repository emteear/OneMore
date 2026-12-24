import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { groupName, loggedWeekStreak, missedDayStreaks, parseBackup, periodBounds, targetStatus, totalsInRange } from "../model.js";

const KEY = "latest";
const MAX_BYTES = 10 * 1024 * 1024;
const secretPattern = /^[a-f\d]{64}$/i;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Expose-Headers": "Retry-After",
};

function matchesSecret(presented, expected) {
  if (!secretPattern.test(expected) || presented?.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= presented.charCodeAt(i) ^ expected.charCodeAt(i);
  return mismatch === 0;
}

async function backup(request, env) {
  const headers = { ...cors, "Cache-Control": "no-store" };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (!["GET", "PUT"].includes(request.method)) return new Response(null, { status: 405, headers });
  const token = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (env.MCP_READ_KEY === env.BACKUP_WRITE_KEY || !matchesSecret(token, env.BACKUP_WRITE_KEY)) {
    return new Response("Unauthorized", { status: 401, headers });
  }
  if (!env.BACKUPS) return new Response("Backup storage is not configured", { status: 503, headers });
  if (request.method === "GET") {
    try {
      const saved = await env.BACKUPS.get(KEY);
      if (saved == null) return new Response("No backup yet", { status: 404, headers });
      return new Response(saved, { headers: {
        ...headers, "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="onemore.json"',
      } });
    } catch {
      return new Response("Backup storage temporarily unavailable", { status: 503, headers });
    }
  }
  if (Number(request.headers.get("Content-Length")) > MAX_BYTES) return new Response(null, { status: 413, headers });

  let document;
  try {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_BYTES) return new Response(null, { status: 413, headers });
    const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const data = parseBackup(json);
    const timeZone = JSON.parse(json).timeZone ?? "UTC";
    if (typeof timeZone !== "string") throw new Error("Invalid time zone");
    new Intl.DateTimeFormat("en", { timeZone });
    document = JSON.stringify({ ...data, timeZone });
  } catch {
    return new Response("Invalid OneMore backup", { status: 400, headers });
  }

  try {
    await env.BACKUPS.put(KEY, document);
  } catch {
    return new Response("Backup storage temporarily unavailable", {
      status: 503, headers: { ...headers, "Retry-After": "30" },
    });
  }
  return new Response(null, { status: 204, headers });
}

function monthOf(formatter, timestamp) {
  const parts = formatter.formatToParts(timestamp);
  const year = parts.find(({ type }) => type === "year").value;
  const month = parts.find(({ type }) => type === "month").value;
  return `${year.padStart(4, "0")}-${month}`;
}

export function activityPage(snapshot, requestedMonth, limit, offset) {
  const { groups, activities, logs, notes = [], timeZone } = snapshot;
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit" });
  const month = requestedMonth ?? monthOf(formatter, Date.now());
  const start = Date.parse(`${month}-01T00:00:00Z`);
  const next = new Date(start);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const end = +next;
  const margin = 86_400_000;
  const matching = logs.filter(({ at }) => at >= start - margin && at < end + margin
    // Only entries within one day of a month boundary need time-zone conversion.
    && ((at >= start + margin && at < end - margin) || monthOf(formatter, at) === month));
  matching.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const byId = new Map(activities.map((activity) => [activity.id, activity]));
  const entries = matching.slice(offset, offset + limit).map(({ id, activityId, amount, at }) => {
    const activity = byId.get(activityId);
    return { id, activityId, activity: activity.name, group: groupName(groups, activity.color), amount, at: new Date(at).toISOString() };
  });
  const monthNotes = notes.filter((note) => note.date.slice(0, 7) === month)
    .sort((a, b) => a.date.localeCompare(b.date) || a.at - b.at || a.id.localeCompare(b.id))
    .map((note) => {
      if (!note.activityId) return { id: note.id, date: note.date, text: note.text, at: new Date(note.at).toISOString() };
      const activity = byId.get(note.activityId);
      return {
        id: note.id, activityId: note.activityId, activity: activity?.name, group: activity ? groupName(groups, activity.color) : undefined,
        date: note.date, text: note.text, at: new Date(note.at).toISOString(),
      };
    });
  return {
    month, timeZone, totalEntries: matching.length, offset,
    nextOffset: offset + limit < matching.length ? offset + limit : null,
    entries, notes: monthNotes,
  };
}

function jsonAmount(value) {
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
}

function todayInZone(now, timeZone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function activityStats(snapshot, now = new Date()) {
  const { groups, activities, logs, timeZone } = snapshot;
  return {
    timeZone,
    asOf: now.toISOString(),
    today: todayInZone(now, timeZone),
    activities: activities.map((activity) => {
      const amount = totalsInRange(logs, ...periodBounds(activity.period, now, timeZone)).get(activity.id) ?? 0n;
      const { current, longest } = missedDayStreaks(activity, logs, now, timeZone);
      const targetType = activity.targetType ?? "goal";
      return {
        id: activity.id,
        name: activity.name,
        group: groupName(groups, activity.color),
        targetType,
        period: activity.period,
        target: activity.target,
        amount: jsonAmount(amount),
        status: targetStatus({ ...activity, targetType }, amount),
        gapDays: current,
        longestGapDays: longest,
        loggedWeeks: loggedWeekStreak(activity, logs, now, timeZone),
        badge: current >= 7 ? (targetType === "limit" ? "star" : "frown") : null,
      };
    }),
  };
}

async function mcp(request, env) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const server = new McpServer({ name: "OneMore", version: "1.0.0" });
  server.registerTool("get_activity", {
    title: "Read OneMore activity",
    description: "Read activity entries and notes for one calendar month in the backup's time zone. Notes include day-level context and per-activity explanations. Follow nextOffset to read more pages of that month. Omit month for the current month.",
    inputSchema: {
      month: z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/).optional().describe("Calendar month, YYYY-MM"),
      limit: z.number().int().min(1).max(100).default(50),
      offset: z.number().int().min(0).default(0),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ month, limit, offset }) => {
    const snapshot = await env.BACKUPS?.get(KEY, "json");
    const result = snapshot ? activityPage(snapshot, month, limit, offset) : {
      status: "No activity backup yet",
      connectionProbe: "mcp-orchid-51283",
    };
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
  });
  server.registerTool("get_activity_stats", {
    title: "Read OneMore activity stats",
    description: "Read current card stats for every activity, computed now in the backup's time zone. A gap is a calendar day with nothing logged. For a goal, today is pending until the day ends unless something is already logged. For a limit, today with nothing logged counts as a gap. longestGapDays is the longest gap in the last 30 days, including today. loggedWeeks is the number of consecutive Monday weeks with at least one log. badge is frown or star when gapDays is 7 or more. amount and status are for the current day, week, or month.",
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    const snapshot = await env.BACKUPS?.get(KEY, "json");
    const result = snapshot ? activityStats(snapshot) : {
      status: "No activity backup yet",
      connectionProbe: "mcp-orchid-51283",
    };
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/backup") return backup(request, env);
    const readKey = pathname.match(/^\/([a-f\d]{64})\/mcp$/i)?.[1];
    if (env.MCP_READ_KEY !== env.BACKUP_WRITE_KEY && matchesSecret(readKey, env.MCP_READ_KEY)) return mcp(request, env);
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  },
};
