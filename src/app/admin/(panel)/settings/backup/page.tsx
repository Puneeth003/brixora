import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { requireFullAdmin } from "@/lib/auth";
import { backupSummary } from "@/lib/backup";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { SettingsFrame } from "../SettingsNav";
import { BackupPanel } from "./BackupPanel";

export const metadata: Metadata = { title: "Backup" };

// Settings → Backup: download the whole database as an .sql file. Real admins only (not
// agents with page access), and every download needs a fresh one-time code.
export default async function BackupPage() {
  await requireFullAdmin();
  return (
    <SettingsFrame
      active="backup"
      title="Backup"
      description="Download the whole database as one .sql file: every lead, listing, owner, deal, chat and setting. Each download needs a one-time code."
    >
      <Suspense fallback={<div className="card h-64 animate-pulse" />}>
        <Content />
      </Suspense>
    </SettingsFrame>
  );
}

const size = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : b >= 1024 ** 2 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

type Recent = { id: string; downloaded_at: string; ip: string | null; name: string | null; email: string | null };

async function Content() {
  await connection();
  const admin = await requireFullAdmin();
  const [summary, me, recent] = await Promise.all([
    backupSummary().catch(() => null),
    db.one<{ totp_enabled: boolean }>("SELECT totp_enabled FROM users WHERE id = ?", [admin.userId]),
    db.all<Recent>(
      `SELECT b.id, b.downloaded_at, b.ip, u.name, u.email FROM backup_requests b LEFT JOIN users u ON u.id = b.user_id
        WHERE b.downloaded_at IS NOT NULL ORDER BY b.downloaded_at DESC LIMIT 10`,
    ),
  ]);

  return (
    <div className="space-y-5">
      <section className="card grid gap-4 p-6 text-sm sm:grid-cols-3">
        <Stat label="Tables" value={summary ? String(summary.tables) : "—"} />
        <Stat label="Rows (about)" value={summary ? summary.rows.toLocaleString("en-IN") : "—"} />
        <Stat label="Size in the database" value={summary ? size(summary.bytes) : "—"} />
        <ul className="list-disc space-y-1 pl-5 text-[var(--s-text-2)] sm:col-span-3">
          <li>Standard MySQL format: restore with phpMyAdmin → Import, or <code className="font-mono text-xs">mysql -u USER -p DATABASE &lt; file.sql</code>.</li>
          <li>Taken as one moment in time, even while the team keeps working.</li>
          <li>Sign-in sessions and login codes are left out (structure only), so a restore signs everyone out.</li>
          <li>Photos, videos and uploaded documents are files in storage, not in the database, so they are not in this file.</li>
        </ul>
      </section>

      <BackupPanel hasApp={Boolean(me?.totp_enabled)} email={admin.email} />

      <section className="card p-6 text-sm">
        <h2 className="mb-3 text-base font-extrabold tracking-tight">Recent backups</h2>
        {recent.length ? (
          <ul className="divide-y divide-[var(--s-border)]">
            {recent.map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-2 py-2.5">
                <span className="font-semibold">{r.name ?? r.email ?? "Removed user"}</span>
                <span className="text-[var(--s-muted)]">
                  {formatDateTime(r.downloaded_at)}
                  {r.ip ? ` · ${r.ip}` : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[var(--s-muted)]">No backups downloaded yet.</p>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs font-bold text-[var(--s-muted)]">{label}</p>
      <p className="text-xl font-extrabold tracking-tight">{value}</p>
    </div>
  );
}
