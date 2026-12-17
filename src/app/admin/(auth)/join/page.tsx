import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { inviteFor } from "@/lib/staff-invite";
import { JoinForm } from "./JoinForm";

export const metadata: Metadata = { title: "Set your password", robots: { index: false, follow: false } };

/**
 * The one-time link in staff invites (email and WhatsApp): /admin/join?t=<token>. It sets
 * the password directly and works once, for INVITE_MINUTES after the invite was sent.
 * Used, old or unknown links (and invites from before tokens) all show "expired".
 */
export default function JoinPage({ searchParams }: PageProps<"/admin/join">) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" aria-busy="true" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/admin/join">, "searchParams">) {
  await connection();
  const { t } = await searchParams;
  const token = typeof t === "string" ? t : "";
  const invite = token ? await inviteFor(token) : null;
  if (invite) return <JoinForm token={token} email={invite.email} name={invite.name} />;
  return <ExpiredCard />;
}

function ExpiredCard() {
  return (
    <div className="card space-y-5 p-8">
      <span className="flex size-12 items-center justify-center rounded-full bg-amber-50 text-amber-700" aria-hidden>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="size-6">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      </span>
      <div className="space-y-1.5">
        <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">This link has expired</h1>
        <p className="text-sm text-[var(--s-muted)]">
          Invite links work once, for 10 minutes. Ask your administrator to send a new invite, or reset your password with your email.
        </p>
      </div>
      <Link href="/admin/forgot-password" className="btn-primary w-full py-3 text-[15px]">
        Reset password with email
      </Link>
      <p className="text-center text-sm">
        <Link href="/admin/login" className="font-semibold text-[var(--s-muted)] hover:text-brand-700">
          Already set it? Sign in
        </Link>
      </p>
    </div>
  );
}
