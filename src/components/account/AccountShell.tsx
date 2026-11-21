/** A page's title row inside the owner's area (the tabs and sign-out are in the (owner) layout). */
export function AccountShell({ title = "My account", actions, children }: { title?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </>
  );
}
