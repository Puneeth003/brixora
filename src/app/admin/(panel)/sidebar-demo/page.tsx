import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { NAV_ICONS } from "@/components/admin/NavIcons";
import { PageHeader } from "@/components/admin/ui";

export const metadata: Metadata = { title: "Sidebar designs" };

// Static previews of eight sidebar layouts with the same items, so the owner can pick one.
// Nothing here is wired up; the real sidebar is src/components/admin/AdminNav.tsx.

type I = {
  label: string;
  icon: string;
  count?: number;
  tone?: "warn" | "bad";
  active?: boolean;
};

const SALE: I[] = [
  { label: "New submissions", icon: "submissions", count: 3, tone: "warn" },
  { label: "Site visits", icon: "verify", count: 1, tone: "warn" },
  { label: "Listings", icon: "listings", active: true },
  { label: "Change requests", icon: "requests", count: 2, tone: "warn" },
  { label: "Hot & cold", icon: "insights" },
  { label: "Builders", icon: "builders" },
];
const RENT: I[] = [
  { label: "New submissions", icon: "submissions", count: 1, tone: "warn" },
  { label: "Site visits", icon: "verify" },
  { label: "Listings", icon: "listings" },
  { label: "Change requests", icon: "requests", count: 1, tone: "warn" },
];
const LEADS: I[] = [
  { label: "Enquiries", icon: "enquiries", count: 4, tone: "bad" },
  { label: "Clients", icon: "clients", count: 7, tone: "warn" },
  { label: "Inbox", icon: "inbox", count: 1, tone: "bad" },
  { label: "Calendar", icon: "calendar" },
  { label: "Deals", icon: "deals" },
  { label: "Partners", icon: "partners" },
];
const MORE: I[] = [
  { label: "Users", icon: "users" },
  { label: "Workload", icon: "workload" },
  { label: "Activity", icon: "activity" },
  { label: "Reports", icon: "reports" },
  { label: "WhatsApp", icon: "messages" },
  { label: "Settings", icon: "settings" },
];

const DESIGNS: {
  n: number;
  name: string;
  note: string;
  render: () => React.ReactNode;
}[] = [
  {
    n: 1,
    name: "Tabs + groups (current)",
    note: "All / Sale / Rent tabs on top; listings follow the tab; Leads; folded More.",
    render: Current,
  },
  {
    n: 2,
    name: "Four big sections",
    note: "Sale, Rent, Leads and More as large headers; click one to open it (only one open at a time).",
    render: Accordion,
  },
  {
    n: 3,
    name: "Coloured desk cards",
    note: "Each desk is a coloured card with its own items and totals. Easy to scan.",
    render: DeskCards,
  },
  {
    n: 4,
    name: "Light & airy",
    note: "White sidebar, soft grey text, gold highlight. Calm and modern.",
    render: Light,
  },
  {
    n: 5,
    name: "Icon rail + panel",
    note: "A slim icon rail for Sale / Rent / Leads / More; the chosen one's list shows beside it.",
    render: RailPanel,
  },
  {
    n: 6,
    name: "Simple text list",
    note: "No icons, no boxes: bold headings and plain links with counts on the right.",
    render: TextOnly,
  },
  {
    n: 7,
    name: "Top switcher, one list",
    note: "Sale | Rent | Leads | More switcher; the sidebar shows only that one list.",
    render: Switcher,
  },
  {
    n: 8,
    name: "Search + pinned",
    note: "A Jump-to search, your pinned pages, then everything folded by area.",
    render: SearchPinned,
  },
];

