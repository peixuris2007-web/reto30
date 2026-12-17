import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import * as CFG from "./config.js";
const { SUPABASE_URL, SUPABASE_ANON_KEY, VAPID_PUBLIC_KEY } = CFG;
const GIPHY_KEY = CFG.GIPHY_API_KEY || "";
const REACTS = ["👍", "❤️", "😂", "🔥", "💪", "😮"];

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const parse = (s) => { const [a, b, c] = s.split("-").map(Number); return new Date(a, b - 1, c); };
const addD = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
const diff = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
const today = () => ymd(new Date());
const fmtDay = (s) => parse(s).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
const fmtT = (ts) => { const d = new Date(ts); return (ymd(d) === today() ? "" : d.toLocaleDateString("es-ES", { day: "numeric", month: "short" }) + " ") + pad(d.getHours()) + ":" + pad(d.getMinutes()); };
const CACHE_V = "v25"; // igual que CACHE en sw.js
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

if (SUPABASE_URL.includes("TU-PROYECTO")) {
  document.body.innerHTML = '<div class="wrap center"><div class="card"><h2>Falta configurar</h2><p>Rellena <b>config.js</b> con los datos de tu proyecto de Supabase (mira el README).</p></div></div>';
  throw new Error("config.js sin rellenar");
}
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

const S = {
  user: null, ch: null, members: [], profiles: {}, habits: [], logs: {}, msgs: [], reports: [], urls: {}, durs: {}, up: [],
  reacts: [], reactOK: false, blocks: [], planOK: false, daysOK: false, semWho: null, pick: null, stick: true, lb: null, fresh: null, reply: null, show: 60,
  tab: ["hoy", "sem", "duo", "chat", "mural", "prog", "hab"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "hoy",
  date: today(), ready: false, authMode: "signup",
};

/* ================= derivados ================= */
const partnerId = () => S.members.map((m) => m.user_id).find((id) => id !== S.user.id) || null;
const nameOf = (id) => S.profiles[id]?.name || "Compañero";
// Un hábito creado antes de empezar el reto cuenta desde el día 1, aunque luego se adelante la fecha de inicio.
const fromOf = (h) => (S.ch && h.from_date > S.ch.start_date && h.created_at && ymd(new Date(h.created_at)) < h.from_date ? S.ch.start_date : h.from_date);
// Días de la semana: 0 = lunes … 6 = domingo. Un hábito sin días elegidos toca todos los días.
const DIAS = ["L", "M", "X", "J", "V", "S", "D"], DIASL = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
const dowOf = (s) => (parse(s).getDay() + 6) % 7;
// «N días por semana» (1-6): el hábito es flexible, sin elegir qué días. Vacío o 7 = todos los días.
const pwOf = (h) => { const n = Number(h.per_week); return n >= 1 && n <= 6 ? n : null; };
const daysOf = (h) => (!pwOf(h) && Array.isArray(h.days) && h.days.length && h.days.length < 7 ? h.days.map(Number).sort() : null);
const sched = (h, d) => { const ds = daysOf(h); return !ds || ds.includes(dowOf(d)); };
const daysTxt = (h) => { if (pwOf(h)) return `${pwOf(h)} ${pwOf(h) === 1 ? "día" : "días"} a la semana`; const ds = daysOf(h); if (!ds) return "todos los días"; const k = ds.join(""); return k === "01234" ? "de lunes a viernes" : k === "56" ? "fines de semana" : ds.map((d) => DIASL[d]).join(", "); };
const habitSum = (h) => h.kind === "goal" ? `Meta general: ${fmtN(h.target)} ${h.unit} al final del reto` : (h.kind === "check" ? "Sí / no" : `Meta: ${h.target} ${h.unit}`) + " · " + daysTxt(h) + (h.at ? " · " + h.at : "");
// Con fecha: solo los hábitos que cuentan ese día (los que tocan y los semanales que ya no se pueden dejar).
const habitsOf = (id, date) => S.habits
  .filter((h) => h.owner === id && !h.archived && h.kind !== "goal" && (!date || (fromOf(h) <= date && toca(id, h, date))))
  .sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at));
// Para enseñar en «Hoy»: también los semanales que ese día son opcionales.
const listOf = (id, date) => habitsOf(id).filter((h) => fromOf(h) <= date && (pwOf(h) || sched(h, date)));
const logOf = (id, date) => S.logs[id + "_" + date];
const val = (id, date, h) => Number(logOf(id, date)?.vals?.[h.id] || 0);
const done = (id, date, h) => (h.kind === "check" ? val(id, date, h) >= 1 : val(id, date, h) >= Number(h.target || 1));
// Semana de lunes a domingo con 7 - N días libres. Meta = N días; si la semana está a medias (inicio o final del reto),
// los días libres se descuentan primero: una semana de 1 día con «4 por semana» queda libre.
// Un día sin hacerlo no cuenta como fallo mientras queden días para llegar; si ya no quedan, cuenta (y si se hace, también).
function wk(id, h, d) {
  const n = pwOf(h), ws = addD(d, -dowOf(d)), end = addD(S.ch.start_date, total() - 1);
  const a = [fromOf(h), S.ch.start_date, ws].sort()[2], b = [end, addD(ws, 6)].sort()[0];
  const avail = a <= b ? diff(a, b) + 1 : 0, goal = Math.max(0, avail - (7 - n));
  let before = 0;
  for (let x = a; x < d; x = addD(x, 1)) if (done(id, x, h)) before++;
  const left = d <= b ? diff(d, b) + 1 : 0, need = goal - before, hoy = done(id, d, h);
  return { n, goal, hechas: before + (hoy ? 1 : 0), met: need <= 0, counts: need > 0 && (hoy || need >= left) };
}
// ---- Metas generales (kind "goal"): una cifra que se apunta cuando se quiere (seguidores…) y una meta para el final.
const goalsOf = (id) => S.habits.filter((h) => h.owner === id && !h.archived && h.kind === "goal").sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at));
const fmtN = (n) => Number(n || 0).toLocaleString("es-ES", { maximumFractionDigits: 1 });
// Admite «12.500», «12 500», «12,5k» o «1,2M».
const numIn = (v) => { let t = String(v ?? "").trim().toLowerCase().replace(/\s/g, ""), m = 1; if (t.endsWith("k")) { m = 1e3; t = t.slice(0, -1); } else if (t.endsWith("m")) { m = 1e6; t = t.slice(0, -1); } if (m > 1 || /\.\d{3}(\D|$)/.test(t)) t = m > 1 ? t.replace(",", ".") : t.replace(/\./g, "").replace(",", "."); else t = t.replace(",", "."); return Math.max(0, (Number(t) || 0) * m); };
// La última cifra apuntada ese día o antes.
const goalVal = (id, h, d) => { for (let x = d; x >= S.ch.start_date; x = addD(x, -1)) { const v = logOf(id, x)?.vals?.[h.id]; if (v !== undefined && v !== null && Number(v) > 0) return { v: Number(v), day: x }; } return { v: 0, day: null }; };
function goalsCard(id, d, mine) {
  const gs = goalsOf(id); if (!gs.length) return "";
  const end = addD(S.ch.start_date, total() - 1);
  return `<div class="card"><h3>${mine ? "Mis metas" : "Sus metas"}</h3>${gs.map((g) => {
    const t = Number(g.target || 0), { v, day } = goalVal(id, g, d), hoyV = logOf(id, d)?.vals?.[g.id], f = t ? Math.min(1, v / t) : 0;
    const left = Math.max(0, diff(d, end)), falta = Math.max(0, t - v);
    const ritmo = v >= t ? "¡Meta conseguida! 🎉" : left ? `Faltan ${fmtN(falta)}: unos ${fmtN(Math.ceil(falta / left))} al día` : `Faltan ${fmtN(falta)}`;
    const ult = day && day !== d ? ` · último dato: ${esc(fmtDay(day))}` : "";
    return `<div class="hb"><span class="ck ${v >= t ? "on" : ""}" aria-hidden="true">🎯</span><div><b>${esc(g.name)}</b> <span class="mut">${esc(fmtN(v))} / ${esc(fmtN(t))} ${esc(g.unit)}</span><div class="bar"><i class="${v >= t ? "full" : ""}" style="width:${f * 100}%"></i></div><div class="mut">${esc(ritmo)} · meta el ${esc(fmtDay(end))}${ult}</div></div>
    ${mine ? `<div class="num"><input inputmode="decimal" data-h="${g.id}" value="${hoyV ? esc(fmtN(hoyV)) : ""}" placeholder="${v ? esc(fmtN(v)) : "0"}" aria-label="${esc(g.name)} hoy" style="width:6.5em"></div>` : `<span class="pill">${Math.round(f * 100)}%</span>`}</div>`;
  }).join("")}</div>`;
}
const toca = (id, h, d) => (pwOf(h) ? wk(id, h, d).counts : sched(h, d));
// Día de descanso: ya tiene hábitos en marcha, pero ninguno toca ese día. No rompe la racha.
const restDay = (id, d) => !habitsOf(id, d).length && S.habits.some((h) => h.owner === id && !h.archived && h.kind !== "goal" && fromOf(h) <= d);
const pct = (id, date) => { const hs = habitsOf(id, date); return hs.length ? hs.filter((h) => done(id, date, h)).length / hs.length : 0; };
const dayN = (d = today()) => (S.ch ? diff(S.ch.start_date, d) + 1 : 0);
const total = () => Number(S.ch?.days || 30);
const block = () => Number(S.ch?.block || 7);
function streak(id) {
  if (!S.ch) return { cur: 0, best: 0 };
  const t = today(); let d = pct(id, t) >= 1 || restDay(id, t) ? t : addD(t, -1), cur = 0;
  for (; d >= S.ch.start_date; d = addD(d, -1)) { if (restDay(id, d)) continue; if (pct(id, d) >= 1) cur++; else break; }
  let best = 0, run = 0;
  for (let x = S.ch.start_date; x <= t; x = addD(x, 1)) { if (restDay(id, x)) continue; if (pct(id, x) >= 1) { run++; best = Math.max(best, run); } else if (x !== t) run = 0; }
  return { cur, best };
}
const myMember = () => S.members.find((m) => m.user_id === S.user.id);
const unread = () => { const seen = myMember()?.seen_at || "1970"; return S.msgs.filter((m) => m.sender !== S.user.id && m.kind !== "pin" && m.kind !== "nudge" && m.created_at > seen); };

/* ================= utilidades ================= */
let toastT;
function toast(t) { const el = $("#toast"); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (el.hidden = true), 3200); }
const fail = (e, what = "guardar") => { console.error(e); toast(`No se pudo ${what}: ${e?.message || "error"}`); };

/* ================= datos ================= */
let chan;
// Lo que ya he leído no vuelve a salir como nuevo si llega una fila atrasada.
function keepSeen(prev) { const m = myMember(); if (m && prev && prev > (m.seen_at || "")) m.seen_at = prev; }
async function loadAll() {
  const { data: mem, error } = await sb.from("members").select("challenge_id").eq("user_id", S.user.id).order("joined_at", { ascending: false }).limit(1);
  if (error) return fail(error, "cargar");
  if (!mem.length) { S.ch = null; S.ready = true; render(); return; }
  const cid = mem[0].challenge_id;
  const [c, ms, hs, ls, msgs, reps, pins] = await Promise.all([
    sb.from("challenges").select("*").eq("id", cid).single(),
    sb.from("members").select("*").eq("challenge_id", cid),
    sb.from("habits").select("*").eq("challenge_id", cid),
    sb.from("logs").select("*").eq("challenge_id", cid),
    sb.from("messages").select("*").eq("challenge_id", cid).neq("kind", "pin").order("created_at", { ascending: false }).limit(400),
    sb.from("reports").select("*").eq("challenge_id", cid).order("created_at"),
    sb.from("messages").select("*").eq("challenge_id", cid).eq("kind", "pin").order("created_at"),
  ]);
  const err = [c, ms, hs, ls, msgs, reps, pins].find((r) => r.error);
  if (err) return fail(err.error, "cargar");
  const seen0 = myMember()?.seen_at;
  S.ch = c.data; S.members = ms.data; keepSeen(seen0); S.habits = hs.data; S.reports = reps.data;
  S.logs = Object.fromEntries(ls.data.map((l) => [l.owner + "_" + l.day, l]));
  S.msgs = [...msgs.data.reverse(), ...pins.data].sort((a, b) => a.created_at.localeCompare(b.created_at));
  // Reacciones aparte: si la tabla aún no existe, la app sigue funcionando sin ellas.
  const rx = await sb.from("reactions").select("*").eq("challenge_id", cid);
  S.reactOK = !rx.error; S.reacts = rx.data || [];
  // La semana y los días de cada hábito necesitan el paso de Supabase; sin él la app sigue igual.
  const [bl, dk] = await Promise.all([sb.from("blocks").select("*").eq("challenge_id", cid), sb.from("habits").select("days,at,per_week").limit(1)]);
  S.planOK = !bl.error; S.blocks = bl.data || []; S.daysOK = !dk.error;
  await loadProfiles();
  S.ready = true;
  if (!chan || chan.cid !== cid) subscribe(cid);
  render(); signMedia();
}
async function loadProfiles() {
  const ids = S.members.map((m) => m.user_id);
  if (!ids.length) return;
  const { data } = await sb.from("profiles").select("*").in("id", ids);
  S.profiles = Object.fromEntries((data || []).map((p) => [p.id, p]));
}
function upsertBy(list, row, key = "id") { const i = list.findIndex((x) => x[key] === row[key]); if (i < 0) list.push(row); else list[i] = row; }
function subscribe(cid) {
  if (chan) sb.removeChannel(chan);
  const f = `challenge_id=eq.${cid}`;
  chan = sb.channel("reto-" + cid)
    .on("postgres_changes", { event: "*", schema: "public", table: "habits", filter: f }, (p) => { if (p.new?.id) upsertBy(S.habits, p.new); soon(); })
    .on("postgres_changes", { event: "*", schema: "public", table: "logs", filter: f }, (p) => { if (p.new?.owner) { const k = p.new.owner + "_" + p.new.day; if (p.new.owner !== S.user.id || !pendingWrites[k]) S.logs[k] = p.new; } soon(); })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: f }, (p) => { upsertBy(S.msgs, p.new); S.msgs.sort((a, b) => a.created_at.localeCompare(b.created_at)); if (p.new.kind === "pin" && p.new.sender !== S.user.id) { S.fresh = p.new.id; setTimeout(() => { if (S.fresh === p.new.id) S.fresh = null; }, 4000); } soon(); signMedia(); })
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "messages" }, (p) => { const n = S.msgs.length; S.msgs = S.msgs.filter((m) => m.id !== p.old?.id); if (S.msgs.length !== n) soon(); })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "reports", filter: f }, (p) => { upsertBy(S.reports, p.new); soon(); })
    .on("postgres_changes", { event: "*", schema: "public", table: "members", filter: f }, async (p) => { const prev = myMember()?.seen_at; if (p.new?.user_id) { upsertBy(S.members, p.new, "user_id"); keepSeen(prev); if (!S.profiles[p.new.user_id]) await loadProfiles(); } soon(); })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "challenges", filter: `id=eq.${cid}` }, (p) => { S.ch = p.new; soon(); })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "profiles" }, (p) => { if (S.profiles[p.new.id]) S.profiles[p.new.id] = p.new; soon(); });
  if (S.reactOK) {
    chan.on("postgres_changes", { event: "INSERT", schema: "public", table: "reactions", filter: f }, (p) => { setReact(p.new); soon(); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "reactions", filter: f }, (p) => { setReact(p.new); soon(); })
      // Los borrados no se pueden filtrar: llegan con el id y se quita si está en la lista.
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "reactions" }, (p) => { const n = S.reacts.length; S.reacts = S.reacts.filter((r) => r.id !== p.old?.id); if (S.reacts.length !== n) soon(); });
  }
  if (S.planOK) {
    chan.on("postgres_changes", { event: "INSERT", schema: "public", table: "blocks", filter: f }, (p) => { upsertBy(S.blocks, p.new); soon(); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "blocks", filter: f }, (p) => { upsertBy(S.blocks, p.new); soon(); })
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "blocks" }, (p) => { const n = S.blocks.length; S.blocks = S.blocks.filter((b) => b.id !== p.old?.id); if (S.blocks.length !== n) soon(); });
  }
  chan.subscribe();
  chan.cid = cid;
}
// Al volver a la app (iOS corta la conexión en segundo plano) recargamos todo.
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && S.user) { if (S.date > today() || S.date === S._lastToday) S.date = today(); S._lastToday = today(); loadAll(); } });

