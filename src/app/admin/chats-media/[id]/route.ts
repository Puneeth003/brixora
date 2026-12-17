import { checkStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { canSeeChat, fetchMedia } from "@/lib/wa-inbox";

// Photos, videos, voice notes and documents in WhatsApp live chat. Meta keeps them behind
// the access token, so they are fetched here for staff who can see that chat.
const INLINE = /^(image\/(jpeg|png|webp)|video\/(mp4|3gpp)|audio\/(aac|mp4|mpeg|amr|ogg)(;.*)?)$/;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const check = await checkStaff();
  if (check.status !== "ok") return new Response("Unauthorized", { status: 401 });
  if (check.isPartner) return new Response("Not found", { status: 404 });
  const { id } = await ctx.params;
  if (!/^\d{5,40}$/.test(id)) return new Response("Not found", { status: 404 });
  const row = await db.one<{ phone: string; media_name: string | null }>("SELECT phone, media_name FROM wa_chat_messages WHERE media_id = ? LIMIT 1", [id]);
  if (!row) return new Response("Not found", { status: 404 });
  const { status: _status, ...staff } = check;
  void _status;
  if (!(await canSeeChat(staff, row.phone))) return new Response("Not found", { status: 404 });
  const file = await fetchMedia(id);
  if (!file) return new Response("This file is no longer available from WhatsApp.", { status: 404 });
  const inline = INLINE.test(file.mime) && !new URL(req.url).searchParams.has("download");
  const name = (row.media_name || `whatsapp-${id}`).replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(new Uint8Array(file.body), {
    headers: {
      "Content-Type": inline ? file.mime : "application/octet-stream",
      "Content-Length": String(file.body.byteLength),
      "Cache-Control": "private, max-age=3600",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
      "Referrer-Policy": "no-referrer",
    },
  });
}
