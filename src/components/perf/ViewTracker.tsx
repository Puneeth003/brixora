"use client";

import { useEffect } from "react";

// Counts one view of a public listing per visitor per day (feature owner_perf): after
// render, skips bots, checks a localStorage guard and posts to /api/views. Never blocks
// rendering and never shows anything.

const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|headless|lighthouse/i;

function istDay() {
  return new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

export function ViewTracker({ propertyId }: { propertyId: string }) {
  useEffect(() => {
    if (navigator.webdriver || BOT_RE.test(navigator.userAgent)) return;
    const key = `brx_view:${propertyId}`;
    const today = istDay();
    try {
      if (localStorage.getItem(key) === today) return;
    } catch {
      // Storage blocked (private window): still count; the server limits repeats per IP.
    }
    // Wait for the browser to be idle so the count never competes with the page. The guard
    // is set only when sending, so an effect cancelled before then (dev double-run) still counts.
    const send = () => {
      try {
        localStorage.setItem(key, today);
      } catch {}
      fetch("/api/views", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ propertyId }),
        keepalive: true,
        credentials: "omit",
      }).catch(() => {});
    };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(send, { timeout: 4000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(send, 1500);
    return () => window.clearTimeout(t);
  }, [propertyId]);

  return null;
}
