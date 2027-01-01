import type { Metadata, Viewport } from "next";
import { Nunito_Sans } from "next/font/google";

const nunito = Nunito_Sans({ variable: "--font-admin", subsets: ["latin"], weight: ["400", "600", "700", "800"] });

// The staff app ("Brixora Admin"): installable from the admin pages only, so customers on the
// public site are never offered it (they get WhatsApp). See /brixora-admin.webmanifest and
// public/sw.js.
export const metadata: Metadata = {
  manifest: "/brixora-admin.webmanifest",
  appleWebApp: { capable: true, title: "Brixora Admin", statusBarStyle: "default" },
  icons: { apple: "/app/apple-touch-icon.png" },
};

export const viewport: Viewport = { themeColor: "#06392b" };

/** Admin theme root: font and the scoped .admin-ui styles (see globals.css). */
export default function AdminRootLayout({ children }: LayoutProps<"/admin">) {
  return <div className={`${nunito.variable} admin-ui flex min-h-full flex-1 flex-col`}>{children}</div>;
}
