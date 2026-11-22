"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { createLeadTag, setLeadFlag, setLeadTags, setLeadTemperature } from "@/app/admin/lead-flag-actions";
import { LEAD_FLAGS, TEMPERATURES, tagStyle, temperatureInfo, type LeadFlagState, type TagChip, type TagOption } from "@/lib/lead-tags-shared";
import type { LeadTemperature } from "@/lib/types";
import { Popover, PopoverHeading, Tick } from "./Popover";

// Temperature, flags and tags on a lead: read-only chips, and the editors used on the
// client page, the Clients list and the board cards. Each change saves at once (server
// actions in lead-flag-actions.ts) and is logged on the lead's timeline.

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

export function TemperatureChip({ value, compact = false }: { value: LeadTemperature | null; compact?: boolean }) {
  const t = temperatureInfo(value);
  if (!t) return null;
  return (
    <span className="badge gap-1 whitespace-nowrap" style={tagStyle(t.color)} title={`${t.label}: ${t.hint}`}>
      <span aria-hidden>{t.icon}</span>
      {compact ? <span className="sr-only">{t.label}</span> : t.label}
    </span>
  );
}

/** Small icons for the flags that are on. */
export function FlagMarks({ state }: { state: LeadFlagState }) {
  const on = LEAD_FLAGS.filter((f) => state[f.key]);
  if (!on.length) return null;
  return (
    <span className="inline-flex items-center gap-1">
      {on.map((f) => (
        <span key={f.key} className="badge px-1.5" style={tagStyle(f.color)} title={f.label}>
          <span aria-hidden>{f.icon}</span>
          <span className="sr-only">{f.label}</span>
        </span>
      ))}
    </span>
  );
}

export function TagChips({ tags, max = 99 }: { tags: TagChip[]; max?: number }) {
  if (!tags.length) return null;
  const shown = tags.slice(0, max);
  const more = tags.length - shown.length;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {shown.map((t) => (
        <span key={t.id} className="badge max-w-[10rem] truncate px-2 py-0.5 text-[11px]" style={tagStyle(t.color)} title={t.label}>
          {t.label}
        </span>
      ))}
      {more > 0 && (
        <span className="badge bg-[var(--s-seg)] px-2 py-0.5 text-[11px] text-[var(--s-text-2)]" title={tags.slice(max).map((t) => t.label).join(", ")}>
          +{more}
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Editors
// ---------------------------------------------------------------------------

function useSaver() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, onFail?: () => void) => {
    setError(null);
    start(async () => {
      try {
        const res = await fn();
        if (!res.ok) {
          setError(res.error ?? "Couldn't save. Try again.");
          onFail?.();
        }
      } catch {
        setError("Couldn't save. Check your connection and try again.");
        onFail?.();
      }
      router.refresh();
    });
  };
  return { pending, error, run };
}

/** Hot / Warm / Cold buttons; pressing the current one clears it. */
export function TemperatureControl({ clientId, value, size = "md" }: { clientId: string; value: LeadTemperature | null; size?: "sm" | "md" }) {
  const [current, setCurrent] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    // The server sent a newer value (refresh): show it.
    setSeen(value);
    setCurrent(value);
  }
  const { pending, error, run } = useSaver();
  const pick = (t: LeadTemperature) => {
    const next = current === t ? null : t;
    const before = current;
    setCurrent(next);
    run(() => setLeadTemperature(clientId, next), () => setCurrent(before));
  };
  return (
    <div>
      <div role="group" aria-label="Temperature" className={`inline-flex gap-0.5 rounded-xl bg-[var(--s-seg)] p-0.5 ${pending ? "opacity-70" : ""}`}>
        {TEMPERATURES.map((t) => {
          const on = current === t.value;
          return (
            <button
              key={t.value}
              type="button"
              aria-pressed={on}
              title={on ? `${t.label} (press again to clear)` : `${t.label}: ${t.hint}`}
              onClick={() => pick(t.value)}
              style={on ? tagStyle(t.color) : undefined}
              className={`inline-flex items-center gap-1 rounded-[10px] font-bold whitespace-nowrap transition ${size === "sm" ? "px-2 py-1 text-xs" : "px-3 py-1.5 text-sm"} ${
                on ? "shadow-[var(--s-field-shadow)]" : "text-[var(--s-muted)] hover:bg-white/70 hover:text-[var(--s-text)]"
              }`}
            >
              <span aria-hidden>{t.icon}</span>
              {t.label}
            </button>
          );
        })}
      </div>
      {error && <p role="alert" className="mt-1 text-xs font-semibold text-[var(--s-late)]">{error}</p>}
    </div>
  );
}

