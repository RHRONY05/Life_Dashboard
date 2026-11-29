# Software Testing Types & Quality Assurance

> **Note Type:** Permanent Engineering & Viva Guide  
> **Topic:** Testing Pyramid, Functional & Non-Functional Testing, Automated Suites, Security, Load & Agent Eval  
> **Source Project:** Life Dashboard (`dashboard.rhrony05.me`)  
> **Format:** Rony's 4-Question Standard (1. Core Problem, 2. Mental Model, 3. Code Breakdown, 4. Production Gotchas)

---

## 1. The Core Problem: Why "I Clicked Around and It Worked" Fails

When students build a personal app, they usually test by opening `localhost:3000`, clicking two buttons, and calling it done. That breaks down fast as soon as the app has real money numbers, timezones, auth, and AI agents:

1. **Silent regressions**: You fix mobile padding on `/money`, and accidentally break `BudgetBar` or the desktop Today board. Clicking one page doesn't tell you another page broke.
2. **Timezone & calendar traps**: Life Dashboard runs in `Asia/Dhaka` (UTC+6), while servers and databases store UTC. Specifically between **00:00 and 05:59 Dhaka time (`18:00–23:59 UTC`)**, a naive `new Date().toISOString().slice(0, 10)` reads the previous UTC calendar day and puts tonight's expense into yesterday. Clicking during the afternoon never catches that 6-hour midnight window.
3. **Too many combinations to test by hand**: An IOU parser, a CSV exporter, or a 71-tool MCP server has thousands of edge inputs (quotes, commas, empty strings, Unicode, leap days, revoked keys).
4. **Security & concurrency blind spots**: Clicking as yourself never tests what happens when an unauthenticated caller hits `/api/mcp`, when a read-only agent key tries to write, or when you and an AI agent edit the same note at the exact same second.
5. **Slow manual checks**: If verifying the whole app takes 45 minutes of clicking, you stop verifying before pushing — and bugs ship to production.

The fix is a **layered testing toolbox**: cheap, millisecond checks catch math and type bugs immediately; real-DB and real-browser checks catch wiring and UI bugs; security, load, and agent evaluations catch everything else before Rony relies on the app every day.

---

## 2. The Mental Model

### The Test Pyramid (+ Continuous Quality Rings)

```
                    /\
                   /  \      UAT & Exploratory (human checks, live audits)
                  /----\
                 / E2E  \    Playwright: desktop, mobile, Firefox, WebKit,
                / Visual \   a11y (axe), UI states, MCP HTTP client
               /----------\
              / Integration\ Vitest + real Supabase (e2e user, RLS, storage)
             /--------------\
            /  Unit, Property\  Vitest + fast-check: pure domain rules,
           /  & Boundary/Time \ schemas, CSV, parser, Dhaka midnight edges
          /--------------------\
         /   Static Analysis    \ TypeScript strict + ESLint + Zod types
        /________________________\
   Wrapped by: CI (GitHub Actions) · Dependency Scan · Security (DAST) · Load · Mutation · Agent Eval
```

- **Bottom of the pyramid (fast, cheap, many)**: Static analysis + unit + property + boundary tests run in milliseconds with zero network or database.
- **Middle (real wiring)**: Integration tests hit the real Postgres database and Storage bucket as the isolated `e2e` user.
- **Top (slow, realistic, fewer)**: Playwright drives real browsers (Chromium, Firefox, WebKit, mobile viewport) and sends real HTTP JSON-RPC calls to `/api/mcp`.

---

### Core Testing Concepts (Know These for Viva)

