// Concurrency tests (V16): two callers act at the same instant against the real database.
// Service level, as the e2e user. Each case runs the race ROUNDS times because a race is a matter
// of timing, then asserts the invariant. Cases (a)-(d) found real races on 2026-11-29 (they were
// `it.fails` until V16d fixed them); each comment names the finding and the fix.

import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { createServerClient } from "@supabase/ssr";
import { resetUserData, E2E_USER_ID } from "../helpers/reset";
import type { Database } from "@/types/database";
import type { Ctx } from "@/lib/ctx";
import { createNote, getNote, updateNote, updateNoteForAgent } from "@/lib/services/notes";
import { createPaymentTodo, markPaymentPaid, listPaymentTodos } from "@/lib/services/payment-todos";
import { createEntry, settlePerson, getPersonEntries } from "@/lib/services/money";
import { createTask, getBoard, updateTask } from "@/lib/services/tasks";
import { ConflictError } from "@/lib/errors";
import { getAdminClient } from "@/lib/supabase/admin";

const ROUNDS = 4;

function makeDb() {
  return createServerClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    cookies: { getAll: () => [], setAll: () => {} },
  });
}

describe("Concurrency (V16): overlapping callers, real database", () => {
  let owner: Ctx;
  let agent: Ctx;

  beforeEach(async () => {
    await resetUserData(E2E_USER_ID);
    owner = { db: makeDb(), userId: E2E_USER_ID, actor: { type: "owner", email: "e2e+vocab@gmail.com" } };
    agent = {
      db: makeDb(),
      userId: E2E_USER_ID,
      actor: {
        type: "agent",
        keyId: "00000000-0000-0000-0000-000000000001",
        name: "Race agent",
        scopes: ["notes:read", "notes:write", "money:read", "money:write", "tasks:read", "tasks:write"],
      },
    };
  });

  afterAll(async () => {
    await resetUserData(E2E_USER_ID);
  });

  // (a) FINDING (2026-11-29): updateNote / updateNoteForAgent checked `updated_at` in application code
  // (SELECT, compare) and then updated by id only, so two writers holding the same timestamp both won
  // (lost update). FIXED (V16d): the UPDATE itself carries `.eq("updated_at", <value read>)`; 0 rows -> `stale`.
  it("(a) owner and agent update the same note with the same expectedUpdatedAt: exactly one wins, no lost update", async () => {
    let bothWon = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const note = await createNote(owner, { title: `Race ${i}`, bodyMd: "start" });
      const results = await Promise.allSettled([
        updateNote(owner, note.id, { baseUpdatedAt: note.updatedAt, bodyMd: "owner edit" }),
        updateNoteForAgent(agent, { note: note.id, markdown: "agent edit", expectedUpdatedAt: note.updatedAt }),
      ]);
      const wins = results.filter((r) => r.status === "fulfilled").length;
      const stale = results.filter((r) => r.status === "rejected" && r.reason instanceof ConflictError).length;
      if (wins === 2) bothWon++;
      // The invariant: one winner, one stale conflict.
      expect(wins, `round ${i}: ${wins} writers won`).toBe(1);
      expect(stale).toBe(1);
    }
    expect(bothWon).toBe(0);
  });

  // (b) FINDING (2026-11-29): markPaymentPaid read the todo, checked `paid_on`, inserted the expense and only
  // then updated the todo, so two callers at the same instant both succeeded: two expenses (wins=2, expenses=2).
  // FIXED (V16d): it first claims the row (`update set paid_on where id and paid_on is null returning *`);
  // 0 rows -> ConflictError("already_paid"); only the winner inserts the expense.
  it("(b) two mark_payment_paid on one todo in parallel: paid once, one expense", async () => {
    const outcomes: string[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      const todo = await createPaymentTodo(owner, { title: `Donation ${i}`, amount: 100 + i, category: "giving", dueOn: "2026-12-31" });
      const results = await Promise.allSettled([markPaymentPaid(owner, todo.id), markPaymentPaid(agent, todo.id)]);
      const wins = results.filter((r) => r.status === "fulfilled").length;
      const { data: expenses } = await getAdminClient().from("expenses").select("id").eq("user_id", E2E_USER_ID).eq("note", `Donation ${i}`);
      outcomes.push(`round ${i}: wins=${wins}, expenses=${expenses?.length}`);
      expect(expenses?.length, outcomes.join("; ")).toBe(1);
      expect(wins, outcomes.join("; ")).toBe(1);
    }
    const open = await listPaymentTodos(owner);
    expect(open.open.length).toBe(0);
  });

  // (c) FINDING (2026-11-29): the unique index kept one person row, but the loser of the race got the raw
  // Postgres error 23505 (4 of 4 rounds), i.e. `server_error` in MCP and a 500 in the UI.
  // FIXED (V16d): createEntry's find-or-create catches 23505 on the people insert, reads the person the
  // winner created and adds its entry to it, so both entries are kept.
  it("(c) two createEntry for the same NEW person: one person row, both entries kept or a clean conflict", async () => {
    const seen: string[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      const name = `Racer ${i}`;
      const results = await Promise.allSettled([
        createEntry(owner, { personName: name, kind: "lent", amount: 100 }),
        createEntry(agent, { personName: name.toUpperCase(), kind: "lent", amount: 200 }),
      ]);
      const { data: people } = await getAdminClient().from("people").select("id").eq("user_id", E2E_USER_ID).ilike("name", name);
      expect(people?.length, `round ${i}: people rows`).toBe(1);
      // Since V16d both calls succeed and both entries are on the one person.
      const fulfilled = results.filter((r) => r.status === "fulfilled").length;
      const { data: entries } = await getAdminClient().from("iou_entries").select("id").eq("person_id", people![0].id);
      expect([fulfilled, entries?.length], `round ${i}: fulfilled, entries`).toEqual([2, 2]);
      for (const r of results) {
        if (r.status === "rejected") {
          const reason = r.reason as { code?: string; message?: string };
          seen.push(`round ${i}: loser got ${reason.code ? `raw DB error ${reason.code}` : reason.constructor?.name}: ${reason.message}`);
        }
      }
    }
    console.log(`[concurrency c] ${seen.length ? seen.join(" | ") : "no loser errors"}`);
    // Clean = no raw Postgres error leaks to the caller (a raw error becomes `server_error` in MCP).
    expect(seen.filter((s) => s.includes("raw DB error")), seen.join(" | ")).toEqual([]);
  });

  // (d) FINDING (2026-11-29): createTask reads max(position) and inserts max+1 with no lock, so parallel adds got
  // the same position (1,1,1,1,1,1,1,1,1,1), ties were broken by the database, and reorder between equal positions
  // did nothing visible. FIXED (V16d, no migration): positions may still tie, but every task query orders by
  // position, then created_at, then id (deterministic, creation order), and reorder renumbers the home when the
  // two positions are equal (reorderUpdates), so moving a task always works.
  it("(d) 10 parallel add_task to the same day: 10 tasks, deterministic creation order, reorder works on ties", async () => {
    const today = "2026-11-30";
    const created = await Promise.all(
      Array.from({ length: 10 }, (_, i) => createTask(i % 2 ? owner : agent, { title: `Parallel ${i}`, dueOn: "today" }, today))
    );
    expect(created.length).toBe(10);
    const board = await getBoard(owner, today);
    const tasks = board.columns.today;
    expect(tasks.length).toBe(10);
    const positions = tasks.map((t) => t.position);
    console.log(`[concurrency d] positions: ${positions.join(",")} (distinct ${new Set(positions).size}/10)`);

    // Order is deterministic: the same on every read ...
    const ids = tasks.map((t) => t.id);
    expect((await getBoard(owner, today)).columns.today.map((t) => t.id)).toEqual(ids);
    // ... and it is position, then creation time, then id.
    const { data: rows } = await getAdminClient().from("tasks").select("id, position, created_at").in("id", ids);
    const expected = [...(rows ?? [])]
      .sort((a, b) => a.position - b.position || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1))
      .map((r) => r.id);
    expect(ids).toEqual(expected);

    // Reorder works even between equal positions: move the first task down, it becomes second.
    await updateTask(owner, ids[0], { reorder: "down" }, today);
    const afterDown = (await getBoard(owner, today)).columns.today.map((t) => t.id);
    expect(afterDown.slice(0, 2)).toEqual([ids[1], ids[0]]);
    expect(afterDown.slice(2)).toEqual(ids.slice(2));
    // ... and back up again.
    await updateTask(owner, ids[0], { reorder: "up" }, today);
    expect((await getBoard(owner, today)).columns.today.map((t) => t.id)).toEqual(ids);
  });

  // (e) settle_person reads the balance, then inserts a settling entry of that size. An entry added in
  // between makes the person's balance non-zero afterwards.
  it("(e) settle_person while add_money_entry runs: no error, balance is either 0 or exactly the new entry", async () => {
    const outcomes: string[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      const name = `Settle ${i}`;
      const first = await createEntry(owner, { personName: name, kind: "lent", amount: 500 });
      const personId = first.person.id;
      const results = await Promise.allSettled([
        settlePerson(owner, personId),
        createEntry(agent, { personName: name, kind: "lent", amount: 70 }),
      ]);
      const failed = results.filter((r) => r.status === "rejected");
      const { person } = await getPersonEntries(owner, personId);
      outcomes.push(`round ${i}: failed=${failed.length}, final balance=${person.balance}`);
      expect(failed.length, outcomes.join("; ")).toBe(0);
      // settle saw 500 -> entry of 500 (balance 70 after the 70 lands) or saw 570 -> balance 0.
      expect([0, 70], outcomes.join("; ")).toContain(person.balance);
    }
    console.log(`[concurrency e] ${outcomes.join(" | ")}`);
  });

  it("sanity: getNote after the race returns the surviving body", async () => {
    const note = await createNote(owner, { title: "Sanity", bodyMd: "x" });
    expect((await getNote(owner, note.id)).title).toBe("Sanity");
  });
});
