import { connection } from "next/server";
import { checkStaff } from "@/lib/auth";
import { sqlDumpStream } from "@/lib/backup";
import { sha256 } from "@/lib/crypto";
import { db } from "@/lib/db";

// Settings → Backup download. POST only (the one-time token stays out of URLs and
// history), signed-in full admin only, and the token must belong to that admin, be
// unexpired and unused. It is spent before the file starts, so it gives one download.

export async function POST(request: Request) {
  await connection();
  const check = await checkStaff();
  if (check.status !== "ok") return new Response("Please sign in again.", { status: 401 });
  if (check.role !== "admin") return new Response("Only admins can download backups.", { status: 403 });

  const form = await request.formData().catch(() => null);
  const token = String(form?.get("token") ?? "");
  const gzip = form?.get("format") === "gz";
  if (!token) return new Response("Missing download code.", { status: 400 });

  const spent = await db.run(
    `UPDATE backup_requests SET used_at = UTC_TIMESTAMP(3), downloaded_at = UTC_TIMESTAMP(3)
      WHERE token_hash = ? AND user_id = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP(3)`,
    [sha256(token), check.userId],
  );
  if (spent.affectedRows !== 1) {
    return new Response("This download link has expired or was already used. Go back to Settings → Backup and verify again.", { status: 410 });
  }

  const stamp = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 16).replace("T", "_").replace(":", "-");
  const file = `brixora-backup-${stamp}-IST.sql${gzip ? ".gz" : ""}`;
  console.info(`[backup] full database download by ${check.email}`);
  return new Response(sqlDumpStream({ by: check.name ? `${check.name} <${check.email}>` : check.email }, gzip), {
    headers: {
      "Content-Type": gzip ? "application/gzip" : "application/sql; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
