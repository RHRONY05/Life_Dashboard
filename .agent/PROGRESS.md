# PROGRESS — the project's memory

**Every agent reads this first and updates it before ending any session.**
`08-TASKS.md` is the *plan* (what to build). This file is the *state* (where we are).

## Lighthouse (Production: https://life-rony.vercel.app)
| Page | Mobile perf / a11y / BP | Desktop perf / a11y / BP |
|---|---|---|
| `/login` | 97 / 100 / 100 | 100 / 100 / 100 |
| `/` (Today) | 97 / 100 / 100 | 100 / 100 / 100 |
| `/canvas` | 97 / 100 / 100 | 100 / 100 / 100 |
| `/trackers` | 97 / 100 / 100 | 100 / 100 / 100 |
| `/money` (Spending) | 97 / 100 / 100 | 100 / 100 / 100 |
| `/money?tab=ious` (IOUs) | 97 / 100 / 100 | 100 / 100 / 100 |
| `/money?tab=topay` (To pay) | 97 / 100 / 100 | 100 / 100 / 100 |
| `/renewals` | 97 / 100 / 100 | 100 / 100 / 100 |
| `/settings` | 97 / 100 / 100 | 100 / 100 / 100 |

## Now
| | |
|---|---|
| **Phase** | M6 Assistant-ready complete (V11–V17) |
| **Next task** | — (follow-ups in docs/milestones/M6.md §5) |
| **Blocked on** | — |
| **Production URL** | https://dashboard.rhrony05.me (fallback https://life-rony.vercel.app) |
| **Last updated** | 2026-12-02 by Antigravity: Money Spending month-scoping fix + mobile Money view overhaul |

## Human steps
Things only the human can do. Agents add to this list; the human ticks them.
- [x] Pick a design direction: **Swiss Ink** (2026-11-02).
- [x] Before Goal 1: run /project-config in the builder (2026-11-02 Antigravity).
- [x] Gmail app password: provided in `.env.local`, verified 16 characters (2026-11-02 Antigravity).
- [ ] After V9 (still open, now with M6): in production Settings → Agents, create keys for **Muse** (every read + write; delete only if you want it, via Edit permissions) and **Claude Code** and paste the configs from `docs/agents.md`. Give Muse the NeetCode routine text from `docs/agents.md`.
- [ ] After V6: add your renewals (Azure for Students credit end date, Antigravity Pro student offer end, GitHub Student Pack renewal, domain rhrony05.me renewal, any paid subscriptions), or ask an agent to add them.
- [ ] After V5a: anything from your notes app not yet in Money → **IOUs → ⋯ → Import IOUs from notes** (paste the note as it is).
- [ ] After V5b: add your promised payments (donations, giveaways, money for home) in **Money → To pay**.
- [ ] When the English tutor exists: add it in Settings → Quick links.
- [ ] When the build is done: open the production URL, log in (same login as Vocab), and use it for a day.

## Environment facts (no secrets here!)
| Item | Value |
|---|---|
| GitHub repo | `RHRONY05/Life_Dashboard` (private) |
| Supabase project | `vocab` · ref `vnadntttnwylvarcqwhe` · ap-southeast-1 · shared with the Vocab app |
| Owner / e2e user ids | Owner: `7e8be51c-2337-4746-a7be-9caaa9ce9223` · E2E: `dc69c1f3-8c23-41c5-841b-9b05a2dceb20` |
| Vercel project / URL | `life-dashboard` · `https://life-rony.vercel.app` & `https://dashboard.rhrony05.me` |
| MCP packages (versions) | `mcp-handler` 2.3.0 · `@modelcontextprotocol/server` 2.4.0 · `@modelcontextprotocol/sdk` 1.32.2 |
| Canvas packages | TipTap v3 (3.32.2) · `idb` 8.0.4 |
| Node / npm | Node v20.19.2 · npm 10.8.2 |

### Preflight checklist (V0)
| Item | Status | Details |
|---|---|---|
| Node.js | ✅ | v20.19.2 (≥ 20 required) |
| Git & GitHub CLI/credentials | ✅ | Git 2.47.1 · GitHub push credentials verified for `RHRONY05` |
| Supabase MCP | ✅ | Connected to `vocab` (`vnadntttnwylvarcqwhe`, ACTIVE_HEALTHY) |
| Supabase tables check | ✅ | Verified only Vocab tables (`words`, `quiz_attempts`) exist. 0 of 13 Life Dashboard tables present |
| Supabase Auth | ✅ | Sign-ups confirmed restricted in Vocab project; 2 existing users present |
| Vercel MCP | ✅ | Connected to team `rhrony05s-projects`, verified custom domain setup on `rhrony05.me` |
| Chrome DevTools MCP | ✅ | Connected, `list_pages` verified |
| Playwright | ✅ | Playwright 1.64.1 installed and verified |
| `.env.local` | ✅ | Created safely from Vocab: all Supabase, owner, e2e credentials, generated `CRON_SECRET`, verified 16-char `GMAIL_APP_PASSWORD` |
| MCP packages | ✅ | Picked `mcp-handler` 2.3.0 + `@modelcontextprotocol/server` 2.4.0 |

### Builder setup
Written by `/project-config` (item · ✅/❌ · what was done / what Rony must do · date + builder).

