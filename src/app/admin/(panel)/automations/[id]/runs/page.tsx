import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireFullAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadAutomation, parseLog, type RunRow } from "@/lib/automations";
import { findStep, stepMeta, triggerMeta } from "@/lib/automation-types";
import { displayPhone, formatDateTime } from "@/lib/format";
import { Empty, PageHeader, Tabs } from "@/components/admin/ui";
import { StopRunButton } from "./StopRunButton";

export const metadata: Metadata = { title: "Automation history" };

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const FILTERS = [
  { key: "all", label: "All" },
  { key: "waiting", label: "In progress" },
  { key: "done", label: "Finished" },
  { key: "problems", label: "With errors" },
  { key: "stopped", label: "Stopped" },
] as const;

const STATUS: Record<RunRow["status"], { label: string; cls: string }> = {
  running: { label: "Running", cls: "bg-sky-50 text-sky-700" },
  waiting: { label: "Waiting", cls: "bg-amber-50 text-amber-800" },
  done: { label: "Finished", cls: "bg-emerald-50 text-emerald-700" },
  failed: { label: "Failed", cls: "bg-red-50 text-red-700" },
  stopped: { label: "Stopped", cls: "bg-[var(--s-seg)] text-[var(--s-muted)]" },
};

export default async function RunsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireFullAdmin();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const a = await loadAutomation(id);
  if (!a) notFound();
  const sp = await searchParams;
  const f = FILTERS.find((x) => x.key === sp.f)?.key ?? "all";
  const where =
    f === "waiting" ? "AND r.status IN ('waiting', 'running')" : f === "done" ? "AND r.status = 'done' AND r.error IS NULL" : f === "problems" ? "AND (r.status = 'failed' OR r.error IS NOT NULL)" : f === "stopped" ? "AND r.status = 'stopped'" : "";
  const runs = await db.all<RunRow & { lead_name: string | null }>(
    `SELECT r.*, c.name AS lead_name FROM automation_runs r LEFT JOIN clients c ON c.id = r.client_id
      WHERE r.automation_id = ? ${where} ORDER BY r.created_at DESC LIMIT 200`,
    [a.id],
  );

  return (
    <>
      <PageHeader
        title={a.name}
        eyebrow={
          <>
            {triggerMeta(a.trigger.type).icon} {triggerMeta(a.trigger.type).label} · {a.enabled ? "On" : "Off"} · {a.runs_total} run{a.runs_total === 1 ? "" : "s"}
          </>
        }
        description="Every lead that went through this journey, step by step. The latest 200 are shown."
        actions={
          <>
            <Link href="/admin/automations" className="btn-secondary">
              ← All automations
            </Link>
            <Link href={`/admin/automations/${a.id}`} className="btn-primary">
              Edit journey
            </Link>
          </>
        }
      />
      <Tabs active={f} tabs={FILTERS.map((x) => ({ key: x.key, href: `/admin/automations/${a.id}/runs${x.key === "all" ? "" : `?f=${x.key}`}`, label: x.label }))} />
      {!runs.length ? (
        <Empty>{f === "all" ? "Nobody has gone through this journey yet. It starts when the trigger happens after it's switched on." : "Nothing here."}</Empty>
      ) : (
        <div className="grid gap-3">
          {runs.map((r) => {
            const log = parseLog(r.log);
            const next = r.status === "waiting" ? findStep(a.stepList, r.step_id) : null;
            const st = STATUS[r.status];
            return (
              <details key={r.id} className="group rounded-3xl bg-white ring-1 ring-[var(--s-border)]">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 p-4">
                  <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${st.cls}`}>{st.label}</span>
                  <span className="min-w-0 flex-1">
                    {r.client_id ? (
                      <Link href={`/admin/clients/${r.client_id}`} className="font-extrabold hover:underline">
                        {r.lead_name ?? "Lead"}
                      </Link>
                    ) : (
                      <span className="font-extrabold">{r.phone ? displayPhone(r.phone) : "Unknown"}</span>
                    )}
                    <span className="block text-xs text-[var(--s-muted)]">
                      Started {formatDateTime(r.created_at)}
                      {next && r.resume_at && (
                        <>
                          {" "}
                          · next: {stepMeta(next.type).label} {r.waiting_reply ? "when they reply, or" : ""} {formatDateTime(r.resume_at)}
                        </>
                      )}
                      {r.status === "waiting" && !next && r.resume_at && <> · finishing {formatDateTime(r.resume_at)}</>}
                      {r.status === "waiting" && next && !r.resume_at && !r.waiting_reply && (
                        <>
                          {" "}
                          · {stepMeta(next.type).label} waiting in{" "}
                          <Link href="/admin/automations/approvals" className="font-semibold text-[var(--brand)]">
                            Messages to approve
                          </Link>
                        </>
                      )}
                    </span>
                  </span>
                  {r.error && <span className="max-w-[26rem] truncate text-xs font-semibold text-red-600">{r.error}</span>}
                  {r.status === "waiting" && <StopRunButton runId={r.id} />}
                  <span className="text-xs text-[var(--s-muted)] group-open:rotate-180">▾</span>
                </summary>
                <ol className="space-y-2 border-t border-[var(--s-border)] p-4">
                  {log.map((l, i) => (
                    <li key={i} className="flex gap-3 text-sm">
                      <span className={`mt-1.5 size-2 shrink-0 rounded-full ${l.ok ? "bg-emerald-500" : "bg-red-500"}`} />
                      <span className="w-28 shrink-0 text-xs text-[var(--s-muted)] tabular-nums">{formatDateTime(l.at)}</span>
                      <span className="min-w-0">
                        <b>{l.label}</b> <span className={l.ok ? "text-[var(--s-text-2)]" : "text-red-700"}>{l.text}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </details>
            );
          })}
        </div>
      )}
    </>
  );
}