| Concept | Plain-English Meaning | In Life Dashboard |
|---|---|---|
| **Black-box vs White-box** | **Black-box**: test through public inputs & outputs against the spec without relying on internal code (e.g. `tests/e2e/mcp.spec.ts` sending HTTP requests, or unit tests checking `personBalance` against 07-LOGIC). **White-box**: pick test cases from internal code paths and branches (e.g. branch-driven checks in `tests/unit/audit.test.ts` or `tests/unit/keys.test.ts`, and mutation testing). | E2E + DAST + Load + spec-driven Unit = Black-box; Mutation & branch-driven Unit = White-box; Integration = Grey-box. |
| **Functional vs Non-functional** | **Functional**: *does it do the right thing?* (add task, calculate IOU balance, send reminder). **Non-functional**: *how well does it behave?* (speed/LCP, accessibility, security, cross-browser, rate limits, load). | Unit/Int/E2E = Functional; Lighthouse, axe, ZAP, k6, rate-limit = Non-functional. |
| **Verification vs Validation** | **Verification**: *"Are we building the product right?"* (matches specs, types, formulas). **Validation**: *"Are we building the right product?"* (actually solves Rony's daily workflow). | Automated Vitest/Playwright + CI = Verification; UAT & milestone checks = Validation. |
| **Test Doubles** | Stand-ins for slow, dangerous, or external dependencies: **Dummy** (passed only to fill a parameter list, never read), **Stub** (returns canned data), **Spy** (records real calls), **Mock** (verifies expected calls/interactions), **Fake** (working lightweight implementation). | **Fake**: `EMAIL_MOCK=1` in `src/lib/email.ts` writes emails to `tests/.outbox/*.json` instead of Gmail SMTP. **Stub/Mock**: `vi.mock("server-only")` in `tests/setup.ts`, `page.route(..., 500)` in `tests/e2e/states.spec.ts`, and `vi.mock("@/lib/supabase/admin")` in `tests/unit/reset.test.ts` (a mock/stub returning canned `listUsers` data, not a real fake DB). |
| **Flaky test** | A test that passes and fails on the same code. Causes: racing against time (the page is not ready yet), shared data left by earlier runs, test order. Fix the cause, not the symptom: wait for a real signal, reset the data. | The hydration race on WebKit (see Production Gotcha 7): `html[data-hydrated="1"]` + `clearAllTasks()` in `tests/e2e/helpers/`. |

---

### Complete Catalogue of All 27 Testing Types

#### A. Already Built in This Repo

| # | Test Type | One-Line Viva Definition | Where It Lives | When to Use It |
|---|---|---|---|---|
| 1 | **Static analysis** | Checks code for type errors, unsafe imports, and lint rules without running it. | `tsconfig.json`, `eslint.config.mjs`, `package.json` (`typecheck`, `lint`) | Before every commit and on every CI push to catch typos, `any`, and forbidden `admin.ts` imports. |
| 2 | **Unit** | Tests one pure function or small module in isolation with zero database or network. | `tests/unit/*.test.ts`, `tests/canvas.test.ts` | For all pure business rules in `src/lib/domain/` (money math, dates, CSV, keys, markdown). |
| 3 | **Integration** | Tests multiple layers together (service functions + real Supabase Postgres/Storage) under real RLS and FK constraints. | `tests/integration/*.int.test.ts`, `vitest.int.config.ts` | Whenever logic touches DB queries, transactions, RLS, storage uploads, or cron cleanup. |
| 4 | **End-to-End (E2E)** | Drives a real browser or real HTTP client from login to UI to DB and back. | `tests/e2e/*.spec.ts`, `playwright.config.ts` | For full user journeys (add task → reload → still there; create key → call `/api/mcp`). |
| 5 | **Smoke** | Quick "does the building catch fire?" check that core pages load and shell controls render. | `tests/e2e/smoke.spec.ts`, `tests/unit/smoke.test.ts` | First thing after a deploy or refactor to confirm `/`, navigation, and theme toggle work. |
| 6 | **Regression** | Re-runs existing tests after a change to prove old features and past bug fixes did not break. | Full `npm run test:all` suite + `tests/unit/permissive-shape.test.ts` | After every bug fix or new feature before merging to `main`. |
| 7 | **API / Contract** | Verifies endpoints and MCP tools accept the documented schema and return the exact status codes and JSON shape. | `tests/e2e/mcp.spec.ts`, `src/lib/schemas.ts`, `tests/unit/permissive-shape.test.ts` | Whenever adding or changing an API route or MCP tool input/output contract. |
| 8 | **Access-control security** | Proves unauthenticated users, wrong accounts, and under-scoped agent keys are blocked (401 / `ScopeError` / cross-user isolation). | `tests/integration/auth.int.test.ts`, `tests/integration/settings.int.test.ts`, `tests/e2e/auth.spec.ts`, `tests/e2e/mcp.spec.ts`, `tests/unit/reset.test.ts` | On every auth change, new route, new scope, or service-role query. |
| 9 | **Accessibility (a11y)** | Automated WCAG audit checking ARIA roles, labels, headings, and keyboard structure. | `tests/e2e/a11y.spec.ts` (`@axe-core/playwright`) | On every page and dialog after UI changes so screen readers and keyboards work cleanly. |
| 10 | **Visual regression** | Compares current screenshots pixel-by-pixel against approved baselines to catch unintended layout shifts. | `tests/e2e/visual.spec.ts`, `tests/e2e/visual.spec.ts-snapshots/*.png` | After CSS, token, or layout edits across desktop and mobile, light and dark. |
| 11 | **Performance (Lighthouse)** | Measures real loading and rendering speed (LCP, CLS, TBT) and best practices against numeric budgets. | `.agent/09-TESTING.md`, `.agent/PROGRESS.md` (Chrome DevTools Lighthouse audits) | At major milestones and on the live production URL after deploys. |
| 12 | **Responsive / Cross-device** | Verifies strict layout separation and usability at desktop (`1440×900`) and mobile touch (`390×844`) viewports. | `playwright.config.ts` (`desktop` + `mobile` projects), `tests/e2e/smoke.spec.ts`, `tests/e2e/today.spec.ts` | For every UI component so mobile headers never leak onto desktop and nothing overflows horizontally. |
| 13 | **Cross-browser** | Runs core browser flows across different rendering engines (Chromium, Gecko/Firefox, WebKit/Safari). | `playwright.config.ts` (`firefox` + `webkit` projects running `smoke.spec.ts` & `today.spec.ts`) | Before releases to catch Safari/Firefox CSS, date input, or focus differences. |
| 14 | **UI states / Resilience** | Verifies non-happy paths: offline mode, HTTP 500 + Retry, expired session (401), 404 page, and all-done/empty states. | `tests/e2e/states.spec.ts`, `.agent/10-STATES.md` | Whenever adding async mutations, network calls, or new screens. |
| 15 | **Exploratory** | Unscripted human/agent probing to discover weird UX bugs, missing error mappings, or edge cases scripts missed. | `docs/reports/2026-11-28-e2e-and-mcp-audit.md` | After finishing a milestone to hunt for real-world friction (like the 8 MCP bugs found in the M5 audit). |
| 16 | **Dependency scanning** | Audits `package-lock.json` against known CVE vulnerability advisories. | `npm audit` (findings tracked in `docs/reports/2026-11-28-e2e-and-mcp-audit.md`) | Periodically and during maintenance tasks (e.g. upgrading Next.js 16.4.2 → 16.4.6). |
| 17 | **Rate-limit** | Verifies callers exceeding the per-minute or per-day request quota get blocked cleanly with `retryAfterS` / `rate_limited`. | `tests/unit/keys.test.ts`, `tests/e2e/mcp.spec.ts` (Case 6) | Whenever changing rate thresholds or the rolling-window audit query. |
| 18 | **CI (Continuous Integration)** | Automatically runs typecheck, lint, unit tests, and production build on every push and PR to `main`. | `.github/workflows/ci.yml` | Always-on safety net so broken code can never sneak into `main`. |
| 19 | **Property-based** | Generates hundreds of random inputs and checks universal invariants (e.g. "balance never depends on entry order") instead of single examples. | `tests/unit/properties.test.ts` (`fast-check`) | For parsers, formatters, financial math, and date cycles where hand-picked examples miss weird inputs. |
| 20 | **Boundary / Timezone** | Tests exact cutoffs (`23:59:59` vs `00:00:00` in `Asia/Dhaka`), month-ends, leap day `2028-02-29`, year-ends, and Sat→Fri week edges. | `tests/unit/boundaries.test.ts`, `tests/unit/dates.test.ts` | For any code using dates, clocks, streaks, budgets, or weekly/monthly rollups. |
| 21 | **Mutation** | Deliberately injects small bugs ("mutants", like flipping `>` to `>=`) into source code and scores `killed mutants / total mutants` to expose weak assertions. | `stryker.config.json`, `npm run test:mutation` (`@stryker-mutator/core` + `@stryker-mutator/vitest-runner` on `src/lib/domain/**/*.ts`), `tests/unit/mutation-kills.test.ts`, HTML report in `reports/mutation/` | When you already have high line coverage and want to prove your assertions actually catch subtle boundary bugs. |
| 22 | **DAST security scan** | Dynamic Application Security Testing: scans the running app from the outside for missing headers, XSS, cookie flaws, and leaks. | `docs/security/2026-11-29-zap-baseline.md`, `next.config.ts`, `.agent/09-TESTING.md` (OWASP ZAP 2.17.0 passive baseline via Docker against `dashboard.rhrony05.me` + `/login`) | Before launch and after auth, CSP, or header changes (never run active attacks on prod). |
| 23 | **Fuzz** | Throws random, malformed, and unexpected-type arguments at interfaces to prove they never crash (`500` / unhandled exception). | `tests/e2e/mcp-fuzz.spec.ts` + `tests/helpers/fuzz-cases.ts`: 1,858 hostile calls at all 71 MCP tools (wrong types, 250k-char strings, NUL bytes, SQL/LIKE metacharacters, `2026-02-30`, deep nesting, foreign ids) plus 15 protocol-level garbage requests. Pass = HTTP 200 and only `invalid_input:` / `not_found:` / `conflict:` / `past_date:` / `missing_scope:` / `rate_limited:`, never `server_error`. | For public or AI-facing entry points where callers send unpredictable payloads. |
| 24 | **Concurrency** | Fires overlapping requests at the exact same moment to catch race conditions and lost updates. | `tests/integration/concurrency.int.test.ts`: owner + agent edit one note, two `markPaymentPaid`, two `createEntry` for a new person, 10 parallel `createTask`, `settlePerson` during `createEntry`, each repeated 4 times with `Promise.all`. Found 4 real races (marked `it.fails`). | For shared records, optimistic locking (`baseUpdatedAt`), and idempotent state transitions. |
| 25 | **Load / Stress** | Simulates rising concurrent traffic to measure tail latency (p95) and find the breaking point. | `scripts/load/mcp-load.js` (k6 in Docker, `scripts/load/README.md`) against a local production build: `get_board` 80 % + `add_task` 20 % at 1 → 20 virtual users (load) and 1 → 40 (stress); 10 e2e keys because of the 120/min per-key limit. | Before expecting heavy automation or multi-agent bursts; after changing DB queries or the rate limiter. |

#### B. Still to come (Agent Evaluation, then UAT at the end of M6)

| # | Test Type | One-Line Viva Definition | Planned Location & How It Will Work Here | When to Use It |
|---|---|---|---|---|
| 26 | **Agent evaluation** | Grades a real AI assistant end-to-end on natural-language tasks to verify tool choice and DB side effects. | **Done in V16** (`scripts/eval/`, `docs/eval/2026-11-29-agent-eval.md`): Claude Code (Sonnet) as the assistant, 13 plain-English requests ("I lent Rafi 300 taka for lunch today.") x 2 runs, a temporary e2e key with no delete scope. It checked the audit log for the tools called, the database for the rows written, and for no extra or destructive writes: 26 of 26 correct, 0 unexpected writes, and a delete request without the scope was refused. | Whenever changing MCP tool names, descriptions, or system instructions. |
| 27 | **User Acceptance (UAT)** | Final check by the actual user (Rony) that the live app fits real daily life and milestone goals. | `.agent/01-PRODUCT.md`, `.agent/PROGRESS.md` ("Human steps"), `docs/milestones/M1.md`–`M5.md` | At the end of each milestone on the live production URL before declaring the feature ready. |

---

## 3. Production Code Breakdown (Real Examples from This Repo)

### Example 1: Property-Based Testing (`tests/unit/properties.test.ts`)

Instead of checking one hard-coded example (`500 - 200 = 300`), `fast-check` generates 200 random lists of IOU entries and checks three invariants across those 200 samples against an independent spec oracle (note: property tests sample many inputs to find counterexamples; they do not formally prove correctness for every possible input):

```typescript
fc.assert(
  fc.property(
    fc.array(iouEntryArb, { maxLength: 50 }),
    fc.array(fc.nat(), { minLength: 50, maxLength: 50 }),
    (entries, swapSeeds) => {
      const bal = personBalance(entries);
      const expected = oracleBalance(entries);

      expect(bal).toBe(expected);
      expect(Number.isInteger(bal)).toBe(true);

      // Order invariance under arbitrary Fisher-Yates permutation
      const permuted = [...entries];
      for (let i = permuted.length - 1; i > 0; i--) {
        const j = swapSeeds[i] % (i + 1);
        [permuted[i], permuted[j]] = [permuted[j], permuted[i]];
      }
      expect(personBalance(permuted)).toBe(bal);
    }
  ),
  { numRuns: 200 }
);
```

**Real bug caught by widening the generator (`parseIouText` in `src/lib/domain/money.ts`):**  
In `fast-check` v4, plain `fc.string()` only generates printable ASCII, so our first property run never produced hex (`"0x10"`), binary (`"0b11"`), scientific notation (`"1E8"`), decimals (`"1.0"`), or 20-digit overflows (`"99999999999999999999"`). Because the old parser used `Number(cleanChunk)` + `Number.isInteger(...)`, JavaScript silently accepted all of those (`"0x10"` → `16`, `"1e3"` → `1000`, `"1E8"` → `100,000,000`, `"99999999999999999999"` → `1e20`). When we added a targeted digit-heavy generator (`fc.stringMatching(...)`), `fast-check` surfaced counterexample `"1E8"` (`100000000 > 10000000`) in 7 runs. We fixed `parseIouText` to require `/^[0-9]+$/` after stripping commas and `k`, and enforce safe integers `1..10,000,000`.

### Example 2: Timezone & Boundary Testing with Injected Clocks (`tests/unit/boundaries.test.ts`)

Pure domain functions accept `now: Date` as an argument so tests can freeze time at `17:59:59Z` (`23:59:59` Dhaka) and 1 millisecond later at `18:00:00Z` (`00:00:00` Dhaka):

```typescript
// 2026-11-01 23:59:59.999 Dhaka = 2026-11-01T17:59:59.999Z
const beforeMidnight = new Date("2026-11-01T17:59:59.999Z");
// 2026-11-02 00:00:00.000 Dhaka = 2026-11-01T18:00:00.000Z
const atMidnight = new Date("2026-11-01T18:00:00.000Z");

expect(todayIn(beforeMidnight, "Asia/Dhaka")).toBe("2026-11-01");
expect(todayIn(atMidnight, "Asia/Dhaka")).toBe("2026-11-02");
expect(todayIn(atMidnight, "UTC")).toBe("2026-11-01");
```

### Example 3: Test Double — Fake File Outbox (`src/lib/email.ts`)

Integration and E2E tests never send real Gmail emails. Setting `EMAIL_MOCK=1` switches `sendEmail()` to a **fake** transport that writes JSON files to `tests/.outbox/`:

```typescript
// Mock file transport for test / CI
if (process.env.EMAIL_MOCK === "1" || env.EMAIL_MOCK === "1") {
  const outboxDir = path.resolve(process.cwd(), "tests/.outbox");
  if (!fs.existsSync(outboxDir)) {
    fs.mkdirSync(outboxDir, { recursive: true });
  }
  const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`;
  const filePath = path.join(outboxDir, filename);
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
  return;
}
```

### Example 4: Resilience & Error Stubbing (`tests/e2e/states.spec.ts`)

Playwright intercepts one `POST /api/tasks` request with a fake HTTP `500`, verifies the friendly toast and `Retry` button appear, then lets the retry succeed:

```typescript
await page.route("**/api/tasks", async (route) => {
  if (route.request().method() === "POST") {
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "Internal Server Error" }),
    });
  } else {
    await route.continue();
  }
}, { times: 1 });