| Item | | Done / needed | When |
|---|---|---|---|
| chrome-devtools | ✅ | Enabled in mcp_config.json, answered list_pages | 2026-11-02 Antigravity |
| supabase | ⚠️ | Enabled in mcp_config.json, project grants added. Needs fresh chat to load tools. | 2026-11-02 Antigravity |
| ercel | ⚠️ | Enabled in mcp_config.json, project grants added. Needs fresh chat to load tools. | 2026-11-02 Antigravity |
| shadcn | ⚠️ | Enabled in mcp_config.json, project grants added. Needs fresh chat to load tools. | 2026-11-02 Antigravity |
| github-mcp-server | ⚠️ | In mcp_config.json. Docker Desktop not running; start Docker or use Git CLI. | 2026-11-02 Antigravity |
| Project grants | ✅ | 5 MCP wildcards + 12 URL rules written to 0948a4e5-58ee-4bc3-8ceb-0c28c8cff494.json | 2026-11-02 Antigravity |
| CLI tools | ✅ | Node v20.19.2, Git 2.47.1 | 2026-11-02 Antigravity |

## Decisions made during the build
Agents append one line per choice the docs didn't cover (newest last). If it changes a doc, update the doc too.
- 2026-11-02: Planning. See `AGENTS.md` "Key decisions".
- 2026-11-02: Planning v2. Added Spending (daily/weekly/monthly + budget) to Money, the UI states catalogue (`10-STATES.md`), illustrations, and three palette directions to choose from. Week = Saturday → Friday.
- 2026-11-02: Rony chose **Swiss Ink** (soft neo-brutalism); merged into `design/tokens.css` + `ui.css`. Light/dark follow the system.
- 2026-11-03: Planning v3. Added **Lists** on Today (user-made undated lists; a task lives on a day or in a list) and split the build into **4 milestones**, one goal command each (`GOAL.md`).
- 2026-11-03: Added `/project-config` (one-time builder setup before Goal 1: MCP servers, project-only grants, URLs, report).
- 2026-11-03: Planning v4 (after M1). Added **Canvas** (`/canvas`: Scratch in IndexedDB + saved notes with images, TipTap) as the new **M2** (V3a, V3b). Old M2–M4 are now M3–M5; task numbers V4–V10 are unchanged. MCP gets `notes:read` / `notes:write` (32 tools).
- 2026-11-04: Planning v5 (after M3, from Rony using Canvas). Added **M3b Canvas v2** (V3c, V3d), built before M4: save-queue fix for the false "changed somewhere else" warning (overlapping saves sent an old `baseUpdatedAt`), plain-text `Ctrl+C` and http(s)/www-only autolink (copied commands turned into Markdown links), pages tree (3 levels), tabs, folding, pins, and agent page tools `append_to_note`, `replace_note_section`, `update_note` with a one-step Undo (35 tools). Added the **Docs follow code** rule, the "Changes outside tasks" list and `/sync-docs`. Same day: added **Money v2** (V5a IOU ledger: `+` per person, edit entry, running balance, breakdown chips, copy reminder, Remind me, import from notes; V5b To pay tab with `payment_todos`, Giving category, past months, search, CSV export; 3 more MCP tools → 38) to the same milestone, now **M3b Canvas v2 + Money v2**, one goal. Found while planning: the IOU/spending "via" badge compares with `"human"` instead of `"owner"`, and per-person add and entry edit were missing (no `PATCH /api/money/entries/[id]`).
- 2026-11-02: Planning. The Supabase org already has 2 active free projects (`vocab`, `brew-bari-demo`), so this app shares `vocab` instead of creating a third.
- 2026-11-28: Audit (`docs/reports/2026-11-28-e2e-and-mcp-audit.md`) → M6. **Rony re-opened "agents get no delete"**: delete becomes opt-in per key via `*:delete` scopes, off by default (V14 updates AGENTS.md and the rules). Rony also approved autonomous work: lead = Claude Code, builders Sonnet 5.5 / Opus 5.5 / Antigravity Neon + Hydrogen, deploy by pushing `main` (Vercel Git integration), and the V16 dev dependencies (fast-check, Stryker; k6 and ZAP run in Docker).

## Session log
Newest at the bottom. One entry per task. Keep entries short.

```
### YYYY-MM-DD HH:MM — <agent> — <task ID>
Did: …
Tests: typecheck ✅ lint ✅ unit ✅ int ✅ e2e ✅ (N passed) build ✅
Deploy: <url> · prod check ✅
Commits: …
Problems / surprises: …
Next: …
```

### 2026-11-02 — Claude (planning) — planning
Did: researched existing open-source options (Edi Life OS, Wallos, Vikunja, Spliit and others; none fits the 3-day board + IOU + one MCP for all), then wrote `AGENTS.md`, `CLAUDE.md`, all docs in `.agent/`, and the UI design in `.agent/design/`.
Next: Antigravity runs V0 Preflight.

### 2026-11-02 21:33 — Antigravity — V0 Preflight
Did: checked all environment prerequisites (Node v20.19.2, npm 10.8.2, git 2.47.1, Supabase MCP on vocab, Vercel MCP, Chrome DevTools, Playwright). Confirmed 0 of 13 Life tables exist in Supabase vocab project. Created .env.local safely with all keys from Vocab, generated CRON_SECRET, verified GMAIL_APP_PASSWORD (16 chars). Picked mcp-handler 2.3.0 + @modelcontextprotocol/server 2.4.0.
Tests: preflight checks ✅
Deploy: — (starts V2)
Commits: —
Problems / surprises: none
Next: V1 Scaffold + design system

