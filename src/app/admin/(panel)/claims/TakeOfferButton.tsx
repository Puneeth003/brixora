"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { takeOffer } from "@/app/admin/routing-actions";

// Leads to claim: "Take it". The first person to press it owns the lead and goes straight to it.
export function TakeOfferButton({ offerId }: { offerId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function take() {
    setError(null);
    start(async () => {
      const res = await takeOffer(offerId);
      if (res.ok && res.clientId) {
        router.push(`/admin/clients/${res.clientId}`);
        return;
      }
      setError(res.ok ? null : (res.error ?? "Could not take it."));
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" className="btn-primary" onClick={take} disabled={pending}>
        {pending ? "Taking…" : "Take it"}
      </button>
      {error && (
        <p role="status" className="text-xs font-bold text-[var(--s-late)]">
          {error}
        </p>
      )}
    </div>
  );
}
