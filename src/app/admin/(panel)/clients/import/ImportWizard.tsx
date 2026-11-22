"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { Dropdown, type DropdownOption } from "@/components/Dropdown";
import { useConfirm } from "@/components/ConfirmDialog";
import { previewImport, runImportBatch } from "@/app/admin/import-actions";
import {
  csvCell,
  guessMapping,
  IMPORT_BATCH,
  IMPORT_FIELDS,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  parseCsv,
  type ImportOptions,
  type ImportRowCheck,
  type ImportRowInput,
  type ImportRowResult,
} from "@/lib/lead-csv";

// The CSV import wizard: 1 upload → 2 match columns → 3 preview → 4 import → report.
// Parsing and the column guess happen here; the server re-validates every value.

type Option = { value: string; label: string };
type Field = { key: string; label: string; required?: boolean; hint?: string };
type Step = "upload" | "map" | "preview" | "importing" | "done";

const ACTION_LABEL: Record<ImportRowCheck["action"], string> = { new: "New lead", update: "Update", skip: "Skip", error: "Can't import" };
const ACTION_TONE: Record<ImportRowCheck["action"], string> = {
  new: "bg-emerald-50 text-emerald-800",
  update: "bg-sky-50 text-sky-800",
  skip: "bg-zinc-100 text-zinc-600",
  error: "bg-red-50 text-red-700",
};
const OUTCOME_LABEL: Record<ImportRowResult["outcome"], string> = { created: "Added", updated: "Updated", skipped: "Skipped", failed: "Failed" };