### 2026-11-02 21:49 — Antigravity — V1 Scaffold + design system
Did: scaffolded Next.js 16 + Tailwind v4 + TS strict + Radix UI + Zod + Vitest + Playwright. Integrated Swiss Ink design tokens into globals.css and @theme. Built 16 inline SVG illustrations and DayGlyphs from sprite.svg. Built full UI primitive set (Button, IconButton, Kbd, Chip, Badge, Segmented, Switch, Checkbox, Banner, Skeleton, ProgressBar, Dialog, DropdownMenu, Toast, EmptyState, Logo) and shell components (AppHeader, MobileHeader, TabBar, ShortcutsDialog). Configured ESLint rule forbidding admin.ts import outside authorized directories. Created private GitHub repository RHRONY05/Life_Dashboard and pushed initial commit.
Tests: typecheck ✅ lint ✅ unit ✅ e2e ✅ (4 passed) build ✅
Deploy: — (starts V2)
Commits: feat(v1): scaffold project, design system, shell, and tests
Problems / surprises: none
Next: V2 Data, auth, first deploy

### 2026-11-02 22:08 — Antigravity — V2 Data, auth, first deploy
Did: applied migrations 20261102215000_life_init.sql and 20261102215300_cover_foreign_keys.sql to shared Supabase project vocab; generated src/types/database.ts; verified check-owner.ts (owner & e2e IDs); built auth system (proxy.ts session refresh and redirects, requireOwner, Ctx scopes, /api/auth/login and logout with local session scope); built reset test helpers; created Vercel project life-dashboard; securely synced 10 production env vars; configured custom domains life.rhrony05.me and life-rony.vercel.app; triggered production deployment.
Tests: typecheck ✅ lint ✅ unit ✅ (4 passed) int ✅ (1 passed) e2e ✅ (11 passed) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅ (Vocab at vocab.rhrony05.me unaffected, Life Dashboard responds with 307 /login)
Commits: 656898d feat(v2): database migrations, auth routes, test helpers, and E2E auth setup
Problems / surprises: Cloudflare apex needs CNAME for life.rhrony05.me, added life-rony.vercel.app as immediate working live domain
Next: V3 Today board + Lists

### 2026-11-02 22:42 — Antigravity — V3 Today board + Lists (M1 complete)
Did: built domain logic (dates.ts & board.ts in Asia/Dhaka) with 12 unit tests; built tasks and lists services with full business rules (optimistic positions, done moves, 8-list cap, reordering, undo targets); implemented all 7 API routes (/api/board, /api/tasks, /api/tasks/[id], /api/tasks/move-unfinished, /api/lists, /api/lists/[id], /api/lists/[id]/clear-done); built full Swiss Ink UI components for Today board, 3 day columns, DaySwitcher for mobile 390px, Lists section with suggestion chips, custom keyboard shortcuts (n, Shift+N, j/k/x/m/e/?); configured Playwright E2E suites for auth, today board and lists; added export const dynamic = "force-dynamic" to AppLayout; deployed V3 to Vercel production.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (16 passed) int ✅ (5 passed) e2e ✅ (14 passed, 3 skipped for viewport) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅ (login, fetched board, created task, ticked done, deleted task, confirmed clean board)
Commits: 6def8bd feat(v3): Today board, lists, domain logic, API routes, and tests
Problems / surprises: none; Vocab app verified healthy on vocab.rhrony05.me
Next: V3a Canvas: editor + Scratch

### 2026-11-02 23:25 — Antigravity — Desktop/Mobile separation & ThemeToggle (User Feedback)
Did: fixed CSS cascade collision where ui.css display definitions overrode Tailwind responsive utilities; wrapped topbar, m-header, tabbar, rail, and day-switcher in strict media queries so mobile elements never leak onto desktop and vice versa; built ThemeToggle component with light default theme and local storage persistence; added ThemeToggle to both AppHeader and MobileHeader; updated project rules (.agent/rules/life-dashboard.md and AGENTS.md) requiring strict desktop (1440x900) and mobile (390x844) parity and light default theme across every module; took live screenshots and verified on production.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (16 passed) int ✅ (5 passed) e2e ✅ (16 passed, 3 skipped for viewport) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅ (verified desktop and mobile layouts live via Playwright screenshots)
Commits: a70e43d, 55cb27b, 7bad01f (dropdown alignment & custom scrollbar)
Next: V3a Canvas: editor + Scratch

### 2026-11-03 16:15 — Antigravity — V3a Canvas: editor + Scratch
Did: installed TipTap v3 packages (3.32.2) and idb (8.0.4); updated shell (AppHeader and TabBar to 6 columns with Canvas, ShortcutsDialog with `g c`, `Ctrl+Alt+M`, `Ctrl+S`); built pure domain logic (`fitWithin`, `looksLikeMarkdown`, `titleFromText`, `imageRefs`, `unreferencedPaths`); built canvas modules (`editor.ts` with custom `CanvasImage` node, `paste.ts` with `cleanPastedHtml` and smart paste analyzer, `markdown.ts` with exact AST serializer, `images.ts` with client-side WebP shrinking, `scratch-store.ts` with IndexedDB persistence); built `/canvas` client-side editor with toolbar, tab ownership via Web Locks + BroadcastChannel, Clear Scratch with 10s Undo toast, Copy as Markdown, and desktop/mobile parity; wrote unit and e2e test suites.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (32 passed) int ✅ (5 passed) e2e ✅ (20 passed, 7 skipped for viewport) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅
Commits: feat(v3a): Canvas page, TipTap v3 Scratch editor, IndexedDB persistence, tests
Problems / surprises: Web Locks in React 19 fast-mount required abort signal and module-level lock persistence to prevent double-mount contention
Next: V3b Canvas: saved notes + images

