import Link from "next/link";
import type { Desk } from "@/lib/desks";

/**
 * "Add property" / "Add rental" in the Listings and Submissions headers. They follow the
 * Sale / Rent switch: Sale shows Add property, Rent shows Add rental, All shows both.
 */
export function AddPropertyButtons({ desk, submission = false }: { desk: Desk | null; /** Submissions page: "New submission" wording. */ submission?: boolean }) {
  const sale = desk !== "rent";
  const rent = desk !== "sale" && desk !== "buy";
  return (
    <>
      {sale && (
        <Link href="/admin/properties/new?type=sale" className="btn-primary whitespace-nowrap">
          {submission ? "+ New submission" : "+ Add property"}
        </Link>
      )}
      {rent && (
        <Link href="/admin/properties/new?type=rent" className={`${sale ? "btn-secondary" : "btn-primary"} whitespace-nowrap`}>
          {submission ? "+ New rental submission" : "+ Add rental"}
        </Link>
      )}
    </>
  );
}