// Los enlaces firmados duran 7 días y se guardan: así las fotos salen de la caché y no se bajan cada vez que abres la app.
const UK = "reto30-urls";
const urlStore = () => { try { return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(UK) || "{}")).filter(([, v]) => v[1] > Date.now() + 864e5)); } catch { return {}; } };
for (const [p, [u]] of Object.entries(urlStore())) S.urls[p] = u;
async function signMedia() {
  const paths = S.msgs.filter((m) => m.media_path && !S.urls[m.media_path]).map((m) => m.media_path);
  if (!paths.length) return readDurs();
  const { data } = await sb.storage.from("media").createSignedUrls(paths, 60 * 60 * 24 * 7), keep = urlStore();
  (data || []).forEach((d) => { if (d.signedUrl) { S.urls[d.path] = d.signedUrl; keep[d.path] = [d.signedUrl, Date.now() + 7 * 864e5]; } });
  try { localStorage.setItem(UK, JSON.stringify(keep)); } catch { /* sin sitio: se vuelven a firmar */ }
  render(); readDurs();
}
// Vídeos en un formato que este móvil no abre (HEVC del iPhone): si hay una copia compatible, «h264-<nombre>.mp4» en la carpeta de cualquiera de los dos, se usa esa.
const copies = {};
function compat(path) {
  return copies[path] ||= (async () => {
    const f = path.split("/").pop().replace(/\.\w+$/, ""), c = [S.user.id, partnerId()].filter(Boolean).map((u) => `${S.ch.id}/${u}/h264-${f}.mp4`);
    const { data, error } = await sb.storage.from("media").createSignedUrls(c, 60 * 60 * 24 * 7);
    if (error) throw error;
    const url = data?.find((d) => d.signedUrl)?.signedUrl || "";
    if (url) {
      S.urls[path] = url; const keep = urlStore(); keep[path] = [url, Date.now() + 7 * 864e5];
      try { localStorage.setItem(UK, JSON.stringify(keep)); } catch { /* sin sitio: se vuelve a buscar */ }
      render();
    } else delete copies[path]; // aún no hay copia: se volverá a mirar
    return url;
  })().catch(() => { delete copies[path]; return ""; });
}
const badTile = (e) => {
  const v = e.target; if (v.tagName !== "VIDEO" || (e.type === "loadedmetadata" && v.videoWidth)) return;
  const m = S.msgs.find((x) => x.id === v.closest(".mth[data-mid]")?.dataset.mid); if (m?.media_path) compat(m.media_path);
};
for (const ev of ["error", "loadedmetadata"]) document.addEventListener(ev, badTile, true);

/* ---- guardar el día (una escritura a la vez por día) ---- */
const pendingWrites = {}, chains = {};
function saveDay(date, patch) {
  const me = S.user.id, key = me + "_" + date;
  const before = pct(me, date);
  const cur = S.logs[key] || { challenge_id: S.ch.id, owner: me, day: date, vals: {}, note: "", mood: null };
  const next = { ...cur, ...patch, vals: { ...cur.vals, ...(patch.vals || {}) }, updated_at: new Date().toISOString() };
  S.logs[key] = next; render();
  pendingWrites[key] = (pendingWrites[key] || 0) + 1;
  chains[key] = (chains[key] || Promise.resolve()).then(async () => {
    const { error } = await sb.from("logs").upsert({ challenge_id: S.ch.id, owner: me, day: date, vals: S.logs[key].vals, note: S.logs[key].note, mood: S.logs[key].mood, updated_at: new Date().toISOString() });
    if (error) fail(error);
  }).finally(() => { pendingWrites[key]--; });
  if (date === today() && before < 1 && pct(me, date) >= 1) {
    const already = S.msgs.some((m) => m.sender === me && m.kind === "done" && m.habit === date);
    if (!already) send(`Día ${dayN(date)} completado. ${streak(me).cur} de racha 🔥`, { kind: "done", habit: date });
  }
}

async function send(body, extra = {}, up = null) {
  body = (body || "").trim();
  if (!body && !extra.media_path) return;
  S.stick = true;
  let { data, error } = await sb.from("messages").insert({ challenge_id: S.ch.id, body, kind: "msg", ...extra }).select().single();
  if (error?.code === "23505" && extra.id) ({ data, error } = await sb.from("messages").select("*").eq("id", extra.id).single()); // ya había llegado en el intento anterior
  if (error) return void fail(error, "enviar");
  if (up) S.up = S.up.filter((u) => u !== up);
  upsertBy(S.msgs, data); render(); signMedia();
  sb.functions.invoke("notify", { body: { message_id: data.id } }).catch(() => {});
  return data;
}

/* ---- responder: el mensaje citado se guarda en «habit» como "re:<id>" (en los mensajes normales ese campo no se usa) ---- */
const reId = (m) => (m.kind === "msg" && /^re:(.+)$/.exec(m.habit || "")?.[1]) || "";
const snip = (m) => { const t = m.media_type || "", k = gifUrl(m) ? "GIF" : !m.media_path ? "" : t.startsWith("audio") ? "🎤 Audio" : t.startsWith("video") ? "🎥 Vídeo" : t === "image/gif" ? "GIF" : "📷 Foto"; return [k, gifUrl(m) ? "" : (m.body || "").slice(0, 120)].filter(Boolean).join(" · "); };
function quote(m) {
  const id = reId(m); if (!id) return "";
  const o = S.msgs.find((x) => x.id === id);
  return `<blockquote class="q" data-act="goq" data-to="${esc(id)}">${o ? `<b>${esc(o.sender === S.user.id ? "Tú" : nameOf(o.sender))}</b><span>${esc(snip(o))}</span>` : "<span>Mensaje anterior</span>"}</blockquote>`;
}
function setReply(mid, focus = true) {
  const o = mid && S.msgs.find((x) => x.id === mid), stick = S.stick;
  S.reply = o ? mid : null; document.body.classList.toggle("replying", !!o);
  $("#rep").innerHTML = o ? `<div class="q"><b>Respondiendo a ${esc(o.sender === S.user.id ? "ti" : nameOf(o.sender))}</b><span>${esc(snip(o))}</span></div><button type="button" data-act="reno" aria-label="No responder">✕</button>` : "";
  if (o && stick) toBottom();
  if (o && focus && !rec.st) $("#msgIn").focus();
}
// Lo que se envía a continuación va como respuesta, y se quita la cita de la barra.
function takeRe() { const id = S.reply; if (!id) return {}; setReply(null); return { habit: "re:" + id }; }
function goQuote(id) {
  const find = () => document.querySelector(`.m[data-mid="${CSS.escape(id)}"]`);
  if (!find() && S.msgs.some((m) => m.id === id)) olderMsgs(true);
  const el = find(); if (!el) return toast("Ese mensaje es más antiguo y ya no está cargado.");
  S.stick = false; botN++; el.scrollIntoView({ behavior: Math.abs(el.getBoundingClientRect().top) < 1500 ? "smooth" : "instant", block: "center" }); // de lejos, de golpe: el suave se corta a medias
  el.classList.remove("hl"); void el.offsetWidth; el.classList.add("hl"); setTimeout(() => el.classList.remove("hl"), 1800);
}

/* ---- reacciones (una por persona y mensaje, como en WhatsApp) ---- */
function setReact(r) { S.reacts = S.reacts.filter((x) => x.id !== r.id && !(x.message_id === r.message_id && x.user_id === r.user_id)); S.reacts.push(r); }
async function react(mid, emoji) {
  const me = S.user.id, mine = S.reacts.find((r) => r.message_id === mid && r.user_id === me);
  S.pick = null;
  if (String(mine?.id).startsWith("tmp-")) return; // aún guardándose
  if (mine && mine.emoji === emoji) {
    S.reacts = S.reacts.filter((r) => r !== mine); render();
    const { error } = await sb.from("reactions").delete().eq("id", mine.id);
    if (error) { S.reacts.push(mine); render(); fail(error, "quitar la reacción"); }
    return;
  }
  const tmp = { id: "tmp-" + mid, challenge_id: S.ch.id, message_id: mid, user_id: me, emoji };
  setReact(tmp); render();
  const { data, error } = await sb.from("reactions").upsert({ challenge_id: S.ch.id, message_id: mid, user_id: me, emoji }, { onConflict: "message_id,user_id" }).select().single();
  S.reacts = S.reacts.filter((r) => r !== tmp);
  if (error) { if (mine) setReact(mine); render(); return fail(error, "reaccionar"); }
  setReact(data); render();
}

/* ---- GIFs (buscador de GIPHY si hay clave; si no, un GIF del móvil) ---- */
const gifUrl = (m) => (m.media_type === "gif" && /^https:\/\/[^\s"'<>]+$/.test(m.body || "") ? m.body : "");
async function gifSearch(q, offset = 0) {
  const ep = q ? `search?q=${encodeURIComponent(q)}&lang=es` : "trending?";
  const r = await fetch(`https://api.giphy.com/v1/gifs/${ep}&api_key=${encodeURIComponent(GIPHY_KEY)}&limit=24&offset=${offset}&rating=pg-13`);
  if (!r.ok) throw new Error("GIPHY " + r.status);
  return (await r.json()).data.map((g) => ({ prev: g.images.fixed_width_small?.url || g.images.fixed_width.url, url: g.images.downsized?.url || g.images.fixed_height.url, alt: g.title || "GIF" }));
}
function gifDialog() {
  const d = $("#dlg");
  if (!GIPHY_KEY) {
    d.innerHTML = `<div class="form"><div class="row"><h2 style="margin:0" class="sp">GIFs</h2><button type="button" id="gX" aria-label="Cerrar">✕</button></div>
    <p class="mut" style="margin:0">El buscador de GIFs aún no está activado. Mientras tanto puedes enviar un GIF guardado en el móvil.</p>
    <button type="button" class="p" id="gF">Elegir un GIF del móvil</button></div>`;
    $("#gX").onclick = () => d.close(); $("#gF").onclick = () => { d.close(); $("#gifFile").click(); };
    d.showModal(); return;
  }
  d.innerHTML = `<div class="form"><div class="row"><h2 style="margin:0" class="sp">GIFs</h2><button type="button" id="gX" aria-label="Cerrar">✕</button></div>
  <input id="gQ" type="search" placeholder="Buscar GIF…" enterkeyhint="search" autocomplete="off">
  <div class="gifs" id="gR"><p class="mut">Cargando…</p></div>
  <div class="row"><button type="button" class="link" id="gF">Elegir un GIF del móvil</button><span class="sp"></span><span class="mut" style="font-size:12px">Powered by GIPHY</span></div></div>`;
  // Al bajar hasta el final se cargan 24 más (cada tanda es una llamada a GIPHY).
  let t, seq = 0, q0 = "", off = 0, busy = false, end = false, seen = new Set();
  const cell = (g) => `<button type="button" class="gif" data-u="${esc(g.url)}"><img src="${esc(g.prev)}" alt="${esc(g.alt)}" loading="lazy"></button>`;
  const run = async (q) => {
    const my = ++seq; q0 = q; off = 0; end = false; seen = new Set(); busy = true;
    try {
      const res = (await gifSearch(q)).filter((g) => !seen.has(g.url) && seen.add(g.url)); if (my !== seq) return;
      off = 24; end = res.length < 20; $("#gR").scrollTop = 0;
      $("#gR").innerHTML = res.length ? res.map(cell).join("") : '<p class="mut">Nada. Prueba con otra palabra.</p>';
    } catch (e) { if (my === seq) $("#gR").innerHTML = `<p class="mut">No se pudieron cargar los GIFs (${esc(e.message)}).</p>`; }
    finally { if (my === seq) busy = false; }
  };
  const more = async () => {
    if (busy || end || off >= 480) return;
    const my = seq; busy = true;
    try {
      const res = (await gifSearch(q0, off)).filter((g) => !seen.has(g.url) && seen.add(g.url)); if (my !== seq) return;
      off += 24; if (!res.length) end = true;
      $("#gR").insertAdjacentHTML("beforeend", res.map(cell).join(""));
    } catch { end = true; } finally { if (my === seq) busy = false; }
  };
  $("#gR").onscroll = () => { const g = $("#gR"); if (g.scrollTop + g.clientHeight > g.scrollHeight - 200) more(); };
  $("#gQ").oninput = () => { clearTimeout(t); t = setTimeout(() => run($("#gQ").value.trim()), 350); };
  $("#gR").onclick = (e) => { const g = e.target.closest(".gif"); if (!g) return; d.close(); send(g.dataset.u, { media_type: "gif", ...takeRe() }); };
  $("#gX").onclick = () => d.close();
  $("#gF").onclick = () => { d.close(); $("#gifFile").click(); };
  d.showModal(); run("");
}

/* ================= fotos, vídeos y audios ================= */
async function compress(file) {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
    return blob && (blob.size < file.size || !/jpeg|png|webp/.test(file.type)) ? new File([blob], "foto.jpg", { type: "image/jpeg" }) : file;
  } catch { return file; }
}
const isVideo = (f) => f.type.startsWith("video/") || (!f.type && /\.(mp4|mov|m4v|webm|mkv|3gp)$/i.test(f.name));
const MAXB = 50 * 1024 * 1024;
// Los vídeos del iPhone van en HEVC, que muchos móviles y navegadores no abren. Antes de subir se pasan a H.264 (720p):
// se ven en todas partes, pesan mucho menos y empiezan sin descargarse enteros. Todo en el propio móvil, sin servidor.
async function shrinkVideo(file, onP) {
  try {
    const M = await import("./vendor/mediabunny.js");
    const input = new M.Input({ source: new M.BlobSource(file), formats: [M.MP4, M.QTFF, M.WEBM, M.MATROSKA] });
    const vt = await input.getPrimaryVideoTrack(); if (!vt) return file;
    const dur = Math.max(await input.computeDuration(), 0.1), w = await vt.getDisplayWidth(), h = await vt.getDisplayHeight(), codec = await vt.getCodec();
    const rate = (file.size * 8) / dur, room = (44 * 1024 * 1024 * 8) / dur - 160e3; // bits por segundo: los que tiene y los que caben
    const small = codec === "avc" && Math.min(w, h) <= 1080 && rate < 5e6 && file.size < MAXB * 0.9; // ya vale: solo se reordena
    if (!small && room < 350e3) { toast("Ese vídeo es demasiado largo. Recórtalo un poco."); return null; }
    const side = room < 900e3 ? 480 : 720, size = Math.min(w, h) > side ? (w <= h ? { width: side } : { height: side }) : {};
    const output = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: "in-memory" }), target: new M.BufferTarget() });
    const conv = await M.Conversion.init({ input, output, tracks: "primary", showWarnings: false, video: small ? {} : { ...size, codec: "avc", bitrate: Math.round(Math.min(2.5e6, room)), forceTranscode: true } });
    if (!conv.isValid || !conv.utilizedTracks.some((t) => t.type === "video")) return file;
    conv.onProgress = onP; await conv.execute();
    const buf = output.target.buffer;
    return buf?.byteLength ? new File([buf], "video.mp4", { type: "video/mp4" }) : file;
  } catch (e) { console.warn("No se pudo convertir el vídeo", e); return file; }
}
// Subida directa al almacén para poder enseñar el porcentaje.
async function putFile(path, f, type, onP) {
  const { data } = await sb.auth.getSession(), tok = data?.session?.access_token;
  return new Promise((ok) => {
    const x = new XMLHttpRequest(); x.open("POST", `${SUPABASE_URL}/storage/v1/object/media/${path}`);
    x.setRequestHeader("Authorization", "Bearer " + tok); x.setRequestHeader("apikey", SUPABASE_ANON_KEY);
    x.setRequestHeader("Content-Type", type); x.setRequestHeader("cache-control", "max-age=31536000");
    x.upload.onprogress = (e) => { if (e.lengthComputable) onP(e.loaded / e.total); };
    x.onload = () => { if (x.status < 300) return ok(null); let m = "error " + x.status; try { m = JSON.parse(x.responseText).message || m; } catch { /* sin detalle */ } ok({ message: m }); };
    x.onerror = () => ok({ message: "sin conexión" }); x.send(f);
  });
}
// onP(texto, 0-1) va contando en qué punto está. «tag» se añade al nombre (la onda y la duración de un audio).
async function upload(file, onP = () => {}, tag = "") {
  const vid = isVideo(file);
  onP(vid ? "Preparando vídeo" : "Subiendo", 0);
  const f = vid ? await shrinkVideo(file, (p) => onP("Preparando vídeo", p)) : await compress(file);
  if (!f) return null;
  if (f.size > MAXB) { toast("Máximo 50 MB por archivo. Recorta el vídeo."); return null; }
  const ext = (f.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin", type = f.type || (vid ? "video/mp4" : "application/octet-stream");
  const path = `${S.ch.id}/${S.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}${tag}.${ext}`;
  const error = await putFile(path, f, type, (p) => onP("Subiendo", p));
  if (error) { fail(error, "subir"); return null; }
  return { media_path: path, media_type: type };
}

/* ---- los textos salen al momento, de uno en uno para que no cambien de orden ---- */
let txChain = Promise.resolve();
const uuid = () => crypto.randomUUID?.() || "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
function sendText(body) {
  body = (body || "").trim(); if (!body) return;
  const u = { id: uuid(), txt: true, body, re: takeRe(), err: false };
  S.up.push(u); S.stick = true; render(); txRun(u);
}
function txRun(u) {
  u.err = false;
  txChain = txChain.then(async () => { if (S.up.includes(u) && !(await send(u.body, { id: u.id, ...u.re }, u).catch((e) => void fail(e, "enviar")))) { u.err = true; render(); } });
}

/* ---- cola de envío: el archivo sale en el chat al momento, con su progreso ---- */
let upChain = Promise.resolve();
function enqueue(file, body = "", tag = "") {
  const u = { id: "up" + Date.now() + Math.random().toString(36).slice(2, 6), file, body, tag, re: takeRe(), url: URL.createObjectURL(file), st: "En cola", p: 0, err: false, r: null };
  S.up.push(u); S.stick = true; render(); upRun(u);
}
function upRun(u) {
  u.err = false; u.st = "En cola"; u.p = 0;
  upChain = upChain.then(async () => {
    if (!S.up.includes(u)) return;
    u.r ||= await upload(u.file, (st, p) => { u.st = st; u.p = p; upUI(u); }, u.tag).catch(() => null);
    if (!S.up.includes(u)) { if (u.r) sb.storage.from("media").remove([u.r.media_path]).catch(() => {}); return; } // cancelado a medias
    if (u.r) { S.urls[u.r.media_path] = u.url; if (await send(u.body, { ...u.r, ...u.re }, u)) return; }
    u.err = true; render();
  });
}
function upUI(u) {
  const el = document.querySelector(`[data-up="${u.id}"] .upt`); if (!el) return;
  el.textContent = u.st + (u.p > 0 ? ` ${Math.round(u.p * 100)} %` : "…"); el.parentNode.querySelector(".bar i").style.width = u.p * 100 + "%";
}
function upItem(u) {
  if (u.txt) return `<div class="m me wait" data-up="${u.id}">${u.re.habit ? quote({ kind: "msg", ...u.re }) : ""}<div>${esc(u.body)}</div>${u.err ? `<div class="row" style="gap:8px;margin-top:6px"><span class="sp">No se ha enviado</span><button data-act="upno" data-u="${u.id}">Quitar</button><button data-act="upre" data-u="${u.id}">Reintentar</button></div>` : '<div class="t">Enviando…</div>'}</div>`;
  const pv = isVideo(u.file) ? `<div class="mth"><video src="${u.url}#t=0.1" muted playsinline preload="metadata"></video></div>` : u.file.type.startsWith("audio") ? "<div>🎤 Audio</div>" : `<div class="mth"><img src="${u.url}" alt=""></div>`;
  const foot = u.err ? `<div class="row" style="gap:8px"><span class="sp">No se ha enviado</span><button data-act="upno" data-u="${u.id}">Quitar</button><button data-act="upre" data-u="${u.id}">Reintentar</button></div>`
    : `<div class="row" style="gap:8px"><div class="sp"><span class="upt">En cola…</span><div class="bar"><i style="width:0"></i></div></div><button data-act="upno" data-u="${u.id}" aria-label="Cancelar">✕</button></div>`;
  return `<div class="m me up" data-up="${u.id}">${pv}${u.body ? `<div>${esc(u.body)}</div>` : ""}${foot}</div>`;
}
addEventListener("beforeunload", (e) => { if (S.up.some((u) => !u.err)) e.preventDefault(); });

/* ---- antes de enviar: ver lo elegido, quitar alguno y escribir un texto ---- */
function attachDialog(files) {
  const fs = [...files].filter((f) => f.type.startsWith("image/") || isVideo(f)).slice(0, 10); if (!fs.length) return toast("Solo fotos y vídeos");
  const d = $("#dlg"), urls = new Map(fs.map((f) => [f, URL.createObjectURL(f)])), cap = $("#msgIn").value;
  d.innerHTML = `<form class="form" id="aF"><div class="row"><h2 style="margin:0" class="sp">Enviar</h2><button type="button" id="aX" aria-label="Cerrar">✕</button></div>
  <div class="pick" id="aL"></div><input id="aT" maxlength="500" placeholder="Añade un texto…" autocomplete="off" enterkeyhint="send" aria-label="Texto">
  <button class="p" type="submit" id="aS"></button></form>`;
  $("#aT").value = cap;
  const paint = () => {
    $("#aL").className = "pick n" + Math.min(fs.length, 3);
    $("#aL").innerHTML = fs.map((f, i) => `<div>${isVideo(f) ? `<video src="${urls.get(f)}#t=0.1" muted playsinline preload="metadata"></video><span class="vplay"></span>` : `<img src="${urls.get(f)}" alt="">`}${fs.length > 1 ? `<button type="button" data-i="${i}" aria-label="Quitar">✕</button>` : ""}</div>`).join("");
    $("#aS").textContent = fs.length > 1 ? `Enviar ${fs.length}` : "Enviar";
  };
  paint();
  $("#aL").onclick = (e) => { const b = e.target.closest("[data-i]"); if (b) { fs.splice(Number(b.dataset.i), 1); paint(); } };
  $("#aX").onclick = () => d.close();
  d.addEventListener("close", () => urls.forEach((u) => URL.revokeObjectURL(u)), { once: true });
  $("#aF").onsubmit = (e) => { e.preventDefault(); const t = $("#aT").value.trim(); $("#msgIn").value = ""; micUI(); d.close(); fs.forEach((f, i) => enqueue(f, i ? "" : t)); };
  d.showModal(); document.activeElement?.blur?.();
}

/* ---- ver una foto o un vídeo a pantalla completa ---- */
function viewer(mid) {
  const m = S.msgs.find((x) => x.id === mid), url = m && S.urls[m.media_path]; if (!url) return;
  const dl = (u) => u + (u.includes("?") ? "&" : "?") + "download=";
  const d = $("#viewer"), vid = m.media_type?.startsWith("video"), local = url.startsWith("blob:");
  stopVoice();
  d.innerHTML = `<div class="vbar"><a href="${esc(local ? url : dl(url))}" ${local ? "download" : 'target="_blank" rel="noopener"'}>Descargar</a><button type="button" aria-label="Cerrar">✕</button></div>
  ${vid ? `<video src="${esc(url)}" controls autoplay playsinline></video>` : `<img src="${esc(url)}" alt="">`}<p class="hide">Este dispositivo no puede abrir el formato de este vídeo. Descárgalo, o pide que te lo vuelvan a enviar.</p>`;
  const v = d.querySelector("video"); let tried = false;
  const bad = async () => {
    if (!d.open || !v.isConnected) return;
    if (!tried) {
      tried = true; const alt = await compat(m.media_path);
      if (!d.open || !v.isConnected) return;
      if (alt && alt !== url) { v.src = alt; d.querySelector("a").href = dl(alt); v.play().catch(() => {}); return; }
    }
    v.pause(); v.classList.add("hide"); d.querySelector("p").classList.remove("hide");
  };
  if (v) { v.onerror = bad; v.onloadedmetadata = () => { if (!v.videoWidth) bad(); }; } // sin anchura = hay sonido pero no imagen
  d.onclick = (e) => { if (e.target === d || e.target.closest("button")) d.close(); };
  d.onclose = () => { if (d.open) return; v?.pause(); d.innerHTML = ""; };
  d.showModal();
}
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches?.(".mth[data-act]")) e.target.click(); });