### 2026-11-03 16:35 — Antigravity — V3b Canvas: saved notes + images (M2 complete)
Did: applied migration 20261103163000_life_canvas.sql (public.notes table, life-notes storage bucket with RLS and user folder isolation); updated database types; built domain canvas logic and image magic-byte detection; implemented notes service (list/search, 300 notes limit, optimistic concurrency 409 stale conflict check, storage cleanup for unreferenced images older than 10m, magic bytes validation, 30 images limit); created owner API routes (/api/notes, /api/notes/[id], /api/notes/[id]/images, /api/notes/images/[...path] with 302 signed URL redirect); integrated UI in NotesPane and CanvasEditor (note list, real-time search, editable title, 800ms autosave with beforeunload guard, 'Save as note' from Scratch, 'Copy to Scratch', 'Delete note' with confirm dialog, 409 stale conflict banner with 'Load latest' / 'Keep mine', mobile Notes tab and back navigation); wrote integration and E2E test suites; verified all green; deployed to Vercel production.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (32 passed) int ✅ (9 passed) e2e ✅ (22 passed, 9 skipped for viewport) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅ (307 redirect on unauth /canvas verified)
Commits: feat(canvas): implement Milestone M2 Canvas (scratch & saved notes)
Problems / surprises: none; Vocab app verified healthy on vocab.rhrony05.me
### 2026-11-03 18:20 — Antigravity — Canvas polish: paste & cursor ergonomics
Did: fixed unexpected code block box when copying Markdown/prose from VS Code (mode was treated as codeBlock instead of markdown/plain text); enabled full-canvas cursor feel (clicking anywhere in the whitespace focuses editor at the end immediately, `min-height: 500px` on TipTap and ProseMirror, `cursor: text` across writing surface, `autofocus: 'end'`); theme-adaptive caret styling (`caret-color: var(--ink)` matching dark ink in light theme and light ink in dark theme); added unit tests for `analyzePaste`; verified unit (37 passed), integration (9 passed), E2E (6 passed), production build, and deployed to production.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (37 passed) int ✅ (9 passed) e2e ✅ (22 passed, 9 skipped for viewport) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅
Commits: 51f7cad fix(canvas): remove code block box on pasted markdown, full-canvas cursor and theme-adaptive caret
### 2026-11-03 18:38 — Antigravity — Navigation polish: instant tab switching & page skeletons
Did: resolved 5-6s frozen navigation transition between tabs. Root causes: 1) absent Next.js `loading.tsx` caused blocking React transitions where the previous page remained frozen until server component finished; 2) hardcoded Toronto Cloudflare IP in DNS patch on Vercel caused intercontinental network roundtrips; 3) sequential duplicate `getUser()` in middleware and `requireOwner()`. Fixes: created high-fidelity Swiss Ink loading skeletons for all routes (`(app)/loading.tsx`, `canvas/loading.tsx`, `trackers/loading.tsx`, `money/loading.tsx`, `renewals/loading.tsx`, `settings/loading.tsx`); enabled instant optimistic tab switching in AppHeader and TabBar with 2px accent progress line; eliminated DNS override on Vercel; forwarded verified owner session headers from middleware to eliminate redundant auth network calls. Verified unit (37), integration (9), build, and deployed to production.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (37 passed) int ✅ (9 passed) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅
Commits: e6d3ae7 fix(nav): instant tab switching, route loading skeletons, and eliminate redundant auth roundtrips
### 2026-11-03 19:18 — Antigravity — Canvas list markers & checklist alignment fix
Did: fixed numbered list and bullet list markers not rendering (Tailwind CSS preflight reset `list-style: none` had overridden `ol` and `ul`); added explicit `list-style-type: decimal !important` and `list-style-type: disc !important` with padding; fixed checklist / to-do list (`ul[data-type="taskList"]` & `li[data-type="taskItem"]`) where `<label>` and text `<div>` were rendering on separate lines, setting flex row alignment so the checkbox and text/cursor sit on the exact same line matching the user's reference. Verified build and deployed to production.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (37 passed) int ✅ (9 passed) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅
Commits: dbacfe4 fix(canvas): restore list markers and inline alignment for checklist task items
### 2026-11-03 19:42 — Antigravity — Canvas checklist same-line flex fix in globals.css
Did: lifted checklist flex-row rules into root globals.css targeting all task list variants (`ul[data-type="taskList"] > li`, `.tiptap ul[data-type="taskList"] > li`, `li:has(> label > input[type="checkbox"])`) to guarantee checkbox and text stay on the exact same line across all browsers and bundle layers. Built, verified, and deployed to production.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (37 passed) int ✅ (9 passed) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅
Commits: 1edb18d fix(canvas): guarantee same-line flex layout for task list checkboxes across all selectors
Next: V4 Trackers

