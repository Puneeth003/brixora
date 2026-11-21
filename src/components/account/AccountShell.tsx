import Link from "next/link";
import { displayPhone } from "@/lib/format";
import { memberSignOut } from "@/app/(site)/account/actions";

// Same order as the header's My listings menu (ACCOUNT_LINKS).
const TABS = [
  { href: "/manage", label: "My listings" },
  { href: "/account", label: "My account" },
  { href: "/account/enquiries", label: "My enquiries" },
  { href: "/shortlist", label: "Shortlist" },
];

/**
 * Frame for the owner's pages: title, sign out, and a tab bar that stays pinned under
 * the site header while the page scrolls.
 */
export function AccountShell({
  active,
  title = "My account",
  name,
  phone,
  unread,
  actions,
  children,
}: {
  active: string;
  title?: string;
  name: string | null;
  phone: string;
  unread?: number;
  /** Extra buttons beside Sign out (e.g. "Post another property"). */
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-zinc-500">
            {name ? `${name} · ` : ""}
            {displayPhone(phone)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {actions}
          <form action={memberSignOut}>
            <button className="btn-secondary">Sign out</button>
          </form>
        </div>
      </div>
      {/* Pinned just below the sticky site header (h-16, lg:h-[4.75rem]). */}
      <nav className="sticky top-16 z-20 -mx-4 mb-6 flex gap-1 overflow-x-auto border-b border-zinc-200 bg-[#f7f8f5]/95 px-4 backdrop-blur sm:mx-0 sm:px-0 lg:top-[4.75rem]">
        {TABS.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active === t.href ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-3 text-sm whitespace-nowrap ${
              active === t.href ? "border-brand-600 font-medium text-brand-800" : "border-transparent text-zinc-500 hover:text-zinc-800"
            }`}
          >
            {t.label}
            {t.href === "/account/enquiries" && unread ? <span className="badge ml-1.5 bg-red-100 text-red-700">{unread}</span> : null}
          </Link>
        ))}
      </nav>
      {children}
    </>
  );
}
