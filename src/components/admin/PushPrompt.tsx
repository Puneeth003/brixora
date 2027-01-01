"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { currentSubscription, pushSupport } from "@/components/admin/push-client";

const DISMISS_KEY = "admin:push-prompt-dismissed";

/**
 * Dashboard card: "Get notifications on this device", until this device is on, or someone
 * taps Not now (asked again after 14 days). Hidden where notifications can't work.
 */
export function PushPrompt() {
  const [show, setShow] = useState<null | "turn-on" | "ios-install">(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const until = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
        if (until > Date.now()) return;
        const support = pushSupport();
        if (support === "unsupported") return;
        if (support === "ios-install") return !cancelled && setShow("ios-install");
        if (Notification.permission === "denied") return;
        if (await currentSubscription()) return;
        if (!cancelled) setShow("turn-on");
      } catch {
        // Storage or service worker unavailable: no card.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!show) return null;
  const notNow = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now() + 14 * 86_400_000));
    } catch {
      // ignore
    }
    setShow(null);
  };

  return (
    <section className="flex flex-wrap items-center gap-4 rounded-3xl bg-white p-5 shadow-[var(--s-shadow)]">
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[var(--s-brand-soft)] text-xl" aria-hidden>
        🔔
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-extrabold text-[var(--s-text)]">{show === "ios-install" ? "Install Brixora to get notifications on this iPhone" : "Get notifications on this device"}</p>
        <p className="text-sm text-[var(--s-text-2)]">
          {show === "ios-install"
            ? "Add Brixora to the Home Screen, then turn notifications on. It takes a minute."
            : "New leads, WhatsApp messages, reminders and site visits ring on this phone or computer, even when Brixora is closed."}
        </p>
      </div>
      <div className="flex gap-2">
        <Link href="/admin/notifications" className="btn-primary px-4 py-2 text-sm">
          {show === "ios-install" ? "Show me how" : "Turn on"}
        </Link>
        <button type="button" onClick={notNow} className="btn-secondary px-4 py-2 text-sm">
          Not now
        </button>
      </div>
    </section>
  );
}
