import type { Staff } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import type { Client } from "@/lib/types";
import { AddNoteForm, NoteBody } from "./NoteEditor";

// Quick notes on the client page. Notes are client_activities rows of type 'note' (no
// separate table): add here, edit your own (edited_at marks an edit), delete your own (admins
// any). They show on the timeline too. The card shows the latest few.

const SHOWN = 5;

type NoteRow = { id: string; body: string | null; actor_id: string | null; created_at: string; edited_at: string | null; actor_name: string | null };

export async function NotesPanel({ client, staff }: { client: Client; staff: Staff }) {
  const [notes, total] = await Promise.all([
    db.all<NoteRow>(
      `SELECT a.id, a.body, a.actor_id, a.created_at, a.edited_at, COALESCE(u.name, u.email) AS actor_name
         FROM client_activities a LEFT JOIN users u ON u.id = a.actor_id
        WHERE a.client_id = ? AND a.type = 'note' ORDER BY a.created_at DESC LIMIT ${SHOWN}`,
      [client.id],
    ),
    db.count("SELECT COUNT(*) FROM client_activities WHERE client_id = ? AND type = 'note'", [client.id]),
  ]);

  return (
    <section className="card space-y-4 p-6" id="notes">
      <h2 className="flex items-center gap-2 text-[20px] font-extrabold tracking-tight">
        Notes
        {total > 0 && <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold tabular-nums">{total}</span>}
      </h2>
      <AddNoteForm clientId={client.id} />
      {notes.length > 0 && (
        <ul className="divide-y divide-[var(--s-border)] border-t border-[var(--s-border)] text-sm">
          {notes.map((n) => (
            <li key={n.id} className="py-3">
              <p className="text-xs text-[var(--s-muted)]">
                <span className="font-bold text-[var(--s-text-2)]">{n.actor_name ?? "System"}</span> · {formatDateTime(n.created_at)}
                {n.edited_at ? ` · edited ${formatDateTime(n.edited_at)}` : ""}
              </p>
              <NoteBody note={{ id: n.id, body: n.body, edited_at: n.edited_at }} canEdit={n.actor_id === staff.userId} canDelete={n.actor_id === staff.userId || staff.role === "admin"} />
            </li>
          ))}
        </ul>
      )}
      {total > SHOWN && (
        <a href="#timeline" className="block text-xs font-bold text-[var(--brand)] hover:underline">
          All {total} notes are on the timeline ↓
        </a>
      )}
    </section>
  );
}
