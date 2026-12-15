import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { groupName, parseBackup } from "../model.js";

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
  const { groups, activities, logs, timeZone } = snapshot;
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
  return {
    month, timeZone, totalEntries: matching.length, offset,
    nextOffset: offset + limit < matching.length ? offset + limit : null,
    entries,
  };
}

async function mcp(request, env) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const server = new McpServer({ name: "OneMore", version: "1.0.0" });
  server.registerTool("get_activity", {
    title: "Read OneMore activity",
    description: "Read activity entries for one calendar month in the backup's time zone. Follow nextOffset to read more pages of that month. Omit month for the current month.",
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
