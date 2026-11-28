# 09 — Testing and performance

Four layers plus an MCP client check. All must be green before a task is ticked (each task names which specs it adds).

| Layer | Tool | Command | What it covers |
|---|---|---|---|
| Unit | Vitest (+ `fast-check`) | `npm run test` | Pure logic in `src/lib/domain/` (07: dates, board, money, renewals, trackers, audit, keys), Zod schemas, property-based invariants (`tests/unit/properties.test.ts`), Asia/Dhaka boundary/timezone cases (`tests/unit/boundaries.test.ts`), and mutation-kill regression tests (`tests/unit/mutation-kills.test.ts`). |
| Mutation | Stryker (`@stryker-mutator/core` + `@stryker-mutator/vitest-runner`) | `npm run test:mutation` | Mutates pure logic in `src/lib/domain/**/*.ts` and runs the Vitest unit suite (`vitest.config.ts`, excluding `*.int.test.ts` and `tests/e2e/**`). Writes clear-text summary plus HTML/JSON reports to `reports/mutation/` (git-ignored). |
| Integration | Vitest (`*.int.test.ts`, `vitest.int.config.ts`) | `npm run test:int` | Services and route handlers against the real Supabase project as the **e2e user**, for both owner context and agent context. Email mocked. |
| End-to-end | Playwright | `npm run test:e2e` | Browser flows on `desktop`, `mobile`, `firefox`, and `webkit` projects, plus the `api` project (MCP over HTTP with the official SDK client). |
| Fuzz / Concurrency / Load | Playwright `api` project, Vitest int, k6 in Docker | `npx playwright test tests/e2e/mcp-fuzz.spec.ts`, `npm run test:int`, `scripts/load/README.md` | Hostile arguments at all 71 MCP tools, races between owner and agent, rising traffic against a local build (section "Fuzz, concurrency and load tests (V16)"). |
| Performance + a11y | Lighthouse (Chrome DevTools MCP `lighthouse_audit`, or the `performance-audit` skill) + axe | — | Scores on mobile and desktop, recorded in PROGRESS.md. |