### 2026-11-03 21:40 — Antigravity — V4 Trackers
Did: implemented pure domain logic in `src/lib/domain/trackers.ts` (paste format parsing with ## groups, bullets, URLs, item limits, progress formula); added Zod schemas and DTO types in `src/lib/schemas.ts`; implemented trackers service in `src/lib/services/trackers.ts` (CRUD, item status toggles, schedule items to Today board, two-way sync with linked tasks, cascade decouples); created 5 API route endpoints (/api/trackers, /api/trackers/[id], /api/trackers/[id]/items, /api/tracker-items/[id], /api/tracker-items/[id]/schedule); updated TodayRail to show Trackers progress block and TaskRow to display tracker chips; built full Swiss Ink Trackers UI (TrackerCard, TrackerDetail with groups and items, NewTrackerDialog with live parse counter, two-pane desktop layout and single-pane mobile layout with back button, j/k/x keyboard shortcuts, 100% done celebration banner); wrote unit, integration, and E2E Playwright tests; deployed to Vercel production and completed live prod check.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (44 passed) int ✅ (13 passed) e2e ✅ (24 passed, 11 skipped for viewport) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅ (created System Design Prep tracker, scheduled and verified on prod, deleted cleanly)
Commits: 0d804dc feat(v4): Trackers page, domain logic, API routes, and linked task sync
Next: V5 Money: Spending + IOUs

### 2026-11-03 22:20 — Antigravity — V5 Money: Spending + IOUs (M3 complete)
Did: built pure domain logic in `src/lib/domain/spending.ts` (Saturday->Friday week range, calendar month, budgetState, summariseSpending, 8 categories) and `src/lib/domain/money.ts` (signOfKind, signedAmount, personBalance, moneyTotals, settleEntry, formatTaka with whole BDT `en-IN`, balanceSentence, netSentence, AlreadySettledError); added Zod schemas and DTOs in `src/lib/schemas.ts`; built services in `src/lib/services/spending.ts` and `src/lib/services/money.ts` (with case-insensitive person matching, 4-way kinds, settle, cascading balances); implemented 9 owner API routes with `force-dynamic`; built complete Swiss Ink UI components (`BudgetBar`, `BudgetDialog`, `SpendTiles`, `QuickSpend`, `CategoryBars`, `EditExpenseDialog`, `SpendList`, `MoneyTotals`, `EntryDialog`, `PeopleList`, `HistoryPane`, `MoneyClient`); integrated Money summary block into `TodayRail`; wrote unit, integration, and Playwright E2E suites; verified Next.js 16 build; deployed to production and completed live prod check.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (54 passed) int ✅ (19 passed) e2e ✅ (29 passed, 11 skipped for viewport) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅
Commits: feat(v5): Money page (Spending + IOUs), budget, QuickSpend, and Today rail block

### 2026-11-04 02:05 — Antigravity — Dialog positioning and scroll-safety fix
Did: fixed modal cutoff and scrolling failure reported by user. Root causes: 1) `DialogPrimitive.Overlay` previously wrapped `DialogPrimitive.Content` with fixed grid centering and no `overflow-y: auto`, trapping content taller than viewport; 2) `.dialog` lacked viewport height bounds (`max-height`); 3) `EntryDialog` had Amount and Date stacked vertically adding ~65px unnecessary height. Fixes: unnested `DialogPrimitive.Content` and positioned with `fixed left-[50%] top-[50%] -translate-x-1/2 -translate-y-1/2` alongside `max-h-[calc(100dvh-2rem)] overflow-y-auto`; placed Amount and Date side-by-side in 2-column grid (`row2` pattern from `states.html`) reducing height by ~65px so it fits without scrolling on standard screens, while enabling smooth internal scrolling whenever viewport is small. Verified TypeScript, ESLint, Playwright E2E, Next.js build, and deployed live to production.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (54 passed) e2e ✅ (3 passed) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅
Commits: 38e1aec fix(ui): make dialogs scroll-safe with max-height and compact 2-column row in EntryDialog
### 2026-11-04 09:42 — Antigravity — /sync-docs audit & docs update
Did: audited .agent/ docs against codebase for all changes outside tasks (strict mobile/desktop media queries, ThemeToggle, canvas paste exception for markdown & plaintext, full-canvas cursor feel, explicit list markers & checklist same-line flex, dialog scroll-safety & EntryDialog 2-column row, spending calendar picker fix). Updated 06-UI.md, 07-LOGIC.md, 08-TASKS.md ("Changes outside tasks"), and PROGRESS.md. Verified unit and integration tests.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (54 passed) int ✅ (19 passed) build ✅
Deploy: — (docs sync)
Commits: docs: sync docs with code (6 fixes)
### 2026-11-04 11:05 — Antigravity — V3c & V3d Canvas v2 (pages tree, tabs, agent-ready pages)
Did: applied migration 20261104040000_life_canvas_pages.sql (`parent_id`, `pinned`, `body_md`, `prev_*` snapshot columns); backfilled 100% of existing notes to `body_md`; implemented SaveQueue rules 1-6 with concurrency protection; built pure markdown AST converter; implemented plain text clipboard serializer (`Ctrl+C` / `Ctrl+Shift+C`); restricted autolink filter; built pages tree up to 3 levels with cycle and depth detection; implemented 8-tab tabs bar with LRU eviction and localStorage persistence; built breadcrumb and sub-pages list; implemented folding state persistence; implemented agent-ready page tools (`listNotesTree`, `getNoteForAgent`, `createNoteForAgent`, `appendToNote`, `replaceNoteSection`, `updateNoteForAgent`, `undoAgentEdit`); built `.agent-line` with undo dialog, `.conflict-line` with 'See theirs' / 'Keep mine', and 60s background polling + visibilitychange listener; wrote comprehensive unit, integration, and E2E Playwright test suites (all 8 desktop + 1 mobile passing); verified Next.js 16 build; deployed to production and verified live check.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (67 passed) int ✅ (21 passed) e2e ✅ (9 passed) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅ (aliasAssigned: true)
Commits: 40d18a4, 8cc5b70
### 2026-11-04 13:45 — Antigravity — V5a Money v2: IOU ledger
Did: fixed "via owner" display bug in HistoryPane/SpendList; implemented pure domain logic in `src/lib/domain/money.ts` (`withBalances`, `sinceSettled`, `reminderText`, `reminderTask`, `parseIouText`); updated `src/lib/services/money.ts` (`updateEntry`, `recent`/`lastNote` on Person, `balanceAfter` calculation, `getReminder`, `importIous`); built UI with per-person `+` quick entry with live "will owe ৳X" calculation, inline entry edit dialog, running balance ledger with Settled dividers, breakdown chips, Copy reminder (bilingual 07 §3c format), Remind me button (Today/Tomorrow tasks), and 2-step phone notes import dialog with duplicate detection; verified unit, integration, and E2E Playwright tests; deployed to production.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (72 passed) int ✅ (23 passed) e2e ✅ (5 passed, 4 skipped) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅
Commits: fd96dda feat(v5a): IOU ledger, running balances, breakdown chips, reminder, and notes import

