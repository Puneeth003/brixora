import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { getSite } from "@/lib/site-settings";
import { PageHeader } from "@/components/admin/ui";
import { PostWizard } from "@/components/public/PostWizard";

export const metadata: Metadata = { title: "Add property" };

// Admin "Add property" / "Add rental": the owner's post form, filled in by staff for an
// owner (name + WhatsApp number instead of the owner's own sign-in). The listing then goes
// through Submissions like any other: site audit, then final approval by another admin.
export default async function AddPropertyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff();
  const [sp, site] = await Promise.all([searchParams, getSite()]);
  const rent = sp.type === "rent";
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={rent ? "Add rental" : "Add property for sale"}
        description="Fill in the property for its owner. It goes to Submissions for the site audit and approval, like an owner's own listing."
        actions={
          <Link href={rent ? "/admin/properties/new?type=sale" : "/admin/properties/new?type=rent"} className="btn-secondary">
            {rent ? "Add a sale property instead" : "Add a rental instead"}
          </Link>
        }
      />
      <PostWizard key={rent ? "rent" : "sale"} staffMode defaultCity={site.defaultCity} brandName={site.name} prefill={{ listing_type: rent ? "rent" : "sale" }} />
    </div>
  );
}
