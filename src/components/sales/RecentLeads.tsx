"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Dropdown } from "@/components/Dropdown";
import { deskLabel } from "@/lib/desks";
import { formatDate, formatPrice } from "@/lib/format";
import type { RecentLead } from "@/lib/sales-dashboard";
import { avatarColor, initials, leadHref, TEMP_META } from "./format";

// "Recent leads" in Luca's look: searchable, sortable table on desktop and stacked
// cards on phones. Clicking a lead opens it in the Leads drawer.

const SORTS = [
  { value: "recent", label: "Most recent" },
  { value: "value", label: "Highest value" },
  { value: "name", label: "Name (A–Z)" },
];

function StagePill({ lead }: { lead: RecentLead }) {
  const color = lead.stage?.color ?? "#475467";
  const label = lead.stage?.label ?? lead.status.replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return (
    <span className="so-stage" style={{ "--c": color } as React.CSSProperties}>
      <span className="so-stage-dot" />
      {label}
    </span>
  );
}

function TempPill({ temp }: { temp: RecentLead["temperature"] }) {
  if (!temp) return <span className="so-dash">—</span>;
  const t = TEMP_META[temp];
  return (
    <span className="pill" style={{ color: t.color, background: t.bg }}>
      {t.label}
    </span>
  );
}

const value = (l: RecentLead) => (l.dealValue ? formatPrice(l.dealValue, l.listingType ?? undefined) : null);

export function RecentLeads({ leads, showDesk }: { leads: RecentLead[]; showDesk: boolean }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("recent");

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = leads
      .map((l, i) => ({ l, i }))
      .filter(({ l }) =>
        !needle
          ? true
          : [l.name, l.phone, l.source, l.agent, l.stage?.label, l.status].some((s) => s && s.toLowerCase().includes(needle)),
      );
    if (sort === "value") list.sort((a, b) => (b.l.dealValue ?? 0) - (a.l.dealValue ?? 0) || a.i - b.i);
    else if (sort === "name") list.sort((a, b) => a.l.name.localeCompare(b.l.name));
    return list.map((x) => x.l);
  }, [leads, q, sort]);

  return (
    <section className="so-card so-recent">
      <div className="so-th">
        <h2 className="so-h2">Recent leads</h2>
        <div className="so-tools">
          <label className="so-search">
            <svg fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden>
              <circle cx="11" cy="11" r="7" />
              <path d="M21 21l-4.3-4.3" />
            </svg>
            <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search leads…" autoComplete="off" aria-label="Search leads" />
          </label>
          <Dropdown
            label="Sort"
            variant="field"
            options={SORTS}
            value={sort}
            onChange={setSort}
            className="w-44"
            buttonClassName="rounded-full! py-2! text-[13px] font-semibold"
          />
          <Link href="/admin/clients" className="so-btn">
            All leads
          </Link>
        </div>
      </div>

      {leads.length === 0 ? (
        <div className="so-empty">No leads yet.</div>
      ) : rows.length === 0 ? (
        <div className="so-empty">No leads match your search.</div>
      ) : (
        <>
          <div className="so-scroll">
            <table className="so-table">
              <thead>
                <tr>
                  <th>Lead</th>
                  <th>Source</th>
                  <th>Stage</th>
                  <th>Temp</th>
                  <th>Owner</th>
                  <th className="r">Value</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <div className="so-lead">
                        <span className="avatar" style={{ background: avatarColor(l.name) }} aria-hidden>
                          {initials(l.name)}
                        </span>
                        <div className="so-lead-main">
                          <Link className="so-lead-name" href={leadHref(l.id)}>
                            {l.name}
                          </Link>
                          <div className="so-lead-sub">
                            {formatDate(l.createdAt)}
                            {showDesk && ` · ${deskLabel(l.desk)}`}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td style={{ color: "#475467" }}>{l.source}</td>
                    <td>
                      <StagePill lead={l} />
                    </td>
                    <td>
                      <TempPill temp={l.temperature} />
                    </td>
                    <td>
                      {l.agent ? (
                        <span className="so-owner">
                          <span className="avatar avatar-sm" style={{ background: avatarColor(l.agent) }} aria-hidden>
                            {initials(l.agent)}
                          </span>
                          <span>{l.agent}</span>
                        </span>
                      ) : (
                        <span className="so-unassigned">Unassigned</span>
                      )}
                    </td>
                    <td className="r num strong">{value(l) ?? <span className="so-dash">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="so-cards">
            {rows.map((l) => (
              <Link key={l.id} href={leadHref(l.id)} className="so-cardrow">
                <div className="so-cardrow-top">
                  <span className="avatar" style={{ background: avatarColor(l.name) }} aria-hidden>
                    {initials(l.name)}
                  </span>
                  <span className="so-cardrow-name">{l.name}</span>
                  {value(l) && <span className="so-cardrow-val">{value(l)}</span>}
                </div>
                <div className="so-cardrow-co">
                  {l.source} · {formatDate(l.createdAt)}
                </div>
                <div className="so-cardrow-meta">
                  <StagePill lead={l} />
                  {l.temperature && <TempPill temp={l.temperature} />}
                  <span className="so-cardrow-owner">{l.agent ?? "Unassigned"}</span>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