const taskInput = page.getByPlaceholder("Add a task", { exact: false }).first();
await taskInput.fill("Will fail first time");
await taskInput.press("Enter");

const retryBtn = page.locator("[data-sonner-toast], .toast")
  .filter({ hasText: "Something went wrong" }).first()
  .getByRole("button", { name: "Retry" });
await retryBtn.click();
await expect(page.getByText("Will fail first time")).toBeVisible();
```

### Example 5: CI Pipeline with Secret-Gated Integration Job (`.github/workflows/ci.yml`)

The main `ci` job uses `permissions: contents: read` and harmless placeholder env vars so `next build` compiles without real credentials; the `integration` job runs only on manual `workflow_dispatch` (under `concurrency: e2e-db`) and runs `npm run test:int` only if `SUPABASE_SERVICE_ROLE_KEY` exists in repository secrets:

```yaml
- name: Build
  env:
    NEXT_PUBLIC_SUPABASE_URL: https://example.supabase.co
    NEXT_PUBLIC_SUPABASE_ANON_KEY: ci-dummy-anon-key
    SUPABASE_SERVICE_ROLE_KEY: ci-dummy-service-role-key
    ALLOWED_EMAIL: ci@example.com
    APP_TIMEZONE: Asia/Dhaka
    APP_URL: http://localhost:3000
    CRON_SECRET: ci-dummy-cron-secret-123456
  run: npm run build
