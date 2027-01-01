<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Brixora UI rule: no browser-default dropdowns or pop-ups (applies to every chat and agent)

Every dropdown, picker, menu and pop-up on the site (public pages and admin) must use our own
styled components. Never ship the browser's/system's default look.

| Instead of (system default)                                   | Use                                                            |
| ------------------------------------------------------------- | -------------------------------------------------------------- |
| `<select>`                                                    | `Dropdown` — `src/components/Dropdown.tsx` (`submitOnChange` for filter/sort bars) |
| `<input type="date">`, `type="datetime-local"`, `type="time"` | `DatePicker` — `src/components/DatePicker.tsx` (`withTime` for date + time) |
| `window.confirm()` / `alert()` / `prompt()`                   | `useConfirm()` — `src/components/ConfirmDialog.tsx`, or an inline message |
| Browser validation bubbles ("Please fill out this field")     | Inline error text under the field (see `PostWizard` / `Dropdown`'s `onInvalid`) |
| Menus / panels                                                | Styled popovers like `ProfileMenu` or `ListingRemoveMenu`      |
| `title="…"` hover tooltips with details                       | `HoverCard` — `src/components/HoverCard.tsx` (see the Calendar) |

- Both components submit the same values as the native controls (hidden input), so server
  code doesn't change when swapping.
- If a new kind of control is needed (colour picker, file chooser button, tooltip…), build a
  styled one in `src/components/` and add it to this table; don't fall back to the default.
- Before finishing UI work, check: `grep -rn '<select\|type="date"\|type="datetime-local"\|type="time"\|window.confirm\|alert(' src`
  should only match the components themselves.

## Brixora security rule: server actions check their own access

`requireAdmin()` is for **pages only**. Its pass comes from the page URL an agent has ticked, and
any server action can be posted to any page URL. In `"use server"` files use:

- `requireFullAdmin()`: real admins only (settings, staff, bin, imports, lead owners, automations).
- `requireAdminFor("<permission key>")`: admins, plus agents whose own ticks include that page
  (e.g. `"deals"`, `"listings"`, `"whatsapp"`, keys in `src/lib/permissions.ts`).

Check: `grep -rn "requireAdmin()" src/app --include='*actions.ts'` should find nothing.
