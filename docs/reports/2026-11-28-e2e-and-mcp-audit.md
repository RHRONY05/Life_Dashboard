# E2E + MCP audit — 2026-11-28

Goal: can Rony's personal assistant do everything Rony does in the app, see everything, never delete
unless Rony allows it? And does every feature work end to end?

Production URL in use: **https://dashboard.rhrony05.me** (login 200, MCP endpoint answers 401 without a key).

## 1. Test results

| Suite | Result |
|---|---|
| Typecheck | ✅ |
| Unit (Vitest) | ✅ 108 / 108 |
| Integration (Vitest, real Supabase, e2e user) | ✅ 36 / 36 |
| E2E (Playwright, desktop + mobile + MCP) | 85 passed · 26 skipped (viewport-only) · 10 failed (see 1a) |
| Live MCP bug hunt (98 checks, official MCP client, e2e user) | 85 passed · 13 failed → **8 real bugs** (see 2) |
| Lint | ❌ 3 errors (`any` in `tests/e2e/capture-mobile-screens.spec.ts`) |
| `npm audit` (prod deps) | next 16.4.2: moderate (fix: 16.4.6) · nodemailer: high (fix needs major upgrade) |

### 1a. The 10 e2e failures
- **8 × visual baselines (not bugs):** mobile screenshots had no baseline yet; this run wrote them.
- **Canvas accessibility (real, serious):** each page-tree row is `div role="button"` with the fold
  chevron `<button>` inside it (axe `nested-interactive`). Screen readers and keyboard focus misbehave.
- **Spending test stale:** since the mobile overhaul, `BudgetBar` is rendered twice (desktop and mobile
  copies, one hidden by CSS), so `getByText('of ৳8,000 budget')` finds 2 elements. App works; test needs updating.

## 2. MCP bugs (priority)

| # | Bug | What the assistant experiences | Where |
|---|---|---|---|
| 1 | Service "invalid input" errors are not mapped | Gets `server_error` with no reason for: future-dated expense, future-dated IOU, monthly renewal without `renewsOn`, impossible date like `2026-13-45`. It can't self-correct. | `src/lib/agent/run-tool.ts` (no `InvalidInputError` branch); `renewals.createRenewal` has no "date required" check |
| 2 | `schedule_item` also requires `tasks:write` | A key with `trackers:write` (as documented) gets `missing_scope` | `src/lib/services/trackers.ts` `scheduleTrackerItem` |
| 3 | `update_note` works without `expectedUpdatedAt` | The assistant can overwrite a page Rony is editing, with no stale check (spec says required) | tool schema in `src/lib/agent/tools.ts` / `AgentUpdateNoteSchema` |
| 4 | Wrong-type input is rejected by the SDK before `runTool` | Reply is a protocol error (`-32602`), not `invalid_input: …`, and **the call is missing from the Activity log** | `tools.ts` passes Zod shapes to `server.tool` |
| 5 | Name lookups use `ILIKE` unescaped | `%` or `_` act as wildcards: `add_list_item {list:"%"}` put the item in the first list | `add_list_item`, `move_to_list`, `get_person_history`, `mark_payment_paid` |
| 6 | Two open payments with the same title | `mark_payment_paid` says `not_found` instead of "ambiguous, use the id" | `tools.ts` `mark_payment_paid` |
| 7 | `add_expense` reply is double-nested | Returns `{expense:{expense,summary},summary}` (and computes the summary twice) | `tools.ts` `add_expense` |
| 8 | `add_expense` description omits `giving` | The category works but the assistant isn't told it exists | `tools.ts` description |

What works well: 38 tools, scopes hide tools the key can't use, read-only keys can't write (and no row is
created), revoked key → 401 immediately, another user's data is invisible, the plain key never appears in
the audit log, every agent write is stamped "via <key name>", past-date and conflict errors are clear,
note section append/replace/stale-check behave as designed.

### Rate limit is too tight for a "do everything" assistant
30 calls per minute per key. A normal session (read board, lists, balances, spending, then add a handful
of things) hit it after ~30 calls in under a minute during testing. Suggest **120/min and 3000/day**,
and/or batch tools (`add_tasks`, `add_expenses`).

## 3. Can the assistant do everything Rony does?

Not yet. Today it covers the common writes, but these UI actions have **no tool**:

**Can't see (read gaps)**
- Individual expenses: list, past months, search (only this month's summary via `get_spending`)
- The IOU reminder text for a person
- Its own Activity log ("what did you change yesterday?")

**Can't change (non-delete write gaps)**
| Area | Missing |
|---|---|
| Today | move all unfinished to today, reorder tasks, rename/reorder a list |
| Trackers | rename / archive a tracker, edit an item's title, URL or note |
| Money (IOUs) | edit an entry (fix a mistake), settle a person, rename a person, import IOUs from pasted notes |
| Money (Spending) | edit an expense, set the monthly budget |
| Money (To pay) | edit a payment, undo "paid" |
| Quick links | add / edit a link |
| Canvas | pin / move a page (by design today) |

**Delete (none, by design)** — tasks, lists, clear done, trackers, tracker items, IOU entries, people,
expenses, payment todos, renewals, links, notes.

## 4. Proposal: delete permission Rony can grant any time

1. New scopes, **off by default**: `tasks:delete`, `trackers:delete`, `money:delete`,
   `renewals:delete`, `links:delete`, `notes:delete`.
2. Delete tools call the **existing** owner delete services (`deleteTask`, `deleteExpense`, …), so no
   logic is written twice. Remove the hard `actor.type === "agent"` block in `deleteRenewal` and use
   the scope instead.
3. **Edit scopes on an existing key** (`PATCH /api/keys/[id]`, a scope editor in Settings), so Rony can
   switch delete on or off without making a new key. Today a key can only be revoked.
4. Safety: every delete writes an audit row with *what* was deleted (title/amount), shown in red in the
   Activity log; notes keep the one-step undo snapshot; the server instructions change from "You cannot
   delete anything" to "Delete only when Rony asks".
5. Docs updated in the same change (`05-MCP-AND-KEYS.md`, `04-API.md`, `06-UI.md`, `docs/agents.md`).

## 5. Other findings
- **Domain:** the code fallbacks and docs still say `life.rhrony05.me` (doesn't resolve):
  `src/lib/reminders.ts`, `KeyDialog.tsx`, `SettingsClient.tsx`, `docs/agents.md`, `.agent/05-MCP-AND-KEYS.md`.
  Reminder emails build links from Vercel's `APP_URL`, which I couldn't read from here. It should be
  `https://dashboard.rhrony05.me`.
- Next.js 16.4.2 → 16.4.6 (patch). Nodemailer advisory is low real risk (only emails Rony), major upgrade.

## 6. Suggested order
1. MCP bugs 1–8 (small, one commit).
2. Fill the read gaps and the write gaps (§3), plus raise the rate limit.
3. Opt-in delete scopes plus key scope editing (§4).
4. Canvas a11y, Spending test, lint, Next.js patch, domain strings.
