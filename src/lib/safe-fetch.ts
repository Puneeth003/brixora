import "server-only";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

// Outgoing POSTs to addresses typed in by staff (automation "Send to a webhook" step). The
// name is resolved once, every address it gives must be public, and the connection then goes
// to that checked address (the name is still used for TLS), so a name that answers with a
// public address for the check and a private one for the request (DNS rebinding) can't reach
// our own network. No redirects are followed.

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 23], ["2001:db8::", 32],
  ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(net, bits, "ipv6");

/** True for an address on the public internet (not loopback, private, link-local, reserved…). */
export function isPublicIp(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return !blocked.check(address, "ipv4");
  if (kind !== 6) return false;
  const a = address.toLowerCase();
  // IPv4 written as IPv6 (::ffff:10.0.0.1, ::10.0.0.1): judge the IPv4 address inside.
  const v4 = a.match(/^::(?:ffff:(?:0:)?)?(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) return isPublicIp(v4[1]);
  if (a.startsWith("::ffff:")) return false;
  return !blocked.check(a, "ipv6");
}

export type PinnedResult = { ok: true; status: number } | { ok: false; reason: string };

/** POSTs JSON to a public https:// address, connecting only to an address that was checked. */
export async function postJsonPinned(rawUrl: string, body: unknown, headers: Record<string, string> = {}): Promise<PinnedResult> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "not a valid address" };
  }
  if (url.protocol !== "https:" || url.username || url.password) return { ok: false, reason: "the address must be a public https:// address" };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addrs = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) return { ok: false, reason: "unknown name" };
  if (addrs.some((x) => !isPublicIp(x.address))) return { ok: false, reason: "that address is on a private network" };
  const pin = addrs[0];
  const payload = Buffer.from(JSON.stringify(body));

  return new Promise<PinnedResult>((resolve) => {
    const req = request(
      {
        protocol: "https:",
        hostname: host,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json", "Content-Length": String(payload.length) },
        servername: isIP(host) ? undefined : host,
        // Connect to the address checked above, never a fresh answer from DNS.
        lookup: (_name, opts, cb) => {
          if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [pin]);
          else cb(null, pin.address, pin.family);
        },
        timeout: 10_000,
      },
      (res) => {
        res.resume();
        resolve({ ok: true, status: res.statusCode ?? 0 });
      },
    );
    req.on("timeout", () => req.destroy(new Error("timed out after 10 seconds")));
    req.on("error", (e) => resolve({ ok: false, reason: e.message }));
    req.end(payload);
  });
}
