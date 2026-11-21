import { Suspense } from "react";
import { getOwner } from "@/lib/auth";
import { displayPhone } from "@/lib/format";
import { unreadReplies } from "@/lib/member";
import { AccountTabs } from "@/components/account/AccountTabs";
import { memberSignOut } from "./account/actions";

// The owner's area: My listings, My account, My enquiries, Shortlist. The signed-in bar
// and tabs live here, so switching tabs only swaps the page below instead of redrawing
// everything. Signed out (e.g. a buyer's shortlist) there's no bar and no tabs.
export default function OwnerLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="container-page max-w-4xl py-10">
      <Suspense fallback={null}>
        <OwnerBar />
      </Suspense>
      {children}
    </div>
  );
}

async function OwnerBar() {
  const owner = await getOwner();
  if (!owner) return null;
  const unread = await unreadReplies(owner.id);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-sm text-zinc-500">
        <span>
          Signed in as <span className="font-medium text-zinc-800">{owner.profile.name ?? "Owner"}</span> · {displayPhone(owner.phone)}
        </span>
        <form action={memberSignOut}>
          <button className="font-medium text-zinc-600 underline-offset-2 hover:text-zinc-900 hover:underline">Sign out</button>
        </form>
      </div>
      <AccountTabs unread={unread} />
    </>
  );
}