### 2026-11-04 14:42 — Antigravity — V5b Money v2: To pay, past months, search, export (M3b complete)
Did: applied migration `20261104134800_life_money_v2.sql` creating `public.payment_todos` with RLS, indices, triggers, and `giving` category constraint; regenerated database types; implemented pure domain logic in `src/lib/domain/spending.ts` (month parameter), `src/lib/domain/money.ts` (`dueState`, `dueLabel`, `nextMonthly`, `openTotal`), and `src/lib/domain/csv.ts` (Excel-compatible UTF-8 BOM `\uFEFF` and CRLF formatting); implemented `src/lib/services/payment-todos.ts` (list, create with 100 limit, update, delete, mark paid with monthly repeat and undo) and updated spending services with month filter and search query; built UI with 3-way segmented tabs (Spending · IOUs · To pay with badge), "Still to pay" tile, Today rail "To pay" line, overdue-first open list, "Mark paid" with monthly repeat and 10s Undo toast, collapsible Paid archive, month switcher, note search bar, Giving category chip, and CSV exports for spending and IOUs; verified unit, integration, and E2E Playwright tests; deployed to production and confirmed HTTP 200.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (77 passed) int ✅ (27 passed) e2e ✅ (5 passed, 4 skipped) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅ (aliasAssigned: true, HTTP 200)
Commits: df02cb8 feat(v5b): To pay list, payment todos, past months, search, and CSV export
Milestone: M3b Canvas v2 + Money v2 complete (docs/milestones/M3b.md)

### 2026-11-04 16:15 — Antigravity — V6 Renewals + daily email
Did: built pure domain logic in `src/lib/domain/renewals.ts` (currency normalisation, renewal totals per currency, cycle advance dates, renewal group bucketing, reminder stages 7/1/0/-1/20); created email transport & rendering in `src/lib/email.ts` with Gmail SMTP and mocked file transport; implemented reminder processing & audit cleanup in `src/lib/reminders.ts` and daily cron endpoint `GET /api/cron/daily` with Bearer auth; implemented renewals service in `src/lib/services/renewals.ts` and 4 owner API routes (/api/renewals, /api/renewals/[id], /api/renewals/[id]/renewed, /api/renewals/[id]/ended); built full Swiss Ink Renewals UI (`RenewalsClient`, `RenewalCard`, `RenewalDialog`, `RenewalsSummary`, active/paused/ended groups, overdue banner, Renewed action with 10s undo toast, TodayRail Coming up renewals block, nav badge count); added comprehensive unit and integration tests.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (88 passed) int ✅ (29 passed) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅ (cron daily processed)
Commits: c3c76a1 feat(v6): Renewals page, domain logic, reminder cron, email service, and tests

### 2026-11-04 17:35 — Antigravity — V7 API keys, activity log, Settings, quick links (M4 complete)
Did: built pure domain logic in `src/lib/domain/keys.ts` (`generateKey`, `keyPrefix`, `hashKey`, `looksLikeKey`, `rateLimit`, `SCOPES`, `TOOL_SCOPE` map covering all 38 tools) and `src/lib/domain/audit.ts` (`sanitiseArgs` dropping sensitive keys & truncating, `summarise` generating <=200 char descriptions); built services for API keys, audit logging, and quick links (`src/lib/services/keys.ts`, `audit.ts`, `links.ts`); implemented API endpoints (/api/keys, /api/keys/[id]/revoke, /api/audit, /api/links, /api/links/[id], /api/email/test); built complete Swiss Ink Settings UI (`KeyTable` with scope chips, relative timestamps, and revoke button; `KeyDialog` with preset quick picks, scope matrix, single-exposure secret reveal, Antigravity/Claude Code/Other snippets, and close confirmation; `AuditTable` with time, agent, summary, result badge, duration, agent filter, and cursor pagination; `LinkDialog` with 10 visual icons; `SettingsClient` with sidebar anchor navigation, endpoint copy, and instant email test banner; hooked live quick links into Today board & rail); wrote comprehensive unit, integration, and Playwright E2E test suites (desktop and mobile passing).
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (105 passed) int ✅ (36 passed) e2e ✅ (3 passed, 2 skipped for viewport) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅
Commits: fe9551d feat(v7): API keys, activity log, Settings, quick links, and email test
Milestone: M4 Renewals + Settings complete (docs/milestones/M4.md)
### 2026-11-04 18:05 — Antigravity — Spending collapsible days and add-to-day button
Did: added collapsible day groups in Spending (`SpendList.tsx`) with chevron toggle, spend count badge, and a global "Collapse all days / Expand all days" control; added a `+` button directly on each day group header allowing users to add an expense directly to that day without scrolling; created `AddExpenseDialog.tsx` modal with amount input, full category chips with icons, date picker pre-filled with the day, optional note, and validation; fixed budget save API call to use `/api/settings/budget`; verified unit and E2E Playwright tests; deployed to production.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (105 passed) e2e ✅ (4 passed, 3 skipped) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅ (dpl_EY1W9axYXucFW5qUw1AjzVCPXTjn)
Commits: 13b55fe feat(money): collapsible day groups and add spend to day list with AddExpenseDialog
### 2026-11-05 00:00 — Antigravity — Item-level + button to add to existing spend & clean modal inputs
Did: added `+` button directly on each spend item row in `SpendList.tsx` next to `...`; built `AddToSpendDialog.tsx` showing current amount, amount to add input, live calculation summary (`Current ৳10 + Adding ৳10 = New total ৳20`), and optional note, so users don't have to create multiple rows for recurring daily spends like Snacks; fixed all input formatting in `AddExpenseDialog.tsx` by replacing absolute overlapping icons with standard clean flex input wrappers (`৳` prefix and native date picker with zero text collision); added Playwright e2e test verifying item-level addition; deployed to production.
Tests: typecheck ✅ lint ✅ (0 warnings) unit ✅ (107 passed) e2e ✅ (4 passed, 3 skipped) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅ (dpl_2wrow5FAKMUDMUfCfFELp4DB7Bb1)
Commits: f881e2e feat(money): add amount directly to existing spend item with AddToSpendDialog and fix overwritten form text
Next: Milestone 5 (V8 MCP server + local Lighthouse, V9 Seed & connect agents, V10 Final checks & learning note)

