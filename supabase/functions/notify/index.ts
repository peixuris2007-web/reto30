// Función "notify": la app la llama justo después de enviar un mensaje, toque, prueba o "día completado".
// Manda una notificación push a los demás miembros del reto.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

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
        { TTL: 60 * 60 * 12 },
      );
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await admin.from("push_subs").delete().eq("endpoint", s.endpoint);
      else console.error("push error", code, (e as Error).message);
    }
  }));
  return sent;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = await admin.auth.getUser(jwt);
  if (!user) return json({ error: "no autenticado" }, 401);

  const { message_id, test } = await req.json().catch(() => ({}));
  if (test) {
    const sent = await pushTo([user.id], { title: "🔔 Notificaciones funcionando", body: "Así te llegarán los toques de tu compañero.", tag: "test", url: "./" });
    return json({ sent });
  }
  const { data: m } = await admin.from("messages").select("*").eq("id", message_id).maybeSingle();
  if (!m || m.sender !== user.id) return json({ error: "mensaje no encontrado" }, 404);

  const { data: prof } = await admin.from("profiles").select("name").eq("id", user.id).maybeSingle();
  const name = prof?.name || "Tu compañero";
  const { data: others } = await admin.from("members").select("user_id")
    .eq("challenge_id", m.challenge_id).neq("user_id", user.id);

  const text = m.media_type === "gif" ? "" : (m.body ?? "").slice(0, 140);
  const gif = m.media_type === "gif" || m.media_type === "image/gif";
  const media = gif ? "🎞️ GIF" : m.media_type?.startsWith("audio") ? "🎤 Audio" : m.media_type?.startsWith("video") ? "🎥 Vídeo" : m.media_path ? "📷 Foto" : "";
  const p =
    m.kind === "nudge" ? { title: `👊 ${name} te ha dado un toque`, body: text } :
    m.kind === "proof" ? { title: `📷 ${name} ha subido una prueba${m.habit ? " de " + m.habit : ""}`, body: text || media } :
    m.kind === "done"  ? { title: `🔥 ${name} ha completado el día`, body: text || "Te toca." } :
    m.kind === "pin"   ? { title: `📌 ${name} ha colgado un logro`, body: text || "Míralo en el mural" } :
                         { title: name, body: text || media || "Nuevo mensaje" };

  const sent = await pushTo((others ?? []).map((o) => o.user_id), { ...p, id: m.id, tag: m.kind === "msg" ? "chat" : m.kind, url: m.kind === "msg" ? "./#chat" : m.kind === "pin" ? "./#mural" : "./" });
  return json({ sent });
});
