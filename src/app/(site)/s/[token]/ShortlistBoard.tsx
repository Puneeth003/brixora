"use client";

import Image from "next/image";
import { useActionState, useEffect, useRef, useState } from "react";
import { Dropdown } from "@/components/Dropdown";
import { DatePicker } from "@/components/DatePicker";
import { AreaIcon, BathIcon, BedIcon, MapPinIcon, ShieldIcon } from "@/components/icons";
import { formatNumber, formatPrice } from "@/lib/format";
import { propertyTypeLabel } from "@/lib/constants";
import { publicImageUrl } from "@/lib/site";
import { VISIT_SLOTS } from "@/lib/visit-request";
import type { ListingCard } from "@/lib/queries";
import { shortlistInterest, trackShortlistView } from "./actions";

// The listings on a shortlist page. Opening the page, and each "View details", is
// recorded from the browser (not the server render), so link previews and crawlers that
// fetch the URL don't count as the client opening it.

export function ShortlistBoard({ token, items, visitDates, track }: { token: string; items: ListingCard[]; visitDates: { min: string; max: string }; track: boolean }) {
  const pinged = useRef(false);
  useEffect(() => {
    if (!track || pinged.current) return;
    pinged.current = true;
    void trackShortlistView(token, null);
  }, [token, track]);

  return (
    <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((p) => (
        <li key={p.id}>
          <Card p={p} token={token} visitDates={visitDates} track={track} />
        </li>
      ))}
    </ul>
  );
}

function Card({ p, token, visitDates, track }: { p: ListingCard; token: string; visitDates: { min: string; max: string }; track: boolean }) {
  const [open, setOpen] = useState(false);
  const img = publicImageUrl(p.cover_path);
  const rent = p.listing_type === "rent";
  const href = `/properties/${p.reference_no}`;
  const viewed = () => {
    if (track) void trackShortlistView(token, p.id);
  };

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-sm">
      {/* New tab, so this list stays open and the view is recorded before leaving. */}
      <a href={href} target="_blank" rel="noopener" onClick={viewed} className="group relative block aspect-[4/3] overflow-hidden bg-zinc-100">
        {img ? (
          <Image src={img} alt={p.title} fill sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw" className="object-cover transition-transform duration-500 group-hover:scale-105" />
        ) : (
          <div className="grid h-full place-items-center text-sm text-zinc-400">No photo</div>
        )}
        <span className={`absolute top-3 left-3 rounded-md px-2.5 py-1 text-xs font-semibold text-white shadow ${rent ? "bg-emerald-500" : "bg-brand-600"}`}>
          {rent ? "For Rent" : "For Sale"}
        </span>
        {p.verified_at && (
          <span className="absolute bottom-3 left-3 flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1 text-xs font-semibold text-emerald-700 shadow">
            <ShieldIcon className="size-3.5! text-emerald-600" />
            Verified
          </span>
        )}
      </a>
      <div className="flex flex-1 flex-col p-4">
        <p className="text-lg font-bold text-brand-700">
          {formatPrice(p.price, p.listing_type)}
          {p.price_negotiable && <span className="ml-2 text-xs font-normal text-zinc-400">Negotiable</span>}
        </p>
        <h2 className="mt-1 line-clamp-2 font-semibold text-ink">{p.title}</h2>
        <p className="mt-1 flex items-center gap-1 text-sm text-zinc-500">
          <MapPinIcon className="size-3.5!" />
          {p.locality}, {p.city}
        </p>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-zinc-600">
          <span>{propertyTypeLabel(p.property_type)}</span>
          {p.bedrooms != null && (
            <span className="flex items-center gap-1">
              <BedIcon className="size-4!" /> {p.bedrooms} bed
            </span>
          )}
          {p.bathrooms != null && (
            <span className="flex items-center gap-1">
              <BathIcon className="size-4!" /> {p.bathrooms} bath
            </span>
          )}
          {p.area_sqft != null && (
            <span className="flex items-center gap-1">
              <AreaIcon className="size-4!" /> {formatNumber(p.area_sqft)} sq.ft
            </span>
          )}
        </p>
        <div className="mt-auto space-y-2 pt-4">
          {open ? (
            <InterestForm token={token} propertyId={p.id} visitDates={visitDates} disabled={!track} onCancel={() => setOpen(false)} />
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <a href={href} target="_blank" rel="noopener" onClick={viewed} className="btn-secondary justify-center text-center text-sm">
                View details
              </a>
              <button type="button" onClick={() => setOpen(true)} className="btn-primary justify-center text-sm">
                I&apos;m interested
              </button>
            </div>
          )}
          <p className="text-xs text-zinc-400">Ref {p.reference_no}</p>
        </div>
      </div>
    </article>
  );
}

function InterestForm({
  token,
  propertyId,
  visitDates,
  disabled,
  onCancel,
}: {
  token: string;
  propertyId: string;
  visitDates: { min: string; max: string };
  disabled: boolean;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState(shortlistInterest, null);
  const [wantVisit, setWantVisit] = useState(true);
  const id = propertyId.slice(0, 8);

  if (state?.ok) {
    return (
      <div className="rounded-lg bg-brand-50 p-3 text-sm text-brand-800">
        <p className="font-medium">Request sent</p>
        <p className="mt-1">{state.message}</p>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50/60 p-3">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="property_id" value={propertyId} />
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
      <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-zinc-800">
        <input type="checkbox" checked={wantVisit} onChange={(e) => setWantVisit(e.target.checked)} className="size-4 accent-brand-600" />
        Book a visit
      </label>
      {wantVisit && (
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label" htmlFor={`sl-date-${id}`}>
              Preferred date
            </label>
            <DatePicker id={`sl-date-${id}`} name="visit_date" required min={visitDates.min} max={visitDates.max} />
          </div>
          <div>
            <label className="label" htmlFor={`sl-time-${id}`}>
              Time
            </label>
            <Dropdown id={`sl-time-${id}`} name="visit_time" variant="field" label="Time" required placeholder="Choose" options={VISIT_SLOTS} />
          </div>
        </div>
      )}
      <div>
        <label className="label" htmlFor={`sl-msg-${id}`}>
          Message <span className="font-normal text-zinc-400">(optional)</span>
        </label>
        <textarea id={`sl-msg-${id}`} name="message" rows={2} maxLength={1000} className="input" placeholder="Any questions about this one?" />
      </div>
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      <div className="flex gap-2">
        <button className="btn-primary flex-1 justify-center text-sm" disabled={pending || disabled}>
          {pending ? "Sending…" : wantVisit ? "Request a visit" : "Ask us to call"}
        </button>
        <button type="button" onClick={onCancel} className="btn-secondary text-sm">
          Cancel
        </button>
      </div>
      <p className="text-xs text-zinc-500">{disabled ? "Preview: sending is turned off." : "We'll call you on your number to confirm. This is a request, not a booking."}</p>
    </form>
  );
}
