"use client";

import Link from "next/link";
import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Dropdown, type DropdownOption } from "@/components/Dropdown";
import { useConfirm } from "@/components/ConfirmDialog";
import {
  connectFbAccountPages,
  deleteFbPage,
  findFbAccountPages,
  newFbVerifyToken,
  removeFbAccount,
  retryFbLead,
  saveFbPage,
  setFbPageActive,
  subscribeFbPageAction,
  testFbPage,
  type FindPagesState,
} from "@/app/admin/fb-ads-actions";
import { DESKS, type Desk } from "@/lib/desks";
import { mergedStages, type StageMap } from "@/lib/lead-stages-shared";
import { CLIENT_TYPES } from "@/lib/crm-constants";
import type { ActionState, ClientType } from "@/lib/types";

// Settings → Facebook & Instagram ads, the interactive parts. Secrets never reach this
// file: the page passes only whether a token / app secret is saved, plus the verify token
// (shown on purpose so it can be pasted into Meta).

export type FbPageView = {
  id: number;
  name: string;
  pageId: string;
  desk: Desk | null;
  clientType: ClientType | null;
  stage: string;
  source: string;
  isActive: boolean;
  hasToken: boolean;
  hasSecret: boolean;
  verifyToken: string | null;
  graphVersion: string;
  gaps: string[];
  summary: string;
  receivedCount: number;
  lastReceived: string | null;
  lastError: string | null;
  lastErrorWhen: string | null;
  /** The Facebook account it was connected through, if any. */
  accountName: string | null;
  accountId: string | null;
};

