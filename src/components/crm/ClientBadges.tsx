import { CLIENT_TYPES, label } from "@/lib/crm-constants";
import { formatDateTime, formatPrice } from "@/lib/format";
import { stageBadgeStyle } from "@/lib/lead-stages-shared";
import type { Client } from "@/lib/types";

// Small CRM badges, safe in server and client components. The stage badge that looks the
// stage up by key (server only) is ClientStatusBadge in ClientStageBadge.tsx.

/** A stage pill from a stage's label and colour (see lead-stages-shared.ts). */
export function StageBadge({ label: text, color }: { label: string; color: string }) {
  return (
    <span className="badge gap-1.5 whitespace-nowrap" style={stageBadgeStyle(color)}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
      {text}
    </span>
  );
}

/** "Buyer · 3+ BHK · ₹50 L – ₹80 L · Kadri, Bejai" */
export function requirementSummary(c: Pick<Client, "type" | "listing_type" | "bedrooms" | "budget_min" | "budget_max" | "localities">) {
  const parts: string[] = [label(CLIENT_TYPES, c.type)];
  if (c.bedrooms) parts.push(`${c.bedrooms}+ BHK`);
  if (c.budget_min || c.budget_max) {
    const lt = c.listing_type ?? undefined;
    const lo = c.budget_min ? formatPrice(c.budget_min, lt) : null;
    const hi = c.budget_max ? formatPrice(c.budget_max, lt) : null;
    parts.push(lo && hi ? `${lo} – ${hi}` : hi ? `up to ${hi}` : `from ${lo}`);
  }
  if (c.localities) parts.push(c.localities);
  return parts.join(" · ");
}

/** Follow-up time, red when overdue. `now` comes from the server render. */
export function FollowUp({ at, now }: { at: string | null; now: number }) {
  if (!at) return <span className="text-[var(--s-muted)]">—</span>;
  const overdue = new Date(at).getTime() < now;
  return <span className={overdue ? "font-bold text-[var(--s-late)]" : "text-[var(--s-text-2)]"}>{formatDateTime(at)}</span>;
}