export default async function SidebarDemoPage() {
  await requireAdmin();
  return (
    <>
      <PageHeader
        title="Sidebar designs"
        description="Eight ways to lay out the same menu. Pick a number and tell us; nothing here is clickable."
      />
      <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4">
        {DESIGNS.map((d) => (
          <section key={d.n} className="space-y-3">
            <div>
              <p className="text-lg font-extrabold tracking-tight">
                <span className="mr-2 inline-grid size-7 place-items-center rounded-full bg-[var(--brand)] text-sm text-white">
                  {d.n}
                </span>
                {d.name}
              </p>
              <p className="mt-1 text-sm text-[var(--s-muted)]">{d.note}</p>
            </div>
            <div className="h-[640px] overflow-hidden rounded-[22px] shadow-[var(--s-shadow-lg)] ring-1 ring-black/5">
              {d.render()}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

function Brand({ light = false }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 px-4 pt-5 pb-4">
      <span
        className={`grid size-9 place-items-center rounded-full text-base font-extrabold ${light ? "bg-[var(--brand)] text-white" : "bg-white text-[var(--brand)]"}`}
      >
        B
      </span>
      <span>
        <span
          className={`block text-[15px] font-extrabold ${light ? "text-zinc-900" : "text-white"}`}
        >
          Brixora
        </span>
        <span
          className={`block text-[11px] font-semibold ${light ? "text-zinc-400" : "text-white/50"}`}
        >
          Admin workspace
        </span>
      </span>
    </div>
  );
}

function Count({ i, light = false }: { i: I; light?: boolean }) {
  if (!i.count) return null;
  const bg =
    i.tone === "bad"
      ? "bg-red-500 text-white"
      : light
        ? "bg-amber-100 text-amber-800"
        : "bg-[var(--accent)] text-[#1c1a14]";
  return (
    <span
      className={`ml-auto rounded-full px-1.5 text-[11px] leading-5 font-bold tabular-nums ${bg}`}
    >
      {i.count}
    </span>
  );
}

function Row({
  i,
  light = false,
  icons = true,
}: {
  i: I;
  light?: boolean;
  icons?: boolean;
}) {
  const active = i.active;
  const cls = light
    ? active
      ? "bg-amber-50 text-amber-900 font-bold"
      : "text-zinc-600"
    : active
      ? "bg-[var(--accent)] text-[#1c1a14] font-bold"
      : "text-white/80";
  return (
    <div
      className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-semibold ${cls}`}
    >
      {icons && (
        <span className="[&_svg]:size-[18px]">{NAV_ICONS[i.icon]}</span>
      )}
      <span className="truncate">{i.label}</span>
      <Count i={i} light={light} />
    </div>
  );
}

function Heading({
  children,
  light = false,
}: {
  children: React.ReactNode;
  light?: boolean;
}) {
  return (
    <p
      className={`px-3 pt-3 pb-1 text-[10px] font-bold tracking-wider uppercase ${light ? "text-zinc-400" : "text-white/40"}`}
    >
      {children}
    </p>
  );
}

const Dark = ({ children }: { children: React.ReactNode }) => (
  <div className="h-full overflow-hidden bg-[#17181b] text-white">
    {children}
  </div>
);

function Big({
  title,
  color,
  open,
  total,
}: {
  title: string;
  color: string;
  open?: boolean;
  total?: number;
}) {
  return (
    <div
      className={`mx-2 mb-1 flex items-center gap-2.5 rounded-xl px-3 py-2.5 ${open ? "bg-white/10" : ""}`}
    >
      <span className={`size-2.5 rounded-full ${color}`} />
      <span className="text-[14px] font-extrabold">{title}</span>
      {total ? (
        <span className="ml-auto rounded-full bg-[var(--accent)] px-1.5 text-[11px] leading-5 font-bold text-[#1c1a14]">
          {total}
        </span>
      ) : null}
      <span className={`text-white/50 ${total ? "" : "ml-auto"}`}>
        {open ? "▴" : "▾"}
      </span>
    </div>
  );
}

function Card({
  title,
  tint,
  items,
}: {
  title: string;
  tint: string;
  items: I[];
}) {
  return (
    <div className={`mx-3 mb-3 rounded-2xl p-2 ${tint}`}>
      <p className="px-2 pt-1 pb-1 text-[11px] font-extrabold tracking-wider uppercase opacity-80">
        {title}
      </p>
      {items.map((i) => (
        <Row key={i.label} i={i} />
      ))}
    </div>
  );
}

function Block({ title, items }: { title: string; items: I[] }) {
  return (
    <div className="mb-4">
      <p className="px-4 pb-1 text-[13px] font-extrabold text-white">{title}</p>
      {items.map((i) => (
        <div
          key={i.label}
          className={`flex items-center px-4 py-1 text-[13px] ${i.active ? "font-bold text-[var(--accent)]" : "text-white/65"}`}
        >
          {i.label}
          <Count i={i} />
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The eight designs
// ---------------------------------------------------------------------------

function Current() {
  return (
    <Dark>
      <Brand />
      <div className="mx-3 mb-2 grid grid-cols-3 gap-0.5 rounded-xl bg-white/10 p-1 text-center text-[12px] font-bold">
        <span className="rounded-lg py-1 text-white/60">All</span>
        <span className="rounded-lg bg-white py-1 text-[#17181b]">Sale</span>
        <span className="rounded-lg py-1 text-white/60">Rent</span>
      </div>
      <div className="px-2">
        <Row i={{ label: "Dashboard", icon: "dashboard" }} />
        <Heading>For sale</Heading>
        {SALE.map((i) => (
          <Row key={i.label} i={i} />
        ))}
        <Heading>Leads</Heading>
        {LEADS.slice(0, 4).map((i) => (
          <Row key={i.label} i={i} />
        ))}
        <Heading>More ▾</Heading>
      </div>
    </Dark>
  );
}

function Accordion() {
  return (
    <Dark>
      <Brand />
      <div className="mx-2 mb-2">
        <Row i={{ label: "Dashboard", icon: "dashboard" }} />
      </div>
      <Big title="Sale" color="bg-emerald-400" open total={6} />
      <div className="mb-2 ml-5 border-l border-white/10 pl-2">
        {SALE.map((i) => (
          <Row key={i.label} i={i} />
        ))}
      </div>
      <Big title="Rent" color="bg-sky-400" total={2} />
      <Big title="Leads" color="bg-amber-400" total={12} />
      <Big title="More" color="bg-zinc-400" />
    </Dark>
  );
}

function DeskCards() {
  return (
    <Dark>
      <Brand />
      <Card
        title="Sale"
        tint="bg-emerald-900/40 ring-1 ring-emerald-500/20"
        items={SALE.slice(0, 4)}
      />
      <Card
        title="Rent"
        tint="bg-sky-900/40 ring-1 ring-sky-500/20"
        items={RENT.slice(0, 3)}
      />
      <Card
        title="Leads"
        tint="bg-amber-900/30 ring-1 ring-amber-500/20"
        items={LEADS.slice(0, 4)}
      />
    </Dark>
  );
}

function Light() {
  return (
    <div className="h-full overflow-hidden border-r border-zinc-200 bg-white">
      <Brand light />
      <div className="px-2">
        <Row light i={{ label: "Dashboard", icon: "dashboard" }} />
        <Heading light>Sale</Heading>
        {SALE.slice(0, 4).map((i) => (
          <Row light key={i.label} i={i} />
        ))}
        <Heading light>Rent</Heading>
        {RENT.slice(0, 2).map((i) => (
          <Row light key={i.label} i={i} />
        ))}
        <Heading light>Leads</Heading>
        {LEADS.slice(0, 3).map((i) => (
          <Row light key={i.label} i={i} />
        ))}
        <Heading light>More ▾</Heading>
        {MORE.slice(0, 2).map((i) => (
          <Row light key={i.label} i={i} />
        ))}
      </div>
    </div>
  );
}

function RailPanel() {
  const rail = [
    { label: "Sale", icon: "listings", on: true },
    { label: "Rent", icon: "builders" },
    { label: "Leads", icon: "clients" },
    { label: "More", icon: "settings" },
  ];
  return (
    <div className="flex h-full overflow-hidden">
      <div className="flex w-16 shrink-0 flex-col items-center gap-2 bg-[#0f1012] pt-5">
        <span className="mb-3 grid size-9 place-items-center rounded-full bg-white text-base font-extrabold text-[var(--brand)]">
          B
        </span>
        {rail.map((r) => (
          <span
            key={r.label}
            className={`grid w-12 place-items-center gap-0.5 rounded-xl py-2 text-[10px] font-bold ${r.on ? "bg-[var(--accent)] text-[#1c1a14]" : "text-white/60"} [&_svg]:size-5`}
          >
            {NAV_ICONS[r.icon]}
            {r.label}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1 bg-[#17181b] pt-6 text-white">
        <p className="px-4 pb-2 text-[15px] font-extrabold">Sale</p>
        <div className="px-1">
          {SALE.map((i) => (
            <Row key={i.label} i={i} icons={false} />
          ))}
        </div>
      </div>
    </div>
  );
}

function TextOnly() {
  return (
    <Dark>
      <Brand />
      <Block title="Sale" items={SALE.slice(0, 4)} />
      <Block title="Rent" items={RENT.slice(0, 3)} />
      <Block title="Leads" items={LEADS.slice(0, 4)} />
      <p className="px-4 text-[13px] font-extrabold text-white/50">More ›</p>
    </Dark>
  );
}

function Switcher() {
  return (
    <Dark>
      <Brand />
      <div className="mx-3 mb-3 grid grid-cols-4 gap-0.5 rounded-xl bg-white/10 p-1 text-center text-[11px] font-bold">
        <span className="rounded-lg py-1 text-white/60">Sale</span>
        <span className="rounded-lg py-1 text-white/60">Rent</span>
        <span className="rounded-lg bg-white py-1 text-[#17181b]">Leads</span>
        <span className="rounded-lg py-1 text-white/60">More</span>
      </div>
      <div className="px-2">
        <Row i={{ label: "Dashboard", icon: "dashboard" }} />
        <div className="my-2 border-t border-white/10" />
        {LEADS.map((i, n) => (
          <Row key={i.label} i={{ ...i, active: n === 0 }} />
        ))}
      </div>
    </Dark>
  );
}

function SearchPinned() {
  return (
    <Dark>
      <Brand />
      <div className="mx-3 mb-3 flex items-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-[13px] text-white/50">
        <svg
          viewBox="0 0 24 24"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          aria-hidden
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        Jump to…
        <span className="ml-auto rounded bg-white/10 px-1.5 text-[10px]">
          ⌘K
        </span>
      </div>
      <div className="px-2">
        <Heading>Pinned</Heading>
        <Row
          i={{ label: "Enquiries", icon: "enquiries", count: 4, tone: "bad" }}
        />
        <Row
          i={{
            label: "New submissions",
            icon: "submissions",
            count: 4,
            tone: "warn",
          }}
        />
        <Row i={{ label: "Listings", icon: "listings", active: true }} />
        <Heading>All areas</Heading>
        {["Sale", "Rent", "Leads", "More"].map((t) => (
          <div
            key={t}
            className="flex items-center rounded-xl px-3 py-2 text-[13px] font-semibold text-white/75"
          >
            {t}
            <span className="ml-auto text-white/40">▸</span>
          </div>
        ))}
      </div>
    </Dark>
  );
}