```

### Example 6: Mutation Testing (`stryker.config.json` + `tests/unit/mutation-kills.test.ts`)

Running `npm run test:mutation` runs Stryker (`@stryker-mutator/core` + `@stryker-mutator/vitest-runner`) over all 11 pure domain files in `src/lib/domain/**/*.ts` (2,468 mutants). Even though `src/lib/domain/spending.ts` had **100% statement coverage** in unit tests (`0` uncovered mutants), Stryker exposed a real assertion blind spot on line 159:

```typescript
// src/lib/domain/spending.ts:159 — Original code:
const budgetPct =
  budget !== null && budget > 0 ? Math.round((monthTotal / budget) * 100) : null;

// Mutant injected by Stryker (EqualityOperator: `>` flipped to `>=`):
const budgetPct =
  budget !== null && budget >= 0 ? Math.round((monthTotal / budget) * 100) : null;
```

- **Why this mutant survived initially:** Existing tests checked `budget = 8000` and `budget = null`, never `budget = 0`. Under `budget >= 0`, passing a `৳0` budget divides by zero and returns `Infinity` (or `NaN` when `monthTotal === 0`) instead of `null` — yet every existing test still passed!
- **The unit test that killed it (`tests/unit/mutation-kills.test.ts`):**

```typescript
it("summariseSpending returns null budgetPct when budget is 0 (avoids NaN/Infinity)", () => {
  const expenses: ExpenseLike[] = [
    { spentOn: "2026-11-02", category: "food", amount: 250 },
  ];
  const summaryWithSpend = summariseSpending(expenses, "2026-11-02", 0);
  expect(summaryWithSpend.budgetLeft).toBe(-250);
  expect(summaryWithSpend.budgetPct).toBeNull();

  const summaryEmpty = summariseSpending([], "2026-11-02", 0);
  expect(summaryEmpty.budgetLeft).toBe(0);
  expect(summaryEmpty.budgetPct).toBeNull();
});
```

Adding 19 targeted tests in `tests/unit/mutation-kills.test.ts` raised the mutation scores on the three critical money & date modules dramatically (`spending.ts` `67.81% → 99.32%`, `money.ts` `71.79% → 93.28%`, `dates.ts` `68.04% → 83.51%`, overall `63.45% → 70.46%`). Every remaining survivor in those three files is an **equivalent mutant** (code whose mutated form produces identical observable behaviour, such as `p.balance > 0` → `p.balance >= 0` in `moneyTotals`, where adding `0` is a no-op, or dead code shadowed by an earlier regex strip).

### Example 7: DAST Passive Baseline Scan (`docs/security/2026-11-29-zap-baseline.md`)

Running OWASP ZAP `2.17.0` (`zap-baseline.py -m 2`) via Docker against `https://dashboard.rhrony05.me` and `/login` (36–37 spidered URLs, passive rules only, zero active attacks) caught **Medium** alerts for missing `Content-Security-Policy` (`10038-1`) and missing anti-clickjacking headers (`10020-1`), plus **Low** alerts for missing `X-Content-Type-Options` (`10021`), `Permissions-Policy` (`10063-1`), and `Cross-Origin-Opener-Policy` (`90004-3`). Functional E2E tests never noticed these because Playwright tests whether buttons work, not whether `X-Frame-Options: DENY` or `frame-ancestors 'none'` blocks an attacker from framing `/login`. Adding `headers()` and `poweredByHeader: false` in `next.config.ts` closes all of those without breaking Next.js inline hydration/theme scripts or TipTap inline styles (and leaves `script-src`/`style-src` nonces as a tracked follow-up).