## Test user, mocks, isolation
- The **e2e user** already exists in project `vocab` (`E2E_EMAIL`, `E2E_PASSWORD`, copied from Vocab's `.env.local`). RLS keeps its rows apart from the owner's.
- Test runs set `ALLOWED_EMAIL=$E2E_EMAIL`, `EMAIL_MOCK=1`, `APP_URL=http://localhost:3000` (Playwright `webServer.env`; Vitest setup).
- `EMAIL_MOCK=1`: `src/lib/email.ts` uses a file transport that writes each message as JSON to `tests/.outbox/<timestamp>.json` (git-ignored). Tests read the folder. `env.ts` **refuses to start** with `EMAIL_MOCK=1` when `VERCEL_ENV=production`.
- `tests/helpers/reset.ts` (service-role key, local only) deletes **only this app's rows** for the e2e user, in FK order: `agent_audit`, `api_keys`, `reminder_log`, `tasks`, `task_lists`, `tracker_items`, `trackers`, `payment_todos`, `expenses`, `user_settings`, `iou_entries`, `people`, `renewals`, `links`, `notes`, plus every object under `<e2e user id>/` in the `life-notes` bucket. It must never touch `words` / `quiz_attempts`, and it throws if the target user id isn't the e2e user's.
- `tests/helpers/agent-key.ts` creates an API key for the e2e user with given scopes (through `services/keys.ts`) and returns the plain key for the test.
- Tests compute "today" with `domain/dates.ts` (no clock override in the app).

## Integration tests (minimum)
- **Auth:** every owner route → 401 without a session and for a non-allowed user.
- **Tasks:** create today ✓ / yesterday → 400; tick → done; move a done task → 409; move-unfinished moves yesterday + older and increments `moved_count`; positions append.
- **Lists:** create 3 lists → positions 0,1,2; 9th → 409; duplicate name → 409; add item via `listId`; move list item → today (due_on set, list_id null, moved_count 1); move board task → list (moved_count unchanged); a task with both or neither home is rejected by the DB check; reorder up/down; clear-done deletes only done items; delete list deletes its items; board endpoints never return list items.
- **Linked items:** schedule item → task with `tracker_item_id`; completing the task makes the item done; setting the item to todo reopens the task; scheduling again moves the open task (still one task); scheduling a done item → 409.
- **Trackers:** create with `itemsText` (07 §5 example) → 3 items in 2 groups; duplicate name → 409; delete keeps linked tasks with `tracker_item_id = null`.
- **Money:** the 07 §3 example end to end (balances, totals); settle → 0; settle again → 409; new person created case-insensitively ("rahim" = "Rahim"). **v2:** PATCH an entry's amount → the person's balance and `balanceAfter` change; a future `occurredOn` → 400; `recent` holds only entries since the last 0; reminder route text = 07 §3c example; import preview of the 07 §3c table returns the same lines, an existing person has `existing` set, commit creates only the included lines in one transaction (a forced failure on the 3rd person leaves nothing).
- **To pay:** create → open list order (overdue first); 101st open → 409; mark paid → one expense with the same amount/category/note and `paid_on` today, summary month total includes it; monthly → a next copy with `nextMonthly`; unpaid → expense and untouched next copy gone; mark paid twice → 409 `already_paid`; agent ctx `add_payment_todo` stamps `created_by`.
- **Spending v2:** `?month=2026-10` summary has only October in `month`/`byCategory` but the current `today`/`week`; a future month → 400; `?q=lunch` finds notes case-insensitively and returns `matchCount`/`matchTotal`; the CSV routes return the BOM, the headers of 04 and a quoted note with a comma.
- **Spending:** the 07 §3b example inserted with its dates → `GET /api/spending/summary` matches exactly; future `spentOn` → 400; budget set → `budgetLeft`; budget null → nulls; `GET /api/spending` groups by day with totals and pages by `before`; agent ctx with `money:write` stamps `created_by`.
- **Notes:** create → list (newest first) → search by a word in the body; 301st → 409; PATCH with an old `baseUpdatedAt` → 409 `stale` with the current note; image upload: a PNG → `sb:` ref under the user's folder; a text file named `.png` → 400 `bad_type`; 1.2 MB → 400 `too_large`; `GET /api/notes/images/<other user's path>` → 404; saving a doc without an image's ref deletes that file only if it is > 10 min old (inject the clock); delete note → its folder is empty; agent ctx with `notes:read` gets Markdown from `get_note`, without `notes:write` `create_note` throws `ScopeError`. **Pages (V3c–V3d):** create a 3-level chain → a 4th level → 409 `too_deep`; move a page under its own child → 409 `cycle`; delete the top page → all 3 rows and their image folders are gone; 6th pin → 409; `GET …?since=` with the current `updatedAt` → 204. Agent ctx (service level; V8 adds the MCP wiring): `appendToNote` under "Libraries" keeps the rest of the page byte-for-byte and sets `doc = null` and `prev_by`; `replaceNoteSection` with an old `expectedUpdatedAt` → `stale`; an unknown heading → `not_found` listing the headings; `updateNote` rename only keeps `body_md`; `undoAgentEdit` restores the old `body_md` and clears `prev_*`; there is no agent path to delete, move or pin. The backfill script turns an `sb:` image into `![…](sb:…)` in `body_md`.
- **Renewals:** list ordering + `monthly` totals (07 §4.3 example); renewed advances the date; renewed on `free` → 409; ended.
- **Cron:** `GET /api/cron/daily` without the secret → 401; with renewals at d = 7, 1, 0, −1 and 20 → one email in `tests/.outbox` with 4 lines in the right group order, and 4 `reminder_log` rows; running again → no email (`sent: 0`); an `agent_audit` row 91 days old is deleted, an 89-day-old one isn't.
- **Keys:** create → `secret` matches `looksLikeKey`, the DB row has the hash, not the key; list never contains `secret` or `key_hash`; 11th active key → 409; revoke works.
- **Agent context:** a service called with an agent ctx that lacks `tasks:write` throws `ScopeError`; with the scope it writes `created_by = <key name>`; an agent ctx for the e2e user can't read a task id belonging to the owner (→ not found). **Links (V13):** an agent ctx with only `links:read` gets `ScopeError` from `createLink` / `updateLink`; with `links:write` both work (the owner needs no scope).
- **Delete scopes (V14, `delete-scopes.int.test.ts`):** `updateKeyScopes` by the owner switches `money:delete` on (duplicates dropped, DB row updated, no `key_hash` returned) and off again; a revoked key → `ConflictError` (409 `revoked`) with its scopes unchanged; an unknown id → `NotFoundError`; an agent ctx (even with every tasks scope) → `ScopeError`; `UpdateKeyScopesSchema` rejects an unknown scope, `[]` and a missing list. An agent ctx with `money:read` + `money:write` gets `ScopeError` from `deleteExpenseRow` / `deleteExpense`; a `money:delete` ctx of another user id deletes nothing (`null`); `money:delete` alone deletes exactly the one expense of the e2e user and returns it; a second delete → `null`. `undoPaymentPaid` still works with `money:write` only (removes its expense) while `deletePaymentTodo` needs `money:delete`. `deleteEntry` / `deletePerson` return the person, amount and the entries that went. `deleteRenewal` needs `renewals:delete` (the old hard agent block is gone); the owner's second delete → `null`. `deleteTask`, `clearDone`, `deleteList` (returns `items`; its tasks are gone), `deleteTracker`, `deleteLink`, `deleteNote` each refuse their write scope and work with their delete scope; `deleteNoteForAgent` by title deletes the page and its sub-page (`subPages: 1`).

- **Concurrency (V16, `concurrency.int.test.ts`):** owner and agent edit one note; two `markPaymentPaid`; two `createEntry` for a new person; 10 parallel `createTask`; `settlePerson` during `createEntry`. Four cases expose real races and are marked `it.fails` (findings in the Concurrency table below).

## E2E specs (Playwright)
Projects: `setup` (logs in once), `desktop` (1440×900, Chromium), `mobile` (390×844, touch, `isMobile`), `firefox` (1440×900, Desktop Firefox, `smoke.spec.ts` + `today.spec.ts` only), `webkit` (1440×900, Desktop Safari, `smoke.spec.ts` + `today.spec.ts` only), `api` (no browser; MCP).

| Spec | Flow |
|---|---|
| `auth.spec.ts` | logged out → `/login`; wrong password → banner; correct → Today; log out. |
| `today.spec.ts` | add 2 tasks to Today + 1 to Tomorrow (Enter) → visible with "0 of 2 done"; tick one → struck through, "1 of 2 done"; move the open one to Tomorrow → Undo toast → Undo → back; delete with confirm. Seeded (via helper) yesterday task + older task → "Older unfinished · 1" → "Move all unfinished to today (2)" → both in Today. Mobile: DaySwitcher shows one day at a time. |
| `lists.spec.ts` | empty state → click the "To do later" suggestion → list appears; add "Learn Docker networking" → tick → under "Done · 1" → Clear done; create "This week" → add an item → "Plan for today" → it appears in Today and leaves the list; a Today task → "Move to list → To do later"; rename, reorder (`Alt+↓`), delete with confirm. Mobile: the "Lists" segment shows the same. |
| `canvas.spec.ts` | Scratch: paste `tests/fixtures/ai-chat.html` (synthetic `paste` event with a `DataTransfer`) → h2, list, code block and table appear with no inline colours; paste `## Plan\n- a\n- b` as plain text → heading + list; paste a 3024×1964 PNG → image rendered 1600 px wide (IndexedDB entry is `image/webp`, ≤ 1 MB); reload → all still there; no network request contains the pasted text; **Copy as Markdown** (clipboard permission) → matches the expected Markdown; Clear → Undo → back; a second tab → "Scratch is open in another tab" → Use here. Notes (V3b): Save as note → top of the list with its title; open → the image loads through `/api/notes/images/…`; edit title and body → reload → kept; edit in two tabs → conflict banner → Keep mine; delete with confirm. Mobile: the Scratch · Notes segment, toolbar scrolls sideways, Copy in the header. **v2 (V3c–V3d):** type for 10 s without stopping while every `PATCH /api/notes/*` is delayed 1.5 s (`page.route`) → no conflict line or banner ever appears, and after reload the text is all there; copy a bullet holding `docker run … ghcr.io/hkuds/deeptutor:latest` with `Ctrl+C`, paste into a `<textarea>` → exactly the command; typing `ghcr.io/x:latest ` doesn't create a link, `https://nextjs.org ` does; New page → New sub-page → breadcrumb "Untitled › Untitled"; open 3 pages → 4 tabs, reload → same tabs and active tab, `Alt+1` → Scratch, `Alt+W` closes; fold an H2 → its list hides, reload → still folded, Copy as Markdown still has the list; pin a page → it shows under Pinned; an agent-style edit made through the service while the page is open and idle → the page updates within 60 s (fake the timer) with the toast; with unsaved typing → the conflict line, Keep mine wins; Undo on "Edited by …" restores. Mobile: Scratch · Pages, tree rows, the tab switcher in the header. |
| `trackers.spec.ts` | create "NeetCode 150 (test)" with the 07 §5 paste text → 3 items, 2 groups, "0 / 3"; tick one → "1 / 3"; "Add to today" on another → it appears on Today with the tracker chip; ticking it on Today → done in the tracker. |
| `spending.spec.ts` | set budget ৳8,000 → type 120, pick Food, Enter → row under "Today · ৳120", tiles show ৳120 and "৳7,880 left"; type 40, Transport, Enter → "Today · ৳160"; edit the first to 150 → totals update; delete with confirm. Mobile: same via the form under the tiles. |
| `money.spec.ts` | add "Rahim · I lent · 500" then "Rahim · They paid me · 200" → "owes you ৳300", totals updated; settle → "Settled (1)". **v2:** `+` on Rahim → dialog has Rahim filled and shows "Rahim will owe you ৳400" for 100 → row breakdown "+500 · −200 · +100"; open the ledger → 3 rows with "bal" values 500/300/400 and the notes visible; edit the 500 to 600 → balance ৳500; Copy reminder → clipboard has the 07 §3c format; Remind me → Today has "Ask Rahim for ৳500"; no "via owner" badge anywhere; import the 07 §3c lines → choose directions → 8 people created, existing Rahim skipped. To pay: add "Mosque donation ৳500 monthly due in 3 days" → "due in 3 days" badge; Mark paid → Spending today +৳500 Giving, next copy due next month; Undo → back. Spending: month ‹ → October tiles and list; search "lunch" → results header; Export → a download starting with the BOM. Mobile: the three tabs, ledger expansion with all entries, To pay rows. |
| `renewals.spec.ts` | add "ChatGPT Plus · Subscription · $20 · Monthly · today+5 · auto" → under "Next 30 days" with "In 5 days"; Renewed → date + 1 month, Undo restores; add an overdue item → danger banner + nav badge. |
| `settings.spec.ts` | create key "Test agent" with tasks read+write → show-once dialog shows a key + 3 snippet tabs; closing asks to confirm; the table lists the prefix; revoke → greyed. Quick link add → appears on Today's rail. Send test email → success (outbox file exists). |
| `mcp.spec.ts` (`api` project) | (7) `create_note` with a notes:write key → `get_note` by title returns the same Markdown; `list_notes` lists it with its headings; `create_note` with `parent` → its path is "Parent / Child"; `append_to_note` under a heading → `get_note` shows the line in that section; `replace_note_section` with a stale `expectedUpdatedAt` → `conflict: stale`; a key without notes:write doesn't see the 4 write tools. Uses `@modelcontextprotocol/sdk` `Client` + Streamable HTTP client transport against `http://localhost:3000/api/mcp`. (8) V11 fixes: `invalid_input` for service errors and wrong types (and an audit row), `past_date` kept, `schedule_item` with `trackers:write` only, literal name lookups (`_`, `*`), ambiguous payment titles. (9) V12 read tools: `list_expenses` (month, past month, search, category, limit, future month → `invalid_input`), `get_iou_reminder`, `get_activity` (filters, no args), and a key without `activity:read` / `money:read` neither lists nor can call them. (1) No key → 401. (2) Read-only key: `tools/list` has `get_board` but not `add_task`. (3) Read+write key: `add_task {title:"MCP test task"}` → returned task; `get_board` contains it; `complete_task` → done; `create_tracker` with 2 items → `schedule_item` → task on board. (4) The audit table (via the owner route) has these calls with result ok and summaries per 07 §6. (5) Revoke the key → next call 401. (6) Rate limit: with 110 earlier calls seeded into `agent_audit` in the last 60 s, 10 real calls (the 111th–120th) are ok and the 121st is `rate_limited: try again in N seconds` (1 ≤ N ≤ 60); with 2999 calls seeded 2–20 h ago (more than PostgREST's 1000-row page) the 3000th call is ok and the 3001st is `rate_limited` for about 14 400 s. (10) V13 write tools with one read+write key (under 120 calls): happy path of all 18 (`move_unfinished` moves 2 seeded older tasks, `reorder_task` down/up, `rename_list` + `reorder_list` by name, `update_tracker` archive/unarchive, `update_tracker_item`, `update_money_entry`, `rename_person`, `settle_person`, `import_ious` dryRun writes nothing then the real import skips the existing person and the error line, `add_expenses`, `update_expense`, `set_budget` 15000 then null, `update_payment_todo`, `mark_payment_paid` + `undo_payment_paid`, `add_link`, `update_link`), one error each (`not_found` for unknown ids/names, `conflict` for duplicate names / already settled / 13th link, `invalid_input` for bad icon, url, future dates, no field to change, `status` on `update_tracker_item`, an open todo to undo, 21 batch items); `add_tasks` and `add_expenses` partial failure (valid items created in order, bad ones in `failed` with index and error); `created_by` = key name on tasks, lists, expenses, payment todos, settle and imported entries; one audit row per batch (`add_tasks 2 tasks (2 failed)`), no `server_error`; a `money:write`-only key can `add_money_entry`, `update_money_entry`, `add_expense` and `settle_person` (write includes read) but does not list `get_balances`; a read-only key lists none of the 18 and calling `add_link`, `add_tasks`, `set_budget`, `move_unfinished` is refused with nothing written. (11) V14 delete scopes: `PATCH /api/keys/[id]` without a session → 401; a key with every read + write scope (the Muse preset) lists none of the 12 delete tools and `delete_expense` is refused with both expenses still there; the owner adds `money:delete` (`updateKeyScopes`, as the route does) → the very next `tools/list` has the 4 money delete tools and no other family's, `delete_expense` deletes exactly that row, a second call is `not_found:`, and the audit summary is `delete_expense ৳120 food "biryani"`; removing the scope → the next call can't see or use it; with all 6 delete scopes, one happy path per tool (`delete_task` + `not_found`, `clear_done_in_list` by lower-case name, `delete_list` with its open item, `delete_tracker_item`, `delete_tracker`, `delete_money_entry`, `delete_person` with its remaining entry, `delete_payment_todo`, `delete_renewal`, `delete_link`, `delete_note` with a sub-page) leaves none of those rows, the kept expense untouched, an audit summary per delete saying what went (07 §6), and `get_activity` shows the delete rows. |
| `mcp-fuzz.spec.ts` (`api` project) | Every MCP tool gets up to 30 hostile argument sets (section "Fuzz, concurrency and load tests (V16)"); pass = HTTP 200 and only documented error prefixes, never `server_error`, a stack trace, SQL text or another account's data. |
| `states.spec.ts` | The cases in `10-STATES.md` §6 (offline, 500 + Retry, session expired, not found, all-done, tracker finished). |
| `visual.spec.ts` | Screenshot every main screen on desktop + mobile, light + dark; compare with `.agent/design/` by eye once, then keep as `toHaveScreenshot` baselines (mask dates). |
| `a11y.spec.ts` | `@axe-core/playwright` on `/login`, `/`, `/canvas`, `/trackers`, `/money`, `/money?tab=ious`, `/money?tab=topay`, `/renewals`, `/settings` and on the open Key, Entry, Import and To pay dialogs: no serious or critical violations. |

