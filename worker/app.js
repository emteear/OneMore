import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { backup, registerOneMoreTools } from "./onemore.js";
import { handleStravaHttp, registerStravaTools } from "./strava.js";

const secretPattern = /^[a-f\d]{64}$/i;

export function matchesSecret(presented, expected) {
  if (!secretPattern.test(expected) || presented?.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= presented.charCodeAt(i) ^ expected.charCodeAt(i);
  return mismatch === 0;
}

async function mcp(request, env) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const server = new McpServer({ name: "OneMore", version: "1.1.0" });
  registerOneMoreTools(server, env);
  registerStravaTools(server, env);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}

function authorizedKey(pathname, env) {
  const match = pathname.match(/^\/([a-f\d]{64})\/(mcp|strava(?:\/connect|\/disconnect)?)$/i);
  if (!match) return null;
  const [, readKey, route] = match;
  if (env.MCP_READ_KEY === env.BACKUP_WRITE_KEY || !matchesSecret(readKey, env.MCP_READ_KEY)) return null;
  return { readKey, route: route.toLowerCase() };
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/backup") return backup(request, env, matchesSecret);
    if (pathname === "/strava/callback") return handleStravaHttp(request, env);
    const auth = authorizedKey(pathname, env);
    if (auth?.route === "mcp") return mcp(request, env);
    if (auth) {
      const page = await handleStravaHttp(request, env, auth.readKey);
      if (page) return page;
    }
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  },
};
