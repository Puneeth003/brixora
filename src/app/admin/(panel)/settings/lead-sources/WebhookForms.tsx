"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import {
  createWebhook,
  deleteWebhook,
  generateSigningSecret,
  removeSigningSecret,
  rotateWebhookToken,
  setWebhookActive,
  testWebhook,
  updateWebhook,
} from "@/app/admin/integration-actions";
import { Dropdown, type DropdownOption } from "@/components/Dropdown";
import { useConfirm } from "@/components/ConfirmDialog";
import type { LeadPreview } from "@/lib/lead-integrations-map";
import type { ActionState } from "@/lib/types";
import { CopyField, Status, Switch } from "./bits";

export type StageOptions = Record<string, DropdownOption[]>;

export type WebhookFormValues = {
  id?: number;
  name: string;
  desk: string;
  clientType: string;
  stage: string;
  source: string;
  requireSignature: boolean;
};

const DESK_OPTIONS: DropdownOption[] = [
  { value: "", label: "Decide per lead", hint: "From the lead type: buyers to Buy, tenants to Rent…" },
  { value: "buy", label: "Buy desk", hint: "Buyers and investors" },
  { value: "rent", label: "Rent desk", hint: "Tenants and landlords" },
  { value: "sale", label: "Sale desk", hint: "Owners selling" },
];

const TYPE_OPTIONS: DropdownOption[] = [
  { value: "", label: "Decide per lead", hint: "From what they ask for; buyer if unclear" },
  { value: "buyer", label: "Buyer" },
  { value: "tenant", label: "Tenant" },
  { value: "investor", label: "Investor" },
  { value: "seller", label: "Seller" },
  { value: "landlord", label: "Landlord" },
];

function WebhookFields({ v, sources, stages, signing }: { v: WebhookFormValues; sources: DropdownOption[]; stages: StageOptions; signing?: { hasSecret: boolean } }) {
  const [desk, setDesk] = useState(v.desk);
  const [stage, setStage] = useState(v.stage);
  const [requireSig, setRequireSig] = useState(v.requireSignature);
  const stageOptions = desk ? (stages[desk] ?? []) : [{ value: "new", label: "New", hint: "Leads start at New on their desk" }];
  const stageValue = stageOptions.some((o) => o.value === stage) ? stage : (stageOptions[0]?.value ?? "new");

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <label className="label" htmlFor={`wh-name-${v.id ?? "new"}`}>
          Name
        </label>
        <input id={`wh-name-${v.id ?? "new"}`} name="name" defaultValue={v.name} required minLength={2} maxLength={120} className="input" placeholder="e.g. 99acres, Website contact form, Zapier: Google Ads" />
      </div>
      <div>
        <label className="label" htmlFor={`wh-src-${v.id ?? "new"}`}>
          Mark leads as coming from
        </label>
        <Dropdown id={`wh-src-${v.id ?? "new"}`} name="default_source" label="Source" variant="field" searchable options={sources} defaultValue={v.source} required placeholder="Choose a source" />
        <p className="mt-1 text-xs text-[var(--s-muted)]">If a lead names a known source itself (source / utm_source), that one is used.</p>
      </div>
      <div>
        <label className="label" htmlFor={`wh-type-${v.id ?? "new"}`}>
          Lead type
        </label>
        <Dropdown id={`wh-type-${v.id ?? "new"}`} name="client_type" label="Lead type" variant="field" options={TYPE_OPTIONS} defaultValue={v.clientType} />
      </div>
      <div>
        <label className="label" htmlFor={`wh-desk-${v.id ?? "new"}`}>
          Desk
        </label>
        <Dropdown
          id={`wh-desk-${v.id ?? "new"}`}
          name="desk"
          label="Desk"
          variant="field"
          options={DESK_OPTIONS}
          value={desk}
          onChange={(d) => {
            setDesk(d);
            setStage("new");
          }}
        />
      </div>
      <div>
        <label className="label" htmlFor={`wh-stage-${v.id ?? "new"}`}>
          Starting stage
        </label>
        <Dropdown id={`wh-stage-${v.id ?? "new"}`} name="default_stage" label="Starting stage" variant="field" options={stageOptions} value={stageValue} onChange={setStage} disabled={!desk} />
        {!desk && <p className="mt-1 text-xs text-[var(--s-muted)]">Pick a desk to start leads at a later stage.</p>}
      </div>
      {signing && (
        <div className="flex items-start justify-between gap-3 rounded-2xl bg-[var(--s-seg)] p-4 sm:col-span-2">
          <div className="min-w-0">
            <p className="text-sm font-bold text-[var(--s-text)]">Require a signature</p>
            <p className="text-xs text-[var(--s-muted)]">
              {signing.hasSecret ? "Refuse deliveries without a valid X-Signature header." : "Generate a signing secret below first. Many portals can't sign, so leave this off for them."}
            </p>
          </div>
          <input type="hidden" name="require_signature" value={requireSig ? "1" : "0"} />
          <Switch on={requireSig} label="Require a signature" disabled={!signing.hasSecret && !requireSig} onToggle={() => setRequireSig((x) => !x)} />
        </div>
      )}
    </div>
  );
}

