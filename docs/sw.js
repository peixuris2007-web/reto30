// Service worker: funciona sin conexión (la interfaz) y recibe las notificaciones push.
const CACHE = "reto30-v25";
const SHELL = ["./", "./index.html", "./app.js", "./config.js", "./manifest.webmanifest", "./icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== "reto30-avisos").map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Red primero (así siempre tienes la última versión), caché si no hay conexión.
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.endsWith("/sw.js")) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((r) => { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); return r; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("./index.html"))),
  );
});

/* Avisos que no se repiten. Se apuntan (en la caché) los avisos enseñados y los mensajes leídos antes de que llegara su aviso:
   si el aviso llega tarde, cuando ya lo has leído, no vuelve a salir. */
const BOOK = "reto30-avisos", LATE = 10 * 60e3; // margen para reconocer por el texto un aviso atrasado
let turn = Promise.resolve();
const inTurn = (fn) => (turn = turn.then(fn, fn));
async function book() { try { return await (await (await caches.open(BOOK)).match("avisos")).json(); } catch { return { shown: [], read: [] }; } }
async function saveBook(b) {
  const cut = (l) => l.filter((x) => Date.now() - x.t < 864e5).slice(-80);
  try { await (await caches.open(BOOK)).put("avisos", new Response(JSON.stringify({ tab: b.tab, shown: cut(b.shown), read: cut(b.read) }))); } catch { /* sin sitio */ }
}
const same = (x, y) => (x.id && y.id ? x.id === y.id : x.k === y.k);
const take = (l, x) => { const i = l.findIndex((y) => same(x, y)); return i < 0 ? null : l.splice(i, 1)[0]; };
// Título y texto que pone la función «notify» para cada tipo de mensaje.
const keyOf = (m) => (m.kind === "done" ? `done|${m.text}` : m.kind === "proof" ? `proof|${m.text || m.media}` : `chat|${m.text || m.media}`);

self.addEventListener("message", (e) => {
  if (!e.data?.read && !e.data?.tab) return;
  e.waitUntil(inTurn(async () => {
    const b = await book(), t = Date.now();
    if (e.data.tab) b.tab = e.data.tab; // qué pestaña tiene abierta la app
    for (const m of e.data.read || []) { const x = { id: m.id, k: keyOf(m), t }; if (!take(b.shown, x)) b.read.push(x); }
    await saveBook(b);
  }));
});

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "Reto 30", body: e.data?.text() }; }
  e.waitUntil(inTurn(async () => {
    const chat = ["chat", "proof", "done"].includes(d.tag), x = { id: d.id, k: `${d.tag}|${d.body || ""}`, t: Date.now() };
    let quiet = false, open = false;
    if (chat) {
      const b = await book(), r = take(b.read, x);
      quiet = !!r && (!!(r.id && x.id) || x.t - r.t < LATE);
      const wins = await clients.matchAll({ type: "window", includeUncontrolled: true });
      open = wins.some((c) => c.visibilityState === "visible");
      if (open && b.tab === "chat") quiet = true; // lo estás viendo
      if (!r) b.shown.push(x);
      await saveBook(b);
    }
    // Safari exige enseñar algo por cada aviso, y los demás también si la app no está a la vista: se enseña en silencio y se quita.
    const safari = !/Chrome|Chromium|Firefox|Edg/.test(self.navigator.userAgent);
    if (quiet && open && !safari) return;
    const tag = quiet ? "leido" : d.tag;
    await self.registration.showNotification(d.title || "Reto 30", {
      body: d.body || "", icon: "icons/icon-192.png", badge: "icons/badge-96.png",
      tag, renotify: !quiet && !!d.tag, silent: quiet, data: { url: d.url || "./" },
    });
    if (quiet) (await self.registration.getNotifications({ tag })).forEach((n) => n.close());
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "./", self.registration.scope).href;
  e.waitUntil((async () => {
    const all = await clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if (c.url.startsWith(self.registration.scope)) { await c.focus(); c.navigate?.(url).catch(() => {}); return; }
    }
    await clients.openWindow(url);
  })());
});
