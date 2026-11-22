import type { Staff } from "@/lib/auth";
import { ACTIVITY_TYPES, label } from "@/lib/crm-constants";
import { formatDateTime } from "@/lib/format";
import type { ClientActivity } from "@/lib/types";
import { NoteBody } from "./notes/NoteEditor";

// The client page's timeline: every activity, newest first. Notes are type 'note' rows;
// the author can edit a note (shown as "edited"), the author or an admin can delete it.

export type TimelineEntry = ClientActivity & { actor_name: string | null; reference_no: string | null };

export function ClientTimeline({ activities, staff }: { activities: TimelineEntry[]; staff: Staff }) {
  return (
    <section className="card p-6" id="timeline">
      <h2 className="flex items-center gap-2 text-[20px] font-extrabold tracking-tight">
        Timeline
        {activities.length > 0 && <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold">{activities.length}</span>}
      </h2>
      {activities.length ? (
        <ol className="relative mt-4 space-y-4 text-sm before:absolute before:bottom-2 before:left-[5px] before:top-2 before:w-0.5 before:bg-[var(--s-border)]">
          {activities.map((a) => (
            <li key={a.id} className="relative pl-7">
              <span aria-hidden className={`absolute left-0 top-1 h-3 w-3 rounded-full ring-4 ring-white ${DOT[a.type] ?? "bg-zinc-400"}`} />
              <p>
                <span className="font-bold">{label(ACTIVITY_TYPES, a.type)}</span>{" "}
                <span className="text-[var(--s-muted)]">
                  {a.actor_name ? `by ${a.actor_name} · ` : ""}
                  {formatDateTime(a.created_at)}
                  {a.reference_no ? ` · ${a.reference_no}` : ""}
                  {a.edited_at ? <span title={`Edited ${formatDateTime(a.edited_at)}`}> · edited</span> : ""}
                </span>
              </p>
              {a.type === "note" ? (
                <NoteBody
                  note={{ id: a.id, body: a.body, edited_at: a.edited_at }}
                  canEdit={Boolean(a.actor_id) && a.actor_id === staff.userId}
                  canDelete={(Boolean(a.actor_id) && a.actor_id === staff.userId) || staff.role === "admin"}
                />
              ) : (
                a.body && <p className="mt-1 whitespace-pre-line break-words text-[var(--s-text-2)]">{a.body}</p>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-sm text-[var(--s-muted)]">Nothing logged yet.</p>
      )}
    </section>
  );
}

const DOT: Record<string, string> = {
  note: "bg-zinc-400",
  call: "bg-sky-500",
  whatsapp: "bg-emerald-500",
  email: "bg-indigo-500",
  meeting: "bg-amber-500",
  site_visit: "bg-violet-500",
  status: "bg-[var(--brand)]",
  assigned: "bg-pink-500",
  enquiry: "bg-cyan-500",
  shortlist: "bg-teal-500",
  deal: "bg-emerald-600",
  reminder: "bg-orange-500",
  file: "bg-slate-500",
  tag: "bg-fuchsia-500",
  temperature: "bg-rose-500",
  field: "bg-zinc-500",
  trash: "bg-red-500",
  restore: "bg-lime-600",
  import: "bg-blue-400",
  integration: "bg-cyan-600",
};
