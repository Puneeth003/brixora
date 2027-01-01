import type { NextConfig } from "next";

// Content-Security-Policy, enforced. Next's own inline scripts need 'unsafe-inline': nonces
// would force every page to render per request, which Cache Components (partial prerendering)
// can't do. Even so, scripts load only from our own origin and the Facebook SDK, and no
// plugin, <base>, outside form target or framing by other sites is allowed. Dev mode also
// needs 'unsafe-eval'. Third parties: the Facebook SDK (Settings → WhatsApp), OpenStreetMap
// tiles + search (owner's map pin) and the Google Maps embed (locality pages). A new third
// party must be added here, or the browser blocks it.
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"} https://connect.facebook.net`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://*.facebook.com https://*.fbcdn.net",
  "font-src 'self' data:",
  "connect-src 'self' https://nominatim.openstreetmap.org https://*.facebook.com https://*.facebook.net",
  "frame-src 'self' https://maps.google.com https://www.google.com https://*.facebook.com",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

const nextConfig: NextConfig = {
  cacheComponents: true,
  // No "X-Powered-By: Next.js" on responses.
  poweredByHeader: false,
  partialPrefetching: true,
  // Native / Node-only modules; keep them out of the server bundle.
  serverExternalPackages: ["sharp", "mysql2"],
  experimental: {
    // Hostinger's build box reports dozens of CPUs but has little memory; one worker
    // per CPU (54) aborted page generation with SIGABRT. Two workers is plenty for ~50 pages.
    cpus: 2,
    // Photos are compressed in the browser and uploaded one per request; WhatsApp
    // template samples (video / PDF) can be up to 8 MB plus the form overhead.
    serverActions: { bodySizeLimit: "10mb" },
  },
  images: {
    // Serve images as-is. Hostinger returned 503 from the /_next/image optimiser
    // (listing galleries and the hero headline went blank), and listing photos are
    // already resized and converted to WebP at upload time (src/lib/images.ts).
    unoptimized: true,
  },
  headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // HTTPS only from now on (no includeSubDomains: other subdomains may not have TLS).
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          // No one may show our pages inside a frame (clickjacking the admin panel).
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Location is used by the owner's map pin and the auditor's site visit. Photos are
          // picked with a file input (the phone's own camera app), so no page needs the camera.
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self), payment=(), usb=()" },
          { key: "Content-Security-Policy", value: CSP },
        ],
      },
      {
        // Staff notifications' service worker: always checked for a new version.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, max-age=0" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default nextConfig;
