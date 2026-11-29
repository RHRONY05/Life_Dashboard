# 05 — MCP server, API keys, scopes, audit

This is the part Rony most wants to learn from. Keep it small, explicit and well commented. The V10
walkthrough explains it line by line.

## 1. The idea in three lines
- An **MCP server** is a list of named tools with JSON input schemas. An agent sends a JSON-RPC message (`tools/list`, then `tools/call {name, arguments}`) over HTTP; the server runs the tool and returns the result.
- Our tools are thin wrappers: **tool → service function → Postgres**, the same functions the UI routes use (02 "Two front doors").
- Each agent proves who it is with its **own API key**, so Rony can see its actions (audit log), limit them (scopes) and cut it off (revoke) without affecting the others.

## 2. Endpoint
- `POST /api/mcp` (also export `GET`/`DELETE` from the same handler; with SSE disabled they answer 405, as the SDK decides).
- **Stateless Streamable HTTP**: no session ids, no sticky sessions, no Redis. Each request is complete on its own, which suits Vercel functions. Responses are plain JSON (no SSE stream).
- Build with `mcp-handler` (`createMcpHandler(server => …, serverOptions, { basePath: "/api", disableSse: true, maxDuration: 30 })`). If its current README makes per-request auth awkward, use the SDK's web-standard Streamable HTTP server transport directly with `sessionIdGenerator: undefined` and `enableJsonResponse: true`. Record the choice in PROGRESS.md.
- Server info: name `life-dashboard`, version from `package.json`. Instructions string (sent to clients on initialize):
  > "Rony's personal dashboard. Dates are calendar days in Asia/Dhaka (YYYY-MM-DD; 'today' and 'tomorrow' are accepted). Money is whole Bangladeshi taka. Use the ids returned by list/get tools. Delete only when Rony clearly asks and only with a delete scope; deletes are permanent."

### Request flow (`src/app/api/mcp/route.ts`)
```
POST /api/mcp
  1. requireAgent(req)                       src/lib/agent/auth.ts
       - read "Authorization: Bearer <key>"; missing or not matching /^ld_[A-Za-z0-9_-]{43}$/ → 401
       - hash = sha256(key) → select from api_keys where key_hash = hash      (service-role client)
       - not found → 401 (no audit: we don't know whose key it is)
       - revoked → 401 + audit row {tool:"auth", result:"denied", summary:"revoked key used"}
       - update last_used_at = now()
       - ctx = { db: admin client, userId: row.user_id, actor: { type:"agent", keyId, name, scopes } }
  2. build the MCP server for THIS request: register only the tools whose scope is in ctx.actor.scopes
     (plus whoami). An agent never even sees tools it can't use.
  3. each tool runs through runTool()        src/lib/agent/run-tool.ts
       - rate limit (§6) → may return a rate_limited tool error
       - reject any string (value or key, any depth) with U+0000 or a lone surrogate →
         `invalid_input: text contains invalid characters` (Postgres can't store them; V16d)
       - Zod-parse input (schemas shared with routes)
       - assertScope(ctx, tool.scope)  (again: defence in depth)
       - call the service; map results/errors (§5)
       - insert one agent_audit row (ok | denied | error | rate_limited) with duration_ms
  4. return the JSON-RPC response
```
401 responses: status 401, body `{"error":"unauthorized"}`, header `WWW-Authenticate: Bearer realm="life-dashboard"`.

## 3. API keys
| Property | Rule |
|---|---|
| Format | `ld_` + 32 random bytes as base64url (43 chars) → 46 chars total, e.g. `ld_Q2x9…`. The `ld_` prefix makes leaked keys easy to recognise (and to scan for in git). |
| Randomness | `crypto.randomBytes(32)` (Node). Never `Math.random`. |
| Stored | `key_hash` = SHA-256 hex of the full key, plus `prefix` = first 11 chars (`ld_` + 8) for display. **The plain key is never stored or logged.** |
| Why plain SHA-256 is enough | The key is 256 random bits, so there is nothing to brute-force or look up in a table. Salts and slow hashes (bcrypt/argon2) are for low-entropy human passwords. A fast hash also lets us find the key by `key_hash = …` with one indexed lookup. |
| Shown | Once, in the creation dialog, with copy buttons and ready-made client configs (§7). Closing the dialog means it's gone; the fix is to revoke the key and make a new one. |
| Revoke | Sets `revoked_at`; the very next request with that key gets 401. |
| Change scopes | `PATCH /api/keys/[id] { scopes }` (owner only, active keys only; a revoked key → 409 `revoked`). The very next request with that key gets the new tool list. The key itself doesn't change. |
| Limits | 10 active keys; names unique among active keys. |

