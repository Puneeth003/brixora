"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useLeads } from "./LeadsShell";
import { IconX } from "./icons";
import { useFocusTrap } from "./useFocusTrap";

// Luca's centred modal (.crm-modal) with its own toolbar button: "Add lead" and
// "Import CSV" on the Leads page. Esc and the backdrop close it; the body is server-
// rendered (Brixora's ClientForm / ImportWizard) and passed in as children.
// Focus moves into the popup, Tab stays inside it, and closing returns focus to the button.
// A link inside (e.g. "See all unassigned") closes it on the way out.

export function LeadModal({
  title,
  subtitle,
  trigger,
  triggerClassName,
  wide = false,
  refreshOnClose = false,
  children,
}: {
  title: string;
  subtitle?: string;
  trigger: React.ReactNode;
  triggerClassName: string;
  wide?: boolean;
  /** Reload the list when the modal closes (after an import). */
  refreshOnClose?: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // A lead opening in the drawer (a new lead was just saved) closes the popup.
  const openId = useLeads()?.openId ?? null;
  const [seenLead, setSeenLead] = useState(openId);
  if (seenLead !== openId) {
    setSeenLead(openId);
    if (open && openId) setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setOpen(false);
      if (refreshOnClose) router.refresh();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (document.querySelectorAll("[role='dialog']").length > 1) return;
      // A dropdown inside handles its own Escape.
      if ((document.activeElement as HTMLElement | null)?.closest("[aria-expanded='true']")) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, refreshOnClose, router]);

  const close = () => {
    setOpen(false);
    if (refreshOnClose) router.refresh();
  };

  return (
    <>
      <button type="button" className={triggerClassName} onClick={() => setOpen(true)} aria-haspopup="dialog">
        {trigger}
      </button>
      {open && (
        <div
          className="crm-modal-ov"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <ModalPanel title={title} subtitle={subtitle} wide={wide} onClose={close}>
            {children}
          </ModalPanel>
        </div>
      )}
    </>
  );
}

/** The popup itself (mounted only while open, so the focus trap runs on open / close). */
function ModalPanel({ title, subtitle, wide, onClose, children }: { title: string; subtitle?: string; wide: boolean; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={`crm-modal${wide ? " wide" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        // Following a link out of the popup (same tab) closes it. Next's <Link> handles the
        // navigation itself, so this only closes.
        const a = (e.target as HTMLElement).closest("a[href]");
        if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey && a.getAttribute("target") !== "_blank" && !a.hasAttribute("download")) onClose();
      }}
    >
      <div className="crm-modal-hd">
        <div>
          <h3>{title}</h3>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button type="button" className="dw-close" onClick={onClose} aria-label="Close">
          <IconX />
        </button>
      </div>
      <div className="crm-modal-bd">{children}</div>
    </div>
  );
}