### Example 8: Fuzz Testing the MCP Server (`tests/e2e/mcp-fuzz.spec.ts`)

One Playwright test (no browser) reads `tools/list` (71 tools with a key that has every scope, including the 6 delete scopes), builds up to 30 hostile argument sets per tool from the tool's own JSON schema, and sends 1,858 calls as plain JSON-RPC over HTTP through 8 keys (each kept under 100 calls per minute because the limit is 120). Every reply must be HTTP 200 and either a normal result or an `isError` text starting with a documented prefix:

```typescript
const OK_PREFIXES = /^(invalid_input|not_found|conflict|past_date|missing_scope|rate_limited):/;
...
if (res?.isError) {
  const prefix = text.match(OK_PREFIXES)?.[1];
  if (!prefix) return fail("isError reply without a documented prefix");
}
```

**What it found (real bugs, 2026-11-29):** 1,267 calls were refused cleanly with `invalid_input`, 237 with `not_found`, 29 with `conflict`, but about 55 calls came back as `server_error`. Examples with a minimal repro:
- `list_tasks {"day":"2026-02-30"}` and `add_expense {"spentOn":"0000-00-00"}`: the schema checked only the *shape* `YYYY-MM-DD`, so the impossible date reached the date code or Postgres (`date/time field value out of range`). Fixed in `schemas.ts`: one `isValidCalendarDate` check on every date field.
- `update_task {"taskId":"<id>"}` (nothing to change) ran an empty `UPDATE ... .single()` and failed with `PGRST116`. Fixed with the same "give at least one field" rule the other update tools already had.
- `add_task {"title":"a\u0000b"}`: Postgres cannot store a NUL character, so the call died with `server_error` **and** its Activity-log row was lost too (the audit insert failed on the same character). Fixed in V16d (F1): `runTool` refuses such text before Zod and the audit sanitiser strips it.
- `rename_person` with the new name `fuzz"),(`: Supabase's Cloudflare firewall blocked the request and returned an HTML page, which surfaced as `server_error`.

