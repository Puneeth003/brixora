import type { Metadata } from "next";
import Link from "next/link";
import { requirePartner } from "@/lib/auth";
import { getSite } from "@/lib/site-settings";
import { PageHeader } from "@/components/admin/ui";
import { PostWizard } from "@/components/public/PostWizard";

export const metadata: Metadata = { title: "Submit a property" };

// A partner hands us a property for its owner: the same form staff use (owner's name and
// WhatsApp number in place of the owner's own sign-in). It is saved with the partner's id
// and goes to Submissions for the site audit and approval like any other listing.
export default async function PartnerSubmitPropertyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePartner();
  const [sp, site] = await Promise.all([searchParams, getSite()]);
  const rent = sp.type === "rent";
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={rent ? "Submit a rental" : "Submit a property for sale"}
        description="Fill in the property for its owner. Our team checks it on site before it goes live, and you can follow it under My properties."
        actions={
          <Link href={rent ? "/admin/partner/properties/new" : "/admin/partner/properties/new?type=rent"} className="btn-secondary">
            {rent ? "A sale property instead" : "A rental instead"}
          </Link>
        }
      />
      <PostWizard
        key={rent ? "rent" : "sale"}
        staffMode
        doneHref="/admin/partner/properties?sent=1"
        defaultCity={site.defaultCity}
        brandName={site.name}
        prefill={{ listing_type: rent ? "rent" : "sale" }}
      />
    </div>
  );
}
