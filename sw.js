// Bump this version whenever a file in the app shell changes.
const prefix = `onemore:${self.registration.scope}:`;
const version = `${prefix}v7`;
const shell = [
  "./index.html", "./styles.css", "./app.js", "./model.js", "./emoji.js", "./emoji-data.js",
  "./icon.svg", "./manifest.webmanifest", "./THIRD-PARTY-NOTICES.txt",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-maskable-512.png", "./icons/apple-touch-icon.png",
];
const scope = self.registration.scope;
const index = new URL("./index.html", scope).href;
const assets = new Set(shell.map((path) => new URL(path, scope).href));

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(version).then((cache) =>
    cache.addAll(shell.map((path) => new Request(new URL(path, scope), { cache: "reload" })))),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(prefix) && key !== version).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  url.search = "";
  url.hash = "";
  if (request.mode === "navigate" && (url.href === scope || url.href === index)) {
    event.respondWith(caches.open(version).then(async (cache) => (await cache.match(index)) ?? fetch(request)));
  } else if (assets.has(url.href)) {
    event.respondWith(caches.open(version).then(async (cache) => (await cache.match(url.href)) ?? fetch(request)));
  }
});