Fuzzing differs from property-based testing in what it checks: a property test asks "is the answer still *correct* for random valid input?", a fuzz test asks "does the system stay *alive and polite* for any input at all?".

### Example 9: Concurrency Tests (`tests/integration/concurrency.int.test.ts`)

Each case fires two callers with `Promise.all` and repeats 4 times, because a race depends on timing. Real results from this repo:

```typescript
const results = await Promise.allSettled([
  markPaymentPaid(owner, todo.id),
  markPaymentPaid(agent, todo.id),
]);
// expected: 1 winner and 1 expense. Measured: wins=2, expenses=2 (paid twice)
```

- **Lost update (note):** the owner and an agent both hold the same `updated_at`. The code reads the row, compares the timestamps, then updates **by id only**, so both pass the check and the second write silently erases the first. The fix is a conditional `UPDATE ... WHERE updated_at = <the one you read>`; 0 rows updated means "stale".
- **Double payment:** both `markPaymentPaid` calls read the todo as unpaid before either writes, so two expenses are created and Spending counts the money twice. Fix: claim the row first with `UPDATE ... WHERE paid_on IS NULL`.
- **Duplicate person:** the database unique index (`people_user_name_unique`) keeps the data correct, but the loser gets the raw Postgres error `23505` instead of a clean conflict (4 of 4 rounds).
- **Same position:** 10 parallel `createTask` all got `position = 1` because each one reads `max(position)` before any of them inserts.
- **Passed:** `settlePerson` while `createEntry` runs: the balance always ended at 0 or at exactly the new entry, never a wrong number.

The lesson: an app-level "check then write" is not safe; the database has to make the check and the write one atomic step (a unique index, or a conditional update). Failing cases were kept as `it.fails`, so the suite stayed green and the bug stayed on record until fixed.

**How each bug class was fixed (V16d)**, one line each, what the test found → the fix:
- **Lost update** (concurrency a): two note saves with the same timestamp both won → the UPDATE carries `WHERE updated_at = <value read>`; 0 rows = `stale` (optimistic locking done by the database, not by an `if` in JS).
- **Double action** (concurrency b): two "mark paid" both logged an expense → *claim first*: `UPDATE ... SET paid_on WHERE paid_on IS NULL RETURNING *`; only the caller that got the row goes on.
- **Unique-index race** (concurrency c, fuzz F4/F5): the loser saw raw Postgres `23505` → catch `23505` (`isUniqueViolation`) and turn it into the right answer: reuse the person the winner created, `conflict: DUPLICATE_TRACKER_NAME`, or return the task the other `schedule_item` created; any other `23505` becomes `conflict: duplicate`.
- **Tied ordering** (concurrency d): parallel adds got the same position → no migration; every query sorts `position, created_at, id` (a total order) and reorder renumbers when positions tie. A deterministic order matters more than unique numbers.
- **Unstorable text** (fuzz F1): NUL / lone surrogates crashed the call and lost its audit row → validate at the edge (one check for all 71 tools in `runTool`, `cleanString()` in the owner schemas) and strip them before logging.
- **Infrastructure in the way** (fuzz F2): the Cloudflare WAF answered SQL-looking names with an HTML page → names are no longer sent in GET filters (read the rows, compare in the app); a leftover HTML answer maps to `invalid_input`, while real database errors (they have a code) stay `server_error`.
- **Empty update** (fuzz F3): "set to the status it already has" sent an empty `UPDATE ... .single()` (`PGRST116`) → when nothing changes, return the row unchanged (same guard added to update_task, trackers and payment todos).

### Example 10: Load vs Stress Testing with k6 (`scripts/load/mcp-load.js`)

k6 (a Docker image, no npm package) plays 1 → 20 virtual users (VUs) against a local production build, each calling `get_board` (80 %) or `add_task` (20 %) over HTTP, spread over 9 API keys because every key is limited to 120 calls per minute.

