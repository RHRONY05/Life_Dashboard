// Concurrency tests (V16): two callers act at the same instant against the real database.
// Service level, as the e2e user. Each case runs the race ROUNDS times because a race is a matter
// of timing, then asserts the invariant. A case that proves a real race is marked `it.fails`
// with a comment naming the finding, so the suite stays green but the bug stays visible.

import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { createServerClient } from "@supabase/ssr";
import { resetUserData, E2E_USER_ID } from "../helpers/reset";
import type { Database } from "@/types/database";
import type { Ctx } from "@/lib/ctx";
import { createNote, getNote, updateNote, updateNoteForAgent } from "@/lib/services/notes";
import { createPaymentTodo, markPaymentPaid, listPaymentTodos } from "@/lib/services/payment-todos";
import { createEntry, settlePerson, getPersonEntries } from "@/lib/services/money";
import { createTask, getBoard } from "@/lib/services/tasks";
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

  // (a) FINDING (2026-11-29): updateNote / updateNoteForAgent check `updated_at` in application code
  // (SELECT, compare) and then UPDATE by id only, so two writers holding the same stale timestamp both
  // pass the check and the second silently overwrites the first (lost update).
  // Fix for the lead: make the UPDATE conditional (`.eq("updated_at", baseUpdatedAt)`) and treat 0 rows as `stale`.
  it.fails("(a) owner and agent update the same note with the same expectedUpdatedAt: exactly one wins, no lost update", async () => {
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

  // (b) FINDING (2026-11-29): markPaymentPaid reads the todo, checks `paid_on`, inserts the expense and only
  // then updates the todo, all unconditionally. Two callers at the same instant both see it open, so BOTH succeed
  // and TWO expenses are created (money counted twice in Spending). Measured: wins=2, expenses=2 in round 0.
  // Fix for the lead: claim the row first with a conditional update (`update ... where id = ? and paid_on is null
  // returning *`, 0 rows -> ConflictError("already_paid")) before inserting the expense, or do it in one SQL function.
  it.fails("(b) two mark_payment_paid on one todo in parallel: paid once, one expense", async () => {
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

  // (c) FINDING (2026-11-29): the unique index keeps the data right (one person row, verified below), but the loser of
  // the race gets the raw Postgres error 23505 "duplicate key value violates unique constraint people_user_name_unique"
  // (4 of 4 rounds). Through MCP that becomes `server_error`, in the UI a 500. Fix for the lead: in createEntry, catch
  // code 23505 on the people insert, re-select the person and carry on (or throw ConflictError).
  // people has a unique index on (user_id, lower(name)), so two people can never exist. The question
  // is only whether the loser gets a clean outcome. createEntry does SELECT-then-INSERT, so the loser
  // hits the unique index. Reported as a finding if it surfaces a raw database error instead of an app error.
  it.fails("(c) two createEntry for the same NEW person: one person row, both entries kept or a clean conflict", async () => {
    const seen: string[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      const name = `Racer ${i}`;
      const results = await Promise.allSettled([
        createEntry(owner, { personName: name, kind: "lent", amount: 100 }),
        createEntry(agent, { personName: name.toUpperCase(), kind: "lent", amount: 200 }),
      ]);
      const { data: people } = await getAdminClient().from("people").select("id").eq("user_id", E2E_USER_ID).ilike("name", name);
      expect(people?.length, `round ${i}: people rows`).toBe(1);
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

  // (d) FINDING (2026-11-29): createTask reads max(position) and inserts max+1 with no lock and no unique index, so
  // parallel adds all get the same position (measured: 1,1,1,1,1,1,1,1,1,1 = 1 distinct of 10). Nothing breaks and the
  // board still lists them in a stable order (asserted below), but reorder_task / up-down swaps between equal positions
  // do nothing visible, and ties are broken by the database, not by the app. Fix for the lead: add `created_at` as the
  // tie-break in the board ordering, or allocate positions in SQL (`coalesce(max(position),0)+1` inside the insert).
  // createTask reads the max position and inserts max+1, with no lock and no unique index.
  it.fails("(d) 10 parallel add_task to the same day: 10 tasks, positions distinct (or deterministic order)", async () => {
    const today = "2026-11-30";
    const created = await Promise.all(
      Array.from({ length: 10 }, (_, i) => createTask(i % 2 ? owner : agent, { title: `Parallel ${i}`, dueOn: "today" }, today))
    );
    expect(created.length).toBe(10);
    const board = await getBoard(owner, today);
    const tasks = board.columns.today;
    expect(tasks.length).toBe(10);
    const positions = tasks.map((t) => t.position);
    const distinct = new Set(positions).size;
    console.log(`[concurrency d] positions: ${positions.join(",")} (distinct ${distinct}/10)`);
    // Order must be deterministic whatever happens: sorted by position, ties broken by creation.
    const again = (await getBoard(owner, today)).columns.today.map((t) => t.id);
    expect(again).toEqual(tasks.map((t) => t.id));
    // FINDING if this fails: duplicate positions (see report).
    expect(distinct, `positions ${positions.join(",")}`).toBe(10);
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
