// The installable staff app. Linked only from the admin pages (app/admin/layout.tsx).
// It opens on the Dashboard; notification taps open their own page.

export function GET() {
  const manifest = {
    id: "/admin",
    name: "Brixora Admin",
    short_name: "Brixora",
    description: "Brixora staff: leads, WhatsApp chats, reminders and site visits.",
    start_url: "/admin",
    scope: "/admin",
    display: "standalone",
    orientation: "any",
    background_color: "#fbf8f1",
    theme_color: "#06392b",
    icons: [
      { src: "/app/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/app/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/app/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" },
  });
}