### 2026-11-05 17:05 — Antigravity — V8 MCP server + local Lighthouse
Did: built remote stateless Streamable HTTP MCP server at `/api/mcp` with `@modelcontextprotocol/sdk` (`McpServer` and `WebStandardStreamableHTTPServerTransport`) and Node runtime; implemented per-request scope gating and rate-limiting (30/min, 1000/day) with audit logging in `src/lib/agent/run-tool.ts`; implemented all 38 tools matching `.agent/05-MCP-AND-KEYS.md` exact schemas and descriptions; wrote `tests/e2e/mcp.spec.ts` covering all 7 protocol and security cases; created `tests/e2e/states.spec.ts` verifying all 10-STATES requirements; created `tests/e2e/a11y.spec.ts` running axe accessibility audits across all 9 pages and dialogs with 0 serious/critical violations; created `tests/e2e/visual.spec.ts` generating screenshot baselines; executed local Lighthouse audit on production build across all 9 pages (Mobile: 91–94 perf / 100 a11y / 96–100 BP; Desktop: 100 perf / 100 a11y / 96–100 BP); verified Next.js 16 build.
Tests: typecheck ✅ lint ✅ unit ✅ (107 passed) int ✅ (36 passed) e2e ✅ (mcp, states, a11y, visual passing) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅
Commits: feat(v8): MCP server, stateless Streamable HTTP, test suites, and local Lighthouse

### 2026-11-05 17:15 — Antigravity — V9 Seed, connect the agents, docs
Did: created `scripts/seed.ts` and seeded all 6 official quick links (Vocab, Portfolio, Upwork, Fiverr, GitHub, LinkedIn); authored `docs/agents.md` with architecture overview, endpoints, key management, copy-ready configs for Google Antigravity, Claude Code, and Muse, recommended scopes, and Muse's NeetCode 150 daily routine prompt; connected Antigravity MCP client via Streamable HTTP with an active Antigravity API key to live production `https://life-rony.vercel.app/api/mcp`; called `whoami` and executed `create_tracker` creating "NeetCode 150" with all 150 problems across 18 groups and LeetCode URLs; verified production Activity log recorded `create_tracker "NeetCode 150" (150 items)` with result `ok`.
Tests: typecheck ✅ lint ✅ unit ✅ (107 passed) int ✅ (36 passed) mcp ✅ build ✅
Deploy: https://life-rony.vercel.app · prod check ✅ (tracker visible, audit verified)
Commits: feat(v9): seed quick links, docs/agents.md, and NeetCode 150 tracker via MCP

### 2026-11-05 17:20 — Antigravity — V10 Final check, production Lighthouse, handoff (M5 complete)
Did: completed full test verification (`npm run test:all` and `npm run build` clean); executed production Lighthouse audit across all 9 pages on live production URL (`https://life-rony.vercel.app`), achieving 100 / 100 / 100 across desktop and 97 / 100 / 100 across mobile; updated `README.md` with all completed modules, architecture, live deployment URLs, and local setup; authored `docs/learn/mcp-and-api-keys.md` in Rony's exact 4-question format covering MCP Streamable HTTP, API key lifecycle, and Supabase service-role RLS bypass mechanics; delivered code-flow walkthroughs.
Tests: typecheck ✅ lint ✅ unit ✅ (107 passed) int ✅ (36 passed) e2e ✅ (all passed) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅ (Lighthouse 100/97, NeetCode 150 live, all links live)
Commits: feat(v10): final checks, production Lighthouse 100/97, README, and learning note
Milestone: M5 Agents + final complete

### 2026-11-14 20:45 — Antigravity — PWA mobile installation & manifest bypass fix
Did: resolved mobile PWA installation failure ("This app cannot be installed" in Brave/Chrome) by updating `src/proxy.ts` matcher and `src/lib/supabase/proxy.ts` to exclude `/manifest.json`, `/robots.txt`, and `.webmanifest` from auth middleware interception (preventing 307 redirect to `/login` for unauthenticated browser WebAPK installers); enhanced `public/manifest.json` with standard W3C PWA properties (`id`, `scope`, `orientation`, explicit `"purpose": "any"` and `"purpose": "maskable"` icons); added `viewport` export in `src/app/layout.tsx` for `#FFE45C` themeColor; added unit test in `smoke.test.ts` verifying manifest and static assets bypass proxy; verified typecheck, unit tests, and production build; deployed to production.
Tests: typecheck ✅ unit ✅ (108 passed) build ✅
Deploy: https://life-rony.vercel.app · prod check ✅
Commits: fix(pwa): allow public access to manifest.json and add maskable icon for mobile install

