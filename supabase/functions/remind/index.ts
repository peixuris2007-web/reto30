// Función "remind": la llama un cron cada noche. A quien no haya completado sus hábitos de hoy,
// le manda un aviso con lo que le falta, y al compañero le avisa de que el otro va flojo.
// IMPORTANTE: al crearla, desactiva "Enforce JWT Verification" (la protege el secreto CRON_SECRET).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

webpush.setVapidDetails(
  Deno.env.get("VAPID_SUBJECT") ?? "mailto:reto@example.com",
  Deno.env.get("VAPID_PUBLIC_KEY")!,
  Deno.env.get("VAPID_PRIVATE_KEY")!,
);
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

async function pushTo(userIds: string[], payload: Record<string, unknown>) {
  if (!userIds.length) return 0;
  const { data: subs } = await admin.from("push_subs").select("*").in("user_id", userIds);
  let sent = 0;
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 3 },
      );
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await admin.from("push_subs").delete().eq("endpoint", s.endpoint);
    }
  }));
  return sent;
}

Deno.serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== Deno.env.get("CRON_SECRET")) return new Response("no", { status: 401 });

  const tz = Deno.env.get("TIMEZONE") ?? "Europe/Madrid";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date()); // YYYY-MM-DD
  const { data: chs } = await admin.from("challenges").select("*").lte("start_date", today);
  let sent = 0;

  for (const c of chs ?? []) {
    const dayN = Math.round((Date.parse(today) - Date.parse(c.start_date)) / 864e5) + 1;
    if (dayN > c.days) continue;
    const [{ data: mem }, { data: hs }, { data: ls }, { data: profs }] = await Promise.all([
      admin.from("members").select("user_id").eq("challenge_id", c.id),
      admin.from("habits").select("*").eq("challenge_id", c.id).eq("archived", false),
      admin.from("logs").select("*").eq("challenge_id", c.id).eq("day", today),
      admin.from("profiles").select("id,name"),
    ]);
    const nameOf = (id: string) => profs?.find((p) => p.id === id)?.name || "Tu compañero";

    for (const m of mem ?? []) {
      // Igual que la app: un hábito creado antes de empezar cuenta desde el día 1.
      const fromOf = (h: { from_date: string; created_at?: string }) =>
        h.from_date > c.start_date && h.created_at && new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(h.created_at)) < h.from_date ? c.start_date : h.from_date;
      // Solo los hábitos que tocan hoy (0 = lunes … 6 = domingo; sin días = todos).
      const dow = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7;
      const toca = (h: { days?: number[] | null }) => !Array.isArray(h.days) || !h.days.length || h.days.map(Number).includes(dow);
      const mine = (hs ?? []).filter((h) => h.owner === m.user_id && fromOf(h) <= today && toca(h));
      if (!mine.length) continue;
      const v = (ls ?? []).find((l) => l.owner === m.user_id)?.vals ?? {};
      const missing = mine.filter((h) =>
        h.kind === "check" ? !(Number(v[h.id]) >= 1) : !(Number(v[h.id] ?? 0) >= Number(h.target)));
      if (!missing.length) continue;

      sent += await pushTo([m.user_id], {
        title: `Día ${dayN}: te ${missing.length > 1 ? "faltan" : "falta"} ${missing.length}`,
        body: missing.map((h) => h.name).join(", ") + ". Aún estás a tiempo 🔥",
        tag: "remind", url: "./",
      });
      const partners = (mem ?? []).map((x) => x.user_id).filter((id) => id !== m.user_id);
      sent += await pushTo(partners, {
        title: `👀 ${nameOf(m.user_id)} aún no ha cerrado el día`,
        body: `Le falta: ${missing.map((h) => h.name).join(", ")}. Dale un toque.`,
        tag: "partner-" + m.user_id, url: "./#duo",
      });
    }
  }
  return new Response(JSON.stringify({ sent }), { headers: { "Content-Type": "application/json" } });
});