## Performance targets (Lighthouse)
Run on a local **production build** in V8 and on the **production URL** in V10.
Pages: `/login`, `/`, `/canvas`, `/trackers`, `/money`, `/money?tab=ious`, `/money?tab=topay`, `/renewals`, `/settings`. Log in first in the audited browser, then audit each page in **mobile** and **desktop** mode.

| Metric | Mobile | Desktop |
|---|---|---|
| Performance | ≥ 90 | ≥ 95 |
| Accessibility | 100 (≥ 95 only with a written reason) | 100 |
| Best Practices | ≥ 95 | ≥ 95 |
| SEO | not a target (private app, `noindex`) | |
| LCP | < 2.5 s | < 1.5 s |
| CLS | < 0.05 | < 0.05 |
| TBT | < 200 ms | < 100 ms |

Record every score in PROGRESS.md. If a target is missed, fix the cause and re-run; only write a reason when it cannot be fixed.

## CI (GitHub Actions)
- `.github/workflows/ci.yml` runs on `push` and `pull_request` to `main`, plus manual `workflow_dispatch` (Node 22 with npm cache, `permissions: contents: read`):
  - `ci` job: `npm ci`, `npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build` (using harmless placeholder env vars so no real secrets are needed to compile).
  - `integration` job: runs **only** on manual `workflow_dispatch`, uses `concurrency: { group: e2e-db, cancel-in-progress: false }`, and executes `npm run test:int` only when `SUPABASE_SERVICE_ROLE_KEY` is configured in GitHub repository secrets (otherwise logs `skipped: no Supabase secrets`).
