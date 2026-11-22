"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useLeads } from "./LeadsShell";
import { IconX } from "./icons";

// Luca's centred modal (.crm-modal) with its own toolbar button: "Add lead" and
// "Import CSV" on the Leads page. Esc and the backdrop close it; the body is server-
// rendered (Brixora's ClientForm / ImportWizard) and passed in as children.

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
          <div className={`crm-modal${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
            <div className="crm-modal-hd">
              <div>
                <h3>{title}</h3>
                {subtitle && <p>{subtitle}</p>}
              </div>
              <button type="button" className="dw-close" onClick={close} aria-label="Close">
                <IconX />
              </button>
            </div>
            <div className="crm-modal-bd">{children}</div>
          </div>
        </div>
      )}
    </>
  );
}
