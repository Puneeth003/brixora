"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Dropdown } from "@/components/Dropdown";
import { changeLeadOwner } from "@/app/admin/owner-actions";

export type OwnerOption = { id: string; name: string | null; email: string | null; role: string; agent_type: string | null };

const label = (s: OwnerOption) => `${s.name ?? s.email ?? "—"}${s.role === "admin" ? " (admin)" : ""}`;

/** Admin-only "Change owner" control: pick an agent and the lead moves to them at once. */
export function OwnerPicker({ clientId, ownerId, staff }: { clientId: string; ownerId: string | null; staff: OwnerOption[] }) {
  const router = useRouter();
  const [value, setValue] = useState(ownerId ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  // Channel partners (brokers) can't own leads.
  const owners = staff.filter((s) => s.agent_type !== "broker");
  const options = [{ value: "", label: "Unassigned" }, ...owners.map((s) => ({ value: s.id, label: label(s) }))];

  function pick(next: string) {
    if (next === value) return;
    const prev = value;
    setValue(next);
    setMsg(null);
    start(async () => {
      const res = await changeLeadOwner(clientId, next, prev);
      if (!res?.ok) {
        setValue(prev);
        setMsg({ ok: false, text: res?.error ?? "Couldn't change the owner." });
        return;
      }
      setMsg({ ok: true, text: res.message ?? "Owner changed." });
      router.refresh();
    });
  }

  return (
    <div className="min-w-0 space-y-1 text-left">
      <Dropdown
        variant="field"
        label="Lead owner"
        value={value}
        onChange={pick}
        options={options}
        disabled={pending}
        searchable={owners.length > 8}
        className="min-w-[180px]"
      />
      {pending && <p className="text-xs text-[var(--s-muted)]">Saving…</p>}
      {msg && <p className={`text-xs font-semibold ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</p>}
    </div>
  );
}
