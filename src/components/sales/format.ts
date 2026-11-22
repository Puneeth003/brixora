import { formatPrice } from "@/lib/format";

// Number formatting for the sales dashboard (server and client safe).

/** "42m", "3h 10m", "2d 4h"; "—" when unknown. */
export function formatDuration(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "—";
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return "< 1m";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(s / 3600);
  if (h < 24) {
    const mm = Math.round((s - h * 3600) / 60);
    return mm ? `${h}h ${mm}m` : `${h}h`;
  }
  const d = Math.floor(h / 24);
  const hh = h - d * 24;
  return hh ? `${d}d ${hh}h` : `${d}d`;
}

/** Hours over a limit: "5h", "2d 3h". */
export function formatHours(hours: number) {
  return formatDuration(hours * 3600);
}

/** ₹ amount, compact (₹1.25 Cr, ₹45 L, ₹25,000); "₹0" for nothing. */
export function money(amount: number) {
  return formatPrice(Math.max(0, Math.round(amount)));
}

/** Whole percent, or "—" when there is nothing to divide by. */
export function percent(part: number, whole: number) {
  if (!whole) return "—";
  return `${Math.round((part / whole) * 100)}%`;
}

/** Change against the previous period, for the arrows on the tiles. */
export function change(current: number, previous: number): { dir: "up" | "down" | "flat"; text: string } {
  if (current === previous) return { dir: "flat", text: "Same as before" };
  const dir = current > previous ? "up" : "down";
  if (!previous) return { dir, text: "New" };
  const pct = Math.round((Math.abs(current - previous) / previous) * 100);
  return { dir, text: `${pct}%` };
}

/** Where a lead opens: the Leads page with that lead's drawer. */
export function leadHref(id: string) {
  return `/admin/clients?lead=${encodeURIComponent(id)}`;
}

/** Two-letter initials for an avatar circle. */
export function initials(name: string | null | undefined) {
  const p = String(name || "?").trim().split(/\s+/);
  return (((p[0] || "")[0] || "?") + ((p[1] || "")[0] || "")).toUpperCase();
}

const AVATAR_COLORS = ["#3b82f6", "#6366f1", "#8b5cf6", "#0ea5e9", "#06b6d4", "#ec4899", "#f59e0b", "#10b981"];

/** A stable colour per name, for avatar circles. */
export function avatarColor(name: string | null | undefined) {
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

/** Label, text colour and tint per lead temperature. */
export const TEMP_META: Record<"hot" | "warm" | "cold", { label: string; color: string; bg: string }> = {
  hot: { label: "Hot", color: "#dc2626", bg: "#fef2f2" },
  warm: { label: "Warm", color: "#d97706", bg: "#fffbeb" },
  cold: { label: "Cold", color: "#2563eb", bg: "#eff6ff" },
};
