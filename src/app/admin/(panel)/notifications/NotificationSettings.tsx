"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { removePushDevice, removePushSubscription, savePushSubscription, sendTestPush, setPushEvent } from "@/app/admin/push-actions";
import { useConfirm } from "@/components/ConfirmDialog";
import { currentSubscription, deviceName, isIos, isStandalone, pushSupport, subscribe, type InstallPrompt, type PushSupport } from "@/components/admin/push-client";
import type { ActionState } from "@/lib/types";

type EventRow = { key: string; label: string; hint: string; adminOnly?: boolean; on: boolean };
type Device = { id: string; device: string | null; endpointKey: string; createdAt: string; lastSentAt: string | null; lastError: string | null };

const fmt = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

async function sha256Hex(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function NotificationSettings({ publicKey, events, devices }: { publicKey: string | null; events: EventRow[]; devices: Device[] }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | null>(null);
  const [thisKey, setThisKey] = useState<string | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [installEvt, setInstallEvt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [state, setState] = useState<ActionState>(null);
  const [busy, start] = useTransition();

  // What this browser can do, and whether this device is already on (after hydration).
  useEffect(() => {
    const s = pushSupport();
    /* eslint-disable react-hooks/set-state-in-effect -- browser-only facts, read once after hydration */
    setSupport(s);
    setInstalled(isStandalone());
    if ("Notification" in window) setPermission(Notification.permission);
    /* eslint-enable react-hooks/set-state-in-effect */
    currentSubscription()
      .then(async (sub) => {
        setSubscribed(Boolean(sub));
        if (sub) setThisKey(await sha256Hex(sub.endpoint));
      })
      .catch(() => {});
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvt(e as InstallPrompt);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallEvt(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  // The server forgot this device (e.g. removed from another device): show it as off.
  const knownHere = Boolean(thisKey && devices.some((d) => d.endpointKey === thisKey));
  const on = subscribed && knownHere;

  function turnOn() {
    if (!publicKey) return;
    setState(null);
    start(async () => {
      try {
        const sub = await subscribe(publicKey);
        setPermission(Notification.permission);
        const res = await savePushSubscription(sub.toJSON(), deviceName());
        setState(res);
        if (res?.ok) {
          setSubscribed(true);
          setThisKey(await sha256Hex(sub.endpoint));
          router.refresh();
        }
      } catch (e) {
        setPermission("Notification" in window ? Notification.permission : null);
        const m = (e as Error).message;
        setState({
          ok: false,
          error:
            m === "denied"
              ? "Notifications are blocked for Brixora on this device. Allow them in the browser or phone settings (see below), then try again."
              : m === "dismissed"
                ? "You closed the permission pop-up. Tap Turn on again and choose Allow."
                : "Couldn't turn notifications on here. Check your connection and try again.",
        });
      }
    });
  }

  function turnOff() {
    setState(null);
    start(async () => {
      try {
        const sub = await currentSubscription();
        if (sub) {
          await removePushSubscription(sub.endpoint);
          await sub.unsubscribe().catch(() => {});
        }
        setSubscribed(false);
        setState({ ok: true, message: "Notifications are off for this device." });
        router.refresh();
      } catch {
        setState({ ok: false, error: "Couldn't turn notifications off. Try again." });
      }
    });
  }

  function test() {
    setState(null);
    start(async () => setState(await sendTestPush().catch(() => ({ ok: false as const, error: "Couldn't send the test. Check your connection." }))));
  }

  async function install() {
    if (!installEvt) return;
    await installEvt.prompt();
    const choice = await installEvt.userChoice.catch(() => null);
    if (choice?.outcome === "accepted") setInstalled(true);
    setInstallEvt(null);
  }

  async function removeDevice(d: Device) {
    const ok = await confirm({
      title: "Remove this device?",
      message: `${d.device ?? "This device"} will stop getting Brixora notifications. It can be turned on again from that device.`,
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const res = await removePushDevice(d.id);
      setState(res);
      if (d.endpointKey === thisKey) setSubscribed(false);
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      {/* This device */}
      <section className="rounded-3xl bg-white p-6 shadow-[var(--s-shadow)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[13px] font-bold text-[var(--s-muted)]">This device</p>
            <h2 className="mt-1 text-xl font-extrabold text-[var(--s-text)]">
              {support === null ? "Checking…" : on ? "Notifications are on" : "Notifications are off"}
            </h2>
            <p className="mt-1 max-w-xl text-sm text-[var(--s-text-2)]">
              {on
                ? "New leads, WhatsApp messages, reminders and visits meant for you will ring here with the phone's or computer's notification sound, even when Brixora is closed."
                : "Turn on to get your new leads, WhatsApp messages, reminders and visits as notifications on this phone or computer."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {support === "ok" && publicKey && !on && (
              <button type="button" onClick={turnOn} disabled={busy || permission === "denied"} className="btn-primary px-5 py-2.5 text-sm disabled:opacity-50">
                {busy ? "Turning on…" : "Turn on notifications"}
              </button>
            )}
            {on && (
              <>
                <button type="button" onClick={test} disabled={busy} className="btn-primary px-5 py-2.5 text-sm disabled:opacity-50">
                  Send a test
                </button>
                <button type="button" onClick={turnOff} disabled={busy} className="btn-secondary px-5 py-2.5 text-sm disabled:opacity-50">
                  Turn off here
                </button>
              </>
            )}
          </div>
        </div>

        {state && (
          <p role="status" className={`mt-4 text-sm font-bold ${state.ok ? "text-[var(--brand)]" : "text-[var(--s-late)]"}`}>
            {state.ok ? state.message : state.error}
          </p>
        )}

        {!publicKey && (
          <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
            Notifications aren&apos;t set up on the server yet (the VAPID keys are missing from the hosting settings).
          </p>
        )}
        {support === "ios-install" && (
          <div className="mt-4 rounded-2xl bg-[var(--s-brand-soft)] px-4 py-3 text-sm text-[var(--s-text-2)]">
            <p className="font-extrabold text-[var(--s-text)]">On iPhone and iPad, add Brixora to the Home Screen first</p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-5">
              <li>Open this page in <strong>Safari</strong>.</li>
              <li>
                Tap the <strong>Share</strong> button (the square with an arrow), then <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
              </li>
              <li>
                Open <strong>Brixora</strong> from the Home Screen, come back to this page and tap <strong>Turn on notifications</strong>.
              </li>
            </ol>
            <p className="mt-1 text-xs text-[var(--s-muted)]">Needs iOS 16.4 or newer (Settings → General → About).</p>
          </div>
        )}
        {support === "unsupported" && (
          <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
            This browser can&apos;t show notifications. Use Chrome, Edge, Firefox or Safari (on iPhone: the app added to the Home Screen).
          </p>
        )}
        {permission === "denied" && support === "ok" && (
          <div className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
            <p className="font-extrabold">Notifications are blocked for Brixora on this device</p>
            <p className="mt-1">
              {isIos()
                ? "iPhone: Settings → Notifications → Brixora → Allow Notifications."
                : "Click the icon left of the address (the lock or settings icon) → Notifications → Allow, then reload this page. On Android: long-press the Brixora icon → App info → Notifications → Allow."}
            </p>
          </div>
        )}
      </section>

      {/* Install */}
      <section className="rounded-3xl bg-white p-6 shadow-[var(--s-shadow)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[13px] font-bold text-[var(--s-muted)]">The Brixora Admin app</p>
            <h2 className="mt-1 text-xl font-extrabold text-[var(--s-text)]">{installed ? "You're using the app" : "Install it on this device"}</h2>
            <p className="mt-1 max-w-xl text-sm text-[var(--s-text-2)]">
              {installed
                ? "Brixora opens from its own icon, full screen, straight to the Dashboard."
                : "A Brixora icon on the home screen or taskbar that opens full screen on the Dashboard. No app store needed, and it updates by itself."}
            </p>
          </div>
          {!installed && installEvt && (
            <button type="button" onClick={install} className="btn-primary px-5 py-2.5 text-sm">
              Install app
            </button>
          )}
        </div>
        {!installed && !installEvt && support !== null && (
          <ul className="mt-3 space-y-1 text-sm text-[var(--s-text-2)]">
            {isIos() ? (
              <li>
                <strong>iPhone / iPad (Safari):</strong> Share → Add to Home Screen → Add.
              </li>
            ) : (
              <>
                <li>
                  <strong>Android (Chrome):</strong> menu (⋮) → <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                </li>
                <li>
                  <strong>Computer (Chrome / Edge):</strong> the install icon at the right end of the address bar, or menu → <strong>Install Brixora</strong>.
                </li>
                <li>
                  <strong>Mac (Safari):</strong> File → <strong>Add to Dock</strong>.
                </li>
              </>
            )}
          </ul>
        )}
      </section>

      {/* Events */}
      <section className="rounded-3xl bg-white p-6 shadow-[var(--s-shadow)]">
        <p className="text-[13px] font-bold text-[var(--s-muted)]">What to notify you about</p>
        <p className="mt-1 text-sm text-[var(--s-text-2)]">For all your devices. You only get the ones meant for you.</p>
        <ul className="mt-4 divide-y divide-[var(--s-border)]">
          {events.map((e) => (
            <EventSwitch key={e.key} e={e} onResult={setState} />
          ))}
        </ul>
      </section>

      {/* Devices */}
      <section className="rounded-3xl bg-white p-6 shadow-[var(--s-shadow)]">
        <p className="text-[13px] font-bold text-[var(--s-muted)]">Your devices</p>
        {devices.length ? (
          <ul className="mt-3 divide-y divide-[var(--s-border)]">
            {devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-bold text-[var(--s-text)]">
                    {d.device ?? "Device"}
                    {d.endpointKey === thisKey && <span className="ml-2 rounded-md bg-[var(--s-brand-soft)] px-1.5 py-px text-[11px] font-bold text-[var(--brand)]">This device</span>}
                  </p>
                  <p className="text-xs text-[var(--s-muted)]">
                    Turned on {fmt(d.createdAt)}
                    {d.lastSentAt ? ` · last notification ${fmt(d.lastSentAt)}` : ""}
                    {d.lastError ? " · last one didn't arrive, will retry" : ""}
                  </p>
                </div>
                <button type="button" onClick={() => removeDevice(d)} disabled={busy} className="rounded-full px-3 py-1.5 text-xs font-bold text-[var(--s-late)] hover:bg-[color-mix(in_srgb,var(--s-late)_8%,transparent)] disabled:opacity-50">
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-[var(--s-text-2)]">No devices yet. Turn notifications on from each phone and computer you use.</p>
        )}
      </section>
      {dialog}
    </div>
  );
}

function EventSwitch({ e, onResult }: { e: EventRow; onResult: (s: ActionState) => void }) {
  const [on, setOn] = useState(e.on);
  const [pending, start] = useTransition();
  const toggle = () => {
    const next = !on;
    setOn(next);
    start(async () => {
      const res = await setPushEvent(e.key, next).catch(() => ({ ok: false as const, error: "Couldn't save. Try again." }));
      if (!res?.ok) setOn(!next);
      onResult(res);
    });
  };
  return (
    <li className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="font-bold text-[var(--s-text)]">
          {e.label}
          {e.adminOnly && <span className="ml-2 text-[11px] font-bold text-[var(--s-muted)]">Admins</span>}
        </p>
        <p className="text-xs text-[var(--s-muted)]">{e.hint}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={e.label}
        onClick={toggle}
        disabled={pending}
        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60 ${on ? "bg-[var(--brand)]" : "bg-zinc-300"}`}
      >
        <span className={`absolute top-1 left-1 size-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : ""}`} />
      </button>
    </li>
  );
}