/** Priority / About to convert / Highlighted as toggle pills. */
export function FlagToggles({ clientId, state, size = "md" }: { clientId: string; state: LeadFlagState; size?: "sm" | "md" }) {
  const [flags, setFlags] = useState(state);
  const [seen, setSeen] = useState(state);
  if (seen.is_hot !== state.is_hot || seen.is_highlighted !== state.is_highlighted || seen.about_to_convert !== state.about_to_convert) {
    setSeen(state);
    setFlags(state);
  }
  const { pending, error, run } = useSaver();
  return (
    <div>
      <div role="group" aria-label="Flags" className={`flex flex-wrap gap-1.5 ${pending ? "opacity-70" : ""}`}>
        {LEAD_FLAGS.map((f) => {
          const on = Boolean(flags[f.key]);
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={on}
              title={f.label}
              onClick={() => {
                const before = flags;
                setFlags({ ...flags, [f.key]: !on });
                run(() => setLeadFlag(clientId, f.key, !on), () => setFlags(before));
              }}
              style={on ? tagStyle(f.color) : undefined}
              className={`inline-flex items-center gap-1 rounded-full font-bold whitespace-nowrap transition ${size === "sm" ? "px-2 py-0.5 text-xs" : "px-3 py-1 text-[13px]"} ${
                on ? "" : "bg-[var(--s-seg)] text-[var(--s-muted)] hover:text-[var(--s-text)]"
              }`}
            >
              <span aria-hidden>{f.icon}</span>
              {f.short}
            </button>
          );
        })}
      </div>
      {error && <p role="alert" className="mt-1 text-xs font-semibold text-[var(--s-late)]">{error}</p>}
    </div>
  );
}