/* ---- reproductor de notas de voz: uno solo para todas, así no se pisan ---- */
const VN = 40, player = new Audio(); let vnId = null, vnRate = 1;
const mmss = (s) => `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`;
const VNRE = /_w([0-9a-z]{40})_d(\d+)/;
const vnMeta = (p) => { const x = VNRE.exec(p || ""); return { w: x ? [...x[1]].map((c) => parseInt(c, 36) / 35) : Array(VN).fill(0.3), d: x ? Number(x[2]) : S.durs[p] || 0 }; };
function voice(id, url, path) {
  const { w, d } = vnMeta(path);
  return `<div class="vn" data-vn="${id}" data-d="${d}" data-src="${esc(url)}"><button type="button" class="vp" data-act="vplay" aria-label="Escuchar audio"><svg viewBox="0 0 24 24"><path class="a" d="M8 5v14l11-7z"/><path class="b" d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg></button>
  <div class="vw" data-act="vseek">${w.map((x) => `<i style="height:${Math.round(12 + x * 88)}%"></i>`).join("")}</div><button type="button" class="vr" data-act="vrate" aria-label="Velocidad">1×</button><span class="vt">${d ? mmss(d) : ""}</span></div>`;
}
function voiceUI() {
  document.querySelectorAll(".vn").forEach((el) => {
    const on = el.dataset.vn === vnId, d = Number(el.dataset.d) || (on && isFinite(player.duration) ? player.duration : 0), t = on ? player.currentTime : 0;
    el.classList.toggle("on", on && !player.paused); el.querySelector(".vr").textContent = String(vnRate).replace(".", ",") + "×";
    el.querySelector(".vt").textContent = on && t > 0 ? mmss(t) : d ? mmss(d) : "";
    const n = on && d ? Math.round((t / d) * VN) : 0; el.querySelectorAll(".vw i").forEach((b, i) => b.classList.toggle("y", i < n));
  });
}
async function playVoice(el, at) {
  const id = el.dataset.vn;
  if (vnId !== id) { vnId = id; player.src = el.dataset.src; }
  else if (at === undefined && !player.paused) return player.pause();
  player.defaultPlaybackRate = player.playbackRate = vnRate;
  if (at !== undefined) { const d = Number(el.dataset.d) || player.duration; if (isFinite(d) && d) player.currentTime = at * d; }
  try { await player.play(); } catch (e) { if (e.name !== "AbortError") toast("Este dispositivo no puede abrir este audio."); }
}
function stopVoice() { player.pause(); }
for (const ev of ["play", "pause", "timeupdate", "loadedmetadata"]) player.addEventListener(ev, voiceUI);
player.addEventListener("ended", () => { player.currentTime = 0; voiceUI(); });
// Los audios de antes no llevan la duración en el nombre: se lee una vez.
function readDurs() {
  S.msgs.filter((m) => m.media_type?.startsWith("audio") && S.urls[m.media_path] && !VNRE.test(m.media_path) && S.durs[m.media_path] === undefined).forEach((m) => {
    S.durs[m.media_path] = 0; const a = new Audio(); a.preload = "metadata";
    a.onloadedmetadata = () => { if (isFinite(a.duration)) { S.durs[m.media_path] = a.duration; if (S.tab === "chat") render(); } }; a.src = S.urls[m.media_path];
  });
}

/* ---- notificaciones push ---- */
const b64ToU8 = (b) => { const p = "=".repeat((4 - (b.length % 4)) % 4); const r = atob((b + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from([...r].map((c) => c.charCodeAt(0))); };
async function pushState() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return isIOS() && !standalone() ? "ios-browser" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.ready;
  return (await reg.pushManager.getSubscription()) ? "on" : "off";
}
async function enablePush() {
  try {
    const st = await pushState();
    if (st === "ios-browser") return toast("Primero añade la app a la pantalla de inicio y ábrela desde ahí.");
    if (st === "unsupported") return toast("Este navegador no admite notificaciones.");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return toast("Has bloqueado las notificaciones. Actívalas en los ajustes del móvil.");
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(VAPID_PUBLIC_KEY) });
    const j = sub.toJSON();
    const { error } = await sb.from("push_subs").upsert({ endpoint: j.endpoint, user_id: S.user.id, p256dh: j.keys.p256dh, auth: j.keys.auth });
    if (error) return fail(error, "activar las notificaciones");
    toast("Notificaciones activadas 🔔"); render();
  } catch (e) { fail(e, "activar las notificaciones"); }
}
// Si ya estaban activadas, refrescamos la suscripción en la base de datos (por si cambió).
async function refreshPush() {
  try {
    if ((await pushState()) !== "on") return;
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    const j = sub.toJSON();
    await sb.from("push_subs").upsert({ endpoint: j.endpoint, user_id: S.user.id, p256dh: j.keys.p256dh, auth: j.keys.auth });
  } catch {}
}

/* ---- avisos del móvil: al leer se quitan, y si llegan tarde no vuelven a salir (ver sw.js) ---- */
async function clearPush(tags) {
  try { const reg = await navigator.serviceWorker?.getRegistration(); for (const t of tags) (await reg?.getNotifications({ tag: t }))?.forEach((n) => n.close()); } catch { /* este navegador no deja */ }
}
let swTab = "";
async function tellTab() {
  if (swTab === S.tab) return; swTab = S.tab;
  try { (await navigator.serviceWorker?.getRegistration())?.active?.postMessage({ tab: S.tab }); } catch { /* sin service worker */ }
}
async function tellSW(ms) {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    // El mismo texto que manda la función «notify», para reconocer el aviso.
    reg?.active?.postMessage({ read: ms.slice(-30).map((m) => ({ id: m.id, kind: m.kind, name: nameOf(m.sender), text: m.media_type === "gif" ? "" : (m.body || "").slice(0, 140), media: m.media_type === "gif" || m.media_type === "image/gif" ? "🎞️ GIF" : m.media_type?.startsWith("audio") ? "🎤 Audio" : m.media_type?.startsWith("video") ? "🎥 Vídeo" : m.media_path ? "📷 Foto" : "" })) });
  } catch { /* sin service worker */ }
}
// Solo cuenta como leído con la app a la vista, no en segundo plano.
async function markSeen() {
  if (document.visibilityState !== "visible") return;
  clearPush(["chat", "proof", "done"]);
  const u = unread(); if (!u.length) return;
  tellSW(u);
  const ts = u[u.length - 1].created_at, m = myMember(); if (m) m.seen_at = ts;
  await sb.from("members").update({ seen_at: ts }).eq("challenge_id", S.ch.id).eq("user_id", S.user.id);
}

/* ================= vistas ================= */
const ICON = {
  hoy: '<path d="M5 12l5 5L20 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  duo: '<circle cx="8" cy="9" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="16.5" cy="9" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M2.5 19c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5M11 19c.8-3 3-4.5 5.5-4.5S21 16 21.7 19" fill="none" stroke="currentColor" stroke-width="2"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  mural: '<rect x="3" y="5" width="18" height="15" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="5" r="2.2" fill="currentColor"/><path d="M7 15l3-3 2.5 2.5L15 12l2 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  sem: '<rect x="3" y="4.5" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><rect x="6.5" y="12" width="4.5" height="3" rx=".8" fill="currentColor"/><rect x="13" y="15.5" width="4.5" height="3" rx=".8" fill="currentColor"/>',
  prog: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  hab: '<circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
};
const TABS = [["hoy", "Hoy"], ["sem", "Semana"], ["duo", "Compañero"], ["chat", "Chat"], ["mural", "Mural"], ["prog", "Progreso"], ["hab", "Ajustes"]];

