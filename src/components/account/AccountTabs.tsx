"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Same order as the header's My listings menu (ACCOUNT_LINKS).
const TABS = [
  { href: "/manage", label: "My listings" },
  { href: "/account", label: "My account" },
  { href: "/account/enquiries", label: "My enquiries" },
  { href: "/shortlist", label: "Shortlist" },
];

const isActive = (href: string, pathname: string) =>
  href === "/account" ? pathname === "/account" || pathname === "/account/saved" : pathname === href || pathname.startsWith(`${href}/`);

/**
 * The owner's tab bar. It lives in the (owner) layout, so it stays on screen while the
 * tabs switch (only the page below changes) and stays pinned under the site header.
 */
export function AccountTabs({ unread }: { unread: number }) {
  const pathname = usePathname();
  return (
    <nav className="sticky top-16 z-20 -mx-4 mb-6 flex gap-1 overflow-x-auto border-b border-zinc-200 bg-[#f7f8f5]/95 px-4 backdrop-blur sm:mx-0 sm:px-0 lg:top-[4.75rem]">
      {TABS.map((t) => {
        const active = isActive(t.href, pathname);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-3 text-sm whitespace-nowrap transition-colors ${
              active ? "border-brand-600 font-medium text-brand-800" : "border-transparent text-zinc-500 hover:text-zinc-800"
            }`}
          >
            {t.label}
            {t.href === "/account/enquiries" && unread > 0 ? <span className="badge ml-1.5 bg-red-100 text-red-700">{unread}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}