- **Single-runner DB constraint:** all DB-backed integration and E2E tests share one `e2e` user in the `vocab` Supabase project (`resetUserData` wipes that user's rows before each test), so only **one** DB test run may execute at a time (either locally or in CI).
- Repository secrets needed if you enable the `integration` job:
  - Required: `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
  - Optional: `E2E_EMAIL` (defaults to `e2e+vocab@gmail.com` in helpers), `E2E_PASSWORD`, `CRON_SECRET` (falls back to a CI placeholder).

## Mutation testing
Configured in `stryker.config.json` with `@stryker-mutator/vitest-runner` (`perTest` coverage, `concurrency: 4`, incremental cache at `reports/mutation/stryker-incremental.json`).

- **Full domain run:** `npm run test:mutation` (mutates all 11 files in `src/lib/domain/**/*.ts` against the unit suite; never runs integration or E2E tests).
- **Targeted file re-run:** `npx stryker run --force --mutate "src/lib/domain/money.ts,src/lib/domain/spending.ts,src/lib/domain/dates.ts"` (use `--force` after adding tests for top-level static constants so cached static mutant results are re-evaluated).
- **HTML report:** `reports/mutation/mutation.html` (git-ignored under `/reports`).

### Mutation scores (`src/lib/domain/**/*.ts`)
Scores before and after adding `tests/unit/mutation-kills.test.ts` targeting the 3 critical money & date modules (`dates.ts`, `spending.ts`, `money.ts`):

| File | Mutants | Before | After | Killed (+Timeout) | Survived | No cov | Notes |
|---|---:|---:|---:|---:|---:|---:|---|
| `dates.ts` | 97 | 68.04% | **83.51%** | 81 | 16 | 0 | All 16 remaining are equivalent (`L69` fast-path guard redundant with `Date.UTC` round-trip; `L72–74` mutually redundant for years `>= 0100`). |
| `spending.ts` | 146 | 67.81% | **99.32%** | 145 | 1 | 0 | 1 equivalent TS null-narrowing guard (`budget !== null` in `L159`, since `null > 0` is `false` in JS). |
| `money.ts` | 521 | 71.79% | **93.28%** | 486 | 21 | 14 | All 35 remaining are equivalent or unreachable dead code (`L354–358` shadowed by `L352`; `L366`/`L450` duplicate `no_amount` guards; zero-addition no-ops; redundant `.trim()`). |
| `csv.ts` | 51 | 100.00% | 100.00% | 51 | 0 | 0 | Full kill rate via `csv.test.ts` + `properties.test.ts`. |
| `keys.ts` | 118 | 91.53% | 91.53% | 108 | 10 | 0 | — |
| `board.ts` | 127 | 88.19% | 88.19% | 112 | 8 | 7 | — |
| `like.ts` | 23 | 86.96% | 86.96% | 20 | 2 | 1 | — |
| `renewals.ts` | 311 | 75.24% | 75.24% | 234 | 69 | 8 | — |
| `trackers.ts` | 78 | 74.36% | 74.36% | 58 | 20 | 0 | — |
| `canvas.ts` | 604 | 54.64% | 54.64% | 330 (329 + 1 timeout) | 195 | 79 | — |
| `audit.ts` | 392 | 29.08% | 29.08% | 114 | 46 | 232 | — |
| **All files** | **2,468** | **63.45%** | **70.46%** | **1,739** | **388** | **341** | Covered score: `74.75%` → `81.76%`. |


## Fuzz, concurrency and load tests (V16)
Three non-functional checks aimed at the MCP server and the services under it. Explained for the viva in `docs/learn/testing-types.md`.

### Fuzz: `tests/e2e/mcp-fuzz.spec.ts` (`api` project)
- One test, no browser. `beforeAll` creates 8 keys with **every** scope (all 13 read/write scopes and the 6 delete scopes, e2e user only), so `tools/list` returns all 71 tools. Seeds one row of every family (task, list, tracker + item, person + entry, expense, payment todo, renewal, link, note) so id-taking tools sometimes hit real rows; the delete tools run last after a re-seed.
- For every tool it builds up to 30 hostile argument sets from the tool's own JSON input schema (`tests/helpers/fuzz-cases.ts`, pure and unit-testable): empty `{}`, wrong types, null everywhere, arrays where objects belong, extra fields incl. `__proto__`/`user_id`/`scopes`, empty and whitespace strings, a 250 000-char string, 10 000-char strings, unicode/RTL/emoji/lone surrogate, NUL + CRLF + HTML, SQL and LIKE metacharacters (`'; drop table`, `%`, `_`, `*`, `\`), numbers `-1`/`0`/`1e308`/`2^53+1`/`Infinity` (`1e999` on the wire), deep nesting (400), invalid and foreign ids, impossible dates (`2026-02-30`, `0000-00-00`), path-traversal strings for note paths, lengths at the limit and one over, 3000-entry arrays, plus 4 random `fast-check` JSON values (fixed seed). Plus 15 protocol-level cases (missing/odd `arguments`, unknown tool, 250k-char tool name, batch of 50, non-JSON body, 5000-deep params).
- Calls go out as plain HTTP JSON-RPC through 8 keys, each paced to at most 100 calls per rolling minute (limit is 120).
- **Pass per call:** HTTP 200 (never 5xx), a tool result or an `isError` result whose text starts with `invalid_input:`, `not_found:`, `conflict:`, `past_date:`, `missing_scope:` or `rate_limited:`; the reply never contains `server_error`, a stack trace, SQL/Postgres text, or an id/e-mail of another account. A JSON-RPC error instead of a tool result also fails.
- `FUZZ_ONLY=tool_a,tool_b` limits the run and `FUZZ_KEYS=1` makes it strictly sequential (use both to reproduce a finding). `afterAll` resets the e2e user.
- **Known findings** (`KNOWN` list in the spec): real bugs whose fix lies outside input validation. They are printed as `[fuzz] KNOWN ...` on every run and do not fail it; anything else that fails does. See the table below; delete the entry when the bug is fixed.

| Id | Where | What happens | Suggested fix |
|---|---|---|---|
| F1 | any string argument | A NUL character (U+0000) or a lone surrogate (`\ud800`) in a string reaches Postgres (`22P05 unsupported Unicode escape`) or PostgREST (`Empty or invalid json`) and the tool answers `server_error` (seen on `add_task`, `update_task`, `create_list`, `create_tracker`, `add_payment_todo`, `add_renewal`, `update_money_entry`, `add_link`, `update_link`). The audit row for that call cannot be stored either (server log "Failed to record agent audit"), so a call carrying a NUL byte leaves **no Activity-log row**. | In `runTool` (before or inside the Zod step) reject any string containing U+0000 or an unpaired surrogate with `invalid_input`; strip them in `sanitiseArgs` so the audit row is always written. |
| F2 | name look-ups through GET filters (`rename_person`, `create_tracker` duplicate check, others) | A name that looks like SQL (`...'; drop table tasks; --`, `fuzz"),(`) is blocked by Supabase's Cloudflare WAF; the "Attention Required" HTML page becomes a thrown error and `server_error`. | Map non-JSON gateway errors to a clean `invalid_input`/`conflict`, or do name look-ups with POST/RPC. |
| F3 | `set_item_status` | Setting an item to the status it already has runs an empty `UPDATE ... .single()` (`PGRST116`, 0 rows) and answers `server_error`. | In `updateTrackerItem`, return the unchanged item when `updates` is empty. |
| F4 | `create_tracker` | Two calls with the same new name at the same instant: the loser gets the raw unique-index error `23505` (`server_error`). Same root cause as concurrency case (c). | Catch `23505` in the service and throw `ConflictError("duplicate_name")`. |
| F5 | `schedule_item` | Two calls for the same item at the same instant: raw `23505` on `tasks_tracker_item_id_key` (`server_error`); in the UI this is a double-click on "Add to today". | Catch `23505` and return the existing task. |

Fixed during V16 (input validation only, `src/lib/schemas.ts` + `src/lib/agent/tools.ts`):
- `DayRefSchema` and every `YYYY-MM-DD` field now reject impossible calendar dates (`2026-02-30`, `0000-00-00`, `2026-13-45`) with `invalid_input` instead of `server_error` (`list_tasks`, `move_task`, `add_expense`, `update_expense`, `add_payment_todo`, `update_payment_todo`, `add_money_entry`, renewals, ...).
- `list_tasks.day` uses `DayRefSchema` (it was any string).
- `list` / `todo` look-up arguments are capped at 200 characters (a 250k-char name made the GET URL too long: gateway HTML error).
- `update_task` and `update_renewal` need at least one field to change (an empty update gave `PGRST116`).

### Concurrency: `tests/integration/concurrency.int.test.ts`
Service level, e2e user, owner and agent contexts, each race repeated 4 times against the real database. Cases that expose a real race are marked `it.fails` with a comment, so the suite stays green while the bug stays on record (remove `.fails` when it is fixed):

| Case | Result (2026-11-29) |
|---|---|
| (a) owner and agent update one note with the same stale timestamp | **Lost update**: both calls win (read, compare, then update by id only). `it.fails` |
| (b) two `markPaymentPaid` on one todo | **Paid twice**: both succeed and two expenses exist. `it.fails` |
| (c) two `createEntry` for the same new person | One person row (unique index holds), but the loser gets the raw `23505` error (4 of 4 rounds). `it.fails` |
| (d) 10 parallel `createTask` on one day | All 10 created but positions are `1,1,1,1,1,1,1,1,1,1`; the board still lists them in a stable order. `it.fails` |
| (e) `settlePerson` while `createEntry` runs | No error; the balance ends at 0 or at exactly the new entry. passes |

### Load / stress: `scripts/load/` (k6 in Docker)
`scripts/load/mcp-load.js` (k6), `scripts/load/keys.js` (creates/removes the keys) and `scripts/load/README.md` (how to run). It targets a **local production build** (`npm run build && npx next start -p 3700`), never production, with 10 e2e-user keys (the per-key limit of 120 calls/min would otherwise stop one key at 2 req/s). Scenarios: `hammer` (one key, 150 calls back to back), `load` (1 → 5 → 10 → 20 virtual users in ~3 min, `get_board` 80 % / `add_task` 20 %, 1 s think time), `stress` (1 → 10 → 20 → 40 virtual users in 1 min, 0.1 s think time). No npm dependency: `docker run grafana/k6`. Run it under the DB-test lock and clean up with `node scripts/load/keys.js cleanup`.

| Scenario (2026-11-29, laptop → free-tier Supabase) | Calls | ok | `rate_limited` | Errors | p50 | p95 | p99 | Throughput |
|---|---|---|---|---|---|---|---|---|
| `hammer`: 1 key, 150 calls | 150 | 120 | 30 | 0 | 373 ms | 417 ms | 501 ms | 2.7 req/s |
| `load`: ramp to 20 VUs, 3 min | 1333 | 1333 | 0 | 0 | 379 ms | 487 ms | 676 ms | 7.0 req/s |
| `stress`: ramp to 40 VUs, 1 min | 2405 | 1089 | 1316 | 0 | 366 ms | 491 ms | 578 ms | 40 req/s |

Latency per bucket of active VUs, `load`: p95 456 ms (1 VU), 586 ms (≤5), 501 ms (≤10), 472 ms (≤20); `stress`: p95 463 / 488 / 469 / 500 ms at ≤5 / ≤10 / ≤20 / ≤40 VUs. **Breaking point:** none reached. The server never returned an error; latency stayed flat at about 380 ms (two Supabase round trips per call) up to 40 virtual users and 40 req/s. The ceiling is the rate limiter: 9 keys × 120 calls/min = 1080 ok calls/min, which is exactly what `stress` got (1089 ok); every call above it was answered `rate_limited:` quickly, never with an error. One key beyond 120/min: exactly 120 ok, then 30 `rate_limited`, 0 errors.
## Scripts in package.json
`test`, `test:unit`, `test:mutation`, `test:int`, `test:e2e`, `test:all` (= typecheck + lint + test + test:int + test:e2e).
Load tests use k6 from the `grafana/k6` Docker image (no npm dependency). Dev dependencies allowed: `@playwright/test`, `@axe-core/playwright`, `@types/nodemailer`, `fast-check`, `@stryker-mutator/core`, `@stryker-mutator/vitest-runner` (the MCP SDK is already a dependency).

## DAST Security Scan (OWASP ZAP Baseline)
Passive-only black-box scan (spider + passive rules, no active attacks, no login) via Docker against production (`https://dashboard.rhrony05.me` and `/login`). Write outputs to `reports/zap/` (git-ignored):
```bash
mkdir -p reports/zap
docker run --rm -v "$(pwd)/reports/zap:/zap/wrk:rw" ghcr.io/zaproxy/zaproxy:stable \
  zap-baseline.py -t https://dashboard.rhrony05.me -r zap-report.html -J zap-report.json -m 2
docker run --rm -v "$(pwd)/reports/zap:/zap/wrk:rw" ghcr.io/zaproxy/zaproxy:stable \
  zap-baseline.py -t https://dashboard.rhrony05.me/login -r zap-login-report.html -J zap-login-report.json -m 2
```
*(In PowerShell on Windows, use `${PWD}/reports/zap:/zap/wrk:rw`.)*
Summary findings and header checks are recorded in `docs/security/2026-11-29-zap-baseline.md`.
