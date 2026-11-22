"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setLeadFlag } from "@/app/admin/lead-flag-actions";
import { trashClient } from "@/app/admin/trash-actions";
import { useConfirm } from "@/components/ConfirmDialog";
import { useSelectionState } from "@/components/crm/bulk/BulkSelection";
import { useLeads, type DrawerTab } from "./LeadsShell";
import { IconBin, IconStar } from "./icons";

// Client pieces of a Leads table row (Luca layout): the clickable row that opens the
// drawer, buttons that open it on a given tab, the highlight star and Move to Trash.

/** A table row that opens the lead's drawer when clicked anywhere that isn't a control. */
export function LeadRow({
  id,
  name,
  highlighted,
  unassigned = false,
  children,
}: {
  id: string;
  name: string;
  highlighted: boolean;
  /** No agent yet: the row gets a soft amber tint. */
  unassigned?: boolean;
  children: React.ReactNode;
}) {
  const ctx = useLeads();
  const sel = useSelectionState(id);
  const cls = [sel ? "is-selected" : "", highlighted ? "is-highlighted" : "", unassigned ? "is-unassigned" : ""].filter(Boolean).join(" ");
  return (
    <tr
      className={cls || undefined}
      onClick={(e) => {
        const t = e.target as HTMLElement;
        // Clicks from portals (popovers) bubble through React; only clicks in the row count.
        if (!e.currentTarget.contains(t)) return;
        if (t.closest("a, button, input, textarea, [role=checkbox], [role=dialog], [role=listbox], [data-no-row]")) return;
        // Text being selected is not a click.
        if (window.getSelection()?.toString()) return;
        // Focus comes back to the lead's name link when the drawer closes.
        ctx?.open(id, { name, trigger: e.currentTarget.querySelector<HTMLElement>("a[href]") });
      }}
    >
      {children}
    </tr>
  );
}

/** The lead's name as a link to its drawer (keyboard and middle-click friendly). */
export function LeadNameLink({ id, name, children, className }: { id: string; name: string; children: React.ReactNode; className?: string }) {
  const ctx = useLeads();
  const href = ctx?.hrefFor(id) ?? `/admin/clients/${id}`;
  return (
    <Link
      href={href}
      scroll={false}
      className={className}
      onClick={(e) => {
        if (!ctx || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        ctx.open(id, { name });
      }}
    >
      {children}
    </Link>
  );
}

/** A row action button that opens the drawer on a tab. */
export function OpenLeadButton({ id, name, tab, title, className, children }: { id: string; name: string; tab?: DrawerTab; title: string; className: string; children: React.ReactNode }) {
  const ctx = useLeads();
  return (
    <button type="button" className={className} title={title} aria-label={`${title}: ${name}`} onClick={() => ctx?.open(id, { name, tab })}>
      {children}
    </button>
  );
}

/** Luca's highlight star: toggles the "Highlighted" flag at once. */
export function HighlightStar({ id, on, variant = "flag" }: { id: string; on: boolean; variant?: "flag" | "header" }) {
  const router = useRouter();
  const ctx = useLeads();
  const [value, setValue] = useState(on);
  const [seen, setSeen] = useState(on);
  if (seen !== on) {
    setSeen(on);
    setValue(on);
  }
  const [pending, start] = useTransition();
  const toggle = () => {
    const next = !value;
    setValue(next);
    start(async () => {
      const res = await setLeadFlag(id, "is_highlighted", next);
      if (!res.ok) {
        setValue(!next);
        ctx?.toast(res.error, true);
      } else ctx?.toast(next ? "Highlighted" : "Highlight removed");
      router.refresh();
    });
  };
  const label = value ? "Remove highlight" : "Highlight";
  if (variant === "header") {
    return (
      <button type="button" className={`dw-close star${value ? " star-on" : ""}`} onClick={toggle} disabled={pending} aria-pressed={value} aria-label={label} title={label}>
        <IconStar filled={value} />
      </button>
    );
  }
  return (
    <button type="button" className={`lf-flag clickable ${value ? "lf-star" : "lf-muted"}`} onClick={toggle} disabled={pending} aria-pressed={value} aria-label={label} title={label}>
      <IconStar filled={value} />
    </button>
  );
}

/** Move to Trash (admins): confirm, trash, close the drawer / refresh the list. */
export function TrashButton({ id, name, variant = "row" }: { id: string; name: string; variant?: "row" | "header" }) {
  const router = useRouter();
  const ctx = useLeads();
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  async function onClick() {
    const ok = await confirm({
      title: `Move ${name} to Trash?`,
      message: "The lead leaves every list and stops getting follow-ups. An admin can restore it from Trash within 30 days, after that it is deleted for good.",
      confirmLabel: "Move to Trash",
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const res = await trashClient(id);
      if (res?.ok) {
        ctx?.toast(`${name} moved to Trash`);
        if (variant === "header" && ctx) ctx.close();
        else router.refresh();
      } else ctx?.toast(res?.error ?? "Could not move this lead to Trash.", true);
    });
  }
  return (
    <>
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        className={variant === "header" ? "dw-close bin" : "row-act ra-bin"}
        title="Move to Trash"
        aria-label={`Move ${name} to Trash`}
      >
        <IconBin />
      </button>
      {dialog}
    </>
  );
}
