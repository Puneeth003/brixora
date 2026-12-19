import { readStoredFile } from "@/lib/storage";
import { contentTypeOf } from "@/lib/broadcast-media";

// Public: WhatsApp broadcast header files (lib/broadcast-media). Meta downloads them from
// here for every message, so no login. Names are random UUIDs, never reused.
export async function GET(_req: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const m = /^[0-9a-f-]{36}\.([a-z0-9]{2,4})$/.exec(name);
  const type = m ? contentTypeOf(m[1]) : null;
  if (!m || !type) return new Response("Not found", { status: 404 });
  const data = await readStoredFile("broadcast-media", name);
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": type,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      ...(type.startsWith("image/") || type.startsWith("video/") ? {} : { "Content-Disposition": "attachment" }),
    },
  });
}
