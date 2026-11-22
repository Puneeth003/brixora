import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/public/SiteFooter";
import { SiteHeader } from "@/components/public/SiteHeader";

export const metadata: Metadata = { title: "Page not found" };

/**
 * Any missing page (a mistyped address, a listing that was sold or removed, an ended link).
 * It renders outside the public layout, so it brings the site header and footer itself.
 */
export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className="grid flex-1 place-items-center px-4 py-24 text-center">
        <div className="max-w-md">
          <p className="text-sm font-semibold text-brand-700">404</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">We can&apos;t find that page</h1>
          <p className="mt-2 text-zinc-600">
            The address may be mistyped, or the page has moved. If you followed a link to a property, it may have been sold,
            rented or taken off the site.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link href="/properties" className="btn-primary">
              Browse properties
            </Link>
            <Link href="/" className="btn-secondary">
              Home
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
