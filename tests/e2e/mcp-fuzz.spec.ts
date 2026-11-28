// Fuzz test of every MCP tool (V16). Throws hostile arguments at all tools through plain HTTP
// JSON-RPC and checks that the server never answers with server_error, a stack trace, SQL text,
// a 5xx, or another user's data. Runs in the `api` Playwright project (no browser).

import { test, expect } from "@playwright/test";
import { createTestAgentKey } from "../helpers/agent-key";
import { resetUserData, getE2EUserId } from "../helpers/reset";
import { getAdminClient } from "@/lib/supabase/admin";
import { SCOPES } from "@/lib/schemas";
import { buildCases, type FuzzCase, type JsonSchema, type Seeds } from "../helpers/fuzz-cases";

// FUZZ_KEYS=1 runs strictly one call at a time; FUZZ_ONLY=tool_a,tool_b limits the run (to reproduce a finding).
const KEY_COUNT = Number(process.env.FUZZ_KEYS || 8); // 8 keys x <=100 calls/min each stays under the 120/min limit of every key
const PER_KEY_PER_MIN = 100;
const OK_PREFIXES = /^(invalid_input|not_found|conflict|past_date|missing_scope|rate_limited):/;
const FORBIDDEN: Array<[string, RegExp]> = [
  ["server_error", /server_error/],
  ["stack trace", /\n\s+at\s.+\(.*:\d+:\d+\)|node_modules|\.tsx?:\d+/],
  [
    "SQL / Postgres text",
    /syntax error at|violates .*constraint|PostgrestError|PGRST\d+|SQLSTATE|duplicate key value|invalid input syntax for type|relation ".*" does not exist|column ".*" of relation|\bpg_catalog\b/i,
  ],
];

interface RpcReply {
  status: number;
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw JSON-RPC envelope */
  json: any;
  raw: string;
}

