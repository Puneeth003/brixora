"use client";

import { useRouter } from "next/navigation";
import { useActionState, useRef, useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { addNote, deleteNote, editNote } from "@/app/admin/note-actions";
import type { ActionState } from "@/lib/types";

// Quick-note controls, shared by the Notes card and the timeline.

export function AddNoteForm({ clientId }: { clientId: string }) {
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const res = await addNote(prev, fd);
    if (res?.ok) {
      ref.current?.reset();
      router.refresh();
    }
    return res;
  }, null);
  return (
    <form ref={ref} action={action} className="space-y-2">
      <input type="hidden" name="client_id" value={clientId} />
      <textarea
        name="body"
        rows={2}
        required
        maxLength={4000}
        placeholder="Jot a quick note: preferences, family, timing, objections…"
        className="input"
        aria-label="New note"
        onKeyDown={(e) => {
          // Ctrl / Cmd + Enter saves.
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        {state && !state.ok && <p className="text-sm font-semibold text-[var(--s-late)]">{state.error}</p>}
        <button className="btn-primary ml-auto px-5" disabled={pending}>
          {pending ? "Saving…" : "Add note"}
        </button>
      </div>
    </form>
  );
}

/** A note's text, with Edit (author) and Delete (author or admin) when allowed. */
export function NoteBody({
  note,
  canEdit,
  canDelete,
  className = "",
}: {
  note: { id: string; body: string | null; edited_at: string | null };
  canEdit: boolean;
  canDelete: boolean;
  className?: string;
}) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [state, action, saving] = useActionState(async (prev: ActionState, fd: FormData) => {
    const res = await editNote(prev, fd);
    if (res?.ok) {
      setEditing(false);
      router.refresh();
    }
    return res;
  }, null);

  if (editing) {
    return (
      <form action={action} className={`mt-1.5 space-y-2 ${className}`}>
        <input type="hidden" name="id" value={note.id} />
        <input type="hidden" name="edited_at" value={note.edited_at ?? ""} />
        <textarea
          name="body"
          rows={3}
          required
          maxLength={4000}
          defaultValue={note.body ?? ""}
          className="input"
          aria-label="Edit note"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          {state && !state.ok && <p className="text-xs font-semibold text-[var(--s-late)]">{state.error}</p>}
          <button type="button" onClick={() => setEditing(false)} className="btn-secondary ml-auto px-4 py-1.5 text-sm">
            Cancel
          </button>
          <button className="btn-primary px-4 py-1.5 text-sm" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className={`${pending ? "opacity-60" : ""} ${className}`}>
      {note.body && <p className="mt-1 whitespace-pre-line break-words text-[var(--s-text-2)]">{note.body}</p>}
      {(canEdit || canDelete) && (
        <div className="mt-1 flex gap-3">
          {canEdit && (
            <button type="button" onClick={() => setEditing(true)} className="text-xs font-bold text-[var(--s-muted)] hover:text-[var(--brand)]">
              Edit
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              disabled={pending}
              onClick={async () => {
                const ok = await confirm({ title: "Delete this note?", message: "It is removed from the lead's timeline too.", confirmLabel: "Delete", danger: true });
                if (!ok) return;
                setError(null);
                start(async () => {
                  const res = await deleteNote(note.id);
                  if (res && !res.ok) setError(res.error ?? "Couldn't delete the note.");
                  router.refresh();
                });
              }}
              className="text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-late)]"
            >
              Delete
            </button>
          )}
        </div>
      )}
      {error && <p className="mt-1 text-xs font-semibold text-[var(--s-late)]">{error}</p>}
      {dialog}
    </div>
  );
}
