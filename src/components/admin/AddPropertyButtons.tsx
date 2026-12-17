import Link from "next/link";
import type { Desk } from "@/lib/desks";

/**
 * "Add property" / "Add rental" in the Listings and Submissions headers. They follow the
 * Sale / Rent switch: Sale shows Add property, Rent shows Add rental, All shows both.
 */
export function AddPropertyButtons({ desk }: { desk: Desk | null }) {
  const sale = desk !== "rent";
  const rent = desk !== "sale" && desk !== "buy";
  return (
    <>
      {sale && (
        <Link href="/admin/properties/new?type=sale" className="btn-primary whitespace-nowrap">
          + Add property
        </Link>
      )}
      {rent && (
        <Link href="/admin/properties/new?type=rent" className={`${sale ? "btn-secondary" : "btn-primary"} whitespace-nowrap`}>
          + Add rental
        </Link>
      )}
    </>
  );
}