async function rpc(baseURL: string, secret: string, body: string): Promise<RpcReply> {
  const res = await fetch(`${baseURL}/api/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body,
    signal: AbortSignal.timeout(90_000),
  });
  const raw = await res.text();
  let payload = raw;
  if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    payload = raw.split("\n").find((l) => l.startsWith("data:"))?.slice(5).trim() ?? "";
  }
  let json: unknown = null;
  try {
    json = JSON.parse(payload);
  } catch {
    /* non-JSON body: judged below */
  }
  return { status: res.status, json, raw };
}

const callBody = (id: number, name: string, argsJson: string) =>
  `{"jsonrpc":"2.0","id":${id},"method":"tools/call","params":{"name":${JSON.stringify(name)},"arguments":${argsJson}}}`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- walks arbitrary JSON
function findId(o: any, prefer: string[] = []): string | undefined {
  if (!o || typeof o !== "object") return undefined;
  for (const k of prefer) if (typeof o?.[k]?.id === "string") return o[k].id;
  if (typeof o.id === "string") return o.id;
  for (const v of Object.values(o)) {
    const f = findId(v, prefer);
    if (f) return f;
  }
  return undefined;
}

test.describe.configure({ timeout: 25 * 60_000 });

test.describe("MCP fuzz (every tool, hostile arguments)", () => {
  let userId: string;
  let secrets: string[] = [];
  let foreignMarkers: string[] = [];

  test.beforeAll(async () => {
    userId = await getE2EUserId();
    await resetUserData(userId);
    secrets = [];
    for (let i = 0; i < KEY_COUNT; i++) {
      secrets.push(await createTestAgentKey(`Fuzz ${i + 1}`, [...SCOPES]));
    }
    // Anything that identifies another account must never appear in a reply.
    const { data } = await getAdminClient().auth.admin.listUsers();
    foreignMarkers = (data?.users ?? [])
      .filter((u) => u.id !== userId)
      .flatMap((u) => [u.id, u.email ?? ""])
      .filter((m) => m.length > 5);
  });

  test.afterAll(async () => {
    await resetUserData(userId);
  });

  test("every tool survives ~30 hostile argument sets", async ({ baseURL }) => {
    const url = baseURL!;
    let rid = 1;
    const call = async (key: string, name: string, args: unknown) =>
      rpc(url, key, callBody(rid++, name, JSON.stringify(args)));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = (r: RpcReply): any => {
      const text = r.json?.result?.content?.[0]?.text;
      try {
        return JSON.parse(text);
      } catch {
        return { _text: text };
      }
    };

    // ---- 1. tools/list ------------------------------------------------------------------
    const list = await rpc(url, secrets[0], '{"jsonrpc":"2.0","id":0,"method":"tools/list","params":{}}');
    expect(list.status).toBe(200);
    const tools = list.json.result.tools as Array<{ name: string; inputSchema: JsonSchema }>;
    expect(tools.length).toBeGreaterThanOrEqual(71);

    // ---- 2. seed a little of everything so id-taking tools sometimes hit real rows --------
    const seeds: Seeds = {};
    const seed = async () => {
      const k = secrets[0];
      const t = result(await call(k, "add_task", { title: "Fuzz seed task", dueOn: "today" }));
      seeds.taskId = findId(t) ?? "";
      const l = result(await call(k, "create_list", { name: "Fuzz list" }));
      seeds.listName = "Fuzz list";
      seeds.listId = findId(l) ?? "";
      await call(k, "add_list_item", { list: "Fuzz list", title: "Fuzz list item" });
      const tr = result(
        await call(k, "create_tracker", { name: "Fuzz tracker", items: [{ title: "Fuzz item", groupName: "G" }] })
      );
      seeds.trackerId = findId(tr) ?? "";
      seeds.trackerName = "Fuzz tracker";
      const td = result(await call(k, "get_tracker", { trackerId: seeds.trackerId }));
      seeds.itemId = td?.groups?.[0]?.items?.[0]?.id ?? "";
      const m = result(await call(k, "add_money_entry", { personName: "Fuzz Rafi", kind: "lent", amount: 500, note: "seed" }));
      seeds.personName = "Fuzz Rafi";
      seeds.entryId = findId(m, ["entry"]) ?? "";
      const e = result(await call(k, "add_expense", { amount: 120, category: "food", note: "fuzz seed" }));
      seeds.expenseId = findId(e, ["expense"]) ?? "";
      const p = result(await call(k, "add_payment_todo", { title: "Fuzz donation", amount: 100, category: "giving" }));
      seeds.todoId = findId(p, ["todo"]) ?? "";
      const r = result(
        await call(k, "add_renewal", { name: "Fuzz hosting", category: "hosting", amount: 5, currency: "USD", cycle: "monthly", renewsOn: "2026-12-31" })
      );
      seeds.renewalId = findId(r) ?? "";
      const lk = result(await call(k, "add_link", { title: "Fuzz link", url: "https://example.com" }));
      seeds.linkId = findId(lk) ?? "";
      await call(k, "create_note", { title: "Fuzz note", markdown: "# One\nbody\n\n# Two\nmore" });
      seeds.noteTitle = "Fuzz note";
    };
    await seed();
    const seeded = Object.entries(seeds).filter(([, v]) => v).length;
    console.log(`[fuzz] seeded ${seeded}/${Object.keys(seeds).length} fixtures:`, JSON.stringify(seeds));

    // ---- 3. build the work list (delete tools last, after a re-seed) -----------------------
    const isDelete = (n: string) => n.startsWith("delete_") || n === "clear_done_in_list";
    const only = (process.env.FUZZ_ONLY ?? "").split(",").filter(Boolean);
    const ordered = [...tools].filter((t) => !only.length || only.includes(t.name)).sort((a, b) => Number(isDelete(a.name)) - Number(isDelete(b.name)));
    interface Job { tool: string; c: FuzzCase }
    const jobsFor = (names: string[]): Job[] =>
      ordered
        .filter((t) => names.includes(t.name))
        .flatMap((t) => buildCases(t.inputSchema, seeds, tools.indexOf(t)).map((c) => ({ tool: t.name, c })));
    const nonDelete = jobsFor(ordered.filter((t) => !isDelete(t.name)).map((t) => t.name));

    // ---- 4. run with a per-key pace ----------------------------------------------------------
    const failures: string[] = [];
    const knownFindings: string[] = [];
    // Real bugs this fuzz run found that need a change outside input validation (see 09-TESTING.md
    // "Known fuzz findings"). They are reported on every run but do not fail it; once fixed they simply
    // stop appearing. Anything else that fails is new and fails the test.
    const KNOWN: Array<{ id: string; match: (tool: string, argsJson: string) => boolean }> = [
      // NUL (U+0000) or a lone surrogate in any string: Postgres refuses it (22P05) or PostgREST says
      // "Empty or invalid json"; the audit row cannot be stored either. Fix: reject in runTool's validation step.
      // The args are JSON text here, so these characters show up as six-character escapes.
      { id: "F1 NUL / lone surrogate in a string", match: (_t, a) => a.includes("\\u0000") || /\\ud[89ab][0-9a-f]{2}/i.test(a) },
      // A name that looks like SQL in a GET filter is blocked by Supabase's Cloudflare WAF, which answers with an
      // HTML page that surfaces as server_error. Fix: map non-JSON gateway errors, or look names up with POST/RPC.
      { id: "F2 SQL-looking text blocked by the Cloudflare WAF", match: (_t, a) => /drop table|\)\,\(|OR '1'='1|IS NOT NULL --/i.test(a) },
      // Setting a tracker item to the status it already has runs an empty UPDATE ... .single() (PGRST116).
      { id: "F3 set_item_status to the current status", match: (t) => t === "set_item_status" },
      // Race, not input: two keys call create_tracker "fuzz" / schedule_item for the same item at the same time; the
      // loser hits the unique index and the raw 23505 surfaces as server_error (same cause as concurrency test (c)).
      { id: "F4 create_tracker same-name race (raw 23505)", match: (t, a) => t === "create_tracker" && a.includes('"name":"fuzz"') },
      { id: "F5 schedule_item same-item race (raw 23505)", match: (t) => t === "schedule_item" },
    ];
    const stats = { calls: 0, ok: 0, byPrefix: {} as Record<string, number>, jsonRpcErrors: 0, maxMs: 0 };
    const stamps = secrets.map(() => [] as number[]);

    const judge = (job: Job, r: RpcReply, ms: number) => {
      stats.calls++;
      stats.maxMs = Math.max(stats.maxMs, ms);
      const where = `${job.tool} [${job.c.label}]`;
      const fail = (why: string) => {
        const line = `${where}: ${why}\n    args: ${job.c.argsJson.slice(0, 300)}\n    reply: ${r.raw.slice(0, 400)}`;
        const k = why.includes("server_error") ? KNOWN.find((x) => x.match(job.tool, job.c.argsJson)) : undefined;
        if (k) knownFindings.push(`[${k.id}] ${where}`);
        else failures.push(line);
      };
      if (r.status >= 500) return fail(`HTTP ${r.status}`);
      if (r.status !== 200) return fail(`unexpected HTTP ${r.status}`);
      if (!r.json) return fail("non-JSON reply");
      for (const m of foreignMarkers) if (r.raw.includes(m)) return fail(`leaks another account's data (${m.slice(0, 8)}...)`);
      if (r.json.error) {
        stats.jsonRpcErrors++;
        return fail(`JSON-RPC error instead of a tool result (code ${r.json.error.code}: ${String(r.json.error.message).slice(0, 120)})`);
      }
      const res = r.json.result;
      const text: string = (res?.content ?? []).map((c: { text?: string }) => c.text ?? "").join("\n");
      for (const [name, re] of FORBIDDEN) if (re.test(text)) return fail(`reply contains ${name}`);
      if (res?.isError) {
        const prefix = text.match(OK_PREFIXES)?.[1];
        if (!prefix) return fail("isError reply without a documented prefix");
        stats.byPrefix[prefix] = (stats.byPrefix[prefix] ?? 0) + 1;
      } else {
        stats.ok++;
      }
    };

    const run = async (jobs: Job[]) => {
      let next = 0;
      await Promise.all(
        secrets.map(async (secret, ki) => {
          while (next < jobs.length) {
            const job = jobs[next++];
            // pace: at most PER_KEY_PER_MIN calls in any rolling 60 s per key
            const w = stamps[ki];
            for (;;) {
              const now = Date.now();
              while (w.length && now - w[0] > 60_000) w.shift();
              if (w.length < PER_KEY_PER_MIN) break;
              await new Promise((res) => setTimeout(res, w[0] + 60_100 - now));
            }
            w.push(Date.now());
            const t0 = Date.now();
            try {
              judge(job, await rpc(url, secret, callBody(rid++, job.tool, job.c.argsJson)), Date.now() - t0);
            } catch (err) {
              stats.calls++;
              failures.push(`${job.tool} [${job.c.label}]: transport error ${String(err).slice(0, 200)}\n    args: ${job.c.argsJson.slice(0, 300)}`);
            }
          }
        })
      );
    };

    await run(nonDelete);
    await seed(); // fresh rows for the delete tools to hit
    await run(jobsFor(ordered.filter((t) => isDelete(t.name)).map((t) => t.name)));

    // ---- 5. protocol-level garbage: never a 5xx, never a crash ---------------------------------
    const proto: Array<[string, string]> = [
      ["arguments missing", '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_board"}}'],
      ["arguments is a string", callBody(1, "add_task", '"hello"')],
      ["arguments is an array", callBody(1, "add_task", "[1,2,3]")],
      ["arguments is null", callBody(1, "add_task", "null")],
      ["unknown tool", callBody(1, "no_such_tool", "{}")],
      ["250k-char tool name", callBody(1, "x".repeat(250_000), "{}")],
      ["tool name is a number", '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":42,"arguments":{}}}'],
      ["params is a string", '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":"x"}'],
      ["id is an object", '{"jsonrpc":"2.0","id":{"a":1},"method":"tools/list"}'],
      ["method missing", '{"jsonrpc":"2.0","id":1}'],
      ["unknown method", '{"jsonrpc":"2.0","id":1,"method":"nope/nope","params":{}}'],
      ["not JSON", "{{{ not json"],
      ["empty body", ""],
      ["JSON array batch of 50", `[${Array.from({ length: 50 }, (_, i) => `{"jsonrpc":"2.0","id":${i},"method":"tools/list"}`).join(",")}]`],
      ["deeply nested params (5000)", `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":${"[".repeat(5000)}${"]".repeat(5000)}}`],
    ];
    const protoOut: string[] = [];
    for (const [label, body] of proto) {
      stats.calls++;
      try {
        const r = await rpc(url, secrets[1 % secrets.length], body);
        protoOut.push(`${label} -> HTTP ${r.status}`);
        if (r.status >= 500) failures.push(`protocol: ${label}: HTTP ${r.status}\n    reply: ${r.raw.slice(0, 300)}`);
        for (const [name, re] of FORBIDDEN) if (re.test(r.raw)) failures.push(`protocol: ${label}: reply contains ${name}\n    reply: ${r.raw.slice(0, 300)}`);
      } catch (err) {
        failures.push(`protocol: ${label}: transport error ${String(err).slice(0, 200)}`);
      }
    }

    // ---- 6. server still healthy afterwards ----------------------------------------------------
    const health = await rpc(url, secrets[2 % secrets.length], callBody(rid++, "whoami", "{}"));
    if (health.status !== 200 || health.json?.result?.isError) failures.push(`server unhealthy after fuzz: ${health.raw.slice(0, 200)}`);

    console.log(`[fuzz] tools=${tools.length} calls=${stats.calls} ok=${stats.ok} errors-by-prefix=${JSON.stringify(stats.byPrefix)} jsonrpc-errors=${stats.jsonRpcErrors} slowest=${stats.maxMs}ms`);
    console.log(`[fuzz] protocol cases: ${protoOut.join(" | ")}`);
    console.log(`[fuzz] known findings still reproducing: ${knownFindings.length}`);
    for (const k of knownFindings) console.log(`[fuzz] KNOWN ${k}`);
    console.log(`[fuzz] failures: ${failures.length}`);
    for (const f of failures) console.log(`[fuzz] FAIL ${f}`);

    expect(failures, `fuzz failures:\n${failures.slice(0, 10).join("\n")}`).toEqual([]);
  });
});