function Status({ state }: { state: ActionState }) {
  if (!state) return null;
  return (
    <p role="status" className={`text-xs font-bold ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>
      {state.ok ? state.message : state.error}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Copy fields
// ---------------------------------------------------------------------------

export function CopyField({ label, value, hint, secret = false }: { label: string; value: string; hint?: string; secret?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState(!secret);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setShown(true);
    }
  }
  return (
    <div className="min-w-0">
      <p className="label">{label}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-xl border border-[var(--s-border-strong)] bg-[var(--s-seg)] px-3 py-2.5 font-mono text-[13px] text-[var(--s-text)]">
          {shown ? value : "•".repeat(Math.min(24, value.length))}
        </code>
        {secret && (
          <button type="button" onClick={() => setShown((s) => !s)} className="btn-secondary shrink-0 px-3 py-2 text-xs">
            {shown ? "Hide" : "Show"}
          </button>
        )}
        <button type="button" onClick={copy} className="btn-secondary shrink-0 px-3 py-2 text-xs" aria-live="polite">
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {hint && <p className="mt-1 text-xs text-[var(--s-muted)]">{hint}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add / edit form
// ---------------------------------------------------------------------------

const DESK_OPTIONS: DropdownOption[] = [{ value: "", label: "Decide per lead", hint: "From the lead type and the answers" }, ...DESKS.map((d) => ({ value: d.value, label: d.label, hint: d.description }))];

function typeOptions(desk: Desk | null): DropdownOption[] {
  const fits = (t: ClientType) => !desk || (desk === "sale" ? t === "seller" : desk === "rent" ? t === "tenant" || t === "landlord" : t === "buyer" || t === "investor");
  return [{ value: "", label: "From the answers", hint: "Buy / rent / sell answers; else the desk's usual type" }, ...CLIENT_TYPES.filter((t) => fits(t.value)).map((t) => ({ value: t.value, label: t.label }))];
}

export function FbPageForm({
  page,
  stageMap,
  sources,
  onDone,
}: {
  page?: FbPageView;
  stageMap: StageMap;
  sources: DropdownOption[];
  onDone?: () => void;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState(saveFbPage, null);
  const [desk, setDesk] = useState<string>(page?.desk ?? "");
  const [type, setType] = useState<string>(page?.clientType ?? "");
  const [stage, setStage] = useState<string>(page?.stage ?? "new");
  const deskValue = (desk || null) as Desk | null;
  const stages = deskValue ? stageMap[deskValue] : mergedStages(stageMap);
  const stageOptions = stages.filter((s) => s.kind === "open").map((s) => ({ value: s.key, label: s.label }));
  const types = typeOptions(deskValue);
  const p = page?.id ?? "new";

  useEffect(() => {
    if (state?.ok) {
      router.refresh();
      onDone?.();
    }
  }, [state, router, onDone]);

  function changeDesk(v: string) {
    setDesk(v);
    const d = (v || null) as Desk | null;
    if (type && !typeOptions(d).some((o) => o.value === type)) setType("");
    const list = d ? stageMap[d] : mergedStages(stageMap);
    if (!list.some((s) => s.key === stage && s.kind === "open")) setStage("new");
  }

  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      {page && <input type="hidden" name="id" value={page.id} />}
      <div>
        <label className="label" htmlFor={`fb-name-${p}`}>
          Name in the CRM
        </label>
        <input id={`fb-name-${p}`} name="name" defaultValue={page?.name ?? ""} required minLength={2} maxLength={120} className="input" placeholder="e.g. Brixora Mangalore page" />
      </div>
      <div>
        <label className="label" htmlFor={`fb-page-${p}`}>
          Facebook page ID
        </label>
        <input id={`fb-page-${p}`} name="page_id" defaultValue={page?.pageId ?? ""} required inputMode="numeric" pattern="\d{5,40}" className="input font-mono" placeholder="e.g. 104523987654321" />
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor={`fb-token-${p}`}>
          Page access token
        </label>
        <input
          id={`fb-token-${p}`}
          name="page_access_token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          className="input font-mono"
          placeholder={page?.hasToken ? "Saved. Leave blank to keep it." : "Long-lived token for this page (starts with EAA…)"}
        />
        <p className="mt-1 text-xs text-[var(--s-muted)]">Needs the leads_retrieval, pages_manage_metadata, pages_show_list and pages_read_engagement permissions. A system-user token from Business Settings doesn&apos;t expire.</p>
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor={`fb-secret-${p}`}>
          App secret
        </label>
        <input
          id={`fb-secret-${p}`}
          name="app_secret"
          type="password"
          autoComplete="off"
          spellCheck={false}
          className="input font-mono"
          placeholder={page?.hasSecret ? "Saved. Leave blank to keep it." : "Meta app → App settings → Basic → App secret"}
        />
        <p className="mt-1 text-xs text-[var(--s-muted)]">Used to check that each delivery really comes from Meta. Stored encrypted.</p>
      </div>

      <div>
        <label className="label" htmlFor={`fb-desk-${p}`}>
          Desk
        </label>
        <Dropdown id={`fb-desk-${p}`} variant="field" name="desk" label="Desk" options={DESK_OPTIONS} value={desk} onChange={changeDesk} />
      </div>
      <div>
        <label className="label" htmlFor={`fb-type-${p}`}>
          Lead type
        </label>
        <Dropdown id={`fb-type-${p}`} variant="field" name="client_type" label="Lead type" options={types} value={type} onChange={setType} />
      </div>
      <div>
        <label className="label" htmlFor={`fb-stage-${p}`}>
          Starting stage
        </label>
        <Dropdown id={`fb-stage-${p}`} variant="field" name="default_stage" label="Starting stage" options={stageOptions} value={stage} onChange={setStage} />
        {!deskValue && <p className="mt-1 text-xs text-[var(--s-muted)]">Used when the lead&apos;s desk has this stage, otherwise New.</p>}
      </div>
      <div>
        <label className="label" htmlFor={`fb-source-${p}`}>
          Lead source
        </label>
        <Dropdown id={`fb-source-${p}`} variant="field" name="default_source" label="Lead source" options={sources} defaultValue={page?.source ?? "facebook_ads"} searchable={sources.length > 8} />
        <p className="mt-1 text-xs text-[var(--s-muted)]">Leads from Instagram placements are always marked Instagram ads.</p>
      </div>

      <details className="group sm:col-span-2">
        <summary className="cursor-pointer text-xs font-bold text-[var(--s-muted)] select-none hover:text-[var(--s-text)]">Advanced</summary>
        <div className="mt-3 max-w-xs">
          <label className="label" htmlFor={`fb-ver-${p}`}>
            Graph API version
          </label>
          <input id={`fb-ver-${p}`} name="graph_version" defaultValue={page?.graphVersion ?? ""} pattern="v\d{1,2}\.\d" className="input font-mono" placeholder="Default" />
          <p className="mt-1 text-xs text-[var(--s-muted)]">Leave blank unless Meta asks you to move to a newer version.</p>
        </div>
      </details>
      {page && <input type="hidden" name="is_active" value={page.isActive ? "1" : "0"} />}

      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button disabled={pending} className="btn-primary px-4 py-2 text-sm">
          {pending ? "Saving…" : page ? "Save changes" : "Add page"}
        </button>
        {onDone && (
          <button type="button" onClick={onDone} className="btn-secondary px-4 py-2 text-sm">
            Cancel
          </button>
        )}
        <Status state={state} />
      </div>
    </form>
  );
}

export function AddFbPage({ stageMap, sources, startOpen }: { stageMap: StageMap; sources: DropdownOption[]; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="btn-secondary px-4 py-2 text-sm">
        Add one page by hand
      </button>
    );
  }
  return (
    <section className="card p-6 sm:p-7">
      <h2 className="text-lg font-extrabold text-[var(--s-text)]">Connect a Facebook page</h2>
      <p className="mt-1 mb-5 text-sm text-[var(--s-muted)]">One entry per page that runs lead ads. Instagram lead ads come through the Facebook page linked to the Instagram account.</p>
      <FbPageForm stageMap={stageMap} sources={sources} onDone={startOpen ? undefined : () => setOpen(false)} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Connect a Facebook account (any number of accounts, any of their pages)
// ---------------------------------------------------------------------------

export function ConnectFbAccount({ sources, hasSavedSecret, startOpen }: { sources: DropdownOption[]; hasSavedSecret: boolean; startOpen: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(startOpen);
  const [found, find, finding] = useActionState<FindPagesState, FormData>(findFbAccountPages, null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [desk, setDesk] = useState("");
  const [source, setSource] = useState("facebook_ads");
  const [result, setResult] = useState<ActionState>(null);
  const [connecting, start] = useTransition();
  const [formKey, setFormKey] = useState(0);

  const list = found?.ok ? found : null;
  // Tick every new page the account can read leads from, each time a list arrives.
  const [seenTicket, setSeenTicket] = useState<string | null>(null);
  if (list && list.ticket !== seenTicket) {
    setSeenTicket(list.ticket);
    setPicked(new Set(list.pages.filter((p) => !p.connectedAs && p.canLeads).map((p) => p.id)));
    setResult(null);
  }

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function connect() {
    if (!list) return;
    start(async () => {
      try {
        const r = await connectFbAccountPages({ ticket: list.ticket, pageIds: [...picked], desk, source });
        setResult(r);
        if (r?.ok) {
          setFormKey((k) => k + 1);
          router.refresh();
        }
      } catch {
        setResult({ ok: false, error: "Something went wrong. Try again." });
      }
    });
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="btn-primary px-4 py-2 text-sm">
        Connect a Facebook account
      </button>
    );
  }

  return (
    <section className="card p-6 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-extrabold text-[var(--s-text)]">Connect a Facebook account</h2>
          <p className="mt-1 text-sm text-[var(--s-muted)]">
            Paste an access token for a Facebook account (yours, a colleague&apos;s, or a system user from Business Settings) and choose which of its pages send leads here. Repeat for
            as many accounts as you like.
          </p>
        </div>
        {!startOpen && (
          <button type="button" onClick={() => setOpen(false)} className="btn-secondary px-3 py-2 text-xs">
            Close
          </button>
        )}
      </div>

      <form key={formKey} action={find} className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="label" htmlFor="fba-token">
            Account access token
          </label>
          <input id="fba-token" name="account_token" type="password" autoComplete="off" spellCheck={false} required className="input font-mono" placeholder="Starts with EAA…" />
          <p className="mt-1 text-xs text-[var(--s-muted)]">
            Graph API Explorer → your app → User token with leads_retrieval, pages_show_list, pages_manage_metadata, pages_read_engagement and ads_management. Never stored: only
            each page&apos;s own token is kept, encrypted.
          </p>
        </div>
        <div>
          <label className="label" htmlFor="fba-appid">
            App ID
          </label>
          <input id="fba-appid" name="app_id" inputMode="numeric" pattern="\d{5,25}" className="input font-mono" placeholder="Recommended" />
          <p className="mt-1 text-xs text-[var(--s-muted)]">With it, page tokens never expire. Without it, a token from Graph API Explorer stops working within hours.</p>
        </div>
        <div>
          <label className="label" htmlFor="fba-secret">
            App secret
          </label>
          <input
            id="fba-secret"
            name="app_secret"
            type="password"
            autoComplete="off"
            spellCheck={false}
            required={!hasSavedSecret}
            className="input font-mono"
            placeholder={hasSavedSecret ? "Saved. Leave blank to use it." : "App settings → Basic → App secret"}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button disabled={finding} className="btn-primary px-4 py-2 text-sm">
            {finding ? "Looking…" : list ? "Find pages again" : "Find pages"}
          </button>
          {found && !found.ok && <Status state={found} />}
        </div>
      </form>

      {list && (
        <div className="mt-6 border-t border-[var(--s-border)] pt-5">
          <p className="text-sm font-bold text-[var(--s-text)]">
            Pages managed by {list.accountName} <span className="font-semibold text-[var(--s-muted)]">({list.pages.length})</span>
          </p>
          {!list.longLived && (
            <p className="mt-2 rounded-2xl bg-amber-50 px-4 py-3 text-xs text-amber-900">
              This token wasn&apos;t swapped for a long-lived one. That&apos;s fine for a system user token; for a personal token from Graph API Explorer, add the App ID and find the pages
              again, or the pages will stop receiving leads when it expires.
            </p>
          )}
          <div className="mt-3 flex gap-3 text-xs font-bold">
            <button type="button" className="text-[var(--brand)] hover:underline" onClick={() => setPicked(new Set(list.pages.map((p) => p.id)))}>
              Tick all
            </button>
            <button type="button" className="text-[var(--brand)] hover:underline" onClick={() => setPicked(new Set())}>
              Clear
            </button>
          </div>
          <ul className="mt-2 max-h-80 divide-y divide-[var(--s-border)] overflow-y-auto rounded-2xl border border-[var(--s-border)]">
            {list.pages.map((p) => (
              <li key={p.id}>
                <label className="flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-[var(--s-seg)]">
                  <input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} className="size-4 accent-[var(--brand)]" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-[var(--s-text)]">{p.name}</span>
                    <span className="block text-xs text-[var(--s-muted)]">
                      <span className="font-mono">{p.id}</span>
                      {p.connectedAs ? ` · already connected${p.connectedAs !== p.name ? ` as "${p.connectedAs}"` : ""}: ticking gives it a fresh token` : ""}
                      {!p.canLeads ? " · this account may not have permission to read its leads" : ""}
                    </span>
                  </span>
                  {p.connectedAs && <span className="badge bg-emerald-100 text-emerald-800">Connected</span>}
                </label>
              </li>
            ))}
          </ul>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="fba-desk">
                Desk for new pages
              </label>
              <Dropdown id="fba-desk" variant="field" label="Desk for new pages" options={DESK_OPTIONS} value={desk} onChange={setDesk} />
            </div>
            <div>
              <label className="label" htmlFor="fba-source">
                Lead source for new pages
              </label>
              <Dropdown id="fba-source" variant="field" label="Lead source for new pages" options={sources} value={source} onChange={setSource} searchable={sources.length > 8} />
            </div>
            <p className="text-xs text-[var(--s-muted)] sm:col-span-2">New pages start in the New stage. Change any page&apos;s desk, lead type, stage or source afterwards with its Edit button.</p>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" disabled={connecting || !picked.size} onClick={connect} className="btn-primary px-4 py-2 text-sm">
              {connecting ? "Connecting…" : `Connect ${picked.size} page${picked.size === 1 ? "" : "s"}`}
            </button>
            <Status state={result} />
          </div>
        </div>
      )}
      {!list && result && (
        <div className="mt-4">
          <Status state={result} />
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Connected accounts
// ---------------------------------------------------------------------------

export type FbAccountView = { id: string; name: string; pages: string[] };

export function FbAccountList({ accounts }: { accounts: FbAccountView[] }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [state, setState] = useState<ActionState>(null);
  const [, start] = useTransition();

  async function remove(a: FbAccountView) {
    const ok = await confirm({
      title: `Remove ${a.name}?`,
      message: `Disconnects ${a.pages.length === 1 ? "its page" : `all ${a.pages.length} of its pages`} (${a.pages.join(", ")}). New form fills on ${a.pages.length === 1 ? "it" : "them"} stop reaching the CRM. Leads already added stay where they are.`,
      confirmLabel: "Remove account",
      danger: true,
    });
    if (!ok) return;
    setBusy(a.id);
    setState(null);
    start(async () => {
      try {
        setState(await removeFbAccount(a.id));
        router.refresh();
      } catch {
        setState({ ok: false, error: "Something went wrong. Try again." });
      } finally {
        setBusy(null);
      }
    });
  }

  if (!accounts.length && !state) return null;
  return (
    <div className="mt-5 border-t border-[var(--s-border)] pt-4">
      {dialog}
      <p className="text-sm font-bold text-[var(--s-text)]">Facebook accounts</p>
      <ul className="mt-2 divide-y divide-[var(--s-border)]">
        {accounts.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-[var(--s-text)]">{a.name}</p>
              <p className="truncate text-xs text-[var(--s-muted)]">
                {a.pages.length} page{a.pages.length === 1 ? "" : "s"} · {a.pages.join(", ")}
              </p>
            </div>
            <button type="button" disabled={!!busy} onClick={() => remove(a)} className="btn-danger shrink-0 px-3 py-2 text-xs">
              {busy === a.id ? "Removing…" : "Remove"}
            </button>
          </li>
        ))}
      </ul>
      <Status state={state} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// A connected page
// ---------------------------------------------------------------------------

function statusOf(p: FbPageView): { label: string; tone: string } {
  if (!p.isActive) return { label: "Paused", tone: "bg-[var(--s-seg)] text-[var(--s-text-2)]" };
  if (p.gaps.length) return { label: "Not connected", tone: "bg-amber-100 text-amber-800" };
  if (p.lastError && (!p.lastReceived || (p.lastErrorWhen ?? "") > p.lastReceived)) return { label: "Needs attention", tone: "bg-red-100 text-red-700" };
  if (p.lastReceived) return { label: "Receiving leads", tone: "bg-emerald-100 text-emerald-800" };
  return { label: "Waiting for first lead", tone: "bg-sky-100 text-sky-800" };
}

export function FbPageCard({ page, stageMap, sources, lastReceivedText, lastErrorText }: { page: FbPageView; stageMap: StageMap; sources: DropdownOption[]; lastReceivedText: string; lastErrorText: string }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<ActionState>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();
  const status = statusOf(page);
  const ready = !page.gaps.length;

  function run(key: string, fn: () => Promise<ActionState>) {
    setBusy(key);
    setState(null);
    start(async () => {
      try {
        setState(await fn());
        router.refresh();
      } catch {
        setState({ ok: false, error: "Something went wrong. Try again." });
      } finally {
        setBusy(null);
      }
    });
  }

  async function remove() {
    const ok = await confirm({
      title: `Disconnect ${page.name}?`,
      message: "New form fills on this page will stop reaching the CRM. Leads already added stay where they are.",
      confirmLabel: "Disconnect",
      danger: true,
    });
    if (ok) run("delete", () => deleteFbPage(page.id));
  }

  async function newToken() {
    const ok = await confirm({
      title: "Make a new verify token?",
      message: "The old one stops working. Paste the new token into Meta and press Verify and save again.",
      confirmLabel: "Make new token",
    });
    if (ok) run("token", () => newFbVerifyToken(page.id));
  }

  return (
    <section className="card p-6 sm:p-7">
      {dialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-lg font-extrabold text-[var(--s-text)]">{page.name}</h2>
            <span className={`badge ${status.tone}`}>{status.label}</span>
          </div>
          <p className="mt-1 text-sm text-[var(--s-muted)]">
            Page <span className="font-mono">{page.pageId}</span>
            {page.accountName ? ` · via ${page.accountName}` : ""} · {page.summary}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setEditing((e) => !e)} className="btn-secondary px-3 py-2 text-xs">
            {editing ? "Close" : "Edit"}
          </button>
          <button type="button" disabled={!!busy} onClick={() => run("active", () => setFbPageActive(page.id, !page.isActive))} className="btn-secondary px-3 py-2 text-xs">
            {busy === "active" ? "…" : page.isActive ? "Pause" : "Resume"}
          </button>
          <button type="button" disabled={!!busy} onClick={remove} className="btn-danger px-3 py-2 text-xs">
            {busy === "delete" ? "…" : "Disconnect"}
          </button>
        </div>
      </div>

      {page.gaps.length > 0 && (
        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-bold">Not connected yet. Missing:</p>
          <ul className="mt-1 list-disc pl-5">
            {page.gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
          {!editing && (
            <button type="button" onClick={() => setEditing(true)} className="mt-2 text-xs font-bold underline">
              Add them now
            </button>
          )}
        </div>
      )}

      {editing ? (
        <div className="mt-5 border-t border-[var(--s-border)] pt-5">
          <FbPageForm page={page} stageMap={stageMap} sources={sources} onDone={() => setEditing(false)} />
        </div>
      ) : (
        <>
          <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs font-bold text-[var(--s-muted)]">Leads received</dt>
              <dd className="mt-0.5 font-extrabold text-[var(--s-text)]">{page.receivedCount}</dd>
            </div>
            <div>
              <dt className="text-xs font-bold text-[var(--s-muted)]">Last lead</dt>
              <dd className="mt-0.5 font-semibold text-[var(--s-text)]">{lastReceivedText}</dd>
            </div>
            <div>
              <dt className="text-xs font-bold text-[var(--s-muted)]">Last problem</dt>
              <dd className="mt-0.5 font-semibold text-[var(--s-text)]">{page.lastError ? lastErrorText : "None"}</dd>
            </div>
          </dl>
          {page.lastError && <p className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">{page.lastError}</p>}

          {page.verifyToken && (
            <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <CopyField label="Verify token" value={page.verifyToken} secret hint="Paste into Meta app → Webhooks → Page → Verify token." />
              <button type="button" disabled={!!busy} onClick={newToken} className="btn-secondary px-3 py-2.5 text-xs">
                {busy === "token" ? "…" : "New token"}
              </button>
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button type="button" disabled={!ready || !!busy} onClick={() => run("test", () => testFbPage(page.id))} className="btn-secondary px-3 py-2 text-xs">
              {busy === "test" ? "Checking…" : "Test connection"}
            </button>
            <button type="button" disabled={!ready || !!busy} onClick={() => run("sub", () => subscribeFbPageAction(page.id))} className="btn-secondary px-3 py-2 text-xs">
              {busy === "sub" ? "Subscribing…" : "Subscribe page to leads"}
            </button>
            <Link href={`/admin/clients?source=${encodeURIComponent(page.source)}`} className="btn-secondary px-3 py-2 text-xs">
              See these leads
            </Link>
          </div>
          <div className="mt-3">
            <Status state={state} />
          </div>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Recent deliveries
// ---------------------------------------------------------------------------

export function RetryLeadButton({ eventId }: { eventId: number }) {
  const router = useRouter();
  const [state, setState] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            try {
              setState(await retryFbLead(eventId));
            } catch {
              setState({ ok: false, error: "Something went wrong." });
            }
            router.refresh();
          })
        }
        className="btn-secondary px-2.5 py-1.5 text-xs"
      >
        {pending ? "Trying…" : "Try again"}
      </button>
      <Status state={state} />
    </span>
  );
}
