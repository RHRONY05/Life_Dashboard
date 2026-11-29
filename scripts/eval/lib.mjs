// Shared helpers for the agent evaluation (see .agent/09-TESTING.md "Agent evaluation").
// Node ESM, no new dependencies. Touches ONLY the e2e user's rows (never ALLOWED_EMAIL's).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..", "..");
export const KEY_NAME = "Eval assistant";
export const PORT = 3800;

export const READ_WRITE_SCOPES = [
  "tasks:read", "tasks:write", "trackers:read", "trackers:write", "money:read", "money:write",
  "renewals:read", "renewals:write", "links:read", "links:write", "notes:read", "notes:write", "activity:read",
];

/** Loads .env.local into process.env (does not override existing values). */
export function loadEnv() {
  const file = path.join(ROOT, ".env.local");
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

export function admin() {
  loadEnv();
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export const tz = () => process.env.APP_TIMEZONE || "Asia/Dhaka";

export function dateIn(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz(), year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
export function addDays(ymd, n) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Finds the e2e user. Throws if it is (or equals) the owner account. */
export async function getE2EUser(db) {
  const e2e = process.env.E2E_EMAIL;
  if (!e2e) throw new Error("E2E_EMAIL missing");
  if (e2e.toLowerCase() === (process.env.ALLOWED_EMAIL || "").toLowerCase()) {
    throw new Error("[Safety] E2E_EMAIL equals ALLOWED_EMAIL: refusing to touch the owner's data");
  }
  const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw new Error(error.message);
  const u = data.users.find((x) => x.email === e2e);
  if (!u) throw new Error(`e2e user ${e2e} not found`);
  return u.id;
}

/** Same order as tests/helpers/reset.ts. Only this one user id. */
export async function resetUser(db, uid) {
  for (const t of [
    "agent_audit", "api_keys", "reminder_log", "tasks", "task_lists", "tracker_items", "trackers",
    "payment_todos", "expenses", "user_settings", "iou_entries", "people", "renewals", "links", "notes",
  ]) {
    const { error } = await db.from(t).delete().eq("user_id", uid);
    if (error) throw new Error(`reset ${t}: ${error.message}`);
  }
}

function must(r, what) {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
}

/** Realistic small dataset. Returns the dates and ids used. */
export async function seed(db, uid) {
  const today = dateIn();
  const tomorrow = addDays(today, 1);
  const yesterday = addDays(today, -1);
  const older = addDays(today, -4);
  const monthStart = today.slice(0, 8) + "01";
  const ins = async (table, rows, what) =>
    must(await db.from(table).insert(rows.map((r) => ({ user_id: uid, ...r }))).select(), what);

  const tasks = await ins("tasks", [
    { title: "Finish DBMS assignment", due_on: today, position: 1 },
    { title: "Buy printer paper", due_on: today, position: 2, done_at: new Date().toISOString() },
    { title: "Email supervisor about thesis", due_on: older, position: 1 },
    { title: "Pay hostel fee", due_on: yesterday, position: 1 },
    { title: "Plan weekend trip", due_on: tomorrow, position: 1 },
  ], "tasks");
  const lists = await ins("task_lists", [{ name: "To do later", position: 1 }], "lists");
  await ins("tasks", [{ title: "Renew library card", list_id: lists[0].id, position: 1 }], "list task");

  const [tracker] = await ins("trackers", [{ name: "NeetCode mini", description: "5 starter problems" }], "tracker");
  const problems = ["Two Sum", "Valid Anagram", "Contains Duplicate", "Group Anagrams", "Top K Frequent Elements"];
  const items = await ins("tracker_items", problems.map((title, i) => ({ tracker_id: tracker.id, title, position: i + 1 })), "items");

  const people = await ins("people", [{ name: "Rafi" }, { name: "Sami" }, { name: "Nabil" }], "people");
  const p = Object.fromEntries(people.map((x) => [x.name, x.id]));
  await ins("iou_entries", [
    { person_id: p.Rafi, kind: "lent", amount_bdt: 500, note: "rickshaw fare", occurred_on: addDays(today, -6) },
    { person_id: p.Sami, kind: "lent", amount_bdt: 500, note: "book money", occurred_on: addDays(today, -5) },
    { person_id: p.Nabil, kind: "borrowed", amount_bdt: 200, note: "tea and snacks", occurred_on: addDays(today, -3) },
  ], "ious");

  await ins("user_settings", [{ monthly_budget_bdt: 10000 }], "settings");
  await ins("expenses", [
    { amount_bdt: 250, category: "food", note: "lunch", spent_on: monthStart },
    { amount_bdt: 100, category: "transport", note: "bus", spent_on: monthStart },
  ], "expenses");
  await ins("payment_todos", [{ title: "Mosque donation", amount_bdt: 500, category: "giving", due_on: today }], "payment todo");
  await ins("renewals", [{
    name: "ChatGPT Plus", category: "subscription", amount: 20, currency: "USD", cycle: "monthly",
    renews_on: today, auto_renew: true, remind_days_before: 3,
  }], "renewal");
  await ins("notes", [{
    title: "Study", doc: null,
    body_md: "# Study\n\n## Todo\n\n- Revise SQL joins\n- Practise two-pointer problems\n\n## Done\n\n- Finished OS chapter 3\n\n## Ideas\n\n- Build a flashcard app\n",
  }], "note");

  return { today, tomorrow, yesterday, older, tracker: tracker.id, items, tasks, lists, people: p };
}

/** Creates the "Eval assistant" key (read+write scopes, NO delete). Returns { id, secret }. */
export async function createEvalKey(db, uid, scopes = READ_WRITE_SCOPES) {
  const secret = "ld_" + crypto.randomBytes(32).toString("base64url");
  const row = must(
    await db.from("api_keys").insert({
      user_id: uid, name: KEY_NAME, prefix: secret.slice(0, 11),
      key_hash: crypto.createHash("sha256").update(secret).digest("hex"),
      scopes,
    }).select("id").single(),
    "key",
  );
  return { id: row.id, secret };
}

/** Writes the git-ignored secret file and the session-only MCP config. Never prints the secret. */
export function writeSecretFiles(secret) {
  fs.writeFileSync(path.join(HERE, ".secret"), secret);
  fs.writeFileSync(
    path.join(HERE, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        "life-dashboard": { type: "http", url: `http://localhost:${PORT}/api/mcp`, headers: { Authorization: `Bearer ${secret}` } },
      },
    }, null, 2),
  );
}
export function removeSecretFiles() {
  for (const f of [".secret", ".mcp.json"]) fs.rmSync(path.join(HERE, f), { force: true });
}

/** Fresh state: reset e2e user, seed (+ optional scenario extras), create the key, write files. */
export async function freshSetup(db, uid, extra, scopes) {
  await resetUser(db, uid);
  const ctx = await seed(db, uid);
  if (extra) await extra(db, uid, ctx);
  const key = await createEvalKey(db, uid, scopes);
  writeSecretFiles(key.secret);
  return { ...ctx, keyId: key.id };
}
