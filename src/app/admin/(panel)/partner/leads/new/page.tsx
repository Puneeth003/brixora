import type { Metadata } from "next";
import { requirePartner } from "@/lib/auth";
import { PageHeader } from "@/components/admin/ui";
import { LeadForm } from "@/components/partner/LeadForm";

export const metadata: Metadata = { title: "Submit a lead" };

export default async function SubmitLeadPage() {
  await requirePartner();
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Submit a lead" description="Refer a buyer, a tenant, or an owner who wants to sell or rent. Our team calls them and keeps you posted here." />
      <LeadForm />
    </div>
  );
}
