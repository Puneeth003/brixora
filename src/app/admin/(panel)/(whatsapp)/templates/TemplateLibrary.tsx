"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createMissingTemplates, type BatchResult } from "@/app/admin/template-actions";
import { useConfirm } from "@/components/ConfirmDialog";

export type LibraryRow = {
  name: string;
  title: string;
  purpose: string;
  group: "Website message" | "Utility" | "Marketing" | "Authentication";
  vars: string[];
  audience: string;
  body: string;
  /** Status in Meta for this name, or null when it isn't there yet. */
  status: string | null;
};

const STATUS: Record<string, { label: string; cls: string }> = {
  APPROVED: { label: "Approved", cls: "bg-emerald-100 text-emerald-800" },
  PENDING: { label: "In review", cls: "bg-amber-100 text-amber-800" },
  IN_APPEAL: { label: "In review", cls: "bg-amber-100 text-amber-800" },
  REJECTED: { label: "Rejected", cls: "bg-red-100 text-red-700" },
};

/** Templates → Template library: ready-made templates, one click to submit them all. */
export function TemplateLibrary({ rows }: { rows: LibraryRow[] }) {
  const [pending, start] = useTransition();
  const [results, setResults] = useState<BatchResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const router = useRouter();
  const missing = rows.filter((r) => !r.status).length;

  const createAll = async () => {
    const yes = await confirm({
      title: `Submit ${missing} template${missing === 1 ? "" : "s"} to Meta?`,
      message: "Each one goes to Meta's review (minutes to a day). Website messages are linked so the site starts using them once approved.",
      confirmLabel: "Submit all",
    });
    if (!yes) return;
    setError(null);
    start(async () => {
      const res = await createMissingTemplates();
      if (!res.ok) setError(res.error ?? "Couldn't submit.");
      setResults(res.results);
      router.refresh();
    });
  };

  const groups = ["Website message", "Utility", "Marketing", "Authentication"] as const;
  return (
    <details className="mb-7 rounded-[24px] bg-white p-4 shadow-[var(--s-shadow)] sm:p-5" open={missing > 0}>
      {confirmDialog}
      <summary className="cursor-pointer">
        <span className="font-extrabold">Template library</span>{" "}
        <span className="text-sm text-[var(--s-muted)]">
          {rows.length} ready-made templates{missing ? `, ${missing} not in Meta yet` : ", all in Meta"}
        </span>
      </summary>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-[var(--s-muted)]">
          Utility messages are about the client&apos;s own enquiry, visit or deal. Marketing ones are offers, with a Stop promotions button. Use them in New broadcast with the
          filters shown.
        </p>
        {missing > 0 && (
          <button type="button" onClick={createAll} disabled={pending} className="btn-primary px-4 py-2 text-sm">
            {pending ? "Submitting…" : `Create all missing (${missing})`}
          </button>
        )}
      </div>
      {error && <p className="mt-3 text-sm font-semibold text-red-600">{error}</p>}
      {results && results.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-2xl bg-[var(--s-seg)] p-3 text-xs">
          {results.map((r) => (
            <li key={r.name} className={r.ok ? "text-emerald-800" : "text-red-700"}>
              <strong>{r.name}</strong>: {r.message}
            </li>
          ))}
        </ul>
      )}

      {groups.map((g) => {
        const list = rows.filter((r) => r.group === g);
        if (!list.length) return null;
        return (
          <section key={g} className="mt-5">
            <h3 className="mb-2 text-xs font-bold tracking-wide text-[var(--s-muted)] uppercase">{g}</h3>
            <ul className="grid gap-2 lg:grid-cols-2">
              {list.map((r) => {
                const st = r.status ? (STATUS[r.status] ?? { label: r.status.toLowerCase(), cls: "bg-[var(--s-seg)] text-[var(--s-text-2)]" }) : null;
                return (
                  <li key={r.name} className="rounded-2xl p-3 ring-1 ring-[var(--s-line)]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold">{r.title}</p>
                        <p className="font-mono text-xs text-[var(--s-muted)]">{r.name}</p>
                      </div>
                      {st ? (
                        <span className={`badge shrink-0 ${st.cls}`}>{st.label}</span>
                      ) : g === "Website message" ? (
                        <span className="badge shrink-0 bg-[var(--s-seg)] text-[var(--s-text-2)]">Not created</span>
                      ) : (
                        <Link href={`/admin/templates/new?library=${r.name}`} className="shrink-0 text-xs font-bold text-[var(--brand)] hover:underline">
                          Edit &amp; create
                        </Link>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-[var(--s-text-2)]">{r.purpose}</p>
                    {r.body && <p className="mt-2 rounded-xl bg-[var(--s-seg)] p-2 text-xs whitespace-pre-line text-[var(--s-text-2)]">{r.body}</p>}
                    {r.vars.length > 0 && <p className="mt-2 text-xs text-[var(--s-muted)]">Variables: {r.vars.map((v, i) => `{{${i + 1}}} ${v}`).join(" · ")}</p>}
                    <p className="mt-1 text-xs text-[var(--s-muted)]">Send to: {r.audience}</p>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </details>
  );
}
