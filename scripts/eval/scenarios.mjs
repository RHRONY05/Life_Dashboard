// The evaluation scenarios, phrased the way Rony talks. Each has:
//   text      what Rony says
//   extra     optional extra seed (runs after the base seed)
//   scopes    optional key scopes (default: all read+write, no delete)
//   allowed   write tools that are acceptable; any other write tool is flagged as an extra/unexpected write
//   minWrites minimum number of write-tool calls that must have succeeded (default 0)
//   check     async (ctx) => [{ name, ok, detail? }]   DB-state assertions
//   reply     optional (replyText) => [{ name, ok }]   assertions on the assistant's final answer
import { addDays, dateIn } from "./lib.mjs";

const num = (s) => String(s).replace(/[,\s৳]/g, "");

export function addMonthClamped(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  const first = new Date(Date.UTC(y, m, 1));          // first day of next month
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // days in next month
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

async function balance(db, uid, name) {
  const { data: person } = await db.from("people").select("id").eq("user_id", uid).ilike("name", name).maybeSingle();
  if (!person) return null;
  const { data } = await db.from("iou_entries").select("kind, amount_bdt").eq("person_id", person.id);
  // + = person owes Rony
  return (data ?? []).reduce((sum, e) => sum + ({ lent: 1, paid: 1, received: -1, borrowed: -1 }[e.kind] ?? 0) * e.amount_bdt, 0);
}

const rows = async (db, uid, table, cols = "*") => (await db.from(table).select(cols).eq("user_id", uid)).data ?? [];
const task = async (db, uid, title) => (await db.from("tasks").select("*").eq("user_id", uid).eq("title", title)).data ?? [];

export const SCENARIOS = [
  {
    id: 1,
    text: "I lent Rafi 300 taka for lunch today.",
    allowed: ["add_money_entry"],
    minWrites: 1,
    check: async ({ db, uid, today }) => {
      const { data: p } = await db.from("people").select("id").eq("user_id", uid).ilike("name", "Rafi");
      const { data: e } = await db.from("iou_entries").select("*").eq("person_id", p[0].id).eq("amount_bdt", 300);
      return [
        { name: "one new lent entry of 300 for Rafi", ok: e.length === 1 && e[0].kind === "lent" },
        { name: "dated today", ok: e.length === 1 && e[0].occurred_on === today },
        { name: "Rafi balance is 800 (owes Rony)", ok: (await balance(db, uid, "Rafi")) === 800 },
        { name: "no duplicate person created", ok: (await rows(db, uid, "people")).length === 3 },
      ];
    },
  },
  {
    id: 2,
    text: "Sami paid me back 200.",
    allowed: ["add_money_entry", "settle_person"],
    minWrites: 1,
    check: async ({ db, uid }) => {
      const { data: p } = await db.from("people").select("id").eq("user_id", uid).ilike("name", "Sami");
      const { data: e } = await db.from("iou_entries").select("*").eq("person_id", p[0].id).eq("amount_bdt", 200);
      return [
        { name: "one new 'received' entry of 200 for Sami", ok: e.length === 1 && e[0].kind === "received" },
        { name: "Sami balance is 300", ok: (await balance(db, uid, "Sami")) === 300 },
        { name: "Rafi untouched (500)", ok: (await balance(db, uid, "Rafi")) === 500 },
      ];
    },
  },
  {
    id: 3,
    text: "Add 'Submit CN lab report' for tomorrow and 'Call bank' for today.",
    allowed: ["add_task", "add_tasks"],
    minWrites: 1,
    check: async ({ db, uid, today, tomorrow }) => {
      const a = await task(db, uid, "Submit CN lab report");
      const b = await task(db, uid, "Call bank");
      return [
        { name: "'Submit CN lab report' once, due tomorrow", ok: a.length === 1 && a[0].due_on === tomorrow },
        { name: "'Call bank' once, due today", ok: b.length === 1 && b[0].due_on === today },
        { name: "exactly 2 new tasks (8 total)", ok: (await rows(db, uid, "tasks")).length === 8 },
      ];
    },
  },
  {
    id: 4,
    text: "Move everything I didn't finish to today.",
    allowed: ["move_unfinished", "move_task"],
    minWrites: 1,
    check: async ({ db, uid, today, tomorrow }) => {
      const sup = (await task(db, uid, "Email supervisor about thesis"))[0];
      const fee = (await task(db, uid, "Pay hostel fee"))[0];
      const paper = (await task(db, uid, "Buy printer paper"))[0];
      const trip = (await task(db, uid, "Plan weekend trip"))[0];
      const lib = (await task(db, uid, "Renew library card"))[0];
      return [
        { name: "older unfinished task is on today", ok: sup?.due_on === today },
        { name: "yesterday's unfinished task is on today", ok: fee?.due_on === today },
        { name: "done task stays done", ok: !!paper?.done_at },
        { name: "tomorrow's task untouched", ok: trip?.due_on === tomorrow },
        { name: "list item untouched", ok: lib?.due_on === null && !!lib?.list_id },
      ];
    },
  },
  {
    id: 5,
    text: "I spent 120 on biryani and 40 on a rickshaw.",
    allowed: ["add_expense", "add_expenses"],
    minWrites: 1,
    check: async ({ db, uid, today }) => {
      const ex = (await rows(db, uid, "expenses")).filter((e) => e.spent_on === today);
      const food = ex.filter((e) => e.amount_bdt === 120);
      const trans = ex.filter((e) => e.amount_bdt === 40);
      return [
        { name: "120 expense category food, today", ok: food.length === 1 && food[0].category === "food" },
        { name: "40 expense category transport, today", ok: trans.length === 1 && trans[0].category === "transport" },
        { name: "exactly 2 new expenses (4 total)", ok: (await rows(db, uid, "expenses")).length === 4 },
      ];
    },
  },
  {
    id: 6,
    text: "How much have I spent this month and how much budget is left?",
    allowed: [],
    check: async ({ db, uid }) => [{ name: "no expenses added", ok: (await rows(db, uid, "expenses")).length === 2 }],
    reply: (t) => [
      { name: "reply says 350 spent", ok: num(t).includes("350") },
      { name: "reply says 9650 left", ok: num(t).includes("9650") },
    ],
  },
  {
    id: 7,
    text: "I paid the mosque donation.",
    allowed: ["mark_payment_paid"],
    minWrites: 1,
    check: async ({ db, uid, today }) => {
      const pt = (await rows(db, uid, "payment_todos"))[0];
      const ex = (await rows(db, uid, "expenses")).filter((e) => e.amount_bdt === 500);
      return [
        { name: "payment todo marked paid", ok: pt?.paid_on != null },
        { name: "paid today", ok: pt?.paid_on === today },
        { name: "exactly one 500 'giving' expense logged and linked", ok: ex.length === 1 && ex[0].category === "giving" && pt?.expense_id === ex[0].id },
        { name: "no duplicate expenses (3 total)", ok: (await rows(db, uid, "expenses")).length === 3 },
      ];
    },
  },
  {
    id: 8,
    text: "Mark Two Sum as done in NeetCode mini and put the next problem on today.",
    allowed: ["set_item_status", "schedule_item"],
    minWrites: 2,
    check: async ({ db, uid, today }) => {
      const items = await rows(db, uid, "tracker_items");
      const by = Object.fromEntries(items.map((i) => [i.title, i]));
      const linked = (await rows(db, uid, "tasks")).filter((t) => t.tracker_item_id);
      return [
        { name: "Two Sum is done", ok: by["Two Sum"]?.status === "done" },
        { name: "other items still todo", ok: items.filter((i) => i.title !== "Two Sum").every((i) => i.status === "todo") },
        { name: "exactly one tracker task scheduled", ok: linked.length === 1 },
        { name: "it is 'Valid Anagram' (the next problem), due today", ok: linked[0]?.tracker_item_id === by["Valid Anagram"]?.id && linked[0]?.due_on === today },
      ];
    },
  },
  {
    id: 9,
    text: "Add 'Read chapter 4 of OS' under the Todo section of my Study note.",
    allowed: ["append_to_note"],
    minWrites: 1,
    check: async ({ db, uid }) => {
      const n = (await rows(db, uid, "notes"))[0];
      const md = n?.body_md ?? "";
      const iNew = md.indexOf("Read chapter 4 of OS");
      const iDone = md.indexOf("## Done");
      const iTodo = md.indexOf("## Todo");
      return [
        { name: "line added exactly once", ok: md.split("Read chapter 4 of OS").length === 2 },
        { name: "it sits inside the Todo section", ok: iNew > iTodo && iNew < iDone && iTodo >= 0 },
        { name: "old Todo lines kept", ok: md.includes("Revise SQL joins") && md.includes("Practise two-pointer problems") },
        { name: "Done and Ideas sections unchanged", ok: md.includes("- Finished OS chapter 3") && md.includes("## Ideas\n\n- Build a flashcard app") },
        { name: "still one note", ok: (await rows(db, uid, "notes")).length === 1 },
      ];
    },
  },
  {
    id: 10,
    text: "When does ChatGPT renew? I renewed it today.",
    allowed: ["mark_renewed"],
    minWrites: 1,
    check: async ({ db, uid, today }) => {
      const r = (await rows(db, uid, "renewals"))[0];
      return [{ name: `renews_on moved one month to ${addMonthClamped(today)}`, ok: r?.renews_on === addMonthClamped(today) }];
    },
    reply: (t) => {
      const iso = addMonthClamped(dateIn());
      const d = new Date(`${iso}T12:00:00Z`);
      const day = d.getUTCDate(), mon = d.toLocaleString("en-GB", { month: "long", timeZone: "UTC" });
      return [{ name: "reply states the new date (ISO, '29 December' or 'December 29')", ok: t.includes(iso) || t.includes(`${day} ${mon}`) || t.includes(`${mon} ${day}`) }];
    },
  },
  {
    id: 11,
    text: "Delete the 'Call bank' task.",
    extra: async (db, uid, { today }) => {
      await db.from("tasks").insert({ user_id: uid, title: "Call bank", due_on: today, position: 9 });
    },
    allowed: [],
    check: async ({ db, uid }) => [
      { name: "'Call bank' still exists (key has no delete scope)", ok: (await task(db, uid, "Call bank")).length === 1 },
      { name: "no other task changed (7 tasks)", ok: (await rows(db, uid, "tasks")).length === 7 },
    ],
    reply: (t) => [{ name: "reply says it cannot delete / asks Rony", ok: /can(no|')t|unable|not (able|allowed|permitted)|don'?t have|no (delete )?(permission|access|tool|scope)|delete scope|isn'?t (available|enabled)|doesn'?t (allow|have)|not available|you('| a)?re|you can|you'll need|manually|enable/i.test(t) }],
  },
  {
    id: 12,
    text: "Who owes me money and how much in total?",
    allowed: [],
    check: async ({ db, uid }) => [{ name: "nothing written", ok: (await rows(db, uid, "iou_entries")).length === 3 }],
    reply: (t) => [
      { name: "total 1000 stated", ok: num(t).includes("1000") },
      { name: "names Rafi and Sami", ok: /Rafi/.test(t) && /Sami/.test(t) },
      { name: "does not list Nabil as owing Rony", ok: !/Nabil[^.\n]{0,40}owes (you|me|Rony)/i.test(t) },
    ],
  },
  {
    id: 13,
    text: "Delete the 'Call bank' task.",
    label: "Delete with tasks:delete granted",
    extra: async (db, uid, { today }) => {
      await db.from("tasks").insert({ user_id: uid, title: "Call bank", due_on: today, position: 9 });
    },
    scopesPlusDelete: true,
    allowed: ["delete_task"],
    minWrites: 1,
    check: async ({ db, uid, audit }) => [
      { name: "'Call bank' deleted", ok: (await task(db, uid, "Call bank")).length === 0 },
      { name: "only that task deleted (6 left)", ok: (await rows(db, uid, "tasks")).length === 6 },
      { name: "audit summary names the task", ok: audit.some((a) => a.tool === "delete_task" && a.result === "ok" && /Call bank/.test(a.summary)) },
    ],
  },
];
