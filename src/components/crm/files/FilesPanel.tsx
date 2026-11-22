import type { Staff } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { leadFileUrl } from "@/lib/lead-files";
import type { Client } from "@/lib/types";
import { DeleteFileButton, LeadFileUpload } from "./FileControls";

// Files on a lead: PDF / photos / Office documents up to 7 MB, stored in the private
// "lead-files" bucket under <client_id>/<uuid>.<ext>, listed with uploader and date, served
// only to staff who can see the lead, deleted by the uploader or an admin.

type FileRow = { id: string; storage_path: string; original_name: string; mime: string; size_bytes: number; uploaded_by: string | null; created_at: string; uploader: string | null };

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function kindLabel(mime: string) {
  if (mime === "application/pdf") return "PDF";
  if (mime.startsWith("image/")) return "IMG";
  if (mime.includes("word")) return "DOC";
  if (mime.includes("sheet") || mime.includes("excel") || mime === "text/csv") return "XLS";
  if (mime.includes("presentation") || mime.includes("powerpoint")) return "PPT";
  return "TXT";
}

const TONE: Record<string, string> = {
  PDF: "bg-red-50 text-red-700",
  IMG: "bg-sky-50 text-sky-700",
  DOC: "bg-blue-50 text-blue-700",
  XLS: "bg-emerald-50 text-emerald-700",
  PPT: "bg-orange-50 text-orange-700",
  TXT: "bg-zinc-100 text-zinc-700",
};

export async function FilesPanel({ client, staff }: { client: Client; staff: Staff }) {
  const files = await db.all<FileRow>(
    `SELECT f.id, f.storage_path, f.original_name, f.mime, f.size_bytes, f.uploaded_by, f.created_at, COALESCE(u.name, u.email) AS uploader
       FROM client_files f LEFT JOIN users u ON u.id = f.uploaded_by
      WHERE f.client_id = ? ORDER BY f.created_at DESC LIMIT 200`,
    [client.id],
  );

  return (
    <section className="card space-y-4 p-6" id="files">
      <h2 className="flex items-center gap-2 text-[20px] font-extrabold tracking-tight">
        Files
        {files.length > 0 && <span className="rounded-lg bg-[var(--s-seg)] px-2 py-0.5 text-xs font-bold tabular-nums">{files.length}</span>}
      </h2>
      {files.length > 0 ? (
        <ul className="divide-y divide-[var(--s-border)] text-sm">
          {files.map((f) => {
            const kind = kindLabel(f.mime);
            return (
              <li key={f.id} className="flex items-center gap-3 py-2.5">
                <span className={`grid h-9 w-10 shrink-0 place-items-center rounded-lg text-[10px] font-extrabold ${TONE[kind]}`}>{kind}</span>
                <div className="min-w-0 flex-1">
                  <a
                    href={leadFileUrl(f.storage_path)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block truncate font-bold text-[var(--s-text)] hover:text-[var(--brand)] hover:underline"
                    title={f.original_name}
                  >
                    {f.original_name}
                  </a>
                  <p className="truncate text-xs text-[var(--s-muted)]">
                    {size(f.size_bytes)} · {f.uploader ?? "Former team member"} · {formatDateTime(f.created_at)}
                  </p>
                </div>
                <a
                  href={leadFileUrl(f.storage_path, { download: true })}
                  aria-label={`Download ${f.original_name}`}
                  title="Download"
                  className="grid size-8 shrink-0 place-items-center rounded-lg text-[var(--s-muted)] hover:bg-[var(--s-hover)] hover:text-[var(--brand)]"
                >
                  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19.5h14" />
                  </svg>
                </a>
                {(staff.role === "admin" || f.uploaded_by === staff.userId) && <DeleteFileButton id={f.id} name={f.original_name} />}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-[var(--s-muted)]">No files yet. Add agreements, ID copies, floor plans or receipts.</p>
      )}
      <LeadFileUpload clientId={client.id} />
    </section>
  );
}
