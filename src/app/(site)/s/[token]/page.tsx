import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { loadPublicShortlist } from "@/lib/lead-shortlist";
import { getSite, whatsappLinkFor } from "@/lib/site-settings";
import { visitDateRange } from "@/lib/visit-request";
import { formatDate } from "@/lib/format";
import { nowMs } from "@/lib/time";
import { ShortlistBoard } from "./ShortlistBoard";

// A shortlist an agent sent to one lead (feature: shortlist). Listing data comes only
// from the public_properties view: no owner name, phone or address ever reaches here.

export const metadata: Metadata = {
  title: "Your shortlist",
  description: "Properties our team picked for you.",
  // A private link: keep it out of search engines, and don't pass the token on in the Referer.
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

type Props = { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function ShortlistPage({ params, searchParams }: Props) {
  return (
    <div className="container-page py-8">
      <Suspense fallback={<Skeleton />}>
        <Shortlist params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Shortlist({ params, searchParams }: Props) {
  await connection();
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  const [s, site] = await Promise.all([loadPublicShortlist(token), getSite()]);
  if (!s) notFound();
  // The agent's own preview from the CRM: not counted as the client opening it.
  const preview = sp.preview === "1";
  const phone = site.brokerage.phone.replace(/\D/g, "");
  const wa = whatsappLinkFor(site, `Hi ${site.name}, I'm looking at the shortlist you sent me.`);

  if (s.expired) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-2xl font-semibold tracking-tight">This shortlist has ended</h1>
        <p className="mt-2 text-sm text-zinc-500">
          The link {site.name} sent you is no longer active. Get in touch and we&apos;ll send you what&apos;s available now.
        </p>
        <Contact phone={phone} wa={wa} />
        <Link href="/properties" className="mt-4 inline-block text-sm font-medium text-brand-700 hover:underline">
          Browse all properties
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {preview && <p className="rounded-xl bg-amber-50 px-4 py-2.5 text-sm text-amber-800">Preview: this is what the client sees. Views and buttons are not recorded.</p>}
      <header className="rounded-2xl bg-gradient-to-br from-brand-50 to-white p-6 ring-1 ring-brand-100 sm:p-8">
        <p className="text-sm font-semibold text-brand-700">{site.name}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">{s.title || `Homes picked for ${s.clientFirstName}`}</h1>
        <p className="mt-2 text-sm text-zinc-600">
          Hi {s.clientFirstName}, {s.agent?.name ? `${s.agent.name} from our team` : "our team"} picked {s.items.length === 1 ? "this property" : "these properties"} for you on{" "}
          {formatDate(s.createdAt)}. Tap <span className="font-semibold">I&apos;m interested</span> on any you like and we&apos;ll call you to arrange a visit.
        </p>
        {s.note && <p className="mt-4 rounded-xl bg-white p-4 text-sm whitespace-pre-line text-zinc-700 shadow-sm">{s.note}</p>}
      </header>

      {s.items.length ? (
        <ShortlistBoard token={token} items={s.items} visitDates={visitDateRange(nowMs())} track={!preview} />
      ) : (
        <div className="rounded-2xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500">
          The properties on this list are no longer available. Get in touch and we&apos;ll send you new ones.
          <Contact phone={phone} wa={wa} />
        </div>
      )}

      <footer className="rounded-2xl border border-zinc-200 bg-white p-5 text-sm text-zinc-600">
        <p>
          Every property is handled by {site.name}: you deal with our team, not the owner. Questions about any of these?
          {s.agent?.phone && <span> Call {s.agent.name ?? "your agent"} on <a href={`tel:${s.agent.phone.replace(/[^\d+]/g, "")}`} className="font-semibold text-brand-700">{s.agent.phone}</a>.</span>}
        </p>
        <Contact phone={phone} wa={wa} />
      </footer>
    </div>
  );
}

function Contact({ phone, wa }: { phone: string; wa: string | null }) {
  if (!phone && !wa) return null;
  return (
    <div className="mt-4 flex flex-wrap justify-center gap-2 sm:justify-start">
      {wa && (
        <a href={wa} target="_blank" rel="noopener" className="btn-primary">
          WhatsApp us
        </a>
      )}
      {phone && (
        <a href={`tel:+${phone}`} className="btn-secondary">
          Call us
        </a>
      )}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="space-y-6" aria-hidden>
      <div className="h-40 animate-pulse rounded-2xl bg-zinc-100" />
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-80 animate-pulse rounded-2xl bg-zinc-100" />
        ))}
      </div>
    </div>
  );
}