| | Load test | Stress test |
|---|---|---|
| Question | "Is it fast enough under the traffic we expect?" | "What happens when traffic goes beyond what we expect, and where does it break?" |
| Here | ramp to 20 VUs, 1 s pause between calls, 3 min | ramp to 40 VUs, 0.1 s pause, 1 min |
| Calls / errors | 1,333 calls, 0 errors | 2,405 calls, 0 errors |
| p50 / p95 / p99 | 379 / 487 / 676 ms | 366 / 491 / 578 ms |
| Throughput | 7 requests per second | 40 requests per second |

Result: latency stayed flat near 380 ms (that is two Supabase round trips: the rate-limit check and the audit row) from 1 to 40 virtual users, and the server never answered with an error. The thing that "broke" first was the **rate limiter, on purpose**: 9 keys can do 1,080 successful calls per minute; the stress test got 1,089 successes and 1,316 clean `rate_limited:` answers. A separate check hammered one key 150 times in a row: exactly 120 succeeded and 30 were `rate_limited`, 0 errors. **p95** means 95 % of calls were faster than that number; the tail (p99) shows what the unluckiest users feel, which is why we report it and not just the average.

---

## 4. Production Gotchas (Real Lessons from Building This App)

1. **Never let test reset touch real user data (Shared DB Trap)**  
   Life Dashboard shares the `vocab` Supabase project with Rony's Vocab app and with Rony's live owner account. If `resetUserData()` ran against the owner ID, it would wipe real tasks and debts. So `tests/helpers/reset.ts` hard-checks the `e2e` user ID and throws immediately on anything else — and `tests/unit/reset.test.ts` unit-tests that refusal!
2. **Never let `EMAIL_MOCK=1` reach production**  
   If `EMAIL_MOCK=1` were accidentally set on Vercel, renewal reminder emails would silently write to ephemeral serverless disk instead of emailing Rony. `src/lib/env.ts` explicitly refuses to start if `EMAIL_MOCK === "1"` and `VERCEL_ENV === "production"`.
3. **Browser-specific flags break cross-browser runs**  
   `playwright.config.ts` passes Chromium's `--host-resolver-rules` flag in top-level `use.launchOptions`. Firefox and WebKit do not understand Chromium flags, so we pass `launchOptions: { args: [] }` on their project blocks — and they do not need that DNS mapping anyway because only the Next.js server calls Supabase, not the browser.
4. **Hidden responsive duplicates break strict Playwright locators**  
   In the M5 audit (`docs/reports/2026-11-28-e2e-and-mcp-audit.md`), `spending.spec.ts` broke after the mobile overhaul because `BudgetBar` existed twice in the DOM (one hidden by CSS for desktop/mobile). `getByText(...)` matched 2 elements in Playwright strict mode; tests must target visible elements or container scopes.
5. **Mask volatile dates in visual regression baselines**  
   If a page prints today's date (`Mon 2 Nov`), a pixel-diff screenshot taken tomorrow fails every time. `tests/e2e/visual.spec.ts` masks `.date-string`, `.time-string`, and `time` elements before comparing snapshots.
6. **`import "server-only"` breaks test runners**  
   Next.js uses `"server-only"` to prevent server files leaking to the browser, but Vitest runs in Node and throws on it. `tests/setup.ts` stubs it out with `vi.mock("server-only", () => ({}))`.

7. **A flaky test is a bug report you have not read yet (the hydration race)**  
   A *flaky* test passes and fails on the same code. Ours was `today.spec.ts` on WebKit: it typed into the "Add a task" box right after `page.goto("/")`. The server sends finished HTML, so the input is on screen long before React has attached its handlers ("hydration"). Text typed in that gap sat in the DOM but React's state was still `""`, so Enter did nothing and the task never appeared. Chrome hydrates fast enough to hide it; WebKit did not. It was a **real app bug** (early typing was lost) and a **test timing bug** (the test did not wait for the page to be ready).  
   *First fix attempt (not good enough):* wait until the input has React's private `__reactProps` key. That relies on React internals and still passed too early. *Proper fix:* (1) the app now adopts text already in the box when it hydrates (`TaskInput.tsx`), and (2) the page sets `html[data-hydrated="1"]` once its content has hydrated (`HydrationMark`), and tests wait for that signal (`tests/e2e/helpers/hydration.ts`) instead of guessing with sleeps. A regression test holds all scripts back, types, releases them and checks Enter still adds the task. *Second cause, found later:* the e2e user's data is never reset, so earlier runs left 5+ tasks and the new task sat behind "See more" (Today shows 4). Those tests now delete all tasks in `beforeEach`. Rule of thumb: never fix a flaky test with a longer timeout; find what the test is racing against (time, shared data, order) and wait for a real signal or remove the shared state.

---

## 5. Viva Cheat Sheet (18 Likely Questions)

1. **What is the difference between unit, integration, and E2E tests?**  
   Unit tests check one pure function in memory (`dates.test.ts`); integration tests check services against a real database (`tasks.int.test.ts`); E2E tests drive the full app through a real browser or HTTP client (`today.spec.ts`, `mcp.spec.ts`).

2. **Why follow the test pyramid instead of writing only E2E tests?**  
   E2E tests are slow and flaky when overused, while unit/property tests run in milliseconds and pinpoint exact logic bugs. A wide unit base plus focused integration and E2E tests gives fast feedback and high confidence.

