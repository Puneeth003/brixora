import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { requireFullAdmin } from "@/lib/auth";
import { commissionDefaults } from "@/lib/commission";
import { SettingsFrame } from "../SettingsNav";
import { CommissionForm } from "./CommissionForm";

export const metadata: Metadata = { title: "Commission" };

// Settings → Commission: the standard brokerage fee and commission split. They pre-fill
// new deals and the pop-up shown when an admin moves a lead to Won. Admins only.
export default async function CommissionSettingsPage() {
  await requireFullAdmin();
  return (
    <SettingsFrame
      active="commission"
      title="Commission"
      description="Your standard brokerage fee and who gets what. New deals and the “Deal done” pop-up start with these; you can change them on any deal."
    >
      <Suspense fallback={<div className="card h-64 animate-pulse" />}>
        <Form />
      </Suspense>
    </SettingsFrame>
  );
}

async function Form() {
  await connection();
  return <CommissionForm initial={await commissionDefaults()} />;
}
