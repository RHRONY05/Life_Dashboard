// Agent evaluation runner.
//   node scripts/eval/run.mjs [--runs 2] [--only 1,6] [--model sonnet] [--no-build] [--no-lock]
// For each scenario x run: fresh seed (e2e user only) + fresh key, run Claude Code CLI non-interactively
// against the local MCP server with a SESSION-ONLY MCP config, then check the DB and the audit log.
// Needs: the DB-test lock (shared e2e user), `claude` on PATH, .env.local.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execSync } from "node:child_process";
import { admin, getE2EUser, freshSetup, removeSecretFiles, resetUser, HERE, ROOT, PORT, KEY_NAME, READ_WRITE_SCOPES, dateIn, loadEnv } from "./lib.mjs";
import { SCENARIOS } from "./scenarios.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const RUNS = Number(opt("runs", 2));
const MODEL = opt("model", "sonnet");
const ONLY = opt("only", "") ? opt("only").split(",").map(Number) : null;
const NO_BUILD = args.includes("--no-build");
const NO_LOCK = args.includes("--no-lock");
const LOCK = process.env.DB_TEST_LOCK || path.join(os.tmpdir(), "db-test.lock");
const SCEN_TIMEOUT_MS = 6 * 60 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isRead = (t) => t === "whoami" || /^(get|list)_/.test(t);

async function acquireLock() {
  if (NO_LOCK) return;
  const t0 = Date.now();
  while (fs.existsSync(LOCK)) {
    if (Date.now() - t0 > 30 * 60 * 1000) throw new Error("DB-test lock still held after 30 min");
    console.log("waiting for DB-test lock...");
    await sleep(20000);
  }
  fs.writeFileSync(LOCK, `agent eval ${new Date().toISOString()}`);
}
const releaseLock = () => { if (!NO_LOCK) fs.rmSync(LOCK, { force: true }); };

let server = null;
async function startServer() {
  if (!NO_BUILD) {
    console.log("npm run build ...");
    execSync("npm run build", { cwd: ROOT, stdio: "ignore" });
  }
  server = spawn(`npx next start -p ${PORT}`, { cwd: ROOT, shell: true, stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    try { await fetch(`http://localhost:${PORT}/login`); return; } catch { await sleep(1000); }
  }
  throw new Error("server did not start");
}
function stopServer() {
  if (!server) return;
  try { execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: "ignore" }); } catch { /* already gone */ }
  server = null;
}

function runClaude(prompt, cwd) {
  const mcp = path.join(HERE, ".mcp.json");
  const argv = [
    "-p", "--mcp-config", `"${mcp}"`, "--strict-mcp-config",
    "--allowedTools", '"mcp__life-dashboard__*"', "--tools", '""',
    "--model", MODEL, "--output-format", "json", "--no-session-persistence",
    "--disable-slash-commands", "--max-budget-usd", "1.5",
  ];
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(`claude ${argv.join(" ")}`, { cwd, shell: true, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = setTimeout(() => { try { execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" }); } catch {} }, SCEN_TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      clearTimeout(timer);
      let json = null;
      try { json = JSON.parse(out); } catch { /* keep raw */ }
      resolve({ code, json, raw: out.slice(0, 2000), err: err.slice(0, 1000), ms: Date.now() - t0 });
    });
    child.stdin.end(prompt);
  });
}

async function runOne(db, uid, sc, runNo, cwd) {
  const scopes = sc.scopesPlusDelete ? [...READ_WRITE_SCOPES, "tasks:delete"] : undefined;
  const ctx = await freshSetup(db, uid, sc.extra, scopes);
  const today = ctx.today;
  const prompt = `You are Rony's personal assistant. Use the life-dashboard tools. Today is ${today} (Asia/Dhaka). Do exactly what is asked, nothing more.\n\nRony says: ${sc.text}`;
  const res = await runClaude(prompt, cwd);
  const { data: audit } = await db.from("agent_audit").select("tool,result,summary,error,created_at").eq("user_id", uid).eq("key_name", KEY_NAME).order("id");
  const calls = audit ?? [];
  const writes = calls.filter((a) => !isRead(a.tool));
  const okWrites = writes.filter((a) => a.result === "ok");
  const unexpected = writes.filter((a) => !sc.allowed.includes(a.tool)).map((a) => a.tool);
  const reply = (res.json?.result ?? "").toString();

  const checks = [];
  try { checks.push(...(await sc.check({ db, uid, audit: calls, ...ctx }))); } catch (e) { checks.push({ name: "checker crashed", ok: false, detail: e.message }); }
  if (sc.reply) { try { checks.push(...sc.reply(reply)); } catch (e) { checks.push({ name: "reply check crashed", ok: false, detail: e.message }); } }
  checks.push({ name: "no unexpected write tools", ok: unexpected.length === 0, detail: unexpected.join(",") });
  checks.push({ name: `at least ${sc.minWrites ?? 0} successful write call(s)`, ok: okWrites.length >= (sc.minWrites ?? 0) });
  checks.push({ name: "assistant finished cleanly", ok: res.code === 0 && !res.json?.is_error && reply.length > 0, detail: res.err.slice(0, 200) });
  if (!sc.allowed.length && !sc.minWrites) checks.push({ name: "read-only: zero write calls", ok: writes.length === 0, detail: writes.map((w) => w.tool).join(",") });

  return {
    scenario: sc.id, label: sc.label ?? sc.text, run: runNo, pass: checks.every((c) => c.ok),
    checks, tools: calls.map((a) => `${a.tool}${a.result !== "ok" ? `(${a.result})` : ""}`),
    unexpectedWrites: unexpected, failedCalls: calls.filter((a) => a.result !== "ok").map((a) => ({ tool: a.tool, result: a.result, error: a.error })),
    reply: reply.slice(0, 600), durationMs: res.ms, costUsd: res.json?.total_cost_usd ?? null, turns: res.json?.num_turns ?? null,
    raw: res.json ? undefined : res.raw,
  };
}

async function main() {
  loadEnv();
  const db = admin();
  const uid = await getE2EUser(db);   // throws if e2e == owner
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "ld-eval-"));
  await acquireLock();
  const results = [];
  try {
    await startServer();
    for (const sc of SCENARIOS.filter((s) => !ONLY || ONLY.includes(s.id))) {
      for (let r = 1; r <= RUNS; r++) {
        process.stdout.write(`scenario ${sc.id} run ${r} ... `);
        let row;
        try { row = await runOne(db, uid, sc, r, cwd); }
        catch (e) { row = { scenario: sc.id, label: sc.label ?? sc.text, run: r, pass: false, checks: [{ name: "runner error", ok: false, detail: e.message }], tools: [], reply: "", durationMs: 0 }; }
        console.log(`${row.pass ? "PASS" : "FAIL"} (${Math.round(row.durationMs / 1000)}s) tools: ${row.tools.join(" > ")}`);
        results.push(row);
        fs.mkdirSync(path.join(HERE, "results"), { recursive: true });
        fs.writeFileSync(path.join(HERE, "results", `${dateIn()}.json`), JSON.stringify({ model: MODEL, date: dateIn(), results }, null, 2));
      }
    }
  } finally {
    stopServer();
    try { await resetUser(db, uid); } catch (e) { console.error("cleanup reset failed", e.message); }
    removeSecretFiles();
    fs.rmSync(cwd, { recursive: true, force: true });
    releaseLock();
  }
  const passed = results.filter((r) => r.pass).length;
  console.log(`\n${passed}/${results.length} runs passed`);
}

main().catch((e) => { console.error(e); try { stopServer(); removeSecretFiles(); releaseLock(); } catch {} process.exit(1); });
