"use client";

import { useState, useTransition } from "react";
import { markShortlistSent } from "@/app/admin/shortlist-actions";

// Copy and "Share on WhatsApp" for one shortlist link. WhatsApp opens a chat with the
// client, pre-filled (a wa.me link, not the API): the agent presses send. Either button
// marks the list as sent, which logs it on the client's timeline the first time.

export function ShareLink({
  shortlistId,
  url,
  phone,
  message,
  compact = false,
}: {
  shortlistId: string;
  url: string;
  phone: string;
  message: string;
  compact?: boolean;
}) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const [, start] = useTransition();
  const size = compact ? "px-3 py-1.5 text-xs" : "px-3.5 py-2 text-sm";
  const wa = `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`;
  const sent = (via: "whatsapp" | "copy") => start(async () => void (await markShortlistSent(shortlistId, via)));

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // No clipboard permission: show the link selected, so Ctrl+C / long-press works.
      setCopy("failed");
      return;
    }
    setCopy("copied");
    setTimeout(() => setCopy("idle"), 2000);
    sent("copy");
  }

  return (
    <div className="space-y-2">
      {(!compact || copy === "failed") && (
        <input
          readOnly
          value={url}
          autoFocus={copy === "failed"}
          onFocus={(e) => e.currentTarget.select()}
          className="input w-full font-mono text-xs"
          aria-label="Shortlist link"
        />
      )}
      {copy === "failed" && <p className="text-xs text-[var(--s-muted)]">Couldn&apos;t copy automatically. Select the link above and copy it.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <a href={wa} target="_blank" rel="noopener" onClick={() => sent("whatsapp")} className={`btn-primary whitespace-nowrap ${size}`}>
          Share on WhatsApp ↗
        </a>
        <button type="button" onClick={copyLink} className={`btn-secondary whitespace-nowrap ${size}`}>
          {copy === "copied" ? "Copied ✓" : "Copy link"}
        </button>
        {/* ?preview=1: the agent's own look is not counted as the client opening it. */}
        <a href={`${url}?preview=1`} target="_blank" rel="noopener" className="text-xs font-bold text-[var(--brand)] hover:underline">
          Preview ↗
        </a>
      </div>
    </div>
  );
}