/** "New webhook" button that opens the create form. */
export function NewWebhookPanel({ sources, stages, startOpen = false }: { sources: DropdownOption[]; stages: StageOptions; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [state, action, pending] = useActionState(createWebhook, null);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="btn-primary px-4 py-2 text-sm">
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden>
          <path d="M12 5v14M5 12h14" />
        </svg>
        New webhook
      </button>
    );
  }
  return (
    <section className="w-full rounded-3xl bg-white p-5 shadow-[var(--s-shadow)] sm:p-6">
      <h2 className="mb-1 text-lg font-extrabold tracking-tight text-[var(--s-text)]">New webhook</h2>
      <p className="mb-5 text-sm text-[var(--s-muted)]">One webhook per portal or form, so you can see where each lead came from and pause one without the others.</p>
      <form action={action} className="space-y-5">
        <WebhookFields v={{ name: "", desk: "", clientType: "", stage: "new", source: "", requireSignature: false }} sources={sources} stages={stages} />
        <div className="flex flex-wrap items-center gap-3">
          <button disabled={pending} className="btn-primary px-4 py-2 text-sm">
            {pending ? "Creating…" : "Create webhook"}
          </button>
          <button type="button" onClick={() => setOpen(false)} className="btn-secondary px-4 py-2 text-sm">
            Cancel
          </button>
          <Status state={state} />
        </div>
      </form>
    </section>
  );
}

export function WebhookSettingsForm({ v, sources, stages, hasSecret }: { v: WebhookFormValues & { id: number }; sources: DropdownOption[]; stages: StageOptions; hasSecret: boolean }) {
  const [state, action, pending] = useActionState(updateWebhook, null);
  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="id" value={v.id} />
      <WebhookFields key={hasSecret ? "s" : "n"} v={v} sources={sources} stages={stages} signing={{ hasSecret }} />
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending} className="btn-primary px-4 py-2 text-sm">
          {pending ? "Saving…" : "Save changes"}
        </button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function WebhookActiveSwitch({ id, on }: { id: number; on: boolean }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionState>(null);
  async function toggle() {
    if (on) {
      const ok = await confirm({
        title: "Pause this webhook?",
        message: "Deliveries will be refused (HTTP 410) until you turn it back on. Most portals don't retry, so leads sent meanwhile are lost.",
        confirmLabel: "Pause",
        danger: true,
      });
      if (!ok) return;
    }
    start(async () => {
      setResult(await setWebhookActive(id, !on));
      router.refresh();
    });
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-2.5 rounded-2xl bg-white px-3.5 py-2 shadow-[var(--s-shadow)]">
        <span className={`text-sm font-bold ${on ? "text-[var(--brand)]" : "text-[var(--s-muted)]"}`}>{on ? "On" : "Paused"}</span>
        <Switch on={on} label={on ? "Pause webhook" : "Turn webhook on"} disabled={pending} onToggle={toggle} />
      </div>
      {result && !result.ok && <Status state={result} />}
      {dialog}
    </div>
  );
}

