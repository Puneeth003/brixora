"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { addCoOwner, removeCoOwner } from "@/app/admin/owner-actions";
import type { OwnerOption } from "./OwnerPicker";

// Lead page → Summary → Shared with: co-owners who also see and work the lead. Admins add and
// remove them; everyone else just sees the names.

const label = (s: { name: string | null; email: string | null }) => s.name ?? s.email ?? "—";

export function CoOwnersPicker({
  clientId,
  ownerId,
  coOwners,
  staff,
  canEdit,
}: {
  clientId: string;
  ownerId: string | null;
  coOwners: { id: string; name: string | null; email: string | null }[];
  staff: OwnerOption[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const taken = new Set([ownerId ?? "", ...coOwners.map((c) => c.id)]);
  const options = staff.filter((s) => s.agent_type !== "broker" && !taken.has(s.id)).map((s) => ({ value: s.id, label: `${label(s)}${s.role === "admin" ? " (admin)" : ""}` }));

  function run(fn: () => Promise<{ ok: boolean; error?: string } | null>) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (res && !res.ok) setError(res.error ?? "Couldn't save.");
      router.refresh();
    });
  }

  if (!canEdit && !coOwners.length) return null;
  return (
    <div className={`min-w-0 space-y-1.5 text-left ${pending ? "opacity-70" : ""}`}>
      {coOwners.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {coOwners.map((c) => (
            <li key={c.id} className="inline-flex items-center gap-1 rounded-xl bg-[var(--s-seg)] py-1 pr-1 pl-2.5 text-sm font-semibold text-[var(--s-text)]">
              {label(c)}
              {canEdit && (
                <button
                  type="button"
                  className="grid size-5 place-items-center rounded-lg text-[var(--s-muted)] hover:bg-white hover:text-[var(--s-late)]"
                  onClick={() => run(() => removeCoOwner(clientId, c.id))}
                  aria-label={`Stop sharing with ${label(c)}`}
                  disabled={pending}
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && options.length > 0 && (
        <Dropdown
          key={coOwners.length}
          variant="field"
          label="Share with"
          placeholder="+ Share with…"
          value=""
          onChange={(v) => run(() => addCoOwner(clientId, v))}
          options={options}
          searchable={options.length > 8}
          disabled={pending}
          className="min-w-[180px]"
          buttonClassName="py-1.5 text-sm"
        />
      )}
      {error && <p className="text-xs font-semibold text-red-600">{error}</p>}
    </div>
  );
}
