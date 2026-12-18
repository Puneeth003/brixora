import { CHANNELS, type Channel } from "@/lib/automation-types";

// Channel icons for Automations (Journeys list, builder, Messages to approve):
// WhatsApp, email, webhook (another app) and Leads / CRM.

const COLOR: Record<Channel, string> = { whatsapp: "#16a34a", email: "#0284c7", webhook: "#7c3aed", crm: "#2563eb" };

function Glyph({ channel }: { channel: Channel }) {
  if (channel === "whatsapp")
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className="size-3.5">
        <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21c5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2Zm0 18.15a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.23 8.23 0 1 1 6.98 3.86Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.17.24-.64.8-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.12-.15.17-.25.25-.42.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.42h-.48c-.17 0-.43.06-.66.31-.23.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.1-.22-.16-.47-.29Z" />
      </svg>
    );
  const common = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true, className: "size-3.5" };
  if (channel === "email")
    return (
      <svg {...common}>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3 7 9 6 9-6" />
      </svg>
    );
  if (channel === "webhook")
    return (
      <svg {...common}>
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
    );
  return (
    <svg {...common}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  );
}

/** One round channel badge (title = the channel's name). */
export function ChannelIcon({ channel, size = "md" }: { channel: Channel; size?: "sm" | "md" }) {
  const label = CHANNELS.find((c) => c.key === channel)?.label ?? channel;
  return (
    <span
      title={label}
      aria-label={label}
      role="img"
      className={`inline-grid shrink-0 place-items-center rounded-full ${size === "sm" ? "size-5" : "size-7"}`}
      style={{ color: COLOR[channel], background: `color-mix(in srgb, ${COLOR[channel]} 13%, white)` }}
    >
      <Glyph channel={channel} />
    </span>
  );
}

/** Every channel a journey uses, side by side. */
export function ChannelIcons({ channels, size }: { channels: Channel[]; size?: "sm" | "md" }) {
  if (!channels.length) return null;
  return (
    <span className="inline-flex items-center gap-1">
      {channels.map((c) => (
        <ChannelIcon key={c} channel={c} size={size} />
      ))}
    </span>
  );
}