export function WebhookUrlPanel({ id, url }: { id: number; url: string }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionState>(null);
  async function rotate() {
    const ok = await confirm({
      title: "Create a new URL?",
      message: "The current URL stops working immediately. Paste the new one into the portal, website form or Zap straight after.",
      confirmLabel: "Create new URL",
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      setResult(await rotateWebhookToken(id));
      router.refresh();
    });
  }
  return (
    <div className="space-y-3">
      <CopyField value={url} label="Webhook URL" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--s-muted)]">Anyone with this URL can send leads, so share it only with the portal or tool that needs it.</p>
        <button type="button" onClick={rotate} disabled={pending} className="btn-ghost px-2.5 py-1.5 text-xs">
          {pending ? "Creating…" : "Create a new URL"}
        </button>
      </div>
      <Status state={result} />
      {dialog}
    </div>
  );
}

export function SigningSecretPanel({ id, hasSecret, required, url }: { id: number; hasSecret: boolean; required: boolean; url: string }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  const [secret, setSecret] = useState<string | null>(null);
  const [result, setResult] = useState<ActionState>(null);

  async function generate() {
    if (hasSecret) {
      const ok = await confirm({
        title: "Replace the signing secret?",
        message: required ? "Signatures are required, so deliveries signed with the old secret are refused until the sender uses the new one." : "Signatures made with the old secret will no longer match.",
        confirmLabel: "Replace secret",
        danger: true,
      });
      if (!ok) return;
    }
    start(async () => {
      const r = await generateSigningSecret(id);
      if (r.ok) {
        setSecret(r.secret);
        setResult(null);
      } else setResult({ ok: false, error: r.error });
      router.refresh();
    });
  }

  async function remove() {
    const ok = await confirm({ title: "Remove the signing secret?", message: "Signatures will no longer be checked, and requiring them is switched off.", confirmLabel: "Remove", danger: true });
    if (!ok) return;
    start(async () => {
      setResult(await removeSigningSecret(id));
      setSecret(null);
      router.refresh();
    });
  }

  const shellExample = `BODY='{"name":"Ravi Kumar","phone":"9845012345"}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //')
curl -X POST '${url}' \\
  -H 'Content-Type: application/json' \\
  -H "X-Signature: sha256=$SIG" \\
  -d "$BODY"`;

  return (
    <div className="space-y-4">
      <p className="text-sm text-[var(--s-muted)]">
        Optional. Tools that can sign requests (Zapier code steps, your own website) send <code className="font-mono text-xs">X-Signature: sha256=&lt;HMAC-SHA256 of the body&gt;</code>. When a
        secret is set, any signature sent is checked; turn on “Require a signature” above to refuse unsigned deliveries.
      </p>
      {secret && (
        <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-bold text-amber-900">Copy the secret now. It won&apos;t be shown again.</p>
          <CopyField value={secret} label="Signing secret" />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className={`badge ${hasSecret ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-600"}`}>{hasSecret ? (required ? "Secret set · required" : "Secret set · optional") : "No secret"}</span>
        <button type="button" onClick={generate} disabled={pending} className="btn-secondary px-3 py-1.5 text-xs">
          {hasSecret ? "Replace secret" : "Generate secret"}
        </button>
        {hasSecret && (
          <button type="button" onClick={remove} disabled={pending} className="btn-ghost px-3 py-1.5 text-xs text-[var(--s-late)]">
            Remove
          </button>
        )}
        <Status state={result} />
      </div>
      {hasSecret && (
        <details className="group">
          <summary className="cursor-pointer text-xs font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]">How to sign (shell example)</summary>
          <div className="mt-2">
            <CopyField value={shellExample} label="Signed request example" block />
          </div>
        </details>
      )}
      {dialog}
    </div>
  );
}

function money(n: number | null) {
  if (!n) return null;
  if (n >= 10_000_000) return `₹${+(n / 10_000_000).toFixed(2)} Cr`;
  if (n >= 100_000) return `₹${+(n / 100_000).toFixed(2)} L`;
  return `₹${n.toLocaleString("en-IN")}`;
}

function PreviewCard({ p, sourceLabel }: { p: LeadPreview; sourceLabel: (key: string) => string }) {
  const budget = p.budgetMin && p.budgetMax ? `${money(p.budgetMin)} – ${money(p.budgetMax)}` : p.budgetMax ? `up to ${money(p.budgetMax)}` : p.budgetMin ? `from ${money(p.budgetMin)}` : null;
  const rows: [string, string | null][] = [
    ["Name", p.name],
    ["Phone", p.phone ? `+${p.phone.slice(0, 2)} ${p.phone.slice(2, 7)} ${p.phone.slice(7)}` : null],
    ["Email", p.email],
    ["Source", sourceLabel(p.source)],
    ["Lead type", p.type ? p.type[0].toUpperCase() + p.type.slice(1) : null],
    ["Wants to", p.listingType === "rent" ? "Rent" : p.listingType === "sale" ? "Buy" : null],
    ["Property", [p.bedrooms ? `${p.bedrooms} BHK` : null, p.propertyTypes.join(", ").replace(/_/g, " ")].filter(Boolean).join(" ") || null],
    ["Budget", budget],
    ["Locality", p.localities],
    ["Listing", p.listing],
    ["Sender's lead id", p.externalId],
  ];
  return (
    <div className="space-y-3 rounded-2xl border border-[var(--s-border)] p-4">
      {!p.phone && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">No valid Indian mobile number: a real delivery like this would be refused.</p>}
      <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[10rem_1fr]">
        {rows.map(([k, val]) => (
          <div key={k} className="contents">
            <dt className="text-xs font-bold text-[var(--s-muted)] sm:text-sm">{k}</dt>
            <dd className={`mb-1 break-words sm:mb-0 ${val ? "text-[var(--s-text)]" : "text-[var(--s-muted)]"}`}>{val ?? "—"}</dd>
          </div>
        ))}
      </dl>
      <div>
        <p className="mb-1 text-xs font-bold text-[var(--s-muted)]">Timeline entry</p>
        <pre className="rounded-xl bg-[var(--s-seg)] p-3 text-xs leading-relaxed whitespace-pre-wrap text-[var(--s-text)]">{p.timeline}</pre>
      </div>
    </div>
  );
}

/** Dry run with the sample lead, or a pasted payload. Never creates a lead. */
export function TestPanel({ id, sources }: { id: number; sources: DropdownOption[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [text, setText] = useState("");
  const [own, setOwn] = useState(false);
  const [preview, setPreview] = useState<LeadPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sourceLabel = (key: string) => sources.find((s) => s.value === key)?.label ?? key;

  function run() {
    start(async () => {
      const r = await testWebhook(id, own ? text : undefined);
      if (r.ok) {
        setPreview(r.preview);
        setError(null);
      } else {
        setPreview(null);
        setError(r.error);
      }
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={run} disabled={pending || (own && !text.trim())} className="btn-primary px-4 py-2 text-sm">
          {pending ? "Testing…" : own ? "Test this payload" : "Send a test lead"}
        </button>
        <button type="button" onClick={() => setOwn((x) => !x)} className="btn-ghost px-3 py-2 text-sm">
          {own ? "Use the sample lead" : "Try your own payload"}
        </button>
        <span className="text-xs text-[var(--s-muted)]">Test runs show how a lead would be read. No lead is created.</span>
      </div>
      {own && (
        <div>
          <label className="label" htmlFor={`wh-try-${id}`}>
            Payload (JSON or form fields)
          </label>
          <textarea
            id={`wh-try-${id}`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            maxLength={20000}
            spellCheck={false}
            className="input font-mono text-xs"
            placeholder={'{ "full_name": "Asha Rao", "mobile": "098450 12345", "requirement": "2 BHK for rent", "budget": "25k", "location": "Bejai" }'}
          />
        </div>
      )}
      {error && (
        <p role="status" className="text-xs font-bold text-[var(--s-late)]">
          {error}
        </p>
      )}
      {preview && <PreviewCard p={preview} sourceLabel={sourceLabel} />}
    </div>
  );
}

export function DeleteWebhookButton({ id, name, leads }: { id: number; name: string; leads: number }) {
  const [confirm, dialog] = useConfirm();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionState>(null);
  async function remove() {
    const ok = await confirm({
      title: `Delete “${name}”?`,
      message: `The URL stops working and its delivery log is deleted.${leads ? ` The ${leads} lead${leads === 1 ? "" : "s"} it brought in stay, with their source.` : ""} To stop leads for a while, pause it instead.`,
      confirmLabel: "Delete webhook",
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      setResult(await deleteWebhook(id));
    });
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={remove} disabled={pending} className="btn-danger px-4 py-2 text-sm">
        {pending ? "Deleting…" : "Delete webhook"}
      </button>
      <Status state={result} />
      {dialog}
    </div>
  );
}