3. **What is the difference between verification and validation?**  
   Verification asks *"Did we build the system right?"* (meets specs, types, and unit formulas); validation asks *"Did we build the right system?"* (actually solves Rony's daily workflow in UAT).

4. **What is black-box vs white-box testing?**  
   Black-box tests check external inputs and outputs against the spec without relying on internal code (Playwright E2E, OWASP ZAP DAST, and spec-driven unit tests); white-box tests pick cases from internal code paths and branches (branch-driven unit tests and mutation testing).

5. **What is functional vs non-functional testing?**  
   Functional tests verify *features and business rules* (IOU balances, moving tasks); non-functional tests verify *quality attributes* like speed (Lighthouse), accessibility (axe), security (DAST/auth), and load handling (k6).

6. **Explain dummy, stub, mock, and fake with examples.**  
   A **dummy** only fills a required parameter; a **stub** returns canned responses (`page.route` returning HTTP 500 in `states.spec.ts`, or `vi.mock("@/lib/supabase/admin")` in `reset.test.ts`); a **mock** asserts how a dependency was called; a **fake** is a working lightweight replacement (`EMAIL_MOCK=1` writing JSON files instead of sending real SMTP emails).

7. **What is property-based testing and how is it better than example-based unit tests?**  
   Instead of one fixed example, libraries like `fast-check` generate hundreds of random inputs and assert universal invariants (e.g., `personBalance` is always order-independent and `settleEntry` always brings it to 0).

8. **What is boundary value analysis? Give a timezone example from your project.**  
   Bugs cluster at exact edges. We test `2026-11-01T17:59:59.999Z` (`23:59:59` Asia/Dhaka) vs `18:00:00Z` (`00:00:00` Asia/Dhaka), leap day `2028-02-29`, month-end Jan 31 → Feb, and the Friday→Saturday Bangladesh week flip.

9. **What is fuzz testing, and how does it differ from property-based testing?**  
   Property-based testing checks domain invariants on valid/structured random data; fuzzing bombards an API/MCP interface with garbage, unexpected types, and malformed payloads to prove it never crashes (`500`). Ours sent 1,858 hostile calls to all 71 MCP tools and found about 55 `server_error` answers (impossible dates, NUL bytes, empty updates), most fixed by tightening the Zod schemas.

10. **What is mutation testing?**  
    A tool (Stryker, run via `npm run test:mutation` on `src/lib/domain/`) deliberately injects small bugs ("mutants", like flipping `budget > 0` to `budget >= 0` in `spending.ts`) into your code; **mutation score = killed mutants / total mutants**. Any mutant that doesn't fail a test "survived" and reveals either a weak assertion (like missing a `budget = 0` test despite 100% line coverage) or an **equivalent mutant** whose behaviour cannot differ (like adding `0`).

11. **What is regression testing vs smoke testing?**  
    Smoke testing is a quick sanity check that the app starts and core screens load (`smoke.spec.ts`); regression testing re-runs the full test suite after edits to confirm nothing old broke.

12. **How do you test concurrency / race conditions?**  
    Send competing requests at the exact same instant (e.g. `Promise.all` on two `mark_payment_paid` calls, or owner + agent editing the same note) and assert optimistic locking (`409 stale`) or atomic transactions prevent double-writes and lost updates. When we did it, `markPaymentPaid` paid twice (2 expenses) and two note edits both won, because the code did check-then-write instead of one atomic conditional update.

13. **What is visual regression testing and how do you avoid false failures?**  
    It compares current page screenshots against saved baselines (`visual.spec.ts`), masking dynamic elements like dates and timestamps so tomorrow's clock doesn't trigger false diffs.

14. **How do you test accessibility automatically, and is automated testing enough?**  
    We run `@axe-core/playwright` (`a11y.spec.ts`) on every route and open dialog for zero critical/serious WCAG violations, then pair it with keyboard navigation checks because automated tools can't judge all UX semantics.

15. **What is DAST vs SAST?**  
    SAST (Static Application Security Testing) uses security-focused static analyzers like CodeQL or Semgrep on source code (general `tsc`/ESLint are static analysis, not SAST — the closest here is the ESLint `no-restricted-imports` rule guarding `admin.ts`); DAST (Dynamic) scans the running deployed app from the outside (OWASP ZAP baseline).

16. **What is load testing vs stress testing?**  
    Load testing checks performance (like p95 latency) under expected traffic; stress testing pushes concurrency past normal limits until rate limits, memory, or DB connections start failing.

17. **Why run CI on every push and pull request, and how do you build without real secrets?**  
    CI guarantees `typecheck`, `lint`, unit tests, and `next build` pass on a clean machine on every commit. For the build step, CI injects harmless placeholder env vars (like `https://example.supabase.co`), and gates real-DB integration tests behind manual `workflow_dispatch` + repository secrets.

18. **How do you evaluate an AI agent integration (MCP) beyond normal API tests?**  
    Normal API tests check tool schemas and HTTP status codes (`mcp.spec.ts`); **agent evaluation** gives a real LLM plain-English user requests and checks whether it chooses the right tools, writes the right database rows, and avoids extra or destructive calls.
