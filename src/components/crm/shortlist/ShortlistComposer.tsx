"use client";

import { useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { createShortlist } from "@/app/admin/shortlist-actions";
import { useShortlistSelection } from "./selection";
import { ShareLink } from "./ShareLink";
import { greetName } from "@/lib/names";

// Turns the listings ticked in Best suggestions into a shortlist link for this client.

const EXPIRY_OPTIONS = [
  { value: "14", label: "2 weeks" },
  { value: "30", label: "30 days" },
  { value: "60", label: "60 days" },
  { value: "90", label: "90 days" },
];

type Created = { id: string; url: string; message: string; count: number; skipped: number };

export function ShortlistComposer({ client, brand }: { client: { id: string; name: string; phone: string }; brand: string }) {
  const { selected, clear } = useShortlistSelection();
  const first = greetName(client.name, "the client");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [expiry, setExpiry] = useState("30");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const [pending, start] = useTransition();

  function create() {
    setError(null);
    start(async () => {
      const res = await createShortlist(client.id, { propertyIds: selected, title: title || `Homes picked for ${first}`, note, expiryDays: Number(expiry) });
      if (!res.ok) return setError(res.error);
      setCreated(res);
      setTitle("");
      setNote("");
      clear();
    });
  }

  if (created) {
    return (
      <div className="space-y-3 rounded-2xl bg-[var(--s-brand-soft)] p-4">
        <p className="text-sm font-bold text-[var(--s-text)]">
          Shortlist ready: {created.count} listing{created.count === 1 ? "" : "s"}
        </p>
        {created.skipped > 0 && (
          <p className="text-xs text-[var(--s-text-2)]">
            {created.skipped} listing{created.skipped === 1 ? " was" : "s were"} left out because {created.skipped === 1 ? "it is" : "they are"} no longer live.
          </p>
        )}
        <ShareLink shortlistId={created.id} url={created.url} phone={client.phone} message={created.message} />
        <p className="text-xs text-[var(--s-text-2)]">WhatsApp opens a chat with {first} with the message filled in. Press send there.</p>
        <button type="button" onClick={() => setCreated(null)} className="text-xs font-bold text-[var(--brand)] hover:underline">
          Make another shortlist
        </button>
      </div>
    );
  }

  if (!selected.length) {
    return (
      <p className="rounded-2xl bg-[var(--s-bg)] p-4 text-sm text-[var(--s-text-2)]">
        Tick <span className="font-bold">Add to shortlist</span> on the listings in Best suggestions, then send them to {first} as one link.
      </p>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl bg-[var(--s-bg)] p-4">
      <p className="text-sm font-bold text-[var(--s-text)]">
        {selected.length} listing{selected.length === 1 ? "" : "s"} selected
        <button type="button" onClick={clear} className="ml-2 text-xs font-bold text-[var(--s-muted)] hover:text-[var(--brand)]">
          Clear
        </button>
      </p>
      <div>
        <label className="label" htmlFor="sl-title">
          Title <span className="font-normal text-[var(--s-muted)]">(optional)</span>
        </label>
        <input id="sl-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder={`Homes picked for ${first}`} className="input w-full" />
      </div>
      <div>
        <label className="label" htmlFor="sl-note">
          Note for {first} <span className="font-normal text-[var(--s-muted)]">(optional)</span>
        </label>
        <textarea
          id="sl-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={1000}
          placeholder="These are close to your office and within budget."
          className="input w-full"
        />
      </div>
      <div>
        <label className="label" htmlFor="sl-expiry">
          Link works for
        </label>
        <Dropdown id="sl-expiry" variant="field" label="Link works for" value={expiry} onChange={setExpiry} options={EXPIRY_OPTIONS} />
      </div>
      {error && <p className="text-sm font-semibold text-[var(--s-late)]">{error}</p>}
      <button type="button" onClick={create} disabled={pending} className="btn-primary w-full">
        {pending ? "Creating…" : "Create shortlist"}
      </button>
      <p className="text-xs text-[var(--s-muted)]">
        {first} sees photos, price and details only, branded {brand}. Owner details are never shown.
      </p>
    </div>
  );
}
