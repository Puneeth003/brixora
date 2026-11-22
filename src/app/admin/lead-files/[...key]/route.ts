import { checkStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadClientFor } from "@/lib/crm";
import { isInlineType, LEAD_FILE_TYPES } from "@/lib/lead-files";
import { isValidKey, readStoredFile } from "@/lib/storage";

// Files attached to CRM leads. Keys are <client_id>/<uuid>.<ext>; served only to internal
// staff who can see the lead (never a channel partner, never a lead in Trash).
export async function GET(req: Request, ctx: RouteContext<"/admin/lead-files/[...key]">) {
  const check = await checkStaff();
  if (check.status !== "ok") return new Response("Unauthorized", { status: 401 });
  if (check.isPartner) return new Response("Not found", { status: 404 });

  const { key } = await ctx.params;
  const name = key.join("/");
  const ext = name.split(".").pop() ?? "";
  if (!isValidKey(name) || key.length !== 2 || !LEAD_FILE_TYPES[ext]) return new Response("Not found", { status: 404 });
  const { status: _status, ...staff } = check;
  void _status;
  const client = await loadClientFor(staff, key[0]);
  if (!client) return new Response("Not found", { status: 404 });

  const row = await db.one<{ original_name: string; mime: string }>("SELECT original_name, mime FROM client_files WHERE storage_path = ? AND client_id = ?", [
    name,
    client.id,
  ]);
  if (!row) return new Response("Not found", { status: 404 });
  const data = await readStoredFile("lead-files", name);
  if (!data) return new Response("Not found", { status: 404 });

  // The stored type, but only from the known list (never echo anything else).
  const type = Object.values(LEAD_FILE_TYPES).includes(row.mime) ? row.mime : LEAD_FILE_TYPES[ext];
  const download = new URL(req.url).searchParams.has("download") || !isInlineType(type);
  const ascii = row.original_name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": type === "text/plain" || type === "text/csv" ? `${type}; charset=utf-8` : type,
      "Content-Length": String(data.length),
      "Cache-Control": "private, no-store",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(row.original_name)}`,
      "X-Content-Type-Options": "nosniff",
      // A PDF can carry scripts; the browser viewer runs it sandboxed.
      "Content-Security-Policy": "sandbox",
      "Referrer-Policy": "no-referrer",
    },
  });
}
