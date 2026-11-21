import type { Metadata } from "next";
import { Suspense } from "react";
import { getOwner } from "@/lib/auth";
import { unreadReplies } from "@/lib/member";
import { AccountShell } from "@/components/account/AccountShell";
import { ShortlistView } from "@/components/public/ShortlistView";

export const metadata: Metadata = {
  title: "Your shortlist",
  description: "Properties you saved. No account needed: the list stays on this device.",
  // The page shows whatever this visitor saved; there is nothing here to index.
  robots: { index: false },
};

export default function ShortlistPage() {
  return (
    <div className="container-page max-w-4xl py-10">
      <Suspense fallback={<Plain />}>
        <Content />
      </Suspense>
    </div>
  );
}

/** Signed-in owners see it inside their account tabs; buyers (no account) see the plain page. */
async function Content() {
  const owner = await getOwner();
  if (!owner) return <Plain />;
  const unread = await unreadReplies(owner.id);
  return (
    <AccountShell active="/shortlist" title="Shortlist" name={owner.profile.name} phone={owner.phone} unread={unread}>
      <p className="mb-4 text-sm text-zinc-500">Saved on this device only.</p>
      <ShortlistView />
    </AccountShell>
  );
}

function Plain() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Your shortlist</h1>
      <p className="mt-1 mb-6 text-sm text-zinc-500">Saved on this device only. No account needed.</p>
      <ShortlistView />
    </>
  );
}
