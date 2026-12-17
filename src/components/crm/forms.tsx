"use client";

import { PasswordInput } from "@/components/admin/PasswordInput";
import { Dropdown } from "@/components/Dropdown";
import { useActionState, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { WonDealDialog } from "@/components/deals/WonDealDialog";
import { addClientActivity, changeClientStatus, type StageState, changeOwnPassword, replyToEnquiry, saveAgent, saveClient, sendAgentWelcome } from "@/app/admin/crm-actions";
import { ACTIVITY_TYPES, AGENT_TYPES, CLIENT_SOURCES, CLIENT_TYPES } from "@/lib/crm-constants";
import { stageBadgeStyle, type LeadStage } from "@/lib/lead-stages-shared";
import { PROPERTY_TYPES } from "@/lib/constants";
import { DESKS, deskForClientType, isDesk, STAFF_DESKS, staffSideDesk } from "@/lib/desks";
import { ClientFormDeskContext } from "@/components/crm/fields/desk-context";
import type { ActionState, Agent, AgentType, Client } from "@/lib/types";
import { DatePicker } from "@/components/DatePicker";

export type StaffOption = { id: string; name: string | null; email: string | null; role: string; agent_type: string | null };

function Status({ state }: { state: ActionState }) {
  if (!state) return null;
  return <p className={`text-xs font-bold ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>{state.ok ? state.message : state.error}</p>;
}

const staffLabel = (s: StaffOption) => `${s.name ?? s.email ?? "—"}${s.role === "admin" ? " (admin)" : s.agent_type === "broker" ? " (broker)" : ""}`;

// ---------------------------------------------------------------------------
// Client details
// ---------------------------------------------------------------------------

export function ClientForm({
  client,
  staff,
  isAdmin,
  followUpValue,
  defaultType = "buyer",
  sources = CLIENT_SOURCES,
  extraFields,
  afterSave,
}: {
  client?: Client;
  staff: StaffOption[];
  isAdmin: boolean;
  followUpValue?: string;
  /** Client type a new client starts with (a desk agent's usual type). */
  defaultType?: Client["type"];
  /** Lead sources to choose from (sourceOptions() from lead-sources). */
  sources?: { value: string; label: string }[];
  /** Extra inputs before Notes: the desk's custom fields (feature: custom fields), named cf_<key>. */
  extraFields?: React.ReactNode;
  /** New client only: "drawer" opens it in the Leads list's drawer after saving (Add lead popup). */
  afterSave?: "drawer";
}) {
  const [state, action, pending] = useActionState(saveClient, null);
  const brokers = staff.filter((s) => s.agent_type === "broker");
  const assignable = staff.filter((s) => s.agent_type !== "broker");
  const formId = useId();
  // Tracked so the custom fields (extraFields) follow the desk the form is set to.
  const [type, setType] = useState<string>(client?.type ?? defaultType);
  const [listingType, setListingType] = useState<string>(client?.listing_type ?? "");
  const [desk, setDesk] = useState<string>(client?.desk ?? "");
  const formDesk = isDesk(desk) ? desk : deskForClientType(type as Client["type"], listingType === "rent" || listingType === "sale" ? listingType : null);
  return (
    <ClientFormDeskContext value={formDesk}>
    <form action={action} className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
      {client && <input type="hidden" name="id" value={client.id} />}
      {!client && afterSave && <input type="hidden" name="after" value={afterSave} />}
      <Caption first>Contact</Caption>
      <Field label="Name">
        <input name="name" defaultValue={client?.name} required className="input" />
      </Field>
      <Field label="Mobile">
        <input name="phone" defaultValue={client?.phone ? client.phone.replace(/^91/, "") : ""} required inputMode="tel" className="input" placeholder="98765 43210" />
      </Field>
      <Field label="Alternate phone">
        <input name="alt_phone" defaultValue={client?.alt_phone ?? ""} className="input" />
      </Field>
      <Field label="Email">
        <input name="email" type="email" defaultValue={client?.email ?? ""} className="input" />
      </Field>
      <Field label="Client type" htmlFor={`${formId}-type`}>
        <Dropdown id={`${formId}-type`} variant="field" name="type" label="Client type" value={type} onChange={setType} options={CLIENT_TYPES} />
      </Field>
      <Field label="Source" htmlFor={`${formId}-source`}>
        <Dropdown id={`${formId}-source`} variant="field" name="source" label="Source" defaultValue={client?.source ?? "phone"} options={sources} />
      </Field>
      <Caption>Requirement</Caption>
      <Field label="Looking to" htmlFor={`${formId}-listing`}>
        <Dropdown
          id={`${formId}-listing`}
          variant="field"
          name="listing_type"
          label="Looking to"
          value={listingType}
          onChange={setListingType}
          options={[
            { value: "", label: "—" },
            { value: "sale", label: "Buy / sell" },
            { value: "rent", label: "Rent" },
          ]}
        />
      </Field>
      <Field label="Bedrooms (min)">
        <input name="bedrooms" type="number" min={0} max={20} defaultValue={client?.bedrooms ?? ""} className="input" />
      </Field>
      <Field label="Budget from (₹)">
        <input name="budget_min" inputMode="numeric" defaultValue={client?.budget_min ?? ""} className="input" placeholder="e.g. 5000000" />
      </Field>
      <Field label="Budget up to (₹)">
        <input name="budget_max" inputMode="numeric" defaultValue={client?.budget_max ?? ""} className="input" placeholder="e.g. 8000000" />
      </Field>
      <Field label="Preferred localities" className="sm:col-span-2">
        <input name="localities" defaultValue={client?.localities ?? ""} className="input" placeholder="Kadri, Bejai, Kodialbail" />
      </Field>
      <fieldset className="sm:col-span-2">
        <legend className="label">Property types</legend>
        <div className="flex flex-wrap gap-2">
          {PROPERTY_TYPES.map((t) => (
            <label
              key={t.value}
              className="cursor-pointer rounded-full border border-[var(--s-border-strong)] bg-white px-3 py-1.5 text-sm font-semibold text-[var(--s-text-2)] transition hover:bg-[var(--s-hover)] has-[:checked]:border-[var(--brand)] has-[:checked]:bg-[var(--s-brand-soft)] has-[:checked]:text-[var(--brand)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--brand)]"
            >
              <input type="checkbox" name="property_types" value={t.value} defaultChecked={client?.property_types?.includes(t.value)} className="sr-only" />
              {t.label}
            </label>
          ))}
        </div>
      </fieldset>
      <Caption>Assignment</Caption>
      {isAdmin && (
        <Field label="Assigned agent" htmlFor={`${formId}-assigned`}>
          <Dropdown
            id={`${formId}-assigned`}
            variant="field"
            name="assigned_to"
            label="Assigned agent"
            defaultValue={client?.assigned_to ?? ""}
            options={[{ value: "", label: "Unassigned" }, ...assignable.map((s) => ({ value: s.id, label: staffLabel(s) }))]}
            searchable={assignable.length > 8}
          />
        </Field>
      )}
      {/* Empty = worked out from the client type and what they are looking for (desks.ts). */}
      <Field label="Desk" htmlFor={`${formId}-desk`}>
        <Dropdown
          id={`${formId}-desk`}
          variant="field"
          name="desk"
          label="Desk"
          value={desk}
          onChange={setDesk}
          options={[{ value: "", label: "Decide from the client type" }, ...DESKS.map((d) => ({ value: d.value, label: d.label, hint: d.description }))]}
        />
      </Field>
      <Field label="Referred by broker" htmlFor={`${formId}-broker`}>
        <Dropdown
          id={`${formId}-broker`}
          variant="field"
          name="broker_id"
          label="Referred by broker"
          defaultValue={client?.broker_id ?? ""}
          options={[{ value: "", label: "None" }, ...brokers.map((s) => ({ value: s.id, label: staffLabel(s) }))]}
          searchable={brokers.length > 8}
        />
      </Field>
      <Field label="Next follow-up">
        <DatePicker name="next_follow_up" withTime defaultValue={followUpValue ?? ""} />
      </Field>
      {extraFields}
      <Caption>Notes</Caption>
      <Field label="Notes" className="sm:col-span-2">
        <textarea name="notes" rows={3} defaultValue={client?.notes ?? ""} className="input" />
      </Field>
      <div className="flex items-center gap-3 border-t border-[var(--s-border)] pt-4 sm:col-span-2">
        <button className="btn-primary px-5" disabled={pending}>
          {pending ? "Saving…" : client ? "Save client" : "Add client"}
        </button>
        <Status state={state} />
      </div>
    </form>
    </ClientFormDeskContext>
  );
}

function Caption({ children, first }: { children: React.ReactNode; first?: boolean }) {
  return (
    <p className={`text-[11px] font-extrabold uppercase tracking-[0.08em] text-[var(--s-muted)] sm:col-span-2 ${first ? "" : "mt-2 border-t border-[var(--s-border)] pt-4"}`}>
      {children}
    </p>
  );
}

function Field({ label, children, className = "", htmlFor }: { label: string; children: React.ReactNode; className?: string; htmlFor?: string }) {
  // A wrapping <label> would re-click a Dropdown's trigger when an option inside it is picked.
  if (htmlFor) {
    return (
      <div className={className}>
        <label htmlFor={htmlFor} className="label">
          {label}
        </label>
        {children}
      </div>
    );
  }
  return (
    <label className={`block ${className}`}>
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

// ---------------------------------------------------------------------------
// Pipeline status
// ---------------------------------------------------------------------------

/** The lead's stage, picked from its desk's stages (`stages`: stagesFor(clientDesk(client))). */
export function StatusForm({ client, stages }: { client: Pick<Client, "id" | "status" | "lost_reason">; stages: LeadStage[] }) {
  const router = useRouter();
  // Admin moving the lead to Won: the server asks for the deal first (the Won pop-up).
  const [dealFor, setDealFor] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [state, action, pending] = useActionState(async (prev: StageState, fd: FormData) => {
    const res = await changeClientStatus(prev, fd);
    if (res?.needsDeal) setDealFor(client.id);
    return res;
  }, null);
  const [status, setStatus] = useState(client.status);
  const lost = stages.find((s) => s.key === status)?.kind === "lost";
  return (
    <>
      {/* Outside the stage form: the pop-up holds a form of its own. */}
      <WonDealDialog
        clientId={dealFor}
        onClose={(message) => {
          setDealFor(null);
          if (message) {
            setSaved(message);
            router.refresh();
          } else setStatus(client.status);
        }}
      />
      <form action={action} className="space-y-3">
        <input type="hidden" name="id" value={client.id} />
        <div className="flex flex-wrap gap-1 rounded-2xl bg-[var(--s-seg)] p-1">
          {stages.map((s) => (
            <label
              key={s.key}
              style={status === s.key ? stageBadgeStyle(s.color) : undefined}
              className={`flex-1 cursor-pointer whitespace-nowrap rounded-xl px-3 py-2 text-center text-sm font-bold transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--brand)] ${
                status === s.key ? "shadow-[var(--s-field-shadow)]" : "text-[var(--s-muted)] hover:bg-white/70 hover:text-[var(--s-text)]"
              }`}
            >
              <input type="radio" name="status" value={s.key} checked={status === s.key} onChange={() => setStatus(s.key)} className="sr-only" />
              {s.label}
            </label>
          ))}
        </div>
        {lost && <input name="lost_reason" defaultValue={client.lost_reason ?? ""} placeholder="Why was this client lost?" className="input" required />}
        {status !== client.status && (
          <div className="flex items-center gap-3">
            <button className="btn-primary px-4 py-2 text-sm" disabled={pending}>
              {pending ? "Saving…" : "Update stage"}
            </button>
            <button type="button" className="text-sm font-bold text-[var(--s-muted)] hover:text-[var(--s-text)]" onClick={() => setStatus(client.status)}>
              Cancel
            </button>
          </div>
        )}
        {saved && status === client.status ? (
          <p className="text-xs font-bold text-[var(--brand)]">{saved}</p>
        ) : (
          !state?.needsDeal && <Status state={state} />
        )}
      </form>
    </>
  );
}

// ---------------------------------------------------------------------------
// Activity log
// ---------------------------------------------------------------------------

export function ActivityForm({ clientId, properties }: { clientId: string; properties: { id: string; label: string }[] }) {
  const [resetKey, setResetKey] = useState(0);
  const [state, action, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const res = await addClientActivity(prev, fd);
    if (res?.ok) {
      (document.getElementById(`activity-${clientId}`) as HTMLFormElement | null)?.reset();
      // form.reset() doesn't reach the Dropdowns' state; remount them instead.
      setResetKey((k) => k + 1);
    }
    return res;
  }, null);
  return (
    <form id={`activity-${clientId}`} action={action} className="space-y-3">
      <input type="hidden" name="client_id" value={clientId} />
      <div key={resetKey} className="flex flex-wrap gap-2.5">
        <Dropdown
          variant="field"
          name="type"
          label="Activity type"
          defaultValue="call"
          options={ACTIVITY_TYPES.filter((t) => t.loggable)}
          className="w-auto"
          buttonClassName="font-semibold"
        />
        {properties.length > 0 && (
          <Dropdown
            variant="field"
            name="property_id"
            label="About a listing"
            defaultValue=""
            options={[{ value: "", label: "About a listing (optional)" }, ...properties.map((p) => ({ value: p.id, label: p.label }))]}
            searchable={properties.length > 8}
            className="min-w-0 flex-1"
          />
        )}
      </div>
      <textarea name="body" rows={2} required placeholder="What happened? e.g. Called, wants a site visit on Saturday." className="input" />
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="label">Next follow-up</span>
          <DatePicker name="next_follow_up" withTime className="w-64" />
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 pb-3 text-xs font-semibold text-[var(--s-muted)]">
          <input type="checkbox" name="clear_follow_up" /> Clear follow-up
        </label>
        <button className="btn-primary ml-auto px-5" disabled={pending}>
          {pending ? "Saving…" : "Log activity"}
        </button>
      </div>
      <Status state={state} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Enquiry reply (staff → member)
// ---------------------------------------------------------------------------

export function ReplyForm({ enquiryId }: { enquiryId: string }) {
  const [state, action, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const res = await replyToEnquiry(prev, fd);
    if (res?.ok) (document.getElementById(`reply-${enquiryId}`) as HTMLFormElement | null)?.reset();
    return res;
  }, null);
  return (
    <form id={`reply-${enquiryId}`} action={action} className="space-y-2">
      <input type="hidden" name="enquiry_id" value={enquiryId} />
      <textarea name="body" rows={2} required maxLength={2000} placeholder="Reply to this enquiry. The client sees it in their account." className="input" />
      <div className="flex items-center justify-end gap-3">
        <Status state={state} />
        <button className="btn-primary px-4 py-2 text-sm" disabled={pending}>
          {pending ? "Sending…" : "Send reply"}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Agents & brokers
// ---------------------------------------------------------------------------

export function AgentForm({ agent, mailReady, defaultAgentType = "agent" }: { agent?: Agent; mailReady: boolean; defaultAgentType?: AgentType }) {
  const [state, action, pending] = useActionState(saveAgent, null);
  const [role, setRole] = useState<"agent" | "admin">(agent?.role ?? "agent");
  const [agentType, setAgentType] = useState<AgentType>(agent?.agent_type ?? defaultAgentType);
  const formId = useId();
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      {agent && <input type="hidden" name="id" value={agent.id} />}
      <Field label="Name">
        <input name="name" defaultValue={agent?.name ?? ""} required className="input" />
      </Field>
      <Field label="Email (sign-in)">
        <input name="email" type="email" defaultValue={agent?.email ?? ""} className="input" placeholder="Leave empty for a record without login" />
      </Field>
      <Field label="Access" htmlFor={`${formId}-role`}>
        <Dropdown
          id={`${formId}-role`}
          variant="field"
          name="role"
          label="Access"
          value={role}
          onChange={(v) => setRole(v as "agent" | "admin")}
          options={[
            { value: "agent", label: "Agent – own clients only" },
            { value: "admin", label: "Admin – everything" },
          ]}
        />
      </Field>
      {role === "agent" && (
        <Field label="Type" htmlFor={`${formId}-agent-type`}>
          <Dropdown
            id={`${formId}-agent-type`}
            variant="field"
            name="agent_type"
            label="Type"
            value={agentType}
            onChange={(v) => setAgentType(v as AgentType)}
            options={AGENT_TYPES}
          />
        </Field>
      )}
      {/* Partners work through their own portal, so only in-house staff get a desk. */}
      {role === "agent" && agentType !== "broker" && (
        <Field label="Desk" htmlFor={`${formId}-desk`}>
          <Dropdown
            id={`${formId}-desk`}
            variant="field"
            name="desk"
            label="Desk"
            defaultValue={staffSideDesk(agent?.desk) ?? ""}
            options={[{ value: "", label: "No desk – sees every desk" }, ...STAFF_DESKS.map((d) => ({ value: d.value, label: d.label, hint: d.description }))]}
          />
        </Field>
      )}
      <Field label="Phone">
        <input name="work_phone" defaultValue={agent?.work_phone ?? ""} className="input" />
      </Field>
      <Field label="Company / agency">
        <input name="company" defaultValue={agent?.company ?? ""} className="input" />
      </Field>
      <Field label="RERA agent no.">
        <input name="rera_no" defaultValue={agent?.rera_no ?? ""} className="input" />
      </Field>
      <Field label="Commission %">
        <input name="commission_pct" type="number" step="0.01" min={0} max={100} defaultValue={agent?.commission_pct ?? ""} className="input" />
      </Field>
      <Field label={agent ? "Set a new password (optional)" : "Initial password (optional)"}>
        <PasswordInput name="password" autoComplete="new-password" minLength={12} placeholder="12+ characters" />
      </Field>
      <Field label="Notes">
        <input name="notes" defaultValue={agent?.notes ?? ""} className="input" />
      </Field>
      {!agent && (
        <label className="flex items-center gap-2 text-sm text-zinc-600 sm:col-span-2">
          <input type="checkbox" name="send_welcome" defaultChecked />
          Send them an invite by email and WhatsApp (a link to set their password)
          {!mailReady && <span className="text-xs font-semibold text-amber-700">(email isn&apos;t set up on this server yet, so this will fail until SMTP is added)</span>}
        </label>
      )}
      <div className="flex items-center gap-3 sm:col-span-2">
        <button className="btn-primary" disabled={pending}>
          {pending ? "Saving…" : agent ? "Save" : "Add"}
        </button>
        <Status state={state} />
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Sign-in invite
// ---------------------------------------------------------------------------

const INVITE_TONE = {
  sent: "bg-[var(--s-brand-soft)] text-[var(--brand)]",
  partial: "bg-amber-50 text-amber-800",
  failed: "bg-red-50 text-red-700",
} as const;

/** Sends the invite and says what happened right under the button, where the click was. */
export function InviteButton({ userId }: { userId: string }) {
  const [state, action, pending] = useActionState(sendAgentWelcome, null);
  return (
    <form action={action} className="w-full">
      <input type="hidden" name="id" value={userId} />
      <button
        disabled={pending}
        className="rounded-full bg-[var(--s-brand-soft)] px-4 py-2 text-sm font-bold text-[var(--brand)] transition-colors hover:bg-[var(--s-seg)] disabled:cursor-wait disabled:opacity-60"
      >
        {pending ? "Sending…" : state ? "Send invite again" : "Send invite (email + WhatsApp)"}
      </button>
      {state && !pending && (
        <p role={state.status === "sent" ? "status" : "alert"} className={`mt-3 rounded-[14px] px-3.5 py-2.5 text-[13px] leading-snug font-semibold ${INVITE_TONE[state.status]}`}>
          {state.message}
        </p>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Own password
// ---------------------------------------------------------------------------

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState(changeOwnPassword, null);
  return (
    <form action={action} className="max-w-sm space-y-3">
      <Field label="Current password">
        <PasswordInput name="current" autoComplete="current-password" required />
      </Field>
      <Field label="New password">
        <PasswordInput name="password" autoComplete="new-password" minLength={12} required />
      </Field>
      <Field label="Confirm new password">
        <PasswordInput name="confirm" autoComplete="new-password" required />
      </Field>
      <p className="text-xs text-zinc-500">At least 12 characters. Changing it signs you out everywhere, including here.</p>
      <button className="btn-primary" disabled={pending}>
        {pending ? "Saving…" : "Change password"}
      </button>
      <Status state={state} />
    </form>
  );
}
