import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { inHouseStaff, listTeams, staffName } from "@/lib/teams";
import { SettingsFrame } from "../SettingsNav";
import { TeamsManager } from "./TeamsManager";

export const metadata: Metadata = { title: "Teams" };

// Settings → Teams (feature: teams). Admin only. Lead routing rules: Automations → Lead routing.
export default async function TeamsSettingsPage() {
  await requireAdmin();
  await connection();

  const [teams, staff] = await Promise.all([listTeams(), inHouseStaff()]);
  const staffOptions = staff.map((s) => ({ id: s.id, label: `${staffName(s)}${s.role === "admin" ? " (admin)" : ""}`, desk: s.desk }));

  return (
    <SettingsFrame
      active="teams"
      title="Teams"
      description="Group agents into teams with managers and team leads."
    >
      <p className="rounded-2xl bg-[var(--s-brand-soft)] px-4 py-3 text-sm font-semibold text-[var(--s-text-2)]">
        Who gets each new lead (automatic assignment and the routing rules) is now in{" "}
        <Link href="/admin/automations/routing" className="underline">
          Automations → Lead routing
        </Link>
        . Rules there can send leads to the teams below.
      </p>

      <TeamsManager teams={teams} staff={staffOptions} />
    </SettingsFrame>
  );
}
