import { safeEqual } from "@/lib/crypto";
import { processBroadcasts } from "@/lib/broadcast";
import { processLeadMatches } from "@/lib/lead-matches";
import { processRouting } from "@/lib/lead-routing";
import { processAutomations } from "@/lib/automations";
import { processTimedPush } from "@/lib/push-events";
import { env } from "@/lib/env";
import { connection } from "next/server";

// Sends scheduled WhatsApp broadcasts and continues long ones. Call every minute from a
// Hostinger cron job (or any scheduler):
//   curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<your domain>/api/cron/broadcasts
// "Send now" starts sending straight away; this only matters for scheduled broadcasts
// and as a safety net if the server restarted mid-broadcast.
// The same call runs the lead-matches queue: new listings → drafts for suiting leads,
// reminders for drafts still waiting, and automatic sends when turned on. And Automations:
// new events start journeys, and journeys whose wait is over carry on (lib/automations).
// And lead routing: offers nobody took in time, and leads nobody contacted in time (lib/lead-routing).
// And staff notifications that fire at a time: reminders, follow-ups, site visits (lib/push-events).

export async function GET(request: Request) {
  // Always per request: never prerendered at build time (cacheComponents). Without this the
  // build could stop here when an earlier await finished after the prerender window.
  await connection();
  const secret = await env("CRON_SECRET");
  const auth = request.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new Response("Unauthorized", { status: 401 });
  const [processed] = await Promise.all([processBroadcasts(), processLeadMatches(), processAutomations(), processRouting(), processTimedPush().catch((e) => console.error("[cron] timed push failed", e))]);
  return Response.json({ ok: true, processed });
}