### Scopes
| Scope | Gives the tools | Default when creating a key |
|---|---|---|
| `tasks:read` | `get_board`, `list_tasks`, `get_lists` | ✅ checked |
| `tasks:write` | `add_task`, `add_tasks`, `update_task`, `complete_task`, `reopen_task`, `move_task`, `move_unfinished`, `reorder_task`, `create_list`, `rename_list`, `reorder_list`, `add_list_item`, `move_to_list` | ☐ |
| `trackers:read` | `list_trackers`, `get_tracker` | ✅ |
| `trackers:write` | `create_tracker`, `update_tracker`, `add_tracker_items`, `update_tracker_item`, `set_item_status`, `schedule_item` | ☐ |
| `money:read` | `get_balances`, `get_person_history`, `get_spending`, `list_payment_todos`, `list_expenses`, `get_iou_reminder` | ✅ |
| `money:write` | `add_money_entry`, `update_money_entry`, `settle_person`, `rename_person`, `import_ious`, `add_expense`, `add_expenses`, `update_expense`, `set_budget`, `add_payment_todo`, `update_payment_todo`, `mark_payment_paid`, `undo_payment_paid` | ☐ |
| `renewals:read` | `list_renewals` | ✅ |
| `renewals:write` | `add_renewal`, `update_renewal`, `mark_renewed`, `mark_ended` | ☐ |
| `links:read` | `list_links` | ✅ |
| `links:write` | `add_link`, `update_link` | ☐ |
| `activity:read` | `get_activity` (the Activity log: what keys did, never their arguments) | ✅ |
| `notes:read` | `list_notes`, `get_note` | ✅ |
| `notes:write` | `create_note`, `append_to_note`, `replace_note_section`, `update_note` | ☐ |
| (none) | `whoami` | always |

**Delete scopes** (V14, Rony's decision 2026-11-28). Never on by default and **in no preset** (§7, not even Muse's). Rony switches them on or off for one key at any time (Settings → API keys, `PATCH /api/keys/[id]`, 04); the change applies to that agent's very next request, because the MCP route rebuilds the tool list from the key row on every request.
| Scope | Gives the tools | Default |
|---|---|---|
| `tasks:delete` | `delete_task`, `delete_list`, `clear_done_in_list` | ☐ never |
| `trackers:delete` | `delete_tracker`, `delete_tracker_item` | ☐ never |
| `money:delete` | `delete_money_entry`, `delete_person`, `delete_expense`, `delete_payment_todo` | ☐ never |
| `renewals:delete` | `delete_renewal` | ☐ never |
| `links:delete` | `delete_link` | ☐ never |
| `notes:delete` | `delete_note` | ☐ never |

Write scopes are opt-in; delete scopes are opt-in per key and never preset. A delete scope gives **only** the delete tools of its family: it implies neither read nor write, and read/write never imply delete. Each owner delete service asserts its `X:delete` scope (`deleteTask`, `deleteList`, `clearDone`, `deleteTracker`, `deleteTrackerItem`, `deleteEntry`, `deletePerson`, `deleteExpenseRow`/`deleteExpense`, `deletePaymentTodo`, `deleteRenewal`, `deleteLink`, `deleteNote`/`deleteNoteForAgent`); the owner passes as always. **Deletes inside a write flow are not public deletes** and keep needing only the write scope: `undo_payment_paid` is the app's Undo (it removes only the spending row that `mark_payment_paid` logged and an untouched next monthly copy, inline, exactly like the Undo button), so it needs `money:write`, not `money:delete`. No other service calls a delete service internally.
`assertScope(ctx, scope)` throws `ScopeError` for an agent without the scope, and does nothing for the owner.
**Write includes read:** a required `X:read` is also satisfied by `X:write` of the same family (`scopeSatisfies` in `src/lib/ctx.ts`), because write services read what they change (settle reads the balance, `add_expense` returns the spending summary). So a `money:write`-only key can call every money write tool. `tools/list` is unchanged: a read tool is still listed only for keys that hold its read scope, and `runTool`'s own check stays exact. Nothing else is implied (read never gives write, one family never gives another, nothing gives or is given by delete). The delete tools therefore read nothing through read-scoped services: `delete_expense` calls `deleteExpenseRow` (no spending summary, which would need `money:read`), and every delete tool returns only `{ deleted: … }`. The key dialog never creates a write-only key (06).

## 4. Tools
Descriptions are the contract the agent reads, so use these texts word for word. Inputs are Zod
schemas from `src/lib/schemas.ts` (converted to JSON Schema by the SDK). `DayRef` = `"today" | "tomorrow" | "YYYY-MM-DD"`.
Agents may write to today or any later date; past dates → error `past_date`.