export function ImportWizard({ sources, types, desks, customFields }: { sources: Option[]; types: Option[]; desks: Option[]; customFields: Field[] }) {
  const [confirm, dialog] = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>("upload");
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [data, setData] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [options, setOptions] = useState<Omit<ImportOptions, "fileName">>({
    duplicates: "skip",
    defaultSource: sources.some((s) => s.value === "import") ? "import" : (sources[0]?.value ?? "import"),
    defaultType: "",
    defaultDesk: "",
  });
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState<ImportRowCheck[]>([]);
  const [filter, setFilter] = useState<"all" | ImportRowCheck["action"] | "warn">("all");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<ImportRowResult[]>([]);

  const fields: Field[] = useMemo(() => [...IMPORT_FIELDS, ...customFields], [customFields]);

  // ---- 1. Upload -----------------------------------------------------------
  async function readFile(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (!/\.(csv|txt)$/i.test(file.name) && file.type !== "text/csv") return setError("Choose a .csv file. In Excel or Google Sheets use File → Download / Save as → CSV.");
    if (file.size > IMPORT_MAX_BYTES) return setError(`That file is over ${IMPORT_MAX_BYTES / 1024 / 1024} MB. Split it into smaller files.`);
    const rows = parseCsv(await file.text());
    if (rows.length < 2) return setError("The file needs a header row and at least one lead.");
    const [head, ...body] = rows;
    if (body.length > IMPORT_MAX_ROWS) return setError(`The file has ${body.length.toLocaleString("en-IN")} leads; at most ${IMPORT_MAX_ROWS.toLocaleString("en-IN")} per import. Split it into parts.`);
    const width = Math.max(head.length, ...body.slice(0, 50).map((r) => r.length));
    const names = Array.from({ length: width }, (_, i) => head[i]?.trim() || `Column ${i + 1}`);
    setFileName(file.name);
    setHeaders(names);
    setData(body);
    setMapping(guessMapping(names, customFields));
    setStep("map");
  }

  // ---- 2. Map --------------------------------------------------------------
  const columnOptions: DropdownOption[] = useMemo(
    () => [
      { value: "", label: "Don't import" },
      ...headers.map((h, i) => {
        const sample = data.find((r) => r[i]?.trim())?.[i]?.trim();
        return { value: String(i), label: h, hint: sample ? `e.g. ${sample.slice(0, 28)}` : "empty" };
      }),
    ],
    [headers, data],
  );
  const missing = fields.filter((f) => f.required && mapping[f.key] === undefined);

  function setColumn(key: string, value: string) {
    setMapping((m) => {
      const next = { ...m };
      if (value === "") delete next[key];
      else {
        // A column fills one field: take it away from any other field first.
        for (const k of Object.keys(next)) if (next[k] === Number(value)) delete next[k];
        next[key] = Number(value);
      }
      return next;
    });
  }

  function rowsToSend(lines?: Set<number>): ImportRowInput[] {
    const out: ImportRowInput[] = [];
    data.forEach((r, i) => {
      const line = i + 2; // header is line 1
      if (lines && !lines.has(line)) return;
      const values: Record<string, string> = {};
      for (const [key, col] of Object.entries(mapping)) values[key] = r[col] ?? "";
      out.push({ line, values });
    });
    return out;
  }

  async function check() {
    setBusy(true);
    setError(null);
    try {
      const res = await previewImport({ rows: rowsToSend(), options: { ...options, fileName } });
      if (!res.ok) return setError(res.error);
      setChecks(res.rows);
      setFilter(res.counts.error ? "error" : "all");
      setStep("preview");
    } catch {
      setError("Couldn't check the file. Try again.");
    } finally {
      setBusy(false);
    }
  }

  // ---- 3. Preview → 4. Import ------------------------------------------------
  const counts = useMemo(() => {
    const c = { new: 0, update: 0, skip: 0, error: 0, warn: 0 };
    for (const r of checks) {
      c[r.action]++;
      if (r.warnings.length && r.action !== "error") c.warn++;
    }
    return c;
  }, [checks]);
  const shown = checks.filter((r) => (filter === "all" ? true : filter === "warn" ? r.warnings.length > 0 && r.action !== "error" : r.action === filter));
  const toImport = counts.new + counts.update;

  async function runImport() {
    const ok = await confirm({
      title: `Import ${toImport} lead${toImport === 1 ? "" : "s"}?`,
      message: (
        <>
          {counts.new} new{counts.update ? `, ${counts.update} updated` : ""}
          {counts.skip + counts.error ? `, ${counts.skip + counts.error} left out` : ""}. New leads without an agent are assigned automatically, like website enquiries.
        </>
      ),
      confirmLabel: "Import",
    });
    if (!ok) return;
    const lines = new Set(checks.filter((r) => r.action === "new" || r.action === "update").map((r) => r.line));
    const rows = rowsToSend(lines);
    setStep("importing");
    setProgress({ done: 0, total: rows.length });
    const all: ImportRowResult[] = [];
    for (let i = 0; i < rows.length; i += IMPORT_BATCH) {
      const batch = rows.slice(i, i + IMPORT_BATCH);
      let res: Awaited<ReturnType<typeof runImportBatch>> | null = null;
      // One retry for a dropped connection; then report the batch as failed and carry on.
      for (let attempt = 0; attempt < 2 && !res; attempt++) res = await runImportBatch({ rows: batch, options: { ...options, fileName } }).catch(() => null);
      if (res?.ok) all.push(...res.results);
      else
        all.push(
          ...batch.map((b) => ({
            line: b.line,
            outcome: "failed" as const,
            name: b.values.name ?? "",
            message: res && !res.ok ? res.error : "The connection dropped. Import this row again.",
            clientId: null,
            agent: null,
          })),
        );
      setProgress({ done: Math.min(rows.length, i + batch.length), total: rows.length });
      setResults([...all]);
    }
    // Rows left out in the preview are part of the report too.
    for (const r of checks) {
      if (r.action === "skip" || r.action === "error") {
        all.push({ line: r.line, outcome: r.action === "error" ? "failed" : "skipped", name: r.name, message: r.action === "error" ? r.errors.join(" ") : r.existingName ? `Number already on file (${r.existingName}).` : (r.warnings[0] ?? null), clientId: null, agent: null });
      }
    }
    all.sort((a, b) => a.line - b.line);
    setResults(all);
    setStep("done");
  }

  function downloadReport() {
    const head = ["Row", "Name", "Result", "Agent", "Details"];
    const lines = results.map((r) => [r.line, r.name, OUTCOME_LABEL[r.outcome], r.agent ?? "", r.message ?? ""].map(csvCell).join(","));
    const blob = new Blob(["﻿" + [head.map(csvCell).join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `import-report-${fileName.replace(/\.[^.]+$/, "")}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function reset() {
    setStep("upload");
    setChecks([]);
    setResults([]);
    setHeaders([]);
    setData([]);
    setMapping({});
    setError(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  const steps: { key: Step; label: string }[] = [
    { key: "upload", label: "Upload" },
    { key: "map", label: "Match columns" },
    { key: "preview", label: "Check" },
    { key: "done", label: "Import" },
  ];
  const stepIndex = step === "importing" ? 3 : steps.findIndex((s) => s.key === step);

  return (
    <div className="space-y-5 pb-10">
      <ol className="flex flex-wrap gap-2" aria-label="Import steps">
        {steps.map((s, i) => (
          <li
            key={s.key}
            aria-current={i === stepIndex ? "step" : undefined}
            className={`inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-sm font-bold ${
              i === stepIndex ? "bg-[var(--s-brand-soft)] text-[var(--brand)]" : i < stepIndex ? "text-[var(--s-text-2)]" : "text-[var(--s-muted)]"
            }`}
          >
            <span className={`grid size-5 place-items-center rounded-full text-[11px] ${i <= stepIndex ? "bg-[var(--brand)] text-white" : "bg-[var(--s-seg)]"}`}>{i < stepIndex ? "✓" : i + 1}</span>
            {s.label}
          </li>
        ))}
      </ol>

      {error && (
        <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {error}
        </p>
      )}

      {step === "upload" && (
        <div className="card space-y-4 p-5 sm:p-6">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void readFile(e.dataTransfer.files?.[0]);
            }}
            className={`flex cursor-pointer flex-col items-center gap-2 rounded-3xl border-2 border-dashed px-6 py-12 text-center transition-colors ${
              dragging ? "border-[var(--brand)] bg-[var(--s-brand-soft)]" : "border-[var(--s-border-strong)] hover:border-[var(--brand)] hover:bg-[var(--s-hover)]"
            }`}
          >
            <svg viewBox="0 0 24 24" className="size-9 text-[var(--brand)]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 15V4m-4.5 4.5L12 4l4.5 4.5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
            </svg>
            <span className="text-base font-extrabold text-[var(--s-text)]">Drop a CSV file here, or click to choose one</span>
            <span className="text-sm text-[var(--s-muted)]">
              Up to {IMPORT_MAX_ROWS.toLocaleString("en-IN")} leads. Name and phone are needed for each.
            </span>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void readFile(e.target.files?.[0])} />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--s-text-2)]">
            <p>Exporting from Excel or Google Sheets? Save the sheet as CSV first. A file exported from Clients imports back as it is.</p>
            <a href="/admin/clients/export?template=1" download className="btn-secondary">
              Download a template
            </a>
          </div>
        </div>
      )}

      {step === "map" && (
        <>
          <div className="card p-5 sm:p-6">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-extrabold">Match the columns</h2>
              <p className="text-sm text-[var(--s-muted)]">
                {fileName} · {data.length.toLocaleString("en-IN")} lead{data.length === 1 ? "" : "s"} · {headers.length} columns
              </p>
            </div>
            <div className="grid gap-x-6 gap-y-3 md:grid-cols-2">
              {fields.map((f) => (
                <div key={f.key} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-center gap-3">
                  <div className="min-w-0">
                    <span className="block text-sm font-bold text-[var(--s-text)]">
                      {f.label}
                      {f.required && <span className="text-[var(--s-late)]"> *</span>}
                    </span>
                    {f.hint && <span className="block truncate text-xs text-[var(--s-muted)]">{f.hint}</span>}
                  </div>
                  <Dropdown
                    label={f.label}
                    variant="field"
                    value={mapping[f.key] === undefined ? "" : String(mapping[f.key])}
                    onChange={(v) => setColumn(f.key, v)}
                    options={columnOptions}
                    searchable={headers.length > 8}
                    searchPlaceholder="Search columns…"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="card grid gap-4 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-4">
            <div>
              <p className="mb-1.5 text-sm font-bold">Phone number already on file</p>
              <div className="inline-flex rounded-xl bg-[var(--s-seg)] p-1" role="group" aria-label="Phone number already on file">
                {(
                  [
                    ["skip", "Skip the row"],
                    ["update", "Update the lead"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={options.duplicates === v}
                    onClick={() => setOptions((o) => ({ ...o, duplicates: v }))}
                    className={`rounded-lg px-3 py-1.5 text-sm font-bold ${options.duplicates === v ? "bg-white text-[var(--s-text)] shadow-sm" : "text-[var(--s-muted)]"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-[var(--s-muted)]">
                {options.duplicates === "update" ? "Filled cells replace what is on file; empty cells change nothing. Notes already written are kept." : "Leads you already have are left as they are."}
              </p>
            </div>
            <div>
              <p className="mb-1.5 text-sm font-bold">Source when none is given</p>
              <Dropdown label="Default source" variant="field" value={options.defaultSource} onChange={(v) => setOptions((o) => ({ ...o, defaultSource: v }))} options={sources} searchable />
            </div>
            <div>
              <p className="mb-1.5 text-sm font-bold">Client type when none is given</p>
              <Dropdown
                label="Default client type"
                variant="field"
                value={options.defaultType}
                onChange={(v) => setOptions((o) => ({ ...o, defaultType: v }))}
                options={[{ value: "", label: "Buyer (tenant if renting)" }, ...types]}
              />
            </div>
            <div>
              <p className="mb-1.5 text-sm font-bold">Desk when none is given</p>
              <Dropdown
                label="Default desk"
                variant="field"
                value={options.defaultDesk}
                onChange={(v) => setOptions((o) => ({ ...o, defaultDesk: v }))}
                options={[{ value: "", label: "From the client type" }, ...desks]}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={reset} className="btn-secondary">
              Choose another file
            </button>
            <div className="flex items-center gap-3">
              {missing.length > 0 && <span className="text-sm font-semibold text-[var(--s-late)]">Match {missing.map((f) => f.label).join(" and ")} to continue.</span>}
              <button type="button" onClick={check} disabled={busy || missing.length > 0} className="btn-primary px-5">
                {busy ? "Checking…" : "Check the rows"}
              </button>
            </div>
          </div>
        </>
      )}

      {step === "preview" && (
        <>
          <div className="s-stats">
            <Stat label="New leads" value={counts.new} />
            <Stat label="Updates" value={counts.update} />
            <Stat label="Skipped" value={counts.skip} />
            <Stat label="Can't import" value={counts.error} bad={counts.error > 0} />
          </div>
          <div className="flex flex-wrap gap-0.5 rounded-2xl bg-[var(--s-seg)] p-1 sm:inline-flex">
            {(
              [
                ["all", `All ${checks.length}`],
                ["error", `Can't import ${counts.error}`],
                ["warn", `With notes ${counts.warn}`],
                ["new", `New ${counts.new}`],
                ["update", `Update ${counts.update}`],
                ["skip", `Skip ${counts.skip}`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={filter === k}
                onClick={() => setFilter(k)}
                className={`rounded-xl px-3 py-1.5 text-sm font-bold whitespace-nowrap ${filter === k ? "bg-white text-[var(--s-text)] shadow-sm" : "text-[var(--s-muted)] hover:text-[var(--s-text)]"}`}
              >
                {label}
              </button>
            ))}
          </div>
          {shown.length ? (
            <div className="overflow-x-auto rounded-3xl bg-white shadow-[var(--s-shadow)]">
              <table className="w-full text-left text-sm [&_td]:px-4 [&_td]:py-3 [&_td]:align-top [&_th]:px-4 [&_th]:py-3 [&_th]:text-[13px] [&_th]:font-bold [&_th]:text-[var(--s-muted)]">
                <thead className="border-b border-[var(--s-border)]">
                  <tr>
                    <th>Row</th>
                    <th>Name</th>
                    <th>Phone</th>
                    <th>What happens</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody className="[&_tr]:border-b [&_tr]:border-[var(--s-border)] [&_tr:last-child]:border-0">
                  {shown.slice(0, 300).map((r) => (
                    <tr key={r.line}>
                      <td className="text-[var(--s-muted)] tabular-nums">{r.line}</td>
                      <td className="font-bold">{r.name || "—"}</td>
                      <td className="whitespace-nowrap text-[var(--s-text-2)]">{r.phone || "—"}</td>
                      <td className="whitespace-nowrap">
                        <span className={`badge ${ACTION_TONE[r.action]}`}>{ACTION_LABEL[r.action]}</span>
                        {r.existingName && <span className="mt-1 block text-xs text-[var(--s-muted)]">On file as {r.existingName}{r.trashed ? " (in Trash)" : ""}</span>}
                      </td>
                      <td className="min-w-64 text-xs">
                        {r.errors.map((e) => (
                          <p key={e} className="font-semibold text-red-700">
                            {e}
                          </p>
                        ))}
                        {r.warnings.map((w) => (
                          <p key={w} className="text-amber-800">
                            {w}
                          </p>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {shown.length > 300 && <p className="border-t border-[var(--s-border)] px-4 py-3 text-xs text-[var(--s-muted)]">Showing the first 300 of {shown.length} rows.</p>}
            </div>
          ) : (
            <p className="rounded-3xl border border-dashed border-[var(--s-border-strong)] bg-white p-8 text-center text-sm font-semibold text-[var(--s-muted)]">No rows here.</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={() => setStep("map")} className="btn-secondary">
              Back to columns
            </button>
            <div className="flex items-center gap-3">
              {counts.error > 0 && <span className="text-sm text-[var(--s-muted)]">Rows that can&apos;t be imported are left out. Fix them in the file and import them later.</span>}
              <button type="button" onClick={runImport} disabled={!toImport} className="btn-primary px-5">
                {toImport ? `Import ${toImport.toLocaleString("en-IN")} lead${toImport === 1 ? "" : "s"}` : "Nothing to import"}
              </button>
            </div>
          </div>
        </>
      )}

      {step === "importing" && (
        <div className="card space-y-3 p-6" aria-live="polite">
          <p className="text-base font-extrabold">
            Importing… {progress.done.toLocaleString("en-IN")} of {progress.total.toLocaleString("en-IN")}
          </p>
          <div className="h-2.5 overflow-hidden rounded-full bg-[var(--s-seg)]">
            <div className="h-full rounded-full bg-[var(--brand)] transition-[width] duration-300" style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }} />
          </div>
          <p className="text-sm text-[var(--s-muted)]">Keep this page open until it finishes.</p>
        </div>
      )}

      {step === "done" && <Report results={results} fileName={fileName} onDownload={downloadReport} onAgain={reset} />}
      {dialog}
    </div>
  );
}

function Stat({ label, value, bad }: { label: string; value: number; bad?: boolean }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-bold tracking-wide text-[var(--s-muted)] uppercase">{label}</p>
      <p className={`mt-1 text-2xl font-extrabold tabular-nums ${bad ? "text-[var(--s-late)]" : "text-[var(--s-text)]"}`}>{value.toLocaleString("en-IN")}</p>
    </div>
  );
}

function Report({ results, fileName, onDownload, onAgain }: { results: ImportRowResult[]; fileName: string; onDownload: () => void; onAgain: () => void }) {
  const count = (o: ImportRowResult["outcome"]) => results.filter((r) => r.outcome === o).length;
  const assigned = results.filter((r) => (r.outcome === "created" || r.outcome === "updated") && r.agent);
  const byAgent = new Map<string, number>();
  for (const r of assigned) byAgent.set(r.agent!, (byAgent.get(r.agent!) ?? 0) + 1);
  const unassigned = results.filter((r) => (r.outcome === "created" || r.outcome === "updated") && !r.agent).length;
  const notable = results.filter((r) => r.outcome === "failed" || r.message);

  return (
    <div className="space-y-5">
      <div className="card p-5 sm:p-6">
        <h2 className="text-lg font-extrabold">Import finished</h2>
        <p className="mt-1 text-sm text-[var(--s-muted)]">{fileName}</p>
        <div className="s-stats mt-4">
          <Stat label="Added" value={count("created")} />
          <Stat label="Updated" value={count("updated")} />
          <Stat label="Skipped" value={count("skipped")} />
          <Stat label="Failed" value={count("failed")} bad={count("failed") > 0} />
        </div>
        {(byAgent.size > 0 || unassigned > 0) && (
          <div className="mt-4 text-sm text-[var(--s-text-2)]">
            <p className="font-bold text-[var(--s-text)]">Who has them now</p>
            <ul className="mt-1 flex flex-wrap gap-2">
              {[...byAgent.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([name, n]) => (
                  <li key={name} className="badge bg-[var(--s-seg)] text-[var(--s-text-2)]">
                    {name} · {n}
                  </li>
                ))}
              {unassigned > 0 && <li className="badge bg-amber-50 text-amber-800">Unassigned · {unassigned}</li>}
            </ul>
            {unassigned > 0 && <p className="mt-1 text-xs text-[var(--s-muted)]">Unassigned leads wait in the Unassigned queue on Clients (auto-assignment is off, or no agent is on that desk).</p>}
          </div>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          <Link href="/admin/clients" className="btn-primary">
            Go to clients
          </Link>
          <button type="button" onClick={onDownload} className="btn-secondary">
            Download report
          </button>
          <button type="button" onClick={onAgain} className="btn-secondary">
            Import another file
          </button>
        </div>
      </div>
      {notable.length > 0 && (
        <div className="overflow-x-auto rounded-3xl bg-white shadow-[var(--s-shadow)]">
          <table className="w-full text-left text-sm [&_td]:px-4 [&_td]:py-3 [&_th]:px-4 [&_th]:py-3 [&_th]:text-[13px] [&_th]:font-bold [&_th]:text-[var(--s-muted)]">
            <thead className="border-b border-[var(--s-border)]">
              <tr>
                <th>Row</th>
                <th>Name</th>
                <th>Result</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody className="[&_tr]:border-b [&_tr]:border-[var(--s-border)] [&_tr:last-child]:border-0">
              {notable.slice(0, 500).map((r) => (
                <tr key={`${r.line}-${r.outcome}`}>
                  <td className="text-[var(--s-muted)] tabular-nums">{r.line}</td>
                  <td className="font-bold">
                    {r.clientId && r.outcome !== "failed" ? (
                      <Link href={`/admin/clients/${r.clientId}`} className="hover:text-[var(--brand)]">
                        {r.name || "—"}
                      </Link>
                    ) : (
                      r.name || "—"
                    )}
                  </td>
                  <td>
                    <span className={`badge ${r.outcome === "failed" ? "bg-red-50 text-red-700" : r.outcome === "skipped" ? "bg-zinc-100 text-zinc-600" : "bg-sky-50 text-sky-800"}`}>{OUTCOME_LABEL[r.outcome]}</span>
                  </td>
                  <td className="text-[var(--s-text-2)]">{r.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