function ring(p, size = 56) {
  const r = size / 2 - 6, c = 2 * Math.PI * r, h = size / 2;
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle cx="${h}" cy="${h}" r="${r}" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="7"/><circle cx="${h}" cy="${h}" r="${r}" fill="none" stroke="${p >= 1 ? "#ff4d1a" : "#fff"}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${c * p} ${c}" transform="rotate(-90 ${h} ${h})"/><text x="50%" y="54%" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-size="13" font-weight="700" font-family="Inter">${Math.round(p * 100)}%</text></svg>`;
}
function header() {
  if (!S.user || !S.ch) { $("#hdr").innerHTML = '<div class="wrap"><h1 class="day">Reto 30</h1><div class="sub">30 días. Dos personas. Cero excusas.</div></div>'; return; }
  const n = dayN(), T = total(), B = block(), ids = [S.user.id, partnerId()].filter(Boolean), pre = n < 1, post = n > T;
  const big = pre ? (1 - n === 1 ? "Empieza mañana" : `Faltan ${1 - n} días`) : post ? "Reto completado" : `Día ${n}<small> / ${T}</small>`;
  const nb = Math.ceil(T / B);
  const blocks = Array.from({ length: nb }, (_, i) => { const s = i * B, e = Math.min(T, s + B), f = Math.max(0, Math.min(1, (n - 1 - s) / (e - s))); return `<div><i style="width:${(pre ? 0 : post ? 1 : f) * 100}%"></i></div>`; }).join("");
  const labels = Array.from({ length: nb }, (_, i) => `<span>día ${Math.min(T, (i + 1) * B)}</span>`).join("");
  $("#hdr").innerHTML = `<div class="wrap"><h1 class="day">${big}</h1><div class="sub">${esc(S.ch.title)} · empieza el ${esc(fmtDay(S.ch.start_date))}</div>
  <div class="duo">${ids.map((id) => { const s = streak(id); return `<div class="pl">${ring(pct(id, today()))}<div><div class="n">${esc(nameOf(id))}${id === S.user.id ? " (tú)" : ""}</div><div class="st">${s.cur} 🔥</div><div class="s">racha · mejor ${s.best}</div></div></div>`; }).join("")}
  ${ids.length < 2 ? `<div class="pl"><div class="s">Esperando a tu compañero.<br>Código: <b>${esc(S.ch.code)}</b></div></div>` : ""}</div>
  <div class="blocks">${blocks}</div><div class="bl">${labels}</div></div>`;
}
function nav() {
  const u = unread().length;
  $("#nav").innerHTML = TABS.map(([k, l]) => `<button data-tab="${k}" class="${S.tab === k ? "on" : ""}" aria-label="${l}"><svg viewBox="0 0 24 24">${ICON[k]}</svg>${l}${k === "chat" && u ? `<span class="badge">${u}</span>` : ""}</button>`).join("");
  document.title = (u ? `(${u}) ` : "") + "Reto 30";
  if ("setAppBadge" in navigator) (u ? navigator.setAppBadge(u) : navigator.clearAppBadge()).catch(() => {});
}
// Los toques no salen en el chat: llegan como notificación y, con la app abierta, como aviso arriba.
// La primera vez se fija desde lo último leído; luego solo lo mueve el botón «Vale» (abrir el chat no lo toca).
const toqueVisto = () => {
  let t; try { t = localStorage.getItem("toqueVisto"); } catch {}
  if (!t && myMember()) { t = myMember().seen_at || myMember().joined_at || "1970"; try { localStorage.setItem("toqueVisto", t); } catch {} }
  return t || "1970";
};
function banner() {
  const nudges = S.msgs.filter((m) => m.kind === "nudge" && m.sender !== S.user.id && m.created_at > toqueVisto());
  if (!nudges.length) return "";
  const m = nudges[nudges.length - 1];
  return `<div class="banner"><div class="sp"><b>${esc(nameOf(m.sender))} te ha dado un toque</b><br>${esc(m.body)}</div><button data-act="toqueok" data-ts="${esc(m.created_at)}">Vale</button></div>`;
}
let pushHint = null;
function habitRow(id, date, h, mine) {
  const v = val(id, date, h), ok = done(id, date, h), w = pwOf(h) ? wk(id, h, date) : null, past = date < today() && (!w || w.counts);
  const wTxt = !w ? "" : ` <span class="mut">· ${w.goal ? `${w.hechas}/${w.goal} esta semana${w.met ? " ✓" : ""}` : "semana corta, libre"}</span>`;
  if (h.kind === "check") {
    return `<div class="hb"><button class="ck ${ok ? "on" : !mine && past ? "no" : ""}" ${mine ? `data-act="tog" data-h="${h.id}"` : "disabled"} aria-label="${esc(h.name)}">${ok ? "✓" : !mine && past ? "✕" : ""}</button><div><b>${esc(h.name)}</b>${h.at ? ` <span class="mut">${esc(h.at)}</span>` : ""}${wTxt}${h.why ? `<div class="mut">${esc(h.why)}</div>` : ""}</div><span></span></div>`;
  }
  const t = Number(h.target || 1), f = Math.min(1, v / t);
  return `<div class="hb"><span class="ck ${ok ? "on" : ""}" aria-hidden="true">${ok ? "✓" : ""}</span><div><b>${esc(h.name)}</b> <span class="mut">${esc(v)} / ${esc(t)} ${esc(h.unit)}${h.at ? " · " + esc(h.at) : ""}</span>${wTxt}<div class="bar"><i class="${ok ? "full" : ""}" style="width:${f * 100}%"></i></div></div>
  ${mine ? `<div class="num"><button data-act="dec" data-h="${h.id}" aria-label="Menos">−</button><input inputmode="decimal" data-h="${h.id}" value="${v || ""}" placeholder="0" aria-label="${esc(h.name)}"><button data-act="inc" data-h="${h.id}" aria-label="Más">+</button></div>` : `<span class="pill">${Math.round(f * 100)}%</span>`}</div>`;
}
function vHoy() {
  const d = S.date, hs = listOf(S.user.id, d), dd = logOf(S.user.id, d) || {};
  let h = banner();
  if (pushHint === "off" || pushHint === "ios-browser") h += `<div class="card" style="margin-top:16px"><b>Activa las notificaciones</b><p class="mut" style="margin:4px 0 10px">${pushHint === "ios-browser" ? "En iPhone: botón Compartir → “Añadir a pantalla de inicio”, y abre la app desde el icono." : "Para enterarte de los toques, el chat y los recordatorios."}</p>${pushHint === "off" ? '<button class="b" data-act="push">Activar notificaciones</button>' : ""}</div>`;
  h += `<div class="datenav"><button data-act="prev" ${d > S.ch.start_date ? "" : "disabled"} aria-label="Día anterior">‹</button><h2>${d === today() ? "Hoy" : esc(fmtDay(d))}${dayN(d) >= 1 ? ` · día ${dayN(d)}` : ""}</h2><button data-act="next" ${d < today() ? "" : "disabled"} aria-label="Día siguiente">›</button></div>`;
  const prox = habitsOf(S.user.id).filter((x) => fromOf(x) > d), gc = goalsCard(S.user.id, d, true);
  if (!hs.length && restDay(S.user.id, d)) return h + gc + `<div class="card"><h3>${d === today() ? "Hoy" : "Este día"} descansas</h3><p class="mut" style="margin-bottom:0">Ningún hábito toca los ${DIASL[dowOf(d)]}. Lo cambias en cada hábito o en la Semana.</p></div>`;
  if (!hs.length && (d < S.ch.start_date || prox.length)) {
    const ini = d < S.ch.start_date ? S.ch.start_date : prox.map(fromOf).sort()[0];
    const cuando = ini === addD(today(), 1) ? "mañana" : "el " + fmtDay(ini);
    const tit = d < S.ch.start_date ? `El reto empieza ${cuando}` : `Tus hábitos empiezan ${cuando}`;
    const lista = prox.length ? `<p class="mut">Ya tienes ${prox.length === 1 ? "listo 1 hábito" : `listos ${prox.length} hábitos`}: ${prox.map((x) => esc(x.name)).join(", ")}. Aparecerán aquí ese día.</p>` : `<p class="mut">Mientras tanto, prepara tu lista de hábitos.</p>`;
    return h + gc + `<div class="card"><h3>${esc(tit)}</h3>${lista}<button class="${prox.length ? "b" : "p"}" data-act="newh">${prox.length ? "+ Añadir otro hábito" : "Añadir mi primer hábito"}</button></div>`;
  }
  if (!hs.length) return h + gc + `<div class="card"><h3>Aún no tienes hábitos</h3><p class="mut">Haz tu lista inicial: qué quieres conseguir y cómo lo vas a medir.</p><button class="p" data-act="newh">Añadir mi primer hábito</button></div>`;
  h += `<div class="card">${hs.map((x) => habitRow(S.user.id, d, x, true)).join("")}</div>` + gc;
  h += `<div class="card"><h3>Cómo ha ido el día</h3><div class="chips">${["😵", "😕", "😐", "🙂", "🔥"].map((e, i) => `<button data-act="mood" data-m="${i + 1}" class="${dd.mood === i + 1 ? "sel" : ""}" aria-label="Ánimo ${i + 1}">${e}</button>`).join("")}</div>
  <textarea id="note" placeholder="Notas del día: qué ha costado, qué ha salido bien…">${esc(dd.note || "")}</textarea>
  <div class="row" style="margin-top:10px"><button data-act="savenote">Guardar nota</button><span class="sp"></span><button class="b" data-act="proof">📷 Subir prueba</button></div></div>`;
  return h;
}
function media(m) {
  const g = gifUrl(m);
  if (g) return `<img class="gifm" src="${esc(g)}" alt="GIF">`;
  if (!m.media_path) return "";
  const url = S.urls[m.media_path];
  const au = m.media_type?.startsWith("audio");
  if (!url) return `<div class="mut">Cargando ${au ? "audio" : m.media_type?.startsWith("video") ? "vídeo" : "foto"}…</div>`;
  if (au) return voice(m.id, url, m.media_path);
  const vid = m.media_type?.startsWith("video");
  return `<div class="mth" role="button" tabindex="0" data-act="view" data-mid="${m.id}" aria-label="${vid ? "Ver vídeo" : "Ver foto"}">${vid ? `<video src="${esc(url)}#t=0.1" muted playsinline preload="metadata" tabindex="-1"></video><span class="vplay"></span>` : `<img src="${esc(url)}" alt="Foto" loading="lazy">`}</div>`;
}
function vDuo() {
  const p = partnerId();
  if (!p) return banner() + `<h2>Invita a tu compañero</h2><div class="card"><p style="margin-top:0">Pásale el enlace de la app y este código para que se una:</p><div class="code">${esc(S.ch.code)}</div><button data-act="copycode" style="margin-top:10px">Copiar invitación</button></div>`;
  const t = today(), hs = listOf(p, t), y = addD(t, -1);
  const missedY = y >= S.ch.start_date ? habitsOf(p, y).filter((h) => !done(p, y, h)) : [], missedT = habitsOf(p, t).filter((h) => !done(p, t, h));
  const pdd = logOf(p, t) || {}, proofs = S.msgs.filter((m) => m.sender === p && m.media_path && !m.media_type?.startsWith("audio")).slice(-6).reverse();
  let h = banner() + `<h2>${esc(nameOf(p))} hoy</h2>`;
  if (S.profiles[p]?.goal) h += `<div class="card"><span class="mut">Su objetivo</span><div><b>${esc(S.profiles[p].goal)}</b></div></div>`;
  const all = habitsOf(p), fut = all.filter((x) => fromOf(x) > t);
  const hoyTxt = hs.length ? hs.map((x) => habitRow(p, t, x, false)).join("")
    : !all.length ? '<p class="mut">Aún no ha puesto hábitos.</p>'
    : restDay(p, t) ? '<p class="mut">Hoy le toca descanso.</p>'
    : `<p class="mut">Sus hábitos empiezan el ${esc(fmtDay(fut.map(fromOf).sort()[0]))}.</p>`;
  h += goalsCard(p, t, false);
  h += `<div class="card">${hoyTxt}${pdd.note ? `<p class="mut" style="margin-bottom:0">“${esc(pdd.note)}”</p>` : ""}</div>`;
  if (all.length) h += `<div class="card"><div class="row"><h3 style="margin:0" class="sp">Sus hábitos</h3>${S.planOK ? '<button class="link" data-act="semp">Ver su semana</button>' : ""}</div>${all.map((x) => `<div class="hbl"><b>${esc(x.name)}</b><div class="mut">${esc(habitSum(x))}${fromOf(x) > t ? " · empieza el " + esc(fmtDay(fromOf(x))) : ""}${x.why ? " · " + esc(x.why) : ""}</div></div>`).join("")}</div>`;
  if (missedY.length) h += `<div class="card" style="border:2px solid var(--acc)"><h3>Ayer se saltó: ${missedY.map((x) => esc(x.name)).join(", ")}</h3><p class="mut" style="margin:0">Dale un toque: le llegará una notificación.</p></div>`;
  const opts = [missedT[0] ? `¿Y lo de ${missedT[0].name} qué?` : "¡Vamos, que hoy se puede!", missedY[0] ? `Ayer no hiciste ${missedY[0].name}. Hoy no se perdona.` : "Racha intacta, sigue así 💪", "Disciplina > motivación", "Te estoy vigilando 👀"];
  h += `<div class="card"><h3>Darle un toque</h3><div class="chips">${opts.map((s) => `<button data-act="nudge" data-t="${esc(s)}">${esc(s)}</button>`).join("")}</div>
  <div class="row"><input id="nudgeIn" placeholder="O escribe el tuyo…" style="flex:1"><button class="p" data-act="nudgec">Enviar</button></div></div>`;
  if (proofs.length) h += `<h2>Sus últimas pruebas</h2><div class="grid2">${proofs.map((m) => `<div class="card">${media(m)}<div class="mut">${m.habit && m.kind === "proof" ? esc(m.habit) + " · " : ""}${esc(fmtT(m.created_at))}</div></div>`).join("")}</div>`;
  return h;
}
/* ---- mural de corcho ---- */
const hashN = (s) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h); };
const PINC = ["#e3342f", "#2f6fe3", "#f2b31b", "#2fae5d", "#ffffff", "#8e44ad"];
function polaroid(m) {
  const h = hashN(m.id), r = [-5, 3, -2, 4, -3.5, 2, -1, 5][h % 8], url = S.urls[m.media_path], who = m.sender === S.user.id;
  const rs = S.reacts.filter((x) => x.message_id === m.id), rx = [...new Set(rs.map((x) => x.emoji))].join("") + (rs.length > 1 ? " " + rs.length : "");
  const fix = h % 3 === 0 ? '<span class="tape"></span>' : `<span class="tack" style="--c:${PINC[h % PINC.length]}"></span>`;
  return `<button class="pol ${S.fresh === m.id ? "new" : ""}" style="--r:${r}deg;margin-top:${(h % 3) * 8}px" data-act="pinopen" data-mid="${m.id}" aria-label="${esc(m.body || "Logro")}">${fix}
    ${url ? `<img class="ph" src="${esc(url)}" alt="">` : '<span class="ph"></span>'}
    <span class="cap">${esc(m.body)}</span><span class="who" style="background:${who ? "var(--blue)" : "var(--acc)"}">${esc([...(nameOf(m.sender) || "?")][0])}</span>${rx ? `<span class="prx">${esc(rx)}</span>` : ""}</button>`;
}
function vMural() {
  const pins = S.msgs.filter((m) => m.kind === "pin" && m.media_path), groups = [];
  for (const m of pins) { const d = ymd(new Date(m.created_at)); const g = groups[groups.length - 1]; if (g && g.d === d) g.items.push(m); else groups.push({ d, items: [m] }); }
  const body = groups.length ? groups.map((g) => { const n = dayN(g.d); return `<div class="mday"><div class="note">${n >= 1 ? "Día " + n : esc(fmtDay(g.d))}<small>${g.d === today() ? "hoy" : esc(parse(g.d).toLocaleDateString("es-ES", { day: "numeric", month: "short" }))}</small></div></div><div class="mrow">${g.items.map(polaroid).join("")}</div>`; }).join("")
    : '<div class="mday"><div class="note">Aún vacío<small>cuelga tu primer logro</small></div></div>';
  return `<div class="board">${body}</div><button class="fab" data-act="pinnew"><span class="tack" style="--c:#fff"></span>Colgar logro</button>`;
}
function lightbox() {
  const el = $("#lb"), m = S.msgs.find((x) => x.id === S.lb);
  if (!m || S.tab !== "mural") { el.classList.remove("on"); return; }
  const mine = S.reacts.find((r) => r.message_id === m.id && r.user_id === S.user.id);
  const rs = S.reacts.filter((r) => r.message_id === m.id);
  el.querySelector(".big").innerHTML = `${S.urls[m.media_path] ? `<img src="${esc(S.urls[m.media_path])}" alt="">` : ""}<div class="cap">${esc(m.body)}</div>
    <div class="meta">${esc(m.sender === S.user.id ? "Tú" : nameOf(m.sender))} · día ${dayN(ymd(new Date(m.created_at)))} · ${esc(fmtT(m.created_at))}${rs.length ? " · " + rs.map((r) => esc(r.emoji)).join("") : ""}</div>
    ${S.reactOK ? `<div class="rxs">${REACTS.map((e) => `<button class="${mine?.emoji === e ? "on" : ""}" data-act="pinreact" data-mid="${m.id}" data-e="${e}" aria-label="Reaccionar ${e}">${e}</button>`).join("")}</div>` : ""}
    ${m.sender === S.user.id ? `<div style="padding:0 0 12px"><button class="link" data-act="pindel" data-mid="${m.id}">Descolgar</button></div>` : ""}`;
  el.classList.add("on");
}
function pinDialog() {
  const d = $("#dlg");
  d.innerHTML = `<form class="form" id="pinF"><h2 style="margin:0">Colgar logro</h2>
  <label>Foto<input type="file" id="pinFile" accept="image/*" required></label>
  <img id="pinPrev" alt="" style="display:none;max-height:220px;object-fit:cover;border-radius:6px">
  <label>Qué has conseguido<input id="pinT" maxlength="40" required placeholder="Primer 5 km sin parar"></label>
  <p class="mut" id="pinS" style="margin:0"></p>
  <div class="row"><span class="sp"></span><button type="button" id="pinX">Cancelar</button><button class="p" type="submit">Colgar</button></div></form>`;
  $("#pinFile").onchange = () => { const f = $("#pinFile").files[0], im = $("#pinPrev"); if (f) { im.src = URL.createObjectURL(f); im.style.display = "block"; } };
  $("#pinX").onclick = () => d.close();
  $("#pinF").onsubmit = async (ev) => {
    ev.preventDefault(); const f = $("#pinFile").files[0], t = $("#pinT").value.trim(); if (!f || !t) return;
    ev.submitter && (ev.submitter.disabled = true); $("#pinS").textContent = "Subiendo…";
    const r = await upload(f, (t, p) => { if ($("#pinS")) $("#pinS").textContent = `${t} ${Math.round(p * 100)} %`; }); if (!r) { $("#pinS").textContent = "No se pudo subir."; ev.submitter && (ev.submitter.disabled = false); return; }
    const { data, error } = await sb.from("messages").insert({ challenge_id: S.ch.id, body: t, kind: "pin", ...r }).select().single();
    if (error) { ev.submitter && (ev.submitter.disabled = false); $("#pinS").textContent = /check|constraint/i.test(error.message) ? "Falta activar el mural en Supabase (README, paso del mural)." : "No se pudo colgar: " + error.message; return; }
    d.close(); upsertBy(S.msgs, data); S.fresh = data.id; setTimeout(() => { if (S.fresh === data.id) S.fresh = null; }, 4000); await signMedia(); render();
    setTimeout(() => document.querySelector(`.pol[data-mid="${data.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
    sb.functions.invoke("notify", { body: { message_id: data.id } }).catch(() => {});
    toast("Logro colgado 📌");
  };
  d.showModal();
}

const EMOJIS = [
  ["Caras", "😀😃😄😁😆😅🤣😂🙂😉😊😇🥰😍🤩😘😋😛😜🤪😝🤗🤭🤫🤔🤨😐😑😶😏😒🙄😬😌😔😪😴😷🤒🤕🤢🤮🥵🥶🥴😵🤯🤠🥳😎🤓🧐😕😟🙁😮😯😲😳🥺😦😨😰😥😢😭😱😖😣😞😓😩😫🥱😤😡😠🤬😈💀💩🤡👻👽🤖🙈🙉🙊"],
  ["Gestos", "👍👎👊✊🤛🤜👏🙌🤲🤝🙏✌️🤞🤟🤘👌🤌🤏👈👉👆👇☝️✋🖐️👋🤙💪🫡🫶👀🧠"],
  ["Corazones", "❤️🧡💛💚💙💜🖤🤍🤎💔❣️💕💞💓💗💖💘💝"],
  ["Deporte", "🏃🚶🏋️🤸🧘🚴🏊⛹️🤾⚽🏀🏈🎾🏐🥊🥋🏆🥇🥈🥉🏅🎯⏱️👟"],
  ["Comida", "🍎🍌🍓🍉🥑🥦🥕🍗🥩🍳🥚🍞🍕🍔🍟🌮🍣🍝🥗🍫🍩🍪🍰☕🍵🥤💧🍺🍷"],
  ["Otros", "🔥✨⭐🌟💥💯✅❌❗❓💤💦🎉🎊🎁📈📉🌞🌙⚡🌈🚀💎"],
];
const graphemes = (t) => (window.Intl?.Segmenter ? [...new Intl.Segmenter().segment(t)].map((x) => x.segment) : Array.from(t));
function emojiDialog(mid) {
  const d = $("#dlg"); S.pick = null; render();
  d.innerHTML = `<div class="form"><div class="row"><h2 style="margin:0" class="sp">Reaccionar</h2><button type="button" id="eX" aria-label="Cerrar">✕</button></div>
  <div class="emojis" id="eL">${EMOJIS.map(([t, l]) => `<h3>${t}</h3><div>${graphemes(l).map((e) => `<button type="button" data-e="${e}">${e}</button>`).join("")}</div>`).join("")}</div>
  <div class="row"><input id="eIn" placeholder="Otro emoji…" autocomplete="off" style="flex:1"><button type="button" class="p" id="eOk">Usar</button></div></div>`;
  const pick = (e) => { e = (e || "").trim(); if (!e) return; d.close(); react(mid, graphemes(e)[0]); };
  $("#eL").onclick = (e) => { const b = e.target.closest("[data-e]"); if (b) pick(b.dataset.e); };
  $("#eOk").onclick = () => pick($("#eIn").value);
  $("#eIn").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); pick($("#eIn").value); } };
  $("#eX").onclick = () => d.close();
  d.showModal();
}
function reactRow(m) {
  // Al mantener pulsado: emojis (si el servidor los tiene), "Responder" y "Copiar" si el mensaje tiene texto.
  const txt = m.body && !gifUrl(m) && m.kind !== "done";
  const acts = S.pick === m.id ? `<div class="rxbar"><button class="cp" data-act="reply" data-mid="${m.id}">Responder</button>${txt ? `<button class="cp" data-act="copymsg" data-mid="${m.id}">Copiar</button>` : ""}</div>` : "";
  if (!S.reactOK) return acts;
  const rs = S.reacts.filter((r) => r.message_id === m.id), me = S.user.id;
  const groups = [...new Set(rs.map((r) => r.emoji))].map((e) => { const who = rs.filter((r) => r.emoji === e); return `<button class="${who.some((r) => r.user_id === me) ? "on" : ""}" data-act="react" data-mid="${m.id}" data-e="${esc(e)}" title="${esc(who.map((r) => (r.user_id === me ? "Tú" : nameOf(r.user_id))).join(", "))}">${esc(e)}${who.length > 1 ? " " + who.length : ""}</button>`; }).join("");
  const bar = S.pick === m.id ? `<div class="rxbar">${REACTS.map((e) => `<button data-act="react" data-mid="${m.id}" data-e="${e}" aria-label="Reaccionar ${e}">${e}</button>`).join("")}<button class="more" data-act="rxmore" data-mid="${m.id}" aria-label="Más emojis">+</button></div>${acts}` : "";
  return bar + (groups ? `<div class="rx">${groups}</div>` : "");
}
// El chat se pinta por piezas: solo cambia el mensaje que cambia. Así un mensaje nuevo no corta un vídeo ni hace saltar las fotos.
function chatItems() {
  const all = S.msgs.filter((m) => m.kind !== "pin" && m.kind !== "nudge"), par = S.members.find((m) => m.user_id === partnerId())?.seen_at, seen = par ? Date.parse(par) : 0;
  S.more = all.length > S.show; // solo se pintan los últimos; al subir se van añadiendo los anteriores
  let last = null;
  const items = all.slice(-S.show).map((m) => {
    const me = m.sender === S.user.id, side = m.kind === "done" ? "c" : me ? "r" : "l", g = gifUrl(m);
    const bub = m.kind === "done"
      ? `<div class="m done" data-mid="${m.id}"><b>${esc(me ? "Tú" : nameOf(m.sender))}</b>: ${esc(m.body)}<div class="t">${esc(fmtT(m.created_at))}</div></div>`
      : `<div class="m ${me ? "me" : ""} ${g ? "gifb" : ""}" data-mid="${m.id}">${m.kind === "proof" ? `<div class="tag">Prueba${m.habit ? " · " + esc(m.habit) : ""}</div>` : ""}${quote(m)}${media(m)}${m.body && !g ? `<div>${esc(m.body)}</div><button class="cpy" data-act="copymsg" data-mid="${m.id}" aria-label="Copiar mensaje" title="Copiar"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg></button>` : ""}<div class="t">${me ? "" : esc(nameOf(m.sender)) + " · "}${esc(fmtT(m.created_at))}</div><button class="rpl" data-act="reply" data-mid="${m.id}" aria-label="Responder" title="Responder"><svg viewBox="0 0 24 24"><path d="M10 8V4L3 11l7 7v-4c5 0 8 1.5 11 5-1-6-4-11-11-11z"/></svg></button></div>`;
    const it = { k: m.id, side, bub, row: reactRow(m), st: me && m.kind !== "done" ? (Date.parse(m.created_at) <= seen ? "read" : "sent") : "" };
    if (it.st === "read") last = it;
    return it;
  });
  if (last) last.st = "read last";
  S.up.forEach((u) => { if (!u.txt || !S.msgs.some((m) => m.id === u.id)) items.push({ k: u.id, side: "r", bub: upItem(u), row: "", st: "" }); });
  return items;
}
function paintChat(v) {
  const items = chatItems();
  if (!items.length) { v.innerHTML = '<div class="msgs"><p class="mut">Aún no hay mensajes. Rompe el hielo.</p></div><div class="chatpad"></div>'; return; }
  let box = v.querySelector(":scope > .msgs[data-chat]");
  if (!box) { v.innerHTML = '<div class="msgs" data-chat></div><div class="chatpad"></div>'; box = v.firstElementChild; }
  const keys = new Set(items.map((i) => i.k)), old = new Map();
  [...box.children].forEach((n) => (keys.has(n._k) ? old.set(n._k, n) : n.remove()));
  let at = box.firstElementChild;
  for (const i of items) {
    let n = old.get(i.k);
    if (n && n._b !== i.bub) { if (n === at) at = at.nextElementSibling; n.remove(); n = null; }
    if (!n) { n = document.createElement("div"); n.className = "mw " + i.side; n._k = i.k; n._b = i.bub; n._r = ""; n.innerHTML = i.bub + '<div class="rw"></div>'; box.insertBefore(n, at); }
    else if (n === at) at = at.nextElementSibling;
    else box.insertBefore(n, at);
    if (n._r !== i.row) { n.lastElementChild.innerHTML = i.row; n._r = i.row; }
    const cl = "mw " + i.side + (i.st ? " " + i.st : ""); if (n.className !== cl) n.className = cl; // enviado o leído, sin rehacer el mensaje
  }
  S.up.forEach(upUI); voiceUI();
}
// Al acercarse arriba se añaden los mensajes anteriores sin mover lo que estás viendo.
function olderMsgs(all = false) {
  const box = $("#view > .msgs[data-chat]"); if (!box || !S.more) return;
  const root = document.documentElement, ref = [...box.children].find((n) => n.getBoundingClientRect().bottom > 0) || box.firstElementChild, y = ref?.getBoundingClientRect().top;
  S.show = all ? Infinity : S.show + 60; root.style.overflowAnchor = "none"; paintChat($("#view"));
  if (ref?.isConnected) scrollBy(0, ref.getBoundingClientRect().top - y);
  requestAnimationFrame(() => requestAnimationFrame(() => { root.style.overflowAnchor = ""; }));
}
function claudePrompt(from) {
  const t = today(), ids = [S.user.id, partnerId()].filter(Boolean);
  const data = ids.map((id) => {
    const hs = habitsOf(id), rows = [];
    for (let d = from; d <= t; d = addD(d, 1)) {
      const dd = logOf(id, d) || {};
      rows.push(`${d} (día ${dayN(d)}): ` + hs.map((h) => `${h.name}=${h.kind === "check" ? (done(id, d, h) ? "sí" : "no") : val(id, d, h) + (h.unit ? " " + h.unit : "")}`).join(", ") + (dd.mood ? ` | ánimo ${dd.mood}/5` : "") + (dd.note ? ` | nota: ${dd.note}` : ""));
    }
    const s = streak(id);
    return `PERSONA: ${nameOf(id)}\nObjetivo: ${S.profiles[id]?.goal || "(sin escribir)"}\nHábitos: ${hs.map((h) => h.kind === "check" ? `${h.name} (sí/no)` : `${h.name} (meta ${h.target} ${h.unit}/día)`).join("; ") || "ninguno"}\nRacha actual ${s.cur}, mejor ${s.best}\nRegistro:\n${rows.join("\n")}`;
  }).join("\n\n");
  return `Eres el entrenador de dos amigos que hacen un reto de ${total()} días para sacar su máximo potencial. Hoy es el día ${dayN()}. Escribe en español de España, tono cercano, directo y motivador pero honesto. Texto plano, sin markdown. Máximo 300 palabras.

1. Una frase de veredicto general.
2. Para cada persona: qué ha mejorado (con números), dónde falla y un consejo concreto.
3. Cara a cara: quién va mejor en qué.
4. Un mini reto para los dos para los próximos días.

Periodo: ${from} a ${t}.

DATOS:
${data}`;
}
function vProg() {
  const ids = [S.user.id, partnerId()].filter(Boolean), T = total(), t = today(), past = Math.max(0, Math.min(T, dayN(t)));
  let h = banner() + `<h2>Progreso</h2><div class="grid2">`;
  for (const id of ids) {
    const cells = Array.from({ length: T }, (_, i) => { const d = addD(S.ch.start_date, i); if (d > t) return "<i></i>"; if (restDay(id, d)) return `<i class="r" title="${d} · descanso"></i>`; const p = pct(id, d); return `<i class="${d === t ? "f" : ""}" title="${d} · ${Math.round(p * 100)}%" style="background:${p > 0 ? `color-mix(in srgb,var(--acc) ${20 + p * 80}%,var(--card))` : "var(--line)"}"></i>`; });
    const ps = Array.from({ length: past }, (_, i) => addD(S.ch.start_date, i)).filter((d) => !restDay(id, d)).map((d) => pct(id, d));
    const full = ps.filter((p) => p >= 1).length, avg = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 0, s = streak(id);
    h += `<div class="card"><h3>${esc(nameOf(id))}</h3><div class="stats"><div><div class="stat">${full}</div><div class="mut">días perfectos</div></div><div><div class="stat">${Math.round(avg * 100)}%</div><div class="mut">cumplimiento</div></div><div><div class="stat">${s.best}</div><div class="mut">mejor racha</div></div></div><div class="heat">${cells.join("")}</div>`;
    for (const hb of habitsOf(id)) {
      const days = Array.from({ length: T }, (_, i) => addD(S.ch.start_date, i));
      if (hb.kind === "check") {
        const st = days.map((d) => (d > t || fromOf(hb) > d ? "" : done(id, d, hb) ? "on" : !toca(id, hb, d) ? "r" : d === t ? "" : "x"));
        h += `<div style="margin-top:12px"><div class="row"><b>${esc(hb.name)}</b><span class="sp"></span><span class="mut">${st.filter((x) => x === "on").length} de ${st.filter((x) => x === "on" || x === "x").length + (st[days.indexOf(t)] === "" && toca(id, hb, t) && fromOf(hb) <= t ? 1 : 0)} días</span></div><div class="dots">${st.map((c, i) => `<i class="${c}" title="${days[i]}"></i>`).join("")}</div></div>`;
        continue;
      }
      const vals = days.map((d) => (d <= t ? val(id, d, hb) : 0));
      const mx = Math.max(Number(hb.target || 1), ...vals), sum = vals.reduce((a, b) => a + b, 0);
      h += `<div style="margin-top:12px"><div class="row"><b>${esc(hb.name)}</b><span class="sp"></span><span class="mut">total ${esc(+sum.toFixed(1))} ${esc(hb.unit)}</span></div><div class="bars">${vals.map((v, i) => `<i class="${v ? "" : "z"}" title="${days[i]}: ${v}" style="height:${Math.max(3, (v / mx) * 100)}%"></i>`).join("")}</div></div>`;
    }
    for (const g of goalsOf(id)) {
      const days = Array.from({ length: T }, (_, i) => addD(S.ch.start_date, i)), gt = Number(g.target || 0);
      const vals = days.map((d) => (d <= t ? goalVal(id, g, d).v : 0)), mx = Math.max(gt || 1, ...vals), cur = goalVal(id, g, t).v;
      h += `<div style="margin-top:12px"><div class="row"><b>🎯 ${esc(g.name)}</b><span class="sp"></span><span class="mut">${esc(fmtN(cur))} de ${esc(fmtN(gt))} ${esc(g.unit)}</span></div><div class="bars">${vals.map((v, i) => `<i class="${v ? "" : "z"}" title="${days[i]}: ${fmtN(v)}" style="height:${Math.max(3, (v / mx) * 100)}%"></i>`).join("")}</div></div>`;
    }
    h += "</div>";
  }
  h += `</div><h2>Informes con Claude</h2><div class="card"><p class="mut" style="margin-top:0">Gratis con vuestra cuenta de Claude: copia los datos, pégalos en Claude y guarda aquí la respuesta para tener el registro de vuestras mejoras.</p>
  <div class="row"><select id="repKind" style="flex:1;min-width:170px"><option value="7">Última semana</option><option value="all">Todo el reto</option></select><button class="b" data-act="copyprompt">1 · Copiar datos</button></div>
  <p style="margin:10px 0"><a href="https://claude.ai/new" target="_blank" rel="noopener">2 · Abrir Claude y pegar</a></p>
  <textarea id="repText" placeholder="3 · Pega aquí la respuesta de Claude"></textarea><button class="p" data-act="saverep" style="margin-top:10px">Guardar informe</button></div>`;
  h += S.reports.length ? [...S.reports].reverse().map((r) => `<div class="card"><div class="row"><b>${esc(r.title)}</b><span class="sp"></span><span class="mut">${esc(fmtT(r.created_at))}</span></div><div class="rep">${esc(r.body)}</div></div>`).join("") : '<p class="mut">Aún no hay informes.</p>';
  return h;
}
function vHab() {
  const hs = [...habitsOf(S.user.id), ...goalsOf(S.user.id)], me = S.profiles[S.user.id] || {};
  const pushTxt = { on: "Activadas en este móvil ✓", off: "Desactivadas", denied: "Bloqueadas: actívalas en los ajustes del móvil", "ios-browser": "En iPhone, primero añade la app a la pantalla de inicio", unsupported: "Este navegador no las admite" }[pushHint] || "…";
  return banner() + `<h2>Mis hábitos</h2><div class="card">${hs.length ? hs.map((h) => `<div class="hb"><span class="ck" aria-hidden="true">${h.kind === "goal" ? "🎯" : "✓"}</span><div><b>${esc(h.name)}</b><div class="mut">${esc(habitSum(h))}${h.why ? " · " + esc(h.why) : ""}</div></div><button data-act="edith" data-h="${h.id}">Editar</button></div>`).join("") : '<p class="mut">Sin hábitos todavía.</p>'}
  <div class="row" style="margin-top:10px"><button class="p" data-act="newh">+ Añadir hábito o meta</button><button class="b" data-tab="sem">Montar mi semana</button></div></div>
  <h2>Apariencia</h2><div class="card"><div class="chips" style="margin:0" role="group" aria-label="Tema">${[["auto", "Automático"], ["claro", "Claro"], ["oscuro", "Oscuro"]].map(([k, l]) => `<button data-act="theme" data-t="${k}" class="${tema() === k ? "sel" : ""}" aria-pressed="${tema() === k}">${l}</button>`).join("")}</div>${tema() === "auto" ? '<p class="mut" style="margin:8px 0 0">Sigue el modo claro u oscuro del móvil.</p>' : ""}</div>
  <h2>Notificaciones</h2><div class="card"><p style="margin-top:0">${esc(pushTxt)}</p>${pushHint === "off" ? '<button class="b" data-act="push">Activar notificaciones</button>' : ""}${pushHint === "on" ? '<button data-act="testpush">Probar</button>' : ""}</div>
  <h2>Mi perfil</h2><div class="card form"><label>Tu nombre<input id="pName" value="${esc(me.name || "")}" maxlength="30"></label><label>Qué quieres conseguir en estos ${total()} días<textarea id="pGoal">${esc(me.goal || "")}</textarea></label><button data-act="saveme">Guardar</button></div>
  <h2>El reto</h2><div class="card form"><div>Código para invitar: <b>${esc(S.ch.code)}</b></div><label>Nombre del reto<input id="cTitle" value="${esc(S.ch.title)}" maxlength="40"></label><label>Fecha de inicio<input type="date" id="cStart" value="${esc(S.ch.start_date)}"></label><div class="grid2" style="gap:12px"><label>Duración (días)<input type="number" id="cDays" min="7" max="365" value="${total()}"></label><label>Revisión cada (días)<input type="number" id="cBlock" min="1" max="120" value="${block()}"></label></div><button data-act="savecfg">Guardar</button></div>
  <p style="margin:24px 0"><button class="link" data-act="logout">Cerrar sesión</button> · <button class="link" data-act="diag">Copiar diagnóstico</button> · <span class="mut">Versión ${CACHE_V.slice(1)}</span></p>`;
}
function vAuth() {
  const up = S.authMode === "signup";
  return `<div class="center"><form class="card form" id="authF" style="width:min(100%,440px)"><h2 style="margin-top:0">${up ? "Crea tu cuenta" : "Entra"}</h2>
  ${up ? '<label>Tu nombre<input id="aName" required maxlength="30" autocomplete="given-name"></label>' : ""}
  <label>Email<input id="aEmail" type="email" required autocomplete="email"></label>
  <label>Contraseña<input id="aPass" type="password" required minlength="6" autocomplete="${up ? "new-password" : "current-password"}"></label>
  <button class="p" type="submit">${up ? "Crear cuenta" : "Entrar"}</button>
  <button type="button" class="link" data-act="authmode">${up ? "Ya tengo cuenta" : "No tengo cuenta"}</button></form></div>`;
}
function vStart() {
  return `<div class="wrap"><h2>Empezar</h2><div class="grid2"><form class="card form" id="createF"><h3>Crear el reto</h3>
  <label>Nombre<input id="nTitle" value="Reto 30 días" maxlength="40"></label><label>Fecha de inicio<input type="date" id="nStart" value="${today()}"></label>
  <div class="grid2" style="gap:12px"><label>Duración<input type="number" id="nDays" value="30" min="7" max="365"></label><label>Revisión cada<input type="number" id="nBlock" value="7" min="1" max="120"></label></div>
  <button class="p" type="submit">Crear y obtener código</button></form>
  <form class="card form" id="joinF"><h3>Unirme con un código</h3><label>Código que te ha pasado tu compañero<input id="jCode" required maxlength="6" style="text-transform:uppercase;letter-spacing:.2em;font-weight:700"></label><button class="b" type="submit">Unirme</button></form></div>
  <p><button class="link" data-act="logout">Cerrar sesión</button></p></div>`;
}

/* ---- tema: automático, claro u oscuro (se guarda en cada móvil) ---- */
const tema = () => { try { return localStorage.getItem("tema") || "oscuro"; } catch { return "oscuro"; } };
function setTema(t) { try { localStorage.setItem("tema", t); } catch {} document.documentElement.style.colorScheme = { claro: "light", auto: "light dark" }[t] || "dark"; }

let pending = false, soonT = 0;
// Para lo que llega en directo: varios cambios seguidos se pintan de una vez.
function soon() { soonT ||= setTimeout(() => { soonT = 0; render(); }, 30); }
function render() {
  if (dg?.on) { dg.again = true; return; } // no repintar mientras se arrastra un ladrillo
  const v = $("#view"), ae = document.activeElement;
  if (ae && v.contains(ae) && /INPUT|TEXTAREA|SELECT/.test(ae.tagName)) { pending = true; if (S.ch) { header(); nav(); } return; }
  pending = false; header();
  const inApp = !!(S.user && S.ch);
  $("#nav").classList.toggle("hide", !inApp);
  $("#compose").classList.toggle("hide", !(inApp && S.tab === "chat"));
  if (!S.user) { v.innerHTML = vAuth(); return; }
  if (!S.ready) { v.innerHTML = '<p class="mut" style="margin-top:20px">Cargando…</p>'; return; }
  if (!S.ch) { v.innerHTML = vStart(); return; }
  tellTab();
  if (S.tab === "chat") markSeen(); // antes de pintar la barra, para que el contador ya salga a 0
  nav();
  if (S.tab === "chat") paintChat(v);
  else { v.innerHTML = { hoy: vHoy, sem: vSem, duo: vDuo, mural: vMural, prog: vProg, hab: vHab }[S.tab](); stopRec("review"); stopVoice(); }
  lightbox();
  if (S.tab === "chat" && S.stick) toBottom();
}
document.addEventListener("focusout", () => setTimeout(() => { if (pending) render(); }, 0));

/* ---- la app se actualiza sola: los móviles la dejan abierta días y no la recargan ---- */
let newV = "", verT = 0;
const busy = () => S.up.length || rec.st || $("#msgIn").value.trim() || S.reply || dg?.on || pending || !player.paused || document.querySelector("dialog[open]") || !!document.activeElement?.value;
function tryUpdate() {
  if (!newV || newV === CACHE_V || busy()) return;
  try { if (sessionStorage.getItem("actualizada") === newV) return; sessionStorage.setItem("actualizada", newV); } catch { return; } // un solo intento por versión
  location.reload();
}
async function checkVersion() {
  if (document.visibilityState !== "visible" || Date.now() - verT < 60e3) return tryUpdate(); verT = Date.now();
  try { newV = /CACHE = "reto30-(v\d+)"/.exec(await (await fetch("sw.js?t=" + verT, { cache: "no-store" })).text())?.[1] || newV; } catch { return; /* sin conexión */ }
  tryUpdate();
}
document.addEventListener("visibilitychange", checkVersion); setInterval(checkVersion, 5 * 60e3); setTimeout(checkVersion, 4000);

/* ---- el chat se abre abajo, en el último mensaje ---- */
const atBottom = () => innerHeight + scrollY >= document.documentElement.scrollHeight - 150;
let botN = 0; // al saltar a otro mensaje se anula el «baja al final» que estuviera pendiente
function toBottom() { const n = ++botN; scrollTo(0, document.documentElement.scrollHeight); requestAnimationFrame(() => { if (n === botN) scrollTo(0, document.documentElement.scrollHeight); }); }
addEventListener("scroll", () => { if (S.tab !== "chat") return; S.stick = atBottom(); if (S.more && scrollY < 1200 && !S.stick) olderMsgs(); }, { passive: true });
// Las fotos, GIFs y vídeos cargan después y empujan el contenido: si estabas abajo, sigues abajo.
const onMediaLoad = (e) => { if (S.tab === "chat" && S.stick && e.target.closest?.(".msgs")) toBottom(); };
document.addEventListener("load", onMediaLoad, true);
document.addEventListener("loadedmetadata", onMediaLoad, true);

/* ================= semana: ladrillos ================= */
const SLOT = 26; // píxeles por media hora
const toMin = (s) => { const [a, b] = String(s || "0:0").split(":").map(Number); return (a || 0) * 60 + (b || 0); };
const hm = (m) => pad(Math.floor(m / 60) % 24) + ":" + pad(m % 60);
const COLS = ["#1d2fd6", "#ff4d1a", "#2fae5d", "#8e44ad", "#f2b31b", "#0aa1c2", "#e3342f", "#6b7280"];
const hColor = (h) => COLS[hashN(h.id) % 6];
const habOfB = (b) => (b.habit_id ? S.habits.find((x) => x.id === b.habit_id) : null);
const bColor = (b) => { const h = habOfB(b); return h ? hColor(h) : b.color || COLS[7]; };
const bTitle = (b) => habOfB(b)?.name || b.title;
const liveBlocks = (id) => S.blocks.filter((b) => b.owner === id && (!b.habit_id || (habOfB(b) && !habOfB(b).archived)));
// Lo que dura el ladrillo de un hábito: sus minutos u horas si los tiene; si no, una hora.
const habitDur = (h) => { const t = Number(h.target) || 0, m = h.unit === "min" ? t : h.unit === "horas" ? t * 60 : 60; return Math.min(240, Math.max(30, Math.round(m / 15) * 15)); };
// Ladrillos que se pisan en el mismo día: se ponen uno al lado del otro.
function lanes(list) {
  const s = [...list].sort((a, b) => a.start_min - b.start_min || b.dur - a.dur), out = [];
  let cl = [], end = -1;
  const flush = () => { const ln = [], part = []; for (const b of cl) { let i = ln.findIndex((e) => e <= b.start_min); if (i < 0) { i = ln.length; ln.push(0); } ln[i] = b.start_min + b.dur; part.push([b, i]); } part.forEach((x) => out.push([...x, ln.length])); cl = []; };
  for (const b of s) { if (cl.length && b.start_min >= end) flush(); cl.push(b); end = Math.max(cl.length === 1 ? 0 : end, b.start_min + b.dur); }
  if (cl.length) flush();
  return out;
}
function vSem() {
  const me = S.user.id, p = partnerId(), who = p && S.semWho === p ? p : me, mine = who === me;
  let h = banner();
  if (p) h += `<div class="chips" style="margin-top:16px" role="group" aria-label="De quién"><button data-act="semwho" data-w="me" class="${mine ? "sel" : ""}">Mi semana</button><button data-act="semwho" data-w="p" class="${mine ? "" : "sel"}">Semana de ${esc(nameOf(p))}</button></div>`;
  else h += `<h2>Mi semana</h2>`;
  if (!S.planOK) return h + `<div class="card"><h3>Falta activar la semana</h3><p class="mut" style="margin-bottom:0">Hay que hacer un paso en Supabase (README, apartado 11). Mientras tanto, los hábitos siguen funcionando como siempre.</p></div>`;
  const bl = liveBlocks(who), hs = habitsOf(who), td = dowOf(today());
  const h0 = Math.min(6, ...bl.map((b) => Math.floor(b.start_min / 60)));
  const loose = (d) => hs.filter((x) => !pwOf(x) && (!daysOf(x) || daysOf(x).includes(d)) && !bl.some((b) => b.habit_id === x.id && b.dow === d));
  const col = (d) => lanes(bl.filter((b) => b.dow === d)).map(([b, i, n]) => `<div class="blk ${mine ? "mv" : ""}" data-bid="${b.id}" style="top:${((b.start_min - h0 * 60) / 30) * SLOT}px;height:${(b.dur / 30) * SLOT - 2}px;left:${(i / n) * 100}%;width:calc(${100 / n}% - 2px);--c:${bColor(b)}"><b>${esc(bTitle(b))}</b><small>${hm(b.start_min)}–${hm((b.start_min + b.dur) % 1440)}</small>${mine ? '<span class="rz" aria-hidden="true"></span>' : ""}</div>`).join("");
  h += `<div class="wk ${mine ? "mine" : ""}" style="--slot:${SLOT}px">
  <div class="wr wh"><span></span>${DIAS.map((l, i) => `<b class="${i === td ? "td" : ""}">${l}</b>`).join("")}</div>
  <div class="wr wl"><span>sin<br>hora</span>${DIAS.map((_, d) => `<div>${loose(d).map((x) => `<i style="--c:${hColor(x)}">${esc(x.name)}</i>`).join("")}</div>`).join("")}</div>
  <div class="wr wb" style="height:${(24 - h0) * 2 * SLOT}px"><div class="wt">${Array.from({ length: 24 - h0 }, (_, i) => `<span>${pad(h0 + i)}</span>`).join("")}</div>
  ${DIAS.map((_, d) => `<div class="col ${d === td ? "td" : ""}" data-dow="${d}" data-h0="${h0}">${col(d)}</div>`).join("")}</div></div>`;
  if (mine) h += `<div class="tray"><div class="mut">${hs.length ? "Arrastra un hábito a su día y hora · toca un hueco para añadir otra cosa" : "Añade hábitos en Ajustes o pon aquí tus clases, trabajo…"}</div><div class="tb">${hs.map((x) => `<span class="brick" data-hid="${x.id}" style="--c:${hColor(x)}">${esc(x.name)}</span>`).join("")}<button class="b" data-act="newblk">+ Otra cosa</button></div></div>`;
  else if (!bl.length && !hs.length) h += `<p class="mut">Aún no ha montado su semana.</p>`;
  return h;
}

/* ---- guardar ---- */
async function ensureDay(h, d) {
  const ds = daysOf(h);
  if (!ds || ds.includes(d)) return;
  const nd = [...ds, d].sort(), days = nd.length === 7 ? null : nd;
  const { error } = await sb.from("habits").update({ days }).eq("id", h.id);
  if (error) return fail(error);
  h.days = days; toast(`${h.name}: ahora también los ${DIASL[d]}`);
}
async function dropDay(h, d) {
  const ds = daysOf(h);
  if (!ds || !ds.includes(d) || ds.length < 2 || S.blocks.some((b) => b.habit_id === h.id && b.dow === d)) return;
  const nd = ds.filter((x) => x !== d);
  const { error } = await sb.from("habits").update({ days: nd }).eq("id", h.id);
  if (!error) h.days = nd;
}
// Al guardar un hábito con días y hora, sus ladrillos aparecen solos en la semana.
async function syncHabitBlocks(h, oldAt) {
  if (!S.planOK || pwOf(h)) return;
  const ds = daysOf(h) || [0, 1, 2, 3, 4, 5, 6], mine = S.blocks.filter((b) => b.habit_id === h.id);
  const del = mine.filter((b) => !ds.includes(b.dow));
  if (del.length) { const { error } = await sb.from("blocks").delete().in("id", del.map((b) => b.id)); if (error) return fail(error); S.blocks = S.blocks.filter((b) => !del.includes(b)); }
  if (!h.at) return;
  const st = toMin(h.at);
  if (oldAt && oldAt !== h.at) {
    const mv = mine.filter((b) => ds.includes(b.dow) && b.start_min === toMin(oldAt));
    if (mv.length) { const { error } = await sb.from("blocks").update({ start_min: st }).in("id", mv.map((b) => b.id)); if (!error) mv.forEach((b) => (b.start_min = st)); }
  }
  const add = ds.filter((d) => !mine.some((b) => b.dow === d)).map((d) => ({ challenge_id: S.ch.id, habit_id: h.id, title: "", dow: d, start_min: Math.min(st, 1440 - habitDur(h)), dur: habitDur(h) }));
  if (!add.length) return;
  const { data, error } = await sb.from("blocks").insert(add).select();
  if (error) return fail(error);
  data.forEach((r) => upsertBy(S.blocks, r));
}
async function putBlock(b, patch) {
  const old = { dow: b.dow, start_min: b.start_min, dur: b.dur, title: b.title, color: b.color };
  Object.assign(b, patch); render();
  const { error } = await sb.from("blocks").update(patch).eq("id", b.id);
  if (error) { Object.assign(b, old); render(); return fail(error); }
  const h = habOfB(b);
  if (h && patch.dow !== undefined && patch.dow !== old.dow) { await ensureDay(h, patch.dow); await dropDay(h, old.dow); render(); }
}
async function newHabitBlock(h, dow, start) {
  const dur = habitDur(h);
  const { data, error } = await sb.from("blocks").insert({ challenge_id: S.ch.id, habit_id: h.id, title: "", dow, start_min: Math.min(start, 1440 - dur), dur }).select().single();
  if (error) return fail(error);
  upsertBy(S.blocks, data); await ensureDay(h, dow); render();
}

/* ---- arrastrar: de la bandeja a la semana, o mover un ladrillo ---- */
var dg = null;
function slotAt(x, y) {
  const c = document.elementsFromPoint(x, y).find((n) => n.matches?.(".col[data-dow]"));
  if (!c) return null;
  const r = c.getBoundingClientRect(), h0 = Number(c.dataset.h0), slot = Math.max(0, Math.round((y - dg.off - r.top) / SLOT));
  return { col: c, dow: Number(c.dataset.dow), start: Math.min(h0 * 60 + slot * 30, 1440 - dg.dur) };
}
function dragStart() {
  const el = dg.el, r = el.getBoundingClientRect();
  dg.on = true; navigator.vibrate?.(15);
  const b = dg.bid && S.blocks.find((x) => x.id === dg.bid), h = dg.hid && S.habits.find((x) => x.id === dg.hid);
  dg.dur = b ? b.dur : h ? habitDur(h) : 60;
  dg.off = b ? Math.min(dg.y - r.top, (dg.dur / 30) * SLOT - 4) : 8;
  const g = el.cloneNode(true); g.className = "ghost"; g.style.cssText = `--c:${getComputedStyle(el).getPropertyValue("--c")};width:${Math.max(60, r.width)}px;height:${b ? r.height : (dg.dur / 30) * SLOT - 2}px`;
  document.body.append(g); dg.g = g; el.classList.add("lift");
  dg.prev = document.createElement("div"); dg.prev.className = "drop";
}
function dragMove(x, y) {
  dg.g.style.transform = `translate(${x - 20}px,${y - dg.off}px)`;
  const s = slotAt(x, y);
  if (s) { s.col.append(dg.prev); const h0 = Number(s.col.dataset.h0); dg.prev.style.cssText = `top:${((s.start - h0 * 60) / 30) * SLOT}px;height:${(dg.dur / 30) * SLOT - 2}px`; dg.prev.textContent = hm(s.start); }
  else dg.prev.remove();
  // Cerca del borde de la pantalla, la semana se desplaza sola.
  const e = 70, nav = $("#nav").getBoundingClientRect().top;
  dg.vy = y < e ? -12 : y > nav - e ? 12 : 0;
  if (dg.vy && !dg.raf) { const step = () => { if (!dg?.on || !dg.vy) { if (dg) dg.raf = 0; return; } scrollBy(0, dg.vy); dragMove(dg.lx, dg.ly); dg.raf = requestAnimationFrame(step); }; dg.raf = requestAnimationFrame(step); }
  dg.lx = x; dg.ly = y;
}
document.addEventListener("pointerdown", (e) => {
  if (S.tab !== "sem" || e.button > 0 || dg) return;
  // Tirador de abajo: alarga o acorta el ladrillo (de 15 en 15 minutos).
  const rz = e.target.closest(".blk.mv .rz");
  if (rz) {
    const el = rz.closest(".blk"), b = S.blocks.find((x) => x.id === el.dataset.bid); if (!b) return;
    e.preventDefault(); dg = { rz: true, on: true, el, b, y: e.clientY, pid: e.pointerId, dur: b.dur }; el.classList.add("sizing");
    return;
  }
  const el = e.target.closest(".brick[data-hid], .blk.mv[data-bid]"), cell = !el && e.target.closest(".wk.mine .col[data-dow]");
  if (!el && !cell) return;
  dg = { el, cell, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, pid: e.pointerId, on: false, hid: el?.dataset.hid, bid: el?.dataset.bid, touch: e.pointerType !== "mouse" };
  // En el móvil, un ladrillo de la semana se coge manteniéndolo pulsado (así deslizar sigue moviendo la página).
  if (el && dg.bid && dg.touch) dg.lp = setTimeout(() => { if (dg && !dg.on) { dragStart(); dragMove(dg.lx, dg.ly); } }, 280);
});
addEventListener("pointermove", (e) => {
  if (!dg || e.pointerId !== dg.pid) return;
  if (dg.rz) {
    e.preventDefault();
    const b = dg.b, dur = Math.max(15, Math.min(1440 - b.start_min, Math.round((b.dur + ((e.clientY - dg.y) / SLOT) * 30) / 15) * 15));
    if (dur !== dg.dur) { dg.dur = dur; dg.el.style.height = (dur / 30) * SLOT - 2 + "px"; dg.el.querySelector("small").textContent = hm(b.start_min) + "–" + hm((b.start_min + dur) % 1440); }
    return;
  }
  dg.lx = e.clientX; dg.ly = e.clientY;
  const far = Math.hypot(e.clientX - dg.x, e.clientY - dg.y) > 8;
  if (!dg.on) {
    if (!far) return;
    if (!dg.el || (dg.bid && dg.touch)) { clearTimeout(dg.lp); dg = null; return; } // era un desplazamiento
    dragStart();
  }
  e.preventDefault(); dragMove(e.clientX, e.clientY);
}, { passive: false });
addEventListener("touchmove", (e) => { if (dg?.on) e.preventDefault(); }, { passive: false });
addEventListener("pointercancel", (e) => { if (dg && e.pointerId === dg.pid && (dg.rz || !dg.on)) { clearTimeout(dg.lp); const r = dg.rz; dg = null; if (r) render(); } });
addEventListener("pointerup", async (e) => {
  if (!dg || e.pointerId !== dg.pid) return;
  const d = dg; clearTimeout(d.lp);
  if (d.rz) { dg = null; d.el.classList.remove("sizing"); if (d.dur !== d.b.dur) return putBlock(d.b, { dur: d.dur }); return render(); }
  if (!d.on) {
    dg = null;
    if (d.bid) { const b = S.blocks.find((x) => x.id === d.bid); if (b) blkDialog(b); }
    else if (d.hid) toast("Arrástralo hasta su día y su hora");
    else if (d.cell) { const r = d.cell.getBoundingClientRect(), h0 = Number(d.cell.dataset.h0); blkDialog(null, { dow: Number(d.cell.dataset.dow), start: Math.min(h0 * 60 + Math.floor((d.y - r.top) / SLOT) * 30, 1380) }); }
    return;
  }
  const t = slotAt(e.clientX, e.clientY);
  cancelAnimationFrame(d.raf); d.g.remove(); d.prev.remove(); d.el.classList.remove("lift");
  dg = null;
  if (!t) return render();
  if (d.bid) { const b = S.blocks.find((x) => x.id === d.bid); if (b && (b.dow !== t.dow || b.start_min !== t.start)) return putBlock(b, { dow: t.dow, start_min: t.start }); return render(); }
  const h = S.habits.find((x) => x.id === d.hid); if (h) newHabitBlock(h, t.dow, t.start);
});
document.addEventListener("contextmenu", (e) => { if (S.tab === "sem" && e.target.closest(".blk, .brick")) e.preventDefault(); });

/* ---- diálogo de ladrillo: clases, trabajo… o la hora de un hábito ---- */
function blkDialog(b, pre = {}) {
  const d = $("#dlg"), h = b && habOfB(b), dow0 = b ? b.dow : pre.dow ?? dowOf(today()), st0 = b ? b.start_min : pre.start ?? 9 * 60, en0 = b ? b.start_min + b.dur : Math.min(1440, st0 + 60);
  let col = b?.color || COLS[7];
  d.innerHTML = `<form class="form" id="bF"><h2 style="margin:0">${b ? (h ? esc(h.name) : "Editar") : "Añadir a la semana"}</h2>
  ${h ? '<p class="mut" style="margin:0">Hábito. Cambia aquí su día y su hora.</p>' : `<label>Qué es<input id="bT" required maxlength="40" value="${esc(b?.title || "")}" placeholder="Clases, trabajo, comida…" list="bSug"></label><datalist id="bSug">${["Clases", "Trabajo", "Estudiar", "Comida", "Gimnasio", "Transporte", "Familia", "Dormir"].map((x) => `<option>${x}</option>`).join("")}</datalist>`}
  <div><div class="lbl">${b ? "Día" : "Días"}</div><div class="chips dsel" id="bD">${DIAS.map((l, i) => `<button type="button" data-d="${i}" class="${i === dow0 ? "sel" : ""}" aria-label="${DIASL[i]}">${l}</button>`).join("")}</div></div>
  <div class="row" style="gap:12px"><label style="flex:1">Desde<input id="bS" type="time" step="900" required value="${hm(st0)}"></label><label style="flex:1">Hasta<input id="bE" type="time" step="900" required value="${hm(en0 % 1440)}"></label></div>
  ${h ? "" : `<div class="chips swatch" id="bC">${COLS.map((c) => `<button type="button" data-c="${c}" class="${c === col ? "sel" : ""}" style="--c:${c}" aria-label="Color"></button>`).join("")}</div>`}
  ${b ? '<div class="row"><button type="button" id="bDup" class="b">⧉ Duplicar</button><button type="button" id="bCut">✂ Partir en dos</button></div>' : ""}
  <div class="row">${b ? '<button type="button" id="bDel">Quitar</button>' : ""}<span class="sp"></span><button type="button" id="bX">Cancelar</button><button class="p" type="submit">Guardar</button></div></form>`;
  $("#bD").onclick = (ev) => { const x = ev.target.closest("[data-d]"); if (!x) return; if (b) $("#bD").querySelectorAll(".sel").forEach((y) => y.classList.remove("sel")); x.classList.toggle("sel"); };
  if ($("#bC")) $("#bC").onclick = (ev) => { const x = ev.target.closest("[data-c]"); if (!x) return; col = x.dataset.c; $("#bC").querySelectorAll("button").forEach((y) => y.classList.toggle("sel", y === x)); };
  $("#bX").onclick = () => d.close();
  if (b) {
    // Duplicar: una copia el mismo día justo después (o antes si no cabe), para moverla a otra franja.
    const copy = (start, dur) => ({ challenge_id: S.ch.id, habit_id: b.habit_id || null, title: b.title, color: b.color, dow: b.dow, start_min: start, dur });
    $("#bDup").onclick = async () => {
      const st = b.start_min + b.dur + b.dur <= 1440 ? b.start_min + b.dur : Math.max(0, b.start_min - b.dur);
      const { data, error } = await sb.from("blocks").insert(copy(st, b.dur)).select().single(); if (error) return fail(error);
      upsertBy(S.blocks, data); d.close(); render(); toast("Duplicado. Arrastra la copia a su hora");
    };
    // Partir: dos mitades seguidas; luego cada una se mueve o se estira por su cuenta.
    $("#bCut").onclick = async () => {
      if (b.dur < 30) return toast("Es demasiado corto para partirlo");
      const half = Math.max(15, Math.round(b.dur / 2 / 15) * 15), rest = b.dur - half;
      const { data, error } = await sb.from("blocks").insert(copy(b.start_min + half, rest)).select().single(); if (error) return fail(error);
      upsertBy(S.blocks, data); d.close(); await putBlock(b, { dur: half }); toast("Partido en dos");
    };
  }
  if (b) $("#bDel").onclick = async () => { const { error } = await sb.from("blocks").delete().eq("id", b.id); if (error) return fail(error); S.blocks = S.blocks.filter((x) => x.id !== b.id); d.close(); render(); };
  $("#bF").onsubmit = async (ev) => {
    ev.preventDefault();
    const ds = [...$("#bD").querySelectorAll(".sel")].map((x) => Number(x.dataset.d));
    const s = toMin($("#bS").value); let e2 = toMin($("#bE").value); if (e2 === 0) e2 = 1440;
    if (!ds.length) return toast("Elige un día");
    if (e2 - s < 15) return toast("La hora de fin tiene que ir después de la de inicio");
    if (b) {
      d.close();
      const patch = { dow: ds[0], start_min: s, dur: e2 - s, ...(h ? {} : { title: $("#bT").value.trim(), color: col }) };
      return putBlock(b, patch);
    }
    const rows = ds.map((dw) => ({ challenge_id: S.ch.id, title: $("#bT").value.trim(), color: col, dow: dw, start_min: s, dur: e2 - s }));
    const { data, error } = await sb.from("blocks").insert(rows).select(); if (error) return fail(error);
    data.forEach((r) => upsertBy(S.blocks, r)); d.close(); render();
  };
  d.showModal(); if (b) document.activeElement?.blur?.(); // que no parezca elegido el lunes
}

/* ================= diálogos ================= */
function habitDialog(h) {
  const e = h || { kind: "num", unit: "min", target: 30 }, d = $("#dlg");
  d.innerHTML = `<form class="form" id="hF"><h2 style="margin:0">${h ? "Editar hábito" : "Nuevo hábito"}</h2>
  <label>Hábito<input id="hN" required maxlength="40" value="${esc(e.name || "")}" placeholder="Leer, correr, estudiar, gym…"></label>
  <label>Cómo lo mides<select id="hK"><option value="num" ${e.kind !== "check" && e.kind !== "goal" ? "selected" : ""}>Con una cantidad (min, km, páginas…)</option><option value="check" ${e.kind === "check" ? "selected" : ""}>Hecho / no hecho</option><option value="goal" ${e.kind === "goal" ? "selected" : ""}>Meta general (apuntas la cifra, no cuenta para el día)</option></select></label>
  <div class="grid2" id="hNum" style="gap:12px"><label><span id="hTl">Meta diaria</span><input id="hT" type="number" step="any" min="0" value="${esc(e.target ?? "")}"></label><label>Unidad<input id="hU" list="units" value="${esc(e.unit || "")}"></label></div>
  <datalist id="units"><option>min</option><option>km</option><option>páginas</option><option>horas</option><option>veces</option><option>litros</option><option>pasos</option><option>seguidores</option><option>€</option></datalist>
  ${S.daysOK ? `<label id="hPl">Cuántos días a la semana<select id="hP">${[7, 6, 5, 4, 3, 2, 1].map((n) => `<option value="${n}" ${(pwOf(e) || 7) === n ? "selected" : ""}>${n === 7 ? "Todos los días" : `${n} ${n === 1 ? "día" : "días"} a la semana`}</option>`).join("")}</select></label>
  <label id="hAl">Hora (opcional)<input id="hA" type="time" step="900" value="${esc(e.at || "")}"></label>` : ""}
  <label>Por qué (opcional)<input id="hW" maxlength="80" value="${esc(e.why || "")}" placeholder="Para recordártelo cuando cueste"></label>
  <div class="row">${h ? '<button type="button" id="hDel">Quitar</button>' : ""}<span class="sp"></span><button type="button" id="hX">Cancelar</button><button class="p" type="submit">Guardar</button></div></form>`;
  const sync = () => { const k = $("#hK").value; $("#hNum").classList.toggle("hide", k === "check"); $("#hTl").textContent = k === "goal" ? "Meta al final del reto" : "Meta diaria"; ["#hPl", "#hAl"].forEach((x) => $(x)?.classList.toggle("hide", k === "goal")); if (k === "goal" && !$("#hU").value) $("#hU").value = "seguidores"; }; sync(); $("#hK").onchange = sync;
  $("#hX").onclick = () => d.close();
  if (h) $("#hDel").onclick = async () => { const { error } = await sb.from("habits").update({ archived: true }).eq("id", h.id); if (error) return fail(error); h.archived = true; if (S.planOK) { await sb.from("blocks").delete().eq("habit_id", h.id); S.blocks = S.blocks.filter((b) => b.habit_id !== h.id); } d.close(); render(); toast("Hábito quitado (su historial se conserva)"); };
  $("#hF").onsubmit = async (ev) => {
    ev.preventDefault();
    const row = { name: $("#hN").value.trim(), kind: $("#hK").value, target: Number($("#hT").value) || 1, unit: $("#hK").value === "check" ? "" : $("#hU").value.trim(), why: $("#hW").value.trim() };
    if (!row.name) return;
    if (S.daysOK) {
      const n = Number($("#hP").value) || 7;
      row.per_week = n >= 7 || row.kind === "goal" ? null : n; row.days = null; row.at = row.kind === "goal" ? null : $("#hA").value || null;
    }
    const oldAt = h?.at || null;
    const q = h ? sb.from("habits").update(row).eq("id", h.id).select().single()
      : sb.from("habits").insert({ ...row, challenge_id: S.ch.id, from_date: S.ch.start_date > today() ? S.ch.start_date : today(), sort: habitsOf(S.user.id).length }).select().single();
    const { data, error } = await q; if (error) return fail(error);
    upsertBy(S.habits, data); d.close(); await syncHabitBlocks(data, oldAt); render();
  };
  d.showModal();
}
function proofDialog() {
  const hs = listOf(S.user.id, S.date), d = $("#dlg");
  d.innerHTML = `<form class="form" id="pF"><h2 style="margin:0">Subir prueba</h2><label>De qué hábito<select id="pH"><option value="">General</option>${hs.map((h) => `<option>${esc(h.name)}</option>`).join("")}</select></label><label>Foto o vídeo<input type="file" id="pFile" accept="image/*,video/*" required></label><label>Comentario<input id="pT" placeholder="Opcional"></label><p class="mut" id="pS" style="margin:0"></p><div class="row"><span class="sp"></span><button type="button" id="pX">Cancelar</button><button class="p" type="submit">Subir</button></div></form>`;
  $("#pX").onclick = () => d.close();
  $("#pF").onsubmit = async (ev) => {
    ev.preventDefault(); const f = $("#pFile").files[0]; if (!f) return;
    ev.submitter && (ev.submitter.disabled = true); $("#pS").textContent = "Subiendo…";
    const r = await upload(f, (t, p) => { if ($("#pS")) $("#pS").textContent = `${t} ${Math.round(p * 100)} %`; }); if (!r) { $("#pS").textContent = "No se pudo subir."; ev.submitter && (ev.submitter.disabled = false); return; }
    await send($("#pT").value, { ...r, habit: $("#pH").value || null, kind: "proof" }); d.close(); toast("Prueba enviada 📷");
  };
  d.showModal();
}

/* ================= eventos ================= */
// Mantener pulsado un mensaje del chat abre la fila de reacciones.
let lp = null, lpDone = false, sw = null, swDone = false;
// Deslizar un mensaje a la derecha con el dedo: responder.
function swEnd(ok) {
  if (!sw) return; const { el, on, dx } = sw; sw = null; if (!on) return;
  el.style.transition = "transform .18s"; el.style.transform = ""; setTimeout(() => { el.style.transition = ""; el.classList.remove("sw"); }, 200);
  swDone = true; setTimeout(() => { swDone = false; }, 350);
  if (ok && dx >= 48) { navigator.vibrate?.(12); setReply(el.dataset.mid); }
}
// El clic que llega al soltar después de deslizar o de mantener pulsado no abre la foto ni salta a la cita.
document.addEventListener("click", (e) => { if ((swDone || lpDone) && e.target.closest(".m[data-mid]")) { swDone = lpDone = false; e.stopPropagation(); e.preventDefault(); } }, true);
function openReacts(mid) {
  lpDone = true;
  navigator.vibrate?.(12); S.pick = mid; render();
  [...document.querySelectorAll(".rxbar")].at(-1)?.scrollIntoView({ block: "nearest" }); // que no quede tapada por la barra de escribir
}
document.addEventListener("pointerdown", (e) => {
  const mb = S.tab === "chat" && e.target.closest(".m[data-mid]");
  if (lp) { clearTimeout(lp.t); lp = null; }
  swEnd(false); lpDone = false;
  if (!mb || e.target.closest("video,a,button") || (e.pointerType === "mouse" && e.button !== 0)) return;
  if (e.pointerType !== "mouse" && e.isPrimary) sw = { el: mb, x: e.clientX, y: e.clientY, dx: 0, on: false };
  lp = { x: e.clientX, y: e.clientY, t: setTimeout(() => { lp = null; openReacts(mb.dataset.mid); }, 450) };
});
document.addEventListener("pointermove", (e) => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) { clearTimeout(lp.t); lp = null; }
  if (!sw) return;
  const dx = e.clientX - sw.x, dy = Math.abs(e.clientY - sw.y);
  if (!sw.on) { if (S.pick === sw.el.dataset.mid || (dy > 14 && dy > dx) || dx < -14) { sw = null; return; } if (dx < 12 || dx < dy * 1.1) return; sw.on = true; sw.el.classList.add("sw"); }
  sw.dx = dx; sw.el.style.transform = `translateX(${Math.max(0, Math.min(dx - 14, 72))}px)`;
});
for (const ev of ["pointerup", "pointercancel"]) document.addEventListener(ev, () => { if (lp) { clearTimeout(lp.t); lp = null; } swEnd(ev === "pointerup"); }, { passive: true });
document.addEventListener("contextmenu", (e) => {
  const mb = S.tab === "chat" && e.target.closest(".m[data-mid]");
  if (!mb) return;
  e.preventDefault();
  if (S.pick !== mb.dataset.mid) openReacts(mb.dataset.mid);
});
document.addEventListener("click", async (e) => {
  const tb = e.target.closest("[data-tab]");
  if (tb) { await closeLb(); S.tab = tb.dataset.tab; S.stick = true; S.show = 60; S.pick = null; history.replaceState(null, "", "#" + S.tab); pending = false; document.activeElement?.blur?.(); render(); if (S.tab !== "chat") scrollTo(0, 0); return; }
  const b = e.target.closest("[data-act]");
  if (!b && S.tab === "chat") {
    // Después de una pulsación larga el dedo suelta y llega un clic: no cierra la barra recién abierta.
    if (lpDone) { lpDone = false; return; }
    if (S.pick && !e.target.closest(".rxbar")) { S.pick = null; render(); }
    return;
  }
  if (!b) return;
  const a = b.dataset.act, hid = b.dataset.h, h = S.habits.find((x) => x.id === hid), me = S.user?.id;
  if (a === "tog" && h) saveDay(S.date, { vals: { [hid]: done(me, S.date, h) ? 0 : 1 } });
  if ((a === "inc" || a === "dec") && h) { const st = h.unit === "km" ? 0.5 : h.unit === "min" ? 5 : 1; saveDay(S.date, { vals: { [hid]: Math.max(0, +(val(me, S.date, h) + (a === "inc" ? st : -st)).toFixed(2)) } }); }
  if (a === "prev") { S.date = addD(S.date, -1); render(); }
  if (a === "next") { S.date = addD(S.date, 1); render(); }
  if (a === "mood") saveDay(S.date, { mood: Number(b.dataset.m) });
  if (a === "savenote") { saveDay(S.date, { note: $("#note").value.trim() }); toast("Nota guardada"); }
  if (a === "proof") proofDialog();
  if (a === "newh") habitDialog();
  if (a === "edith" && h) habitDialog(h);
  if (a === "semwho") { S.semWho = b.dataset.w === "p" ? partnerId() : null; render(); }
  if (a === "semp") { S.semWho = partnerId(); S.tab = "sem"; history.replaceState(null, "", "#sem"); render(); scrollTo(0, 0); }
  if (a === "newblk") blkDialog(null, {});
  if (a === "seen") { await markSeen(); render(); }
  if (a === "toqueok") { try { localStorage.setItem("toqueVisto", b.dataset.ts); } catch {} clearPush(["nudge"]); render(); }
  if (a === "rxmore") emojiDialog(b.dataset.mid);
  if (a === "reply") { S.pick = null; render(); setReply(b.dataset.mid); }
  if (a === "reno") setReply(null);
  if (a === "goq") goQuote(b.dataset.to);
  if (a === "copymsg") {
    const t = S.msgs.find((x) => x.id === b.dataset.mid)?.body || ""; S.pick = null; render();
    try { await navigator.clipboard.writeText(t); }
    catch { const ta = document.createElement("textarea"); ta.value = t; document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
    toast("Mensaje copiado");
  }
  if (a === "view") { if (lpDone) { lpDone = false; return; } return viewer(b.dataset.mid); } // soltar tras mantener pulsado no abre
  if (a === "vplay") return playVoice(b.closest(".vn"));
  if (a === "vseek") { const r = b.getBoundingClientRect(); return playVoice(b.closest(".vn"), Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))); }
  if (a === "vrate") { vnRate = vnRate === 1 ? 1.5 : vnRate === 1.5 ? 2 : 1; player.defaultPlaybackRate = player.playbackRate = vnRate; return voiceUI(); }
  if (a === "upno") { S.up = S.up.filter((u) => u.id !== b.dataset.u); return render(); }
  if (a === "upre") { const u = S.up.find((x) => x.id === b.dataset.u); if (u) { (u.txt ? txRun : upRun)(u); render(); } return; }
  if (a === "react") react(b.dataset.mid, b.dataset.e);
  if (a === "pinnew") pinDialog();
  if (a === "pinopen") { S.lb = b.dataset.mid; S.fresh = null; history.pushState({ lb: 1 }, ""); lightbox(); }
  if (a === "pinreact") await react(b.dataset.mid, b.dataset.e);
  if (a === "pindel" && confirm("¿Descolgar este logro?")) { const id = b.dataset.mid; const pm = S.msgs.find((m) => m.id === id); const { error } = await sb.from("messages").delete().eq("id", id); if (error) return fail(error, "descolgar"); if (pm?.media_path) sb.storage.from("media").remove([pm.media_path]).catch(() => {}); S.msgs = S.msgs.filter((m) => m.id !== id); closeLb(); render(); toast("Logro descolgado"); }
  if (a === "nudge") { await send(b.dataset.t, { kind: "nudge" }); toast("Toque enviado 👊"); }
  if (a === "nudgec") { const v = $("#nudgeIn").value.trim(); if (v) { $("#nudgeIn").value = ""; await send(v, { kind: "nudge" }); toast("Toque enviado 👊"); } }
  if (a === "push") enablePush();
  if (a === "theme") { setTema(b.dataset.t); render(); }
  if (a === "testpush") { const { data, error } = await sb.functions.invoke("notify", { body: { test: true } }); toast(error ? "La función notify no responde: revisa el README" : data?.sent ? "Enviada: debería llegarte en unos segundos" : "No hay suscripción guardada: vuelve a activarlas"); }
  if (a === "copycode") { try { await navigator.clipboard.writeText(`Únete a mi reto de ${total()} días: ${location.origin + location.pathname}\nCódigo: ${S.ch.code}`); toast("Copiado"); } catch { toast("Código: " + S.ch.code); } }
  if (a === "copyprompt") { const k = $("#repKind").value, from = k === "7" ? (addD(today(), -6) < S.ch.start_date ? S.ch.start_date : addD(today(), -6)) : S.ch.start_date; try { await navigator.clipboard.writeText(claudePrompt(from)); toast("Copiado. Ahora pégalo en Claude."); } catch { toast("No se pudo copiar"); } }
  if (a === "saverep") { const t = $("#repText").value.trim(); if (!t) return; const k = $("#repKind").value; const { data, error } = await sb.from("reports").insert({ challenge_id: S.ch.id, title: (k === "7" ? "Semana" : "Reto completo") + ` · día ${dayN()}`, body: t }).select().single(); if (error) return fail(error); upsertBy(S.reports, data); $("#repText").value = ""; render(); toast("Informe guardado"); }
  if (a === "saveme") { const n = $("#pName").value.trim(); if (!n) return; const { error } = await sb.from("profiles").upsert({ id: me, name: n, goal: $("#pGoal").value.trim() }); if (error) return fail(error); S.profiles[me] = { ...S.profiles[me], name: n, goal: $("#pGoal").value.trim() }; render(); toast("Guardado"); }
  if (a === "savecfg") { const st = $("#cStart").value; if (!st) return; const row = { title: $("#cTitle").value.trim() || "Reto 30 días", start_date: st, days: Math.max(7, Number($("#cDays").value) || 30), block: Math.max(1, Number($("#cBlock").value) || 7) }; const { error } = await sb.from("challenges").update(row).eq("id", S.ch.id); if (error) return fail(error); Object.assign(S.ch, row); render(); toast("Guardado"); }
  if (a === "authmode") { S.authMode = S.authMode === "signup" ? "login" : "signup"; render(); }
  if (a === "logout") { localStorage.removeItem(UK); await sb.auth.signOut(); }
  if (a === "diag") {
    // Para averiguar fallos de pantalla que solo salen en un móvil: posición y estilo de la cabecera y sus tarjetas.
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(), c = getComputedStyle(el); return { tag: el.tagName, cls: el.className?.baseVal ?? el.className, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), disp: c.display, pos: c.position, bg: c.backgroundColor }; };
    const q = (sel) => [...document.querySelectorAll(sel)].map(box);
    const info = { v: CACHE_V, ua: navigator.userAgent, standalone: standalone(), vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio, sy: scrollY, hdr: box($("#hdr")), duo: q("#hdr .duo"), pl: q("#hdr .pl"), svg: q("#hdr .pl svg"), plKids: q("#hdr .pl > div"), media: q("video,audio,iframe,embed,object"), atPoint: (() => { const pl = $("#hdr .pl svg"); if (!pl) return null; const r = pl.getBoundingClientRect(); return box(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })() };
    const t = JSON.stringify(info);
    try { await navigator.clipboard.writeText(t); toast("Diagnóstico copiado. Pégalo en el chat con Claude."); } catch { prompt("Copia este texto:", t); }
  }
});
document.addEventListener("change", (e) => {
  const i = e.target;
  if (i.matches("input[data-h]")) { const g = S.habits.find((x) => x.id === i.dataset.h)?.kind === "goal"; saveDay(S.date, { vals: { [i.dataset.h]: g ? numIn(i.value) : Math.max(0, Number(String(i.value).replace(",", ".")) || 0) } }); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input[data-h]")) { e.target.blur(); setTimeout(() => { if (pending) render(); }, 0); } });
document.addEventListener("submit", async (e) => {
  const f = e.target; if (!["authF", "createF", "joinF"].includes(f.id)) return;
  e.preventDefault(); const btn = f.querySelector('button[type="submit"]'); btn.disabled = true;
  try {
    if (f.id === "authF") {
      const email = $("#aEmail").value.trim(), password = $("#aPass").value;
      const r = S.authMode === "signup" ? await sb.auth.signUp({ email, password, options: { data: { name: $("#aName").value.trim() } } }) : await sb.auth.signInWithPassword({ email, password });
      if (r.error) throw r.error;
      if (!r.data.session) toast("Revisa tu email para confirmar la cuenta y luego entra.");
    }
    if (f.id === "createF") {
      const { error } = await sb.rpc("create_challenge", { p_title: $("#nTitle").value, p_start: $("#nStart").value || today(), p_days: Number($("#nDays").value) || 30, p_block: Number($("#nBlock").value) || 7 });
      if (error) throw error; S.tab = "hab"; await loadAll();
    }
    if (f.id === "joinF") {
      const { error } = await sb.rpc("join_challenge", { p_code: $("#jCode").value });
      if (error) throw error; S.tab = "hab"; await loadAll(); toast("¡Dentro! Añade tus hábitos.");
    }
  } catch (err) { toast(err.message === "Invalid login credentials" ? "Email o contraseña incorrectos" : err.message); }
  finally { if (document.body.contains(btn)) btn.disabled = false; }
});
$("#send").onclick = () => { if (rec.st === "review") return sendRec(); if (rec.st === "rec") return stopRec("send"); const i = $("#msgIn"), v = i.value; if (!v.trim()) return; i.value = ""; micUI(); i.focus(); sendText(v); };
$("#msgIn").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("#send").click(); } };
$("#attach").onclick = () => $("#file").click();
$("#gifBtn").onclick = () => gifDialog();

/* ---- notas de voz: 🎤 graba, ■ para y deja escucharla, ✕ descarta, Enviar la manda ---- */
const rec = { st: "", mr: null, stream: null, ctx: null, an: null, chunks: [], lv: [], t0: 0, timer: 0, then: "", file: null, tag: "", url: "", lock: null };
const RECMAX = 10 * 60; // segundos
// Primero AAC, que se oye en cualquier móvil; lo demás, si el navegador no sabe grabarlo.
const micMime = () => ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || "";
function micUI() {
  const txt = $("#msgIn").value.trim() !== "";
  $("#compose").classList.toggle("recording", rec.st === "rec"); $("#compose").classList.toggle("review", rec.st === "review");
  $("#mic").classList.toggle("hide", rec.st === "rec" || rec.st === "review" || txt);
  $("#send").classList.toggle("hide", !(rec.st === "rec" || rec.st === "review" || txt));
}
function recTick() {
  if (rec.an) { const a = new Uint8Array(rec.an.fftSize); rec.an.getByteTimeDomainData(a); let s = 0; for (const x of a) s += ((x - 128) / 128) ** 2; rec.lv.push(Math.sqrt(s / a.length)); } else rec.lv.push(0.05);
  const secs = (Date.now() - rec.t0) / 1000, n = 32, l = rec.lv.slice(-n);
  $("#recT").textContent = mmss(secs);
  $("#recW").innerHTML = Array.from({ length: n }, (_, i) => `<i style="height:${Math.round(10 + Math.min(1, (l[i - n + l.length] || 0) * 5) * 90)}%"></i>`).join("");
  if (secs >= RECMAX) { toast("Máximo 10 minutos"); stopRec("review"); }
}
// La onda del audio en 40 letras, para dibujarla sin tener que descargarlo.
function recTag(secs) {
  const l = rec.lv.length ? rec.lv : [0.05], at = (i) => Math.floor((i * l.length) / VN);
  const b = Array.from({ length: VN }, (_, i) => Math.max(...l.slice(at(i), Math.max(at(i) + 1, at(i + 1))))), mx = Math.max(...b, 0.02);
  return `_w${b.map((x) => Math.round((x / mx) * 35).toString(36)).join("")}_d${Math.max(1, Math.round(secs))}`;
}
async function startRec() {
  if (rec.st) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast("Este navegador no deja grabar audio.");
  rec.st = "wait"; stopVoice();
  // Sin cancelación de eco, Android graba con calidad normal y no con la de una llamada. En iPhone conviene dejarla.
  try { rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: isIOS(), noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { rec.st = ""; return toast(e.name === "NotFoundError" ? "No encuentro ningún micrófono." : e.name === "NotReadableError" ? "Otra aplicación está usando el micrófono." : "Sin permiso para el micrófono. Actívalo en los ajustes del navegador."); }
  const type = micMime(), stream = rec.stream, mr = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 96000 });
  Object.assign(rec, { st: "rec", mr, chunks: [], lv: [], t0: Date.now(), then: "review", an: null });
  try { rec.ctx = new (window.AudioContext || window.webkitAudioContext)(); rec.ctx.resume?.(); rec.an = rec.ctx.createAnalyser(); rec.an.fftSize = 2048; rec.ctx.createMediaStreamSource(stream).connect(rec.an); } catch { rec.an = null; }
  navigator.wakeLock?.request("screen").then((l) => { if (rec.st === "rec") rec.lock = l; else l.release(); }).catch(() => {});
  mr.ondataavailable = (e) => { if (e.data?.size) rec.chunks.push(e.data); };
  mr.onstop = () => { // también llega aquí si el sistema corta el micro (una llamada): lo grabado no se pierde
    const secs = (Date.now() - rec.t0) / 1000;
    clearInterval(rec.timer); stream.getTracks().forEach((t) => t.stop()); rec.ctx?.close().catch(() => {}); rec.lock?.release().catch(() => {});
    Object.assign(rec, { lock: null, ctx: null, mr: null, st: "" });
    if (rec.then === "drop") return micUI();
    if (secs < 1 || !rec.chunks.length) { micUI(); return toast("Audio demasiado corto"); }
    const mime = (mr.mimeType || type || "audio/webm").split(";")[0];
    rec.file = new File(rec.chunks, "audio." + (mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm"), { type: mime }); rec.tag = recTag(secs); rec.chunks = [];
    if (rec.then === "send") return sendRec();
    rec.st = "review"; rec.url = URL.createObjectURL(rec.file); $("#recP").innerHTML = voice("rec", rec.url, rec.tag); voiceUI(); micUI();
  };
  mr.start(250); rec.timer = setInterval(recTick, 60); recTick(); micUI();
}
function stopRec(then) { if (rec.st !== "rec" || rec.mr.state === "inactive") return; rec.then = then; rec.mr.stop(); }
function dropRec() { if (vnId === "rec") { stopVoice(); vnId = null; } if (rec.url) URL.revokeObjectURL(rec.url); Object.assign(rec, { st: "", file: null, url: "" }); $("#recP").innerHTML = ""; micUI(); }
function sendRec() { const f = rec.file, t = rec.tag; dropRec(); if (f) enqueue(f, "", t); }
$("#mic").onclick = () => startRec();
$("#recS").onclick = () => stopRec("review");
$("#recX").onclick = () => (rec.st === "review" ? dropRec() : stopRec("drop"));
$("#msgIn").addEventListener("input", micUI);
// Cerrar la foto ampliada: con la ✕, tocando fuera, con Escape o con el botón atrás del móvil.
function closeLb() {
  if (!S.lb) return Promise.resolve();
  S.lb = null; lightbox();
  if (!history.state?.lb) return Promise.resolve();
  return new Promise((ok) => { addEventListener("popstate", () => ok(), { once: true }); history.back(); setTimeout(ok, 400); });
}
$("#lb").addEventListener("click", (e) => { if (e.target.id === "lb" || e.target.closest("#lbX")) closeLb(); });
addEventListener("keydown", (e) => { if (e.key === "Escape") closeLb(); });
addEventListener("popstate", () => { if (S.lb) { S.lb = null; lightbox(); } });
$("#file").onchange = (e) => { const f = [...e.target.files]; e.target.value = ""; if (f.length) attachDialog(f); };
$("#gifFile").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) enqueue(f); };
// En el ordenador también vale pegar una imagen en la caja de texto o soltar archivos encima del chat.
$("#msgIn").addEventListener("paste", (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); attachDialog(f); } });
addEventListener("dragover", (e) => { if (S.ch && S.tab === "chat" && e.dataTransfer?.types.includes("Files")) e.preventDefault(); });
addEventListener("drop", (e) => { if (S.ch && S.tab === "chat" && e.dataTransfer?.files.length) { e.preventDefault(); attachDialog(e.dataTransfer.files); } });
micUI();
addEventListener("hashchange", () => { const t = location.hash.slice(1); if (TABS.some(([k]) => k === t) && t !== S.tab) { S.tab = t; render(); } });

/* ================= arranque ================= */
sb.auth.onAuthStateChange((_ev, session) => {
  const uid = session?.user?.id || null;
  if (uid === S.user?.id) return;
  S.user = session?.user || null; S.ready = false; S.ch = null;
  if (chan) { sb.removeChannel(chan); chan = null; }
  render();
  if (S.user) setTimeout(async () => { await loadAll(); pushHint = await pushState().catch(() => "unsupported"); refreshPush(); render(); }, 0);
});
setInterval(() => { if (S.ch && !pending && S.tab !== "chat") { const t = today(); if (S._t && S._t !== t) { if (S.date === S._t) S.date = t; render(); } S._t = t; } }, 60000);
render();
