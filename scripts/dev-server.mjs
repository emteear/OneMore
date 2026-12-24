import { createServer } from "node:http";
import { watch } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const port = Number(process.env.PORT) || 8000;
const host = process.env.HOST || "127.0.0.1";
const clients = new Set();
const types = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};
const reloadSnippet = `<script>
(() => {
  const source = new EventSource("/__reload");
  source.onmessage = (event) => {
    if (event.data === "css") {
      for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
        const url = new URL(link.getAttribute("href"), location.href);
        url.searchParams.set("t", Date.now());
        link.href = url.pathname + url.search;
      }
      return;
    }
    location.reload();
  };
})();
</script>`;

function safePath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const cleaned = normalize(decoded).replace(/^[/\\]+/, "");
  const full = resolve(root, cleaned || "index.html");
  const rel = relative(root, full);
  if (rel.startsWith("..") || rel.includes(`..${sep}`)) return null;
  return full;
}

function send(res, status, body, type) {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
  });
  res.end(body);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${host}`);
  if (url.pathname === "/__reload") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    res.write(":\n\n");
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }

  let file = safePath(url.pathname === "/" ? "/index.html" : url.pathname);
  if (!file) {
    send(res, 403, "Forbidden", "text/plain; charset=utf-8");
    return;
  }

  try {
    const info = await stat(file);
    if (info.isDirectory()) file = join(file, "index.html");
    let body = await readFile(file);
    const type = types[extname(file)] || "application/octet-stream";
    if (file.endsWith(`${sep}index.html`) || file.endsWith("/index.html")) {
      body = Buffer.from(String(body).replace("</body>", `${reloadSnippet}\n</body>`));
    }
    send(res, 200, body, type);
  } catch {
    send(res, 404, "Not found", "text/plain; charset=utf-8");
  }
});

let reloadTimer;
function broadcast(kind) {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    for (const client of clients) client.write(`data: ${kind}\n\n`);
  }, 40);
}

watch(root, { recursive: true }, (_event, filename) => {
  if (!filename) return;
  const name = String(filename).replaceAll("\\", "/");
  if (name.startsWith(".git/") || name.startsWith("node_modules/") || name.startsWith("worker/") || name.startsWith("tests/") || name.startsWith(".pytest_cache/")) return;
  broadcast(name.endsWith(".css") ? "css" : "reload");
});

server.listen(port, host, () => {
  console.log(`OneMore dev server at http://${host}:${port}`);
  console.log("Live reload is on. CSS updates in place; other files refresh the page.");
});