/** The tag checklist with search and (admins) "Create tag". Saves on every tick. */
function TagChecklist({ clientId, tags, library, canCreate }: { clientId: string; tags: TagChip[]; library: TagOption[]; canCreate: boolean }) {
  const [selected, setSelected] = useState<TagChip[]>(tags);
  const [extra, setExtra] = useState<TagOption[]>([]);
  const [query, setQuery] = useState("");
  const { pending, error, run } = useSaver();

  // Active library tags, plus inactive ones this lead still has (so they can be removed).
  const options = useMemo(() => {
    const all = [...library, ...extra.filter((e) => !library.some((l) => l.id === e.id))];
    return all.filter((t) => t.isActive || selected.some((s) => s.id === t.id));
  }, [library, extra, selected]);
  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((t) => t.label.toLowerCase().includes(q)) : options;
  const exact = options.some((t) => t.label.toLowerCase() === q);

  const save = (next: TagChip[]) => {
    const before = selected;
    setSelected(next);
    run(
      async () => {
        const res = await setLeadTags(clientId, next.map((t) => t.id));
        if (res.ok && res.tags) setSelected(res.tags);
        return res;
      },
      () => setSelected(before),
    );
  };
  const toggle = (t: TagOption) => save(selected.some((s) => s.id === t.id) ? selected.filter((s) => s.id !== t.id) : [...selected, t]);
  const create = () => {
    const label = query.trim();
    if (!label) return;
    run(async () => {
      const res = await createLeadTag({ label });
      if (res.ok && res.tag) {
        const tag = res.tag;
        setExtra((x) => [...x, tag]);
        setQuery("");
        const next = [...selected, tag];
        setSelected(next);
        return setLeadTags(clientId, next.map((t) => t.id));
      }
      return res;
    });
  };

  return (
    <div className={pending ? "opacity-80" : ""}>
      <PopoverHeading>Tags</PopoverHeading>
      {(options.length > 6 || canCreate) && (
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const match = shown.find((t) => t.label.toLowerCase() === q) ?? (shown.length === 1 && !canCreate ? shown[0] : undefined);
              if (match) toggle(match);
              else if (canCreate && q && !exact) create();
            }
          }}
          placeholder={canCreate ? "Search or create a tag…" : "Search tags…"}
          aria-label="Search tags"
          maxLength={40}
          className="input mb-1.5 py-2 text-sm"
        />
      )}
      <ul className="max-h-64 overflow-y-auto">
        {shown.map((t) => {
          const on = selected.some((s) => s.id === t.id);
          return (
            <li key={t.id}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => toggle(t)}
                className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-sm font-semibold hover:bg-[var(--s-hover)]"
              >
                <Tick on={on} color={t.color} />
                <span className="badge truncate px-2 py-0.5 text-xs" style={tagStyle(t.color)}>
                  {t.label}
                </span>
                {!t.isActive && <span className="ml-auto text-[11px] font-normal text-[var(--s-muted)]">Turned off</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {!shown.length && !(canCreate && q) && (
        <p className="px-2 py-2 text-sm text-[var(--s-muted)]">
          {options.length ? "No tag matches." : canCreate ? "No tags yet. Type a name to create one." : "No tags yet. An admin can add them in Settings → Lead tags."}
        </p>
      )}
      {canCreate && q && !exact && (
        <button
          type="button"
          onClick={create}
          className="mt-1 flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm font-bold text-[var(--brand)] hover:bg-[var(--s-hover)]"
        >
          + Create tag “{query.trim()}”
        </button>
      )}
      {error && <p role="alert" className="px-2 pt-1 text-xs font-semibold text-[var(--s-late)]">{error}</p>}
    </div>
  );
}

/** Tag chips plus an "Edit tags" popover (client page). */
export function TagEditor({ clientId, tags, library, canCreate }: { clientId: string; tags: TagChip[]; library: TagOption[]; canCreate: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <TagChips tags={tags} />
      <Popover
        label={tags.length ? "Edit tags" : "Add tags"}
        trigger={
          <>
            <span aria-hidden>{tags.length ? "✎" : "+"}</span> {tags.length ? "Tags" : "Add tag"}
          </>
        }
        triggerClassName="inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--s-border-strong)] px-2.5 py-0.5 text-xs font-bold text-[var(--s-muted)] hover:border-[var(--brand)] hover:text-[var(--brand)]"
      >
        {() => <TagChecklist clientId={clientId} tags={tags} library={library} canCreate={canCreate} />}
      </Popover>
    </div>
  );
}

/**
 * One button that opens temperature, flags and tags together (Clients list rows and board
 * cards). The trigger shows what's set now.
 */
export function LeadQuickMenu({
  clientId,
  name,
  state,
  tags,
  library,
  canCreate,
  showTags = true,
}: {
  clientId: string;
  name: string;
  state: LeadFlagState;
  tags: TagChip[];
  library: TagOption[];
  canCreate: boolean;
  /** Show the tag chips in the trigger (the board card shows them itself). */
  showTags?: boolean;
}) {
  const t = temperatureInfo(state.temperature);
  const flags = LEAD_FLAGS.filter((f) => state[f.key]);
  const empty = !t && !flags.length && (!showTags || !tags.length);
  return (
    <Popover
      label={`Temperature, flags and tags for ${name}`}
      width={300}
      trigger={
        empty ? (
          <span className="text-xs font-bold text-[var(--s-muted)]">+ Set</span>
        ) : (
          <span className="flex flex-wrap items-center gap-1">
            <TemperatureChip value={state.temperature} compact={showTags && tags.length > 0} />
            <FlagMarks state={state} />
            {showTags && <TagChips tags={tags} max={2} />}
          </span>
        )
      }
      triggerClassName="inline-flex max-w-full items-center rounded-xl px-1.5 py-1 text-left hover:bg-[var(--s-hover)] focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
    >
      {() => (
        <div className="space-y-2.5">
          <div>
            <PopoverHeading>Temperature</PopoverHeading>
            <div className="px-1">
              <TemperatureControl clientId={clientId} value={state.temperature} size="sm" />
            </div>
          </div>
          <div>
            <PopoverHeading>Flags</PopoverHeading>
            <div className="px-1">
              <FlagToggles clientId={clientId} state={state} size="sm" />
            </div>
          </div>
          <div className="border-t border-[var(--s-border)] pt-1.5">
            <TagChecklist clientId={clientId} tags={tags} library={library} canCreate={canCreate} />
          </div>
        </div>
      )}
    </Popover>
  );
}
