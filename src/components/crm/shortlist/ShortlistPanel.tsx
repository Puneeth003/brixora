import type { Staff } from "@/lib/auth";
import { loadClientFor } from "@/lib/crm";
import { clientShortlists, shortlistMessage } from "@/lib/lead-shortlist";
import { getSite } from "@/lib/site-settings";
import { ShortlistComposer } from "./ShortlistComposer";
import { PastShortlists } from "./PastShortlists";
import type { Client } from "@/lib/types";

// Client page panel (feature: shortlist): the "Create shortlist" composer for the listings
// ticked in Best suggestions, the link with Copy and "Share on WhatsApp", and past
// shortlists with opened / not opened and which listings were viewed.

export async function ShortlistPanel({ client, staff }: { client: Client; staff: Staff }) {
  // The page has already checked access; checked again so the panel is safe on its own.
  const c = await loadClientFor(staff, client.id);
  if (!c) return null;
  const [lists, site] = await Promise.all([clientShortlists(c.id), getSite()]);
  const who = { id: c.id, name: c.name, phone: c.phone };

  return (
    <section className="card space-y-4 p-6">
      <h2 className="flex items-center gap-2 text-[20px] font-extrabold tracking-tight">
        Shortlists
        {lists.length > 0 && <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold">{lists.length}</span>}
      </h2>
      <ShortlistComposer client={who} brand={site.name} />
      {lists.length > 0 ? (
        <PastShortlists client={who} lists={lists.map((s) => ({ ...s, message: shortlistMessage(c.name, site.name, s.url, s.items.filter((i) => i.live).length) }))} />
      ) : (
        <p className="text-sm text-[var(--s-muted)]">No shortlists sent to {c.name.split(/\s+/)[0]} yet.</p>
      )}
    </section>
  );
}