| Tool | Scope | Description (exact) | Input | Output (`structuredContent`) |
|---|---|---|---|---|
| `whoami` | — | "Shows which key you are using, its scopes, and today's date in Asia/Dhaka." | `{}` | `{ keyName, scopes, today }` |
| `get_board` | tasks:read | "Gets Rony's board: yesterday, today and tomorrow, plus older unfinished tasks. Done tasks are included with done=true." | `{}` | `GET /api/board` output |
| `list_tasks` | tasks:read | "Lists the tasks on one day." | `{ day: DayRef \| YYYY-MM-DD in the past }` | `{ day, tasks: Task[] }` |
| `add_task` | tasks:write | "Adds a task to a day (default today). Keep titles short and concrete." | `{ title, note?, day?: DayRef }` | `Task` |
| `update_task` | tasks:write | "Changes a task's title or note." | `{ taskId, title?, note? }` | `Task` |
| `complete_task` | tasks:write | "Marks a task done. If it is linked to a tracker item, that item is marked done too." | `{ taskId }` | `Task` |
| `reopen_task` | tasks:write | "Marks a done task as not done." | `{ taskId }` | `Task` |
| `move_task` | tasks:write | "Moves an unfinished task (from a day or a list) to a day: today or later. Done tasks cannot be moved." | `{ taskId, day: DayRef }` | `Task` |
| `get_lists` | tasks:read | "Gets Rony's own lists (undated sections like 'To do later' or 'This week's targets') with their open and done items." | `{}` | `{ lists: TaskList[] }` |
| `create_list` | tasks:write | "Creates a new list (max 8). Only do this when Rony asks for a new list." | `{ name }` | `TaskList` |
| `add_list_item` | tasks:write | "Adds an item to one of Rony's lists, found by name (case-insensitive) or id." | `{ list: string, title, note? }` | `Task` |
| `move_to_list` | tasks:write | "Moves an unfinished task from a day (or another list) into a list. Use move_task to put a list item on a day." | `{ taskId, list: string }` | `Task` |
| `list_trackers` | trackers:read | "Lists trackers (named checklists such as 'NeetCode 150') with progress." | `{ includeArchived?: boolean }` | `{ trackers: TrackerSummary[] }` |
| `get_tracker` | trackers:read | "Gets one tracker with all its items, grouped." | `{ trackerId }` | `GET /api/trackers/[id]` output |
| `create_tracker` | trackers:write | "Creates a tracker, optionally with its items. Use groupName to group items (e.g. 'Arrays & Hashing')." | `{ name, description?, items?: {title, groupName?, url?, note?}[] (≤300) }` | `TrackerSummary` |
| `add_tracker_items` | trackers:write | "Appends items to a tracker." | `{ trackerId, items: … (1–300) }` | `{ added }` |
| `set_item_status` | trackers:write | "Sets a tracker item to todo, done or skipped. A linked board task follows." | `{ itemId, status }` | `TrackerItem` |
| `schedule_item` | trackers:write | "Puts a tracker item on the board for a day (creates or moves its linked task)." | `{ itemId, day: DayRef }` | `{ task: Task }` (needs only `trackers:write`, not `tasks:write`) |
| `get_balances` | money:read | "Gets who owes whom. Positive balance = the person owes Rony; negative = Rony owes them. Amounts in taka." | `{}` | `GET /api/money` output |
| `get_person_history` | money:read | "Gets every money entry with one person, newest first, with the balance after each entry." | `{ personName }` | `{ person, entries: Entry[] }` |
| `add_money_entry` | money:write | "Records money between Rony and a person. kind: lent (Rony gave money), borrowed (Rony received money), received (person paid Rony back), paid (Rony paid the person back). Amount in whole taka. Creates the person if new." | `{ personName, kind, amount, note?, occurredOn? }` | `{ entry, person }` |
| `get_spending` | money:read | "Gets how much Rony spent today, this week (Saturday to Friday) and this month, the monthly budget left, and this month's totals per category. Amounts in taka." | `{}` | `SpendingSummary` (04) |
| `add_expense` | money:write | "Logs money Rony spent (not lending or paying people back; use add_money_entry for that). category: food, transport, study, bills, health, shopping, fun, giving or other. Amount in whole taka." | `{ amount, category, note?, spentOn? }` | `{ expense, summary }` (one level; `summary` is the same as `get_spending`) |
| `list_expenses` | money:read | "Lists Rony's expenses newest first, like the Spending page. month is YYYY-MM (default this month; no future months). query searches notes and categories (without month it searches all time). category filters. limit 1-200 (default 100). Returns total and count of all matches and truncated if more than limit. Amounts in taka." | `{ month?: "YYYY-MM", query?: 1–100, category?, limit?: 1–200 }` | `{ month, expenses: Expense[], total, count, truncated }` (`month` is null for a query-only search; a future month → `invalid_input`) |
| `get_iou_reminder` | money:read | "Gets the ready-to-send reminder message for a person (by name or id). Returns the reminder text when they owe Rony; empty text if Rony owes them; a settled balance gives conflict: already_settled." | `{ personName }` | `{ person: { id, name, balance }, text }` (07 §3c) |
| `list_payment_todos` | money:read | "Lists the payments Rony has promised to make (donations, giveaways, money for home) that are still open, with the total, and the ones paid in the last 90 days." | `{}` | `GET /api/payment-todos` output |
| `add_payment_todo` | money:write | "Adds a payment Rony has promised to make but not paid yet (not a debt to a person; use add_money_entry for that). category defaults to giving. Amount in whole taka." | `{ title, amount, category?, dueOn?: DayRef, repeat?: "none"\|"monthly", note? }` | `PaymentTodo` |
| `mark_payment_paid` | money:write | "Marks a promised payment as paid after Rony says he paid it, found by id or title (case-insensitive). This logs it as spending." | `{ todo: string }` (two or more open payments with that title → `conflict: ambiguous (ids: …)`, call again with one id) | `{ todo, expense, next }` |
| `list_renewals` | renewals:read | "Lists subscriptions, hosting, domains and credits with their next renewal or end date." | `{ status?: "active"\|"ended", withinDays?: int 0–365 }` | `GET /api/renewals` output (filtered to `daysLeft ≤ withinDays` when given) |
| `add_renewal` | renewals:write | "Adds a subscription, hosting plan, domain or credit. renewsOn is the next charge or end date (required unless cycle is free)." | `POST /api/renewals` body | `Renewal` |
| `update_renewal` | renewals:write | "Changes fields of a renewal, e.g. its date or price." | `{ renewalId, …fields }` | `Renewal` |
| `mark_renewed` | renewals:write | "Moves a monthly or yearly renewal's date forward by one cycle after it was paid." | `{ renewalId }` | `Renewal` |
| `mark_ended` | renewals:write | "Marks a renewal as ended (cancelled or expired)." | `{ renewalId }` | `Renewal` |
| `get_activity` | activity:read | "Gets the Activity log: what API keys (agents) did in Rony's app, newest first. Filter by keyName (case-insensitive, exact) or since (ISO datetime). You only see rows for tools your own key's scopes cover (e.g. money rows need a money scope). Never includes arguments." | `{ limit?: 1–100 (default 30), keyName?, since?: ISO datetime }` | `{ entries: [{ at, keyName, tool, result, summary, error?, durationMs }] }` |
| `list_links` | links:read | "Lists Rony's quick links (his other apps and profiles)." | `{}` | `{ links: Link[] }` |
| `move_unfinished` | tasks:write | "Moves every unfinished task from yesterday and older days to today, like the 'Move unfinished to today' button. Returns how many moved." | `{}` | `{ moved }` (`POST /api/tasks/move-unfinished`) |
| `reorder_task` | tasks:write | "Moves a task one place up or down within its day or list (open and done tasks are ordered separately; at the top or bottom nothing changes). Task ids come from get_board, list_tasks or get_lists." | `{ taskId, direction: "up"\|"down" }` | `Task` (`PATCH /api/tasks/[id]` `{ reorder }`) |
| `rename_list` | tasks:write | "Renames one of Rony's lists, found by name (case-insensitive) or id. List names are unique." | `{ list: string, name (1–40) }` | `TaskList` (duplicate → `conflict: LIST_NAME_EXISTS`) |
| `reorder_list` | tasks:write | "Moves one of Rony's lists one place up or down, found by name (case-insensitive) or id." | `{ list: string, direction: "up"\|"down" }` | `TaskList` (`PATCH /api/lists/[id]` `{ reorder }`) |
| `add_tasks` | tasks:write | "Adds up to 20 tasks in one call, each to a day (default today), same fields as add_task. Every item is checked first; the valid ones are created in order and each bad one is listed in failed with its index and error, so resend only those." | `{ tasks: { title, note?, day? }[] (1–20) }` | `{ created: { index, task: Task }[], failed: { index, error }[] }` |
| `update_tracker` | trackers:write | "Renames a tracker, changes its description, or archives it (archived: true) or brings it back (archived: false). Tracker ids come from list_trackers (includeArchived: true shows archived ones)." | `{ trackerId, name?, description?, archived? }` (at least one) | `TrackerSummary` (`PATCH /api/trackers/[id]`) |
| `update_tracker_item` | trackers:write | "Changes a tracker item's title, url, note or groupName (null clears url, note or group). Use set_item_status to change its status. Item ids come from get_tracker." | `{ itemId, title?, url?, note?, groupName? }` (at least one; `status` is not accepted) | `TrackerItem` (`PATCH /api/tracker-items/[id]`) |
| `update_money_entry` | money:write | "Fixes one money entry: kind (lent, borrowed, received, paid), amount in whole taka, note, or occurredOn (YYYY-MM-DD, not in the future). Entry ids come from get_person_history. Returns the entry and the person with the new balance." | `{ entryId, kind?, amount?, note?, occurredOn? }` (at least one) | `{ entry, person }` (`PATCH /api/money/entries/[id]`) |
| `settle_person` | money:write | "Settles up with a person (by name or id), like the Settle button: adds one entry that brings their balance to 0. Only do this after Rony says they are square. A balance that is already 0 gives conflict: already_settled." | `{ personName }` | `{ entry, person }` (`POST /api/money/people/[id]/settle`) |
| `rename_person` | money:write | "Renames a person in the money ledger, found by name (case-insensitive) or id. Names are unique (case-insensitive); their entries stay." | `{ personName, newName (1–60) }` | `Person` (`PATCH /api/money/people/[id]`; duplicate → `conflict:`) |
| `import_ious` | money:write | "Imports debts from pasted notes text, one person per line (e.g. 'Rafi dibe 500 + 200', 'Majharul pabe 454 tk'), with the same parser and rules as the app's Import dialog. Call with dryRun: true first: it returns the parsed lines (lineNo, name, direction, terms, balance, error, existing) and writes nothing. The real import skips lines with an error and people who already exist (existing is not null); a line without dibe/pabe counts as the person owing Rony unless directions maps its lineNo to i_owe. Amounts in whole taka. Returns { people, entries } created." | `{ text (1–20 000), dryRun?: boolean, directions?: Record<lineNo, "owes_me"\|"i_owe"> }` | dryRun → `{ lines: ImportLine[] }` (= `POST /api/money/import` with `commit: false`); else `{ people, entries }` (= `commit: true` without `include`, i.e. the dialog's default selection: no error lines, no existing people) |
| `add_expenses` | money:write | "Logs up to 20 expenses in one call, same fields as add_expense (category: food, transport, study, bills, health, shopping, fun, giving or other; whole taka; spentOn not in the future). Every item is checked first; the valid ones are created in order and each bad one is listed in failed with its index and error, so resend only those. summary is the spending summary after the last one created." | `{ expenses: { amount, category, note?, spentOn? }[] (1–20) }` | `{ created: { index, expense: Expense }[], failed: { index, error }[], summary: SpendingSummary \| null }` |
| `update_expense` | money:write | "Changes an expense's amount (whole taka), category, note or spentOn (YYYY-MM-DD, not in the future). Expense ids come from list_expenses. Returns { expense, summary }." | `{ expenseId, amount?, category?, note?, spentOn? }` (at least one) | `{ expense, summary }` (`PATCH /api/spending/[id]`) |
| `set_budget` | money:write | "Sets Rony's monthly spending budget in whole taka, or null to remove it. Only do this when Rony asks. Returns the same summary as get_spending." | `{ amount: int 1–10 000 000 \| null }` | `SpendingSummary` (`PUT /api/settings/budget`) |
| `update_payment_todo` | money:write | "Changes a promised payment: title, amount (whole taka), category, dueOn (YYYY-MM-DD or null), repeat (none or monthly) or note. A paid one only takes a new note. Ids come from list_payment_todos." | `{ todoId, title?, amount?, category?, dueOn?, repeat?, note? }` (at least one) | `PaymentTodo` (`PATCH /api/payment-todos/[id]`) |
| `undo_payment_paid` | money:write | "Undoes mark_payment_paid, like the Undo button: the payment is open again, the spending it logged is removed, and so is its next monthly copy if still untouched. Use the id of a paid item from list_payment_todos. Returns { todo, summary }." | `{ todoId }` (an open one → `invalid_input: Payment todo is not paid`) | `{ todo, summary }` (`POST /api/payment-todos/[id]/unpaid`) |
| `add_link` | links:write | "Adds a quick link (max 12; the 13th gives conflict: limit_reached). title 1-40 chars; url must start with http:// or https://; icon: link, book-open, graduation-cap, briefcase, user, github, linkedin, globe, code or mail (default link). Only do this when Rony asks." | `POST /api/links` body `{ title, url, icon? }` | `Link` |
| `update_link` | links:write | "Changes a quick link's title, url or icon (same rules as add_link). Link ids come from list_links." | `{ linkId, title?, url?, icon? }` (at least one) | `Link` (`PATCH /api/links/[id]`) |
| `list_notes` | notes:read | "Lists all of Rony's Canvas pages as a tree: each page's id, title, path (e.g. 'DevTools / Backend tips'), depth and section headings, so you can pick the right page and section before editing. His Scratch page is private to his browser and is never listed." | `{ query?: string (1–100) }` | `{ pages: { id, title, path, parentId, depth, pinned, headings: string[] /* H1–H3, max 30 */, createdBy, updatedAt }[] }` (tree order) |
| `get_note` | notes:read | "Gets one page as Markdown, found by id, path ('DevTools / Backend tips') or title (case-insensitive). Keep image lines like ![](sb:…) unchanged when you write the page back. Pass updatedAt as expectedUpdatedAt when you replace a section or rewrite the page." | `{ note: string }` | `{ id, title, path, markdown, headings, children: {id, title}[], createdBy, updatedAt }` |
| `create_note` | notes:write | "Creates a new page in Rony's Canvas from Markdown (headings, lists, checklists, links, code blocks, tables). Give parent (id, path or title) to make it a sub-page; max 3 levels. Only do this when Rony asks." | `{ title (1–120), markdown (0–200000), parent?: string }` | `NoteSummary` + `path` |
| `append_to_note` | notes:write | "Adds Markdown to a page without changing what is there: at the end of the section under underHeading (H1–H3, case-insensitive), or at the end of the page. Use this to add an item to a list on a page." | `{ note: string, markdown (1–50000), underHeading?: string }` | `{ id, title, path, updatedAt }` |
| `replace_note_section` | notes:write | "Replaces the content under one heading of a page (up to the next heading of the same or a higher level). The heading line itself stays. Rony can undo your last edit." | `{ note: string, heading: string, markdown (0–200000), expectedUpdatedAt }` | `{ id, title, path, updatedAt }` |
| `update_note` | notes:write | "Renames a page and/or rewrites its whole Markdown. Prefer append_to_note or replace_note_section for small changes. Pass expectedUpdatedAt (updatedAt from get_note) when you rewrite the Markdown. Rony can undo your last edit." | `{ note: string, title?, markdown? (0–200000), expectedUpdatedAt? }` (at least one of title/markdown; `expectedUpdatedAt` is **required whenever `markdown` is given**, a title-only rename may omit it) | `{ id, title, path, updatedAt }` |

**Delete tools (V14).** Each needs its family's delete scope (§3), calls the same service as the owner `DELETE` route (04) and returns `{ deleted: … }` (what was deleted, so the audit summary can say it, 07 §6). Every description ends with the same sentence, written `⚠` below: "This is permanent and cannot be undone: only do it when Rony has clearly asked you to delete this."

| Tool | Scope | Description (exact, then ⚠) | Input | Output |
|---|---|---|---|---|
| `delete_task` | tasks:delete | "Permanently deletes one task (on a day or in a list). A linked tracker item is not changed. Task ids come from get_board, list_tasks or get_lists." | `{ taskId }` | `{ deleted: { id, title } }` (`DELETE /api/tasks/[id]`; unknown id → `not_found:`) |
| `delete_list` | tasks:delete | "Permanently deletes one of Rony's lists, found by name (case-insensitive) or id, together with every item in it, open and done. To keep items, move them out first with move_task or move_to_list." | `{ list: string }` | `{ deleted: { id, name, items } }` (`items` = how many tasks went with it; `DELETE /api/lists/[id]`) |
| `clear_done_in_list` | tasks:delete | "Permanently deletes the done items of one of Rony's lists, like the 'Clear done' button; the list and its open items stay. Found by name (case-insensitive) or id. Returns how many were deleted." | `{ list: string }` | `{ list: { id, name }, deleted: number }` (`POST /api/lists/[id]/clear-done`) |
| `delete_tracker` | trackers:delete | "Permanently deletes a tracker and all its items. Board tasks scheduled from it stay, unlinked. To hide a tracker instead, use update_tracker with archived: true. Tracker ids come from list_trackers." | `{ trackerId }` | `{ deleted: { id, name, items } }` (`DELETE /api/trackers/[id]`) |
| `delete_tracker_item` | trackers:delete | "Permanently deletes one tracker item. A board task scheduled from it stays, unlinked. To skip an item instead, use set_item_status with skipped. Item ids come from get_tracker." | `{ itemId }` | `{ deleted: { id, title, trackerId } }` (`DELETE /api/tracker-items/[id]`) |
| `delete_money_entry` | money:delete | "Permanently deletes one money entry with a person, so their balance changes by that amount. To fix an entry instead, use update_money_entry. Entry ids come from get_person_history." | `{ entryId }` | `{ deleted: { id, personId, personName, kind, amount, note, occurredOn } }` (`DELETE /api/money/entries/[id]`) |
| `delete_person` | money:delete | "Permanently deletes a person from the money ledger, found by name (case-insensitive) or id, together with ALL their money entries. To square up instead, use settle_person." | `{ personName }` (name or id, literal match like `settle_person`) | `{ deleted: { id, name, entries } }` (`DELETE /api/money/people/[id]`: entries cascade) |
| `delete_expense` | money:delete | "Permanently deletes one expense from Rony's spending. To fix one instead, use update_expense; to undo a mark_payment_paid, use undo_payment_paid. Expense ids come from list_expenses." | `{ expenseId }` | `{ deleted: { id, amount, category, note, spentOn } }` (no summary: that needs `money:read`; the route `DELETE /api/spending/[id]` still returns `{ summary }`) |
| `delete_payment_todo` | money:delete | "Permanently deletes a promised payment, open or paid. Spending it already logged stays (use undo_payment_paid to remove that). Ids come from list_payment_todos." | `{ todoId }` | `{ deleted: { id, title, amount, paidOn } }` (`DELETE /api/payment-todos/[id]`) |
| `delete_renewal` | renewals:delete | "Permanently deletes a subscription, hosting plan, domain or credit, with its reminders. For one that was cancelled or expired, use mark_ended instead. Renewal ids come from list_renewals." | `{ renewalId }` | `{ deleted: { id, name } }` (`DELETE /api/renewals/[id]`) |
| `delete_link` | links:delete | "Permanently deletes a quick link. Link ids come from list_links." | `{ linkId }` | `{ deleted: { id, title, url } }` (`DELETE /api/links/[id]`) |
| `delete_note` | notes:delete | "Permanently deletes a Canvas page, found by id, path ('DevTools / Backend tips') or title (case-insensitive), together with ALL its sub-pages and their images. Check children with get_note first and tell Rony what will go. Rony's undo of agent edits cannot bring it back." | `{ note: string }` (resolved exactly like `get_note`; two pages with that title → `conflict: ambiguous (paths: …)`) | `{ deleted: { id, title, path, subPages } }` (`DELETE /api/notes/[id]`: sub-pages cascade, images removed) |

A delete tool called with an id that doesn't exist (or isn't this user's) is `not_found:` and deletes nothing. Every query filters by `ctx.userId`, so a key can never delete another user's row.
Name lookups inside delete tools (`delete_list`, `clear_done_in_list` by list name, `delete_person` by person name, `delete_note` by path or title) are part of the delete and need no read scope: a `tasks:delete`-only key can delete a list by its name, but still can't list or read anything.
**"No delete without a delete scope" is about records** (tasks, lists, items, entries, people, expenses, payments, renewals, links, pages). Image files in the `life-notes` bucket are housekeeping: an agent's `notes:write` edits (`append_to_note`, `replace_note_section`, `update_note`) never touch storage themselves; an image line a rewrite or section replace drops stays in `<userId>/<noteId>/` until Rony's next save of that page in the app, whose cleanup (`updateNote`, the same for every page) removes files no longer referenced by `doc` or `prev_doc` and older than 10 minutes (07 §8.5). `delete_note` deletes the page rows first and only then the image folders of the page and its sub-pages.

Page tools: `note` is resolved by id, then exact path, then title (case-insensitive). Two pages with that title → `conflict: ambiguous (paths: DevTools / Tips, Study / Tips)`. A heading that isn't on the page → `not_found: heading "Libs" (headings: Libraries, Tips, PowerShell)`. `expectedUpdatedAt` ≠ the row → `conflict: stale (call get_note again)`. Agent writes keep `created_by`, store the one-step snapshot (03 "Canvas pages") and set `doc = null`. Agents can't move or pin pages, and can delete one only with `notes:delete` (`delete_note`).

V13 write tools reuse the owner route's Zod schema (plus the id) and call the same service as that route, so limits and rules are identical to the UI. Update tools need at least one field besides the id (`invalid_input: Give at least one field to change`). **Batch tools** (`add_tasks`, `add_expenses`): `runTool` only checks the array (1–20 items, else `invalid_input: tasks: …`), then every item is checked with the single tool's schema, the valid ones are created in order through the same service as `add_task` / `add_expense`, and each bad item goes to `failed` with its index and the tool error text (`invalid_input: …`, `past_date: …`). One batch is one `tools/call`: it counts once for the rate limit and writes one audit row (`add_tasks 5 tasks (1 failed)`).

Every agent write stamps `created_by = <key name>` (tasks, lists, trackers, entries incl. settle and import, expenses, payment todos, renewals, notes; links have no `created_by`), and the UI shows it as "via Muse".

## 5. Results and errors
- Success: `{ content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result }`.
- Name lookups (`add_list_item`, `move_to_list`, `rename_list`, `reorder_list`, `delete_list`, `clear_done_in_list`, `get_person_history`, `get_iou_reminder`, `settle_person`, `rename_person`, `delete_person`, `mark_payment_paid`, `add_money_entry`'s person, and the duplicate-name checks of lists, trackers and people) read the user's rows (`id, name`; lists ≤ 8, open payment todos ≤ 100, people and trackers are small) and compare in the app, case-insensitive and exact (`exactNameMatches`, `src/lib/domain/like.ts`). Since V16d the name is **never sent in a GET filter**: Supabase's Cloudflare WAF answered SQL-looking names (`…'; drop table tasks; --`) with an HTML page (fuzz finding F2). The one remaining text filter, `get_activity`'s `keyName`, still uses `ilike` with `escapeLike` + `exactNameMatches`. A database error is thrown (`server_error`), not reported as `not_found`.
- Races the services handle themselves (V16d): two calls creating the same new person (`add_money_entry`) both succeed on one person; the same new tracker or list name → `conflict: DUPLICATE_TRACKER_NAME` / `conflict: LIST_NAME_EXISTS`; `schedule_item` twice for one item → both return the one linked task; `mark_payment_paid` twice → one expense, the other `conflict: already_paid`; `update_note` / `replace_note_section` with a timestamp another save just changed → `conflict: stale` (the UPDATE is conditional on `updated_at`); `append_to_note` re-reads and appends once more if a save landed in between, then answers `conflict: stale`.
- The SDK's own argument validation would answer a wrong-type call with a JSON-RPC error before `runTool` runs (no audit row, no `invalid_input:` text). So every tool is registered with `permissiveInput(schema)` (`src/lib/agent/permissive-shape.ts`): `tools/list` still advertises the real names, types, limits, descriptions and `required`, but the SDK accepts any value and `runTool` does the strict Zod parse, so bad input is a tool error `invalid_input: …` and one audit row.
- Errors return `isError: true` with a one-line text the agent can act on, e.g. `"not_found: no task with id … (use get_board to find ids)"`.

| Service error | Tool text prefix | Audit `result` |
|---|---|---|
| Zod failure (wrong type, missing field, out of range) | `invalid_input:` + first issue | error |
| `InvalidInputError` from a service (future expense/entry date, impossible date like `2026-13-45`, missing `renewsOn`) | `invalid_input:` + message | error |
| `ScopeError` | `missing_scope: tasks:write` | denied |
| not found | `not_found:` | error |
| conflict (409 reasons) | `conflict: task_done` etc. | error |
| past date (also when a service reports it as `InvalidInputError` with `details.reason = "past_date"`: `add_task`, `schedule_item`; or as `PastDateError`: `move_task`) | `past_date: use today or later` (never `invalid_input:`) | error |
| rate limit | `rate_limited: try again in N seconds` | rate_limited |
| a string with U+0000 (NUL) or a lone UTF-16 surrogate, anywhere in the arguments (checked before Zod; the audit row is still written, with those characters stripped) | `invalid_input: text contains invalid characters` | error |
| unique-index violation (Postgres `23505`) a service did not turn into its own conflict | `conflict: duplicate` | error |
| the gateway in front of Supabase answered with an HTML page instead of JSON (WAF block) | `invalid_input: that name can't be looked up; use the id instead` | error |
| anything else | `server_error` (details only in the server log) | error |

## 6. Rate limit and audit
- **Limit per key:** 120 tool calls per rolling 60 s and 3000 per rolling 24 h (`RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_PER_DAY` in `domain/keys.ts`). Count `agent_audit` rows for the key in the window **excluding** `result = 'rate_limited'` (so being blocked doesn't extend the block). `N seconds` = time until the oldest counted row leaves the window, rounded up (at least 1): for the minute window the 120th newest counted row, for the day window the 3000th newest.
- **How `runTool` reads the windows** (`readRateWindow`): (1) the newest ≤ 120 counted rows of the last 60 s (`order created_at desc, limit 120`); (2) the **count** of counted rows in the last 24 h (`select … { count: "exact", head: true }`), because a plain select returns at most 1000 rows from PostgREST and would never reach 3000; (3) only when that count is ≥ 3000, the 3000th newest row (`range(2999, 2999)`) for the retry time. (1) and (2) run in parallel. A batch tool call is one call.
- `tools/list` and `initialize` are not counted or logged; only `tools/call`.
- The audit row never changes a tool's outcome: if building or inserting it fails, `runTool` logs `[MCP Audit Error]` on the server and still returns the successful result, or the original error text.
- **Audit row** for every `tools/call`: `key_id`, `key_name`, `tool`, `result`, `summary` (07 §6), sanitised `args` (07 §6), `error` (the tool text for non-ok), `duration_ms`.
- The Settings → Activity table reads these rows (the owner sees all of them). Delete rows (`isDeleteTool(row.tool)` in `domain/audit.ts`, the 12 tools of §4 "Delete tools") are shown in red; their summary says what was deleted (`delete_expense ৳120 food "biryani"`, 07 §6).
- `get_activity` shows an agent only the rows its own key could produce or see: tool names from `visibleAuditTools(scopes)` (`domain/keys.ts`) = `auth`, scope-less tools, and every tool whose scope family (`tasks:`, `money:`, …) the key holds at least one scope of. So a `tasks:read` + `activity:read` key never sees an `add_money_entry` row. The filter is in the query (`tool in (…)`), so `limit` still returns up to `limit` visible rows.

## 7. Connecting clients (shown in the key dialog, and in `docs/agents.md`)
Use `APP_URL` for the URL. Tabs in the dialog:

**Antigravity** (`mcp_config.json`):
```json
{ "mcpServers": { "life-dashboard": {
    "serverUrl": "https://life.rhrony05.me/api/mcp",
    "headers": { "Authorization": "Bearer ld_…" } } } }
```
**Claude Code**:
```
claude mcp add --transport http life-dashboard https://life.rhrony05.me/api/mcp --header "Authorization: Bearer ld_…"
```
**Other (Muse, any client)**: URL `https://life.rhrony05.me/api/mcp`, header `Authorization: Bearer ld_…`, transport "Streamable HTTP".

Suggested scopes (pre-filled when the name typed is one of these; Rony can change them):
| Name | Scopes |
|---|---|
| Muse | every read + write scope: tasks:read+write, trackers:read+write, money:read+write, renewals:read+write, links:read+write, notes:read+write, activity:read |
| Antigravity | tasks:read+write, trackers:read+write, renewals:read+write, money:read, links:read, activity:read |
| Claude Code | same as Antigravity |

**No preset includes a delete scope**, and the dialog never pre-checks one: Rony switches delete on for one key on purpose (06), and can switch it off again at any time.

## 8. Things that must not happen (tests check each one)
- A key with only `tasks:read` sees no write tools in `tools/list`, and calling `add_task` anyway gets an error (not a task).
- A key without a delete scope (every read + write scope included) sees no delete tool, and calling one anyway deletes nothing. A delete tool deletes exactly the one row asked for, of this user only.
- A revoked key gets 401 on its next request.
- No route or tool ever returns `key_hash` or a plain key (except `POST /api/keys` once).
- The plain key never shows up in `agent_audit.args`, the server logs or PROGRESS.md.
- An agent can't read or write another user's rows (integration test with the e2e user's key against the owner's data).
- `/api/mcp` with the owner's browser cookie but no Bearer key → 401 (cookies are not an agent login).
