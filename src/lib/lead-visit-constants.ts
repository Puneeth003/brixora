// Buyer / tenant site visits (Leads → Site visits). Shared by server and client components.

export type LeadVisitStatus = "requested" | "confirmed" | "done" | "no_show" | "cancelled";
export type LeadVisitOutcome = "interested" | "not_interested" | "offer" | "thinking";

export const VISIT_STATUS: Record<LeadVisitStatus, { label: string; cls: string }> = {
  requested: { label: "To confirm", cls: "bg-amber-100 text-amber-800" },
  confirmed: { label: "Confirmed", cls: "bg-sky-100 text-sky-800" },
  done: { label: "Done", cls: "bg-emerald-100 text-emerald-800" },
  no_show: { label: "No-show", cls: "bg-zinc-200 text-zinc-700" },
  cancelled: { label: "Cancelled", cls: "bg-zinc-100 text-zinc-500" },
};

export const VISIT_OUTCOMES: { value: LeadVisitOutcome; label: string }[] = [
  { value: "interested", label: "Interested" },
  { value: "thinking", label: "Thinking about it" },
  { value: "offer", label: "Made an offer" },
  { value: "not_interested", label: "Not interested" },
];

export const outcomeLabel = (v: string | null) => VISIT_OUTCOMES.find((o) => o.value === v)?.label ?? null;