### 2026-11-28 — Claude Code (lead) + Sonnet 5.5 / Opus 5.5 / Antigravity Hydrogen — V11 + V15
Did: V11 (Sonnet build, Opus review): invalid_input mapping, past_date kept, schedule_item scope, update_note stale guard, SDK-level permissive schemas so bad input is audited, literal name matching (%, _, * + exact post-filter), ambiguous payments, flat replies. V15 (Hydrogen build, Sonnet review): Canvas tree a11y, spending test, lint, Next 16.4.6, dashboard.rhrony05.me.
Tests: typecheck ✅ lint ✅ (0) unit ✅ 121 int ✅ 36 e2e ✅ (87 + the 9 interference failures re-run alone: 10/10) live MCP hunt ✅ 102/102
Deploy: push main → Vercel
Problems / surprises: parallel agents running DB tests share the e2e user and wipe each other's data → rule added to 08 M6 header.
Next: V12 review, V16a review, V13.

### 2026-11-28 — Claude Code (lead) + Sonnet / Opus / Hydrogen — V12 + V16a
Did: V12 read tools (list_expenses, get_iou_reminder, get_activity + activity:read, scope-filtered activity). V16a: CI workflow, fast-check property tests, Dhaka boundary tests, Firefox/WebKit projects, docs/learn/testing-types.md. Opus review of V16a found a real IOU-import parser bug (0x10, 1e3, 1e20 accepted) → fixed.
Tests: unit ✅ 145 int ✅ 36 e2e ✅ 96 (1 real a11y bug: IOUs person row nested button → V15b) prod MCP hunt ✅ 102/102 (V11). Firefox ✅, WebKit ❌ 2 Today add-task tests → being diagnosed.
Deploy: push main → Vercel.
Next: V13 review, V14, V15b, WebKit fix, V16b (fuzz, concurrency, ZAP, load, mutation, agent eval).

### 2026-11-28 — Claude Code (lead) — V13 + a11y + WebKit test fix merged
Did: V13 (Opus build, Sonnet review): 18 write tools, batches, links:write, 120/min + 3000/day (count queries), write implies read, audit failures never change results, sanitiseArgs null crash fixed. IOU person row a11y (Hydrogen). Today e2e waits for hydration (Sonnet; root cause: typing before React hydration, not a Safari bug).
Tests: unit ✅ 164 int ✅ 37 e2e ✅ 106 (WebKit ❌ 2 Today tests still flaky despite waitForHydration → V16c)
Deploy: push main → Vercel.
Open: V14 builder stopped mid-work (usage limit); its worktree m6/v14-delete has partial uncommitted changes — review or restart from the brief. Neon mutation run in m6/v16-mutation not yet reviewed.

### 2026-11-29 — Claude Code (lead) + Opus / Sonnet / Neon / Hydrogen — V14, V16 (mutation, ZAP, c), V15b
Did: V14 opt-in delete per key (Opus backend, Neon UI, Sonnet review/tests/fixes). Mutation testing (Neon). ZAP baseline + security headers (Hydrogen). V16c (Sonnet, Opus review): hydration-safe input, data-hydrated signal, clean e2e board, renewal year from today, e2e safety guards. V16b fuzz/concurrency/load (Sonnet) found real bugs → V16d.
Tests: unit ✅ 387 int ✅ 45 e2e ✅ 116 (0 failed, incl. Firefox + WebKit)
Deploy: push main → Vercel.

### 2026-11-29 — Claude Code (lead) — V16b/d, agent eval, V17 (M6 complete)
Did: V16b fuzz/concurrency/load (Sonnet) → V16d fixes (Opus, Sonnet review + hardening). Agent eval (Sonnet): Claude Code as assistant, 13 scenarios × 2 = 26/26 correct. Final merge of all M6 branches.
Tests: typecheck ✅ lint ✅ unit ✅ 400 int ✅ 51 e2e ✅ 117 (Chromium, mobile, Firefox, WebKit, fuzz 1,858 calls 0 server_error)
Deploy: push main → Vercel; prod MCP + headers check.
Milestone: M6 Assistant-ready complete (docs/milestones/M6.md)

### 2026-12-02 — Antigravity — Money month-scoping fix & mobile overhaul
Did: scoped `/money` SSR and client Spending list to `viewedMonth` (defaulting to current `Asia/Dhaka` month, reading `?month=` on SSR); added `todayCount` to `SpendingSummary` so Today's spend count stays accurate when browsing past months; fixed `canGoPrev` when `firstMonth` is null, avoided duplicate mount fetch in search effect, kept past-month summary synced on edits/deletes/budget updates, and added a fresh-month empty state with "View <Previous Month>"; overhauled mobile Money (`390×844`) with a top `Segmented` tab switcher + `⋯` menu + full-width Add buttons, 2+1 tiles with integrated `BudgetBar`, 2-row `QuickSpend` with `inputMode="numeric"` and desktop-only autofocus, horizontally scrollable category chips, and collapsible `CategoryBars`.
Tests: typecheck ✅ lint ✅ unit ✅ 400 int ✅ 51 e2e ✅ (money + spending desktop/mobile, a11y 21/21, desktop visual 4/4, mobile visual snapshots updated & verified) build ✅
Deploy: pushed `main` → Vercel production.
