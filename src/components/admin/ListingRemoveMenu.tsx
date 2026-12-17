import { binProperty, removeFromWebsite, restoreProperty } from "@/app/admin/actions";
import { BinButton } from "@/components/BinButton";
import type { PropertyStatus } from "@/lib/types";

/** "Move to bin" for a listing that isn't live or sold (typed "move to bin" pop-up). */
export function DeleteListingForm({ id, refNo, redirectTo }: { id: string; refNo: string; compact?: boolean; redirectTo?: string }) {
  return (
    <BinButton
      name={refNo}
      action={binProperty.bind(null, id)}
      redirectTo={redirectTo}
      extra="It comes off every list. If it is deleted for good, its photos, documents, change requests and site audits go too; enquiries and leads stay in the CRM."
      className="btn-danger w-full text-sm"
    />
  );
}

/**
 * "⋯" button on a listing row. Opens a small centred panel (native popover, so the
 * scrolling table can't clip it): take it off the website, restore it, or move it to the bin.
 */
export function ListingRemoveMenu({
  id,
  refNo,
  title,
  status,
  verified,
  archivedFrom = null,
}: {
  id: string;
  refNo: string;
  title: string;
  status: PropertyStatus;
  /** Has a current site verification (needed to go live again). */
  verified: boolean;
  /** Where an archived listing was before (a withdrawn submission goes back to review). */
  archivedFrom?: string | null;
}) {
  const canRemove = ["approved", "expired", "sold_pending"].includes(status);
  const backToReview = status === "archived" && ["pending", "under_review", "sold_pending"].includes(archivedFrom ?? "");
  const canRestore = backToReview || ((status === "archived" || status === "expired") && verified);
  const canDelete = !["approved", "sold_pending", "sold"].includes(status);
  const pop = `listing-menu-${id}`;
  return (
    <>
      <button
        type="button"
        popoverTarget={pop}
        className="flex size-9 items-center justify-center rounded-xl text-[var(--s-muted)] hover:bg-[var(--s-seg)] hover:text-[var(--s-text)]"
        aria-label={`Remove or delete ${refNo}`}
      >
        <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      <div
        id={pop}
        popover="auto"
        className="m-auto w-[min(22rem,calc(100vw-2rem))] rounded-3xl bg-white p-3 text-left text-[var(--s-text)] shadow-[var(--s-shadow-lg)] backdrop:bg-black/40"
      >
        <div className="flex items-start justify-between gap-3 px-2 pt-1 pb-3">
          <div className="min-w-0">
            <p className="font-mono text-xs font-semibold text-[var(--s-muted)]">{refNo}</p>
            <p className="truncate font-extrabold">{title}</p>
          </div>
          <button
            type="button"
            popoverTarget={pop}
            popoverTargetAction="hide"
            className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[var(--s-seg)] text-[var(--s-text-2)]"
            aria-label="Close"
          >
            ✕
          </button>
        </div>
        <div className="space-y-1">
          {canRemove && (
            <form action={removeFromWebsite.bind(null, id)}>
              <button className="w-full rounded-2xl px-3 py-3 text-left text-sm font-bold hover:bg-[var(--s-hover)]">
                Remove from website
                <span className="block text-xs font-normal text-[var(--s-muted)]">Hidden from the site. You can put it back any time.</span>
              </button>
            </form>
          )}
          {canRestore && (
            <form action={restoreProperty.bind(null, id)}>
              <button className="w-full rounded-2xl px-3 py-3 text-left text-sm font-bold hover:bg-[var(--s-hover)]">
                {backToReview ? "Restore" : "Put back on website"}
                <span className="block text-xs font-normal text-[var(--s-muted)]">
                  {backToReview ? "Back where it was before archiving (review or sold confirmation)." : "Back where it was before (live again if it was live)."}
                </span>
              </button>
            </form>
          )}
          {!canRemove && !canRestore && !canDelete && (
            <p className="px-3 py-3 text-sm text-[var(--s-muted)]">
              {status === "sold" ? "Sold listings stay in your records." : "Nothing to do here. Open the listing for more options."}
            </p>
          )}
          {canDelete && (
            <div className="px-3 pt-1 pb-2">
              <DeleteListingForm id={id} refNo={refNo} />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
