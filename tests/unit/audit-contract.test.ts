import { describe, it, expect } from "vitest";
import { sanitiseArgs, summarise } from "@/lib/domain/audit";

/**
 * Pins the audit contract of 07-LOGIC section 6 beyond the example tests in audit.test.ts:
 * every sanitiseArgs boundary and every summarise() row, including the fallbacks used
 * when a tool call fails (no result) and the V13 tools. The Activity log is what keeps
 * secrets out of sight, so these exact strings are the contract.
 */

type Row = [
  tool: string,
  args: Record<string, unknown>,
  result: Record<string, unknown> | null | undefined,
  expected: string,
];

const ID = "12345678-abcd-ef01-2345-6789abcdef01"; // first 8 chars: 12345678

describe("sanitiseArgs boundaries", () => {
  it("returns {} for null and undefined", () => {
    expect(sanitiseArgs(null)).toEqual({});
    expect(sanitiseArgs(undefined)).toEqual({});
  });

  it("passes primitives and a root array through", () => {
    expect(sanitiseArgs(5)).toBe(5);
    expect(sanitiseArgs(false)).toBe(false);
    expect(sanitiseArgs("hi")).toBe("hi");
    expect(sanitiseArgs([1, "a", null])).toEqual([1, "a", null]);
  });

  it("keeps a 200-char string whole and cuts a 201-char one to 199 chars + ellipsis", () => {
    expect(sanitiseArgs({ t: "a".repeat(200) })).toEqual({ t: "a".repeat(200) });
    const cut = (sanitiseArgs({ t: "a".repeat(201) }) as { t: string }).t;
    expect(cut).toBe("a".repeat(199) + "…");
    expect(cut).toHaveLength(200);
  });

  it("cuts long strings at the root and inside arrays and nested objects", () => {
    expect(sanitiseArgs("b".repeat(250))).toBe("b".repeat(199) + "…");
    expect(sanitiseArgs({ list: ["c".repeat(300)] })).toEqual({ list: ["c".repeat(199) + "…"] });
    expect(sanitiseArgs({ a: { b: { c: "d".repeat(300) } } })).toEqual({
      a: { b: { c: "d".repeat(199) + "…" } },
    });
  });

  it("keeps an array of exactly 20 and truncates 21 to 20 + {_truncated: 1}", () => {
    const twenty = Array.from({ length: 20 }, (_, i) => i);
    expect(sanitiseArgs({ a: twenty })).toEqual({ a: twenty });
    const out = (sanitiseArgs({ a: [...twenty, 99] }) as { a: unknown[] }).a;
    expect(out).toHaveLength(21);
    expect(out[19]).toBe(19);
    expect(out[20]).toEqual({ _truncated: 1 });
  });

  it("cleans the kept items of a truncated array and drops secrets inside them", () => {
    const rows = Array.from({ length: 22 }, (_, i) => ({
      title: i === 0 || i === 19 ? "t".repeat(300) : "t",
      apiKey: "k",
    }));
    const out = (sanitiseArgs({ rows }) as { rows: Record<string, unknown>[] }).rows;
    expect(out).toHaveLength(21);
    expect(out[0]).toEqual({ title: "t".repeat(199) + "…" });
    expect(out[1]).toEqual({ title: "t" });
    expect(out[19]).toEqual({ title: "t".repeat(199) + "…" });
    expect(out[20]).toEqual({ _truncated: 2 });
  });

  it("drops sensitive keys at any depth, case-insensitively, and keeps the others", () => {
    expect(
      sanitiseArgs({
        API_KEY: "1",
        Secret: "2",
        sessionTOKEN: "3",
        Password: "4",
        AUTHORIZATION: "5",
        keyboard: "dropped because it contains key",
        nested: { token: "x", name: "ok", deep: [{ password: "p", id: 1 }] },
        name: "Rahim",
        count: 3,
        flag: false,
        none: null,
      })
    ).toEqual({
      nested: { name: "ok", deep: [{ id: 1 }] },
      name: "Rahim",
      count: 3,
      flag: false,
      none: null,
    });
  });

  function objectWithJsonBytes(bytes: number): Record<string, string> {
    const o: Record<string, string> = {};
    for (let i = 0; i < 9; i++) o[`k${i}`] = "x".repeat(200);
    o.z = "";
    const base = Buffer.byteLength(JSON.stringify(o), "utf8");
    o.z = "x".repeat(bytes - base);
    expect(Buffer.byteLength(JSON.stringify(o), "utf8")).toBe(bytes);
    return o;
  }

  it("keeps JSON of exactly 2048 bytes and collapses 2049 bytes", () => {
    const exact = objectWithJsonBytes(2048);
    expect(sanitiseArgs(exact)).toEqual(exact);
    const over = objectWithJsonBytes(2049);
    expect(sanitiseArgs(over)).toEqual({
      _truncated: true,
      keys: [...Object.keys(over)],
    });
  });

  it("measures bytes, not characters (multi-byte text collapses earlier)", () => {
    const o: Record<string, string> = {};
    for (let i = 0; i < 6; i++) o[`f${i}`] = "é".repeat(200); // ~1250 chars, ~2450 bytes
    const out = sanitiseArgs(o) as { _truncated: boolean; keys: string[] };
    expect(out._truncated).toBe(true);
    expect(out.keys).toEqual(["f0", "f1", "f2", "f3", "f4", "f5"]);
  });

  it("collapsed output lists top-level keys but never the sensitive ones", () => {
    const o: Record<string, unknown> = { apiKey: "secret", token: "t", title: "t" };
    for (let i = 0; i < 12; i++) o[`f${i}`] = "y".repeat(200);
    const out = sanitiseArgs(o) as { _truncated: boolean; keys: string[] };
    expect(out._truncated).toBe(true);
    expect(out.keys).toContain("title");
    expect(out.keys).not.toContain("apiKey");
    expect(out.keys).not.toContain("token");
    expect(out.keys).toHaveLength(13);
  });

  it("does not mutate its input", () => {
    const input = { apiKey: "k", list: ["a".repeat(300)], n: { token: "t", v: 1 } };
    const copy = JSON.parse(JSON.stringify(input));
    sanitiseArgs(input);
    expect(input).toEqual(copy);
  });
});

describe("summarise rows", () => {
  // Rows with empty args or no result ("" / "→ " / "৳0" fallbacks) are CHARACTERISATION tests:
  // they pin what the code does today so mutations are caught, not behaviour 07 section 6 specifies.
  const rows: Row[] = [
    // tasks
    ["add_task", { title: "Buy", day: "2026-11-02" }, null, 'add_task "Buy" → 2026-11-02'],
    ["add_task", {}, null, 'add_task "" → today'],
    ["complete_task", { taskId: ID }, { title: "Done it" }, 'complete_task "Done it"'],
    ["complete_task", { taskId: ID }, null, 'complete_task "12345678"'],
    ["complete_task", { taskId: "abc" }, null, 'complete_task "abc"'],
    ["complete_task", {}, null, 'complete_task ""'],
    ["complete_task", { taskId: 42 }, null, 'complete_task ""'],
    ["reopen_task", { taskId: ID }, { title: "T" }, 'reopen_task "T"'],
    ["reopen_task", { taskId: ID }, {}, 'reopen_task "12345678"'],
    ["update_task", { taskId: ID }, { title: "T2" }, 'update_task "T2"'],
    ["update_task", {}, {}, 'update_task ""'],
    ["move_task", { taskId: ID, day: "tomorrow" }, { title: "Connects" }, 'move_task "Connects" → tomorrow'],
    ["move_task", { taskId: ID, day: "2026-11-02" }, null, 'move_task "12345678" → 2026-11-02'],
    ["move_task", {}, null, 'move_task "" → '],
    ["create_list", { name: "Later" }, null, 'create_list "Later"'],
    ["create_list", {}, null, 'create_list ""'],
    ["add_list_item", { title: "Docker", list: "Later" }, null, 'add_list_item "Docker" → Later'],
    ["add_list_item", {}, null, 'add_list_item "" → '],
    ["move_to_list", { taskId: ID, list: "Later" }, { title: "Docker" }, 'move_to_list "Docker" → Later'],
    ["move_to_list", { taskId: ID, list: "Later" }, null, 'move_to_list "12345678" → Later'],
    ["move_to_list", {}, null, 'move_to_list "" → '],
    ["reorder_task", { taskId: ID, direction: "up" }, { title: "Connects" }, 'reorder_task "Connects" up'],
    ["reorder_task", { taskId: ID, direction: "down" }, null, 'reorder_task "12345678" down'],
    ["reorder_task", {}, null, 'reorder_task "" '],
    ["move_unfinished", {}, { moved: 3 }, "move_unfinished 3 tasks → today"],
    ["move_unfinished", {}, { moved: 0 }, "move_unfinished 0 tasks → today"],
    ["move_unfinished", {}, { moved: "3" }, "move_unfinished 0 tasks → today"],
    ["move_unfinished", {}, null, "move_unfinished 0 tasks → today"],
    ["rename_list", { list: "Later", name: "To do later" }, null, 'rename_list "Later" → To do later'],
    ["rename_list", {}, null, 'rename_list "" → '],
    ["reorder_list", { list: "Week", direction: "up" }, null, 'reorder_list "Week" up'],
    ["reorder_list", { list: "Week", direction: "down" }, { name: "Weekly" }, 'reorder_list "Weekly" down'],
    ["reorder_list", {}, null, 'reorder_list "" '],
    // trackers
    ["create_tracker", { name: "NeetCode", items: [1, 2, 3] }, null, 'create_tracker "NeetCode" (3 items)'],
    ["create_tracker", { name: "NeetCode" }, { itemCount: 150 }, 'create_tracker "NeetCode" (150 items)'],
    ["create_tracker", { name: "N", items: "x" }, { itemCount: 7 }, 'create_tracker "N" (7 items)'],
    ["create_tracker", {}, null, 'create_tracker "" (0 items)'],
    ["add_tracker_items", { items: [1, 2] }, null, "add_tracker_items 2 items"],
    ["add_tracker_items", {}, { added: 12 }, "add_tracker_items 12 items"],
    ["add_tracker_items", {}, null, "add_tracker_items 0 items"],
    ["set_item_status", { itemId: ID, status: "done" }, { title: "Two Sum" }, 'set_item_status "Two Sum" → done'],
    ["set_item_status", { itemId: ID, status: "todo" }, null, 'set_item_status "12345678" → todo'],
    ["set_item_status", {}, null, 'set_item_status "" → '],
    ["schedule_item", { itemId: ID, day: "2026-11-02" }, { task: { title: "From task" } }, 'schedule_item "From task" → 2026-11-02'],
    ["schedule_item", { itemId: ID, day: "today" }, { title: "Direct" }, 'schedule_item "Direct" → today'],
    ["schedule_item", { itemId: ID, day: "today" }, {}, 'schedule_item "12345678" → today'],
    ["schedule_item", {}, null, 'schedule_item "" → '],
    ["update_tracker", { archived: true }, { name: "NC" }, 'update_tracker "NC" (archived)'],
    ["update_tracker", { name: "Arg", archived: false }, null, 'update_tracker "Arg" (unarchived)'],
    ["update_tracker", { trackerId: ID }, null, 'update_tracker "12345678"'],
    ["update_tracker", {}, null, 'update_tracker ""'],
    ["update_tracker_item", { itemId: ID }, { title: "Res" }, 'update_tracker_item "Res"'],
    ["update_tracker_item", { itemId: ID, title: "Arg" }, null, 'update_tracker_item "Arg"'],
    ["update_tracker_item", { itemId: ID }, null, 'update_tracker_item "12345678"'],
    ["update_tracker_item", {}, null, 'update_tracker_item ""'],
    // money
    ["add_money_entry", { personName: "Rahim", kind: "lent", amount: 500 }, null, "add_money_entry Rahim lent ৳500"],
    ["add_money_entry", { personName: "Rahim", kind: "borrowed", amount: 50 }, null, "add_money_entry Rahim borrowed ৳50"],
    ["add_money_entry", { personName: "Rahim", kind: "received", amount: 5 }, null, "add_money_entry Rahim paid back ৳5"],
    ["add_money_entry", { personName: "Rahim", kind: "paid", amount: 5 }, null, "add_money_entry Rahim paid ৳5"],
    ["add_money_entry", {}, null, "add_money_entry  paid ৳0"],
    ["add_expense", { amount: 120, category: "food", note: "lunch" }, null, 'add_expense ৳120 food "lunch"'],
    ["add_expense", { amount: 120, category: "food" }, null, "add_expense ৳120 food"],
    ["add_expense", {}, null, "add_expense ৳0 "],
    ["add_payment_todo", { title: "LED", amount: 500 }, null, 'add_payment_todo "LED" ৳500'],
    ["add_payment_todo", {}, null, 'add_payment_todo "" ৳0'],
    ["mark_payment_paid", {}, { todo: { title: "From todo" } }, 'mark_payment_paid "From todo"'],
    ["mark_payment_paid", {}, { title: "From result" }, 'mark_payment_paid "From result"'],
    ["mark_payment_paid", { todo: "From arg" }, null, 'mark_payment_paid "From arg"'],
    ["mark_payment_paid", {}, null, 'mark_payment_paid ""'],
    ["update_payment_todo", { todoId: ID }, { todo: { title: "A" } }, 'update_payment_todo "A"'],
    ["update_payment_todo", { todoId: ID }, { title: "B" }, 'update_payment_todo "B"'],
    ["update_payment_todo", { title: "C" }, null, 'update_payment_todo "C"'],
    ["update_payment_todo", { todoId: ID }, null, 'update_payment_todo "12345678"'],
    ["undo_payment_paid", {}, null, 'undo_payment_paid ""'],
    ["update_money_entry", { entryId: ID }, { person: { name: "Rahim" }, entry: { amount: 0 } }, "update_money_entry Rahim ৳0"],
    ["update_money_entry", { entryId: ID, amount: 90 }, null, "update_money_entry 12345678 ৳90"],
    ["update_money_entry", { personName: "Karim" }, null, "update_money_entry Karim"],
    ["update_money_entry", {}, null, "update_money_entry "],
    ["settle_person", { personName: "rahim" }, { person: { name: "Rahim" }, entry: { amount: 500 } }, "settle_person Rahim ৳500"],
    ["settle_person", { personName: "rahim", amount: 20 }, null, "settle_person rahim ৳20"],
    ["rename_person", { personName: "Rahim", newName: "Rahim Khan" }, null, "rename_person Rahim → Rahim Khan"],
    ["rename_person", {}, null, "rename_person  → "],
    ["import_ious", {}, { lines: [1, 2, 3] }, "import_ious preview (3 lines)"],
    ["import_ious", {}, { lines: [] }, "import_ious preview (0 lines)"],
    ["import_ious", {}, { people: 2, entries: 3 }, "import_ious 2 people, 3 entries"],
    ["import_ious", {}, { entries: 4 }, "import_ious 0 people, 4 entries"],
    ["import_ious", { dryRun: true }, null, "import_ious preview"],
    ["import_ious", {}, null, "import_ious"],
    ["import_ious", {}, { entries: "3" }, "import_ious"],
    ["update_expense", {}, { expense: { amount: 150, category: "fun" } }, "update_expense ৳150 fun"],
    ["update_expense", { amount: 80, category: "food" }, null, "update_expense ৳80 food"],
    ["update_expense", { amount: 0 }, null, "update_expense ৳0"],
    ["update_expense", { category: "food" }, null, "update_expense food"],
    ["update_expense", { expenseId: ID }, null, "update_expense 12345678"],
    ["update_expense", {}, null, "update_expense"],
    ["set_budget", { amount: 15000 }, null, "set_budget ৳15000"],
    ["set_budget", { amount: 0 }, null, "set_budget ৳0"],
    ["set_budget", { amount: null }, null, "set_budget cleared"],
    ["set_budget", {}, null, "set_budget cleared"],
    // renewals
    ["add_renewal", { name: "ChatGPT Plus" }, null, 'add_renewal "ChatGPT Plus"'],
    ["add_renewal", {}, null, 'add_renewal ""'],
    ["update_renewal", { renewalId: ID }, { name: "Res" }, 'update_renewal "Res"'],
    ["update_renewal", { renewalId: ID, name: "Arg" }, null, 'update_renewal "Arg"'],
    ["update_renewal", { renewalId: ID }, null, 'update_renewal "12345678"'],
    ["update_renewal", {}, null, 'update_renewal ""'],
    ["mark_renewed", { renewalId: ID }, { name: "ChatGPT Plus", renewsOn: "2026-12-12" }, 'mark_renewed "ChatGPT Plus" → 2026-12-12'],
    ["mark_renewed", { renewalId: ID }, null, 'mark_renewed "12345678" → '],
    ["mark_renewed", {}, null, 'mark_renewed "" → '],
    ["mark_ended", { renewalId: ID }, { name: "Old" }, 'mark_ended "Old"'],
    ["mark_ended", { renewalId: ID }, null, 'mark_ended "12345678"'],
    ["mark_ended", {}, null, 'mark_ended ""'],
    // notes
    ["create_note", { title: "Backend tips", parent: "DevTools" }, null, 'create_note "Backend tips" in DevTools'],
    ["create_note", { title: "Backend tips" }, null, 'create_note "Backend tips"'],
    ["create_note", {}, null, 'create_note ""'],
    ["append_to_note", { note: "DevTools", underHeading: "Libraries", markdown: "a\nb" }, null, 'append_to_note "DevTools" under Libraries (+2 lines)'],
    ["append_to_note", { note: "DevTools", markdown: "one" }, null, 'append_to_note "DevTools" (+1 lines)'],
    ["append_to_note", {}, null, 'append_to_note "" (+0 lines)'],
    ["replace_note_section", { note: "DevTools", heading: "Tips" }, null, 'replace_note_section "DevTools" Tips'],
    ["replace_note_section", {}, null, 'replace_note_section "" '],
    ["update_note", { note: "DevTools", title: "New" }, null, 'update_note "DevTools" (renamed)'],
    ["update_note", { note: "DevTools" }, null, 'update_note "DevTools"'],
    ["update_note", {}, null, 'update_note ""'],
    // links
    ["add_link", { title: "GitHub" }, null, 'add_link "GitHub"'],
    ["add_link", {}, null, 'add_link ""'],
    ["update_link", { linkId: ID }, { title: "Res" }, 'update_link "Res"'],
    ["update_link", { linkId: ID, title: "Arg" }, null, 'update_link "Arg"'],
    ["update_link", { linkId: ID }, null, 'update_link "12345678"'],
    ["update_link", {}, null, 'update_link ""'],
    // batches
    ["add_tasks", { tasks: [1, 2, 3] }, { created: [1, 2], failed: [] }, "add_tasks 2 tasks"],
    ["add_tasks", { tasks: [1, 2, 3] }, null, "add_tasks 3 tasks"],
    ["add_tasks", {}, null, "add_tasks 0 tasks"],
    ["add_tasks", {}, { created: [1], failed: [1, 2] }, "add_tasks 1 tasks (2 failed)"],
    ["add_expenses", { expenses: [1, 2] }, { created: [], failed: [1] }, "add_expenses 0 expenses (1 failed)"],
    ["add_expenses", { expenses: [1, 2] }, null, "add_expenses 2 expenses"],
    ["add_expenses", { tasks: [1, 2, 3] }, null, "add_expenses 0 expenses"],
    ["add_tasks", { expenses: [1, 2, 3] }, null, "add_tasks 0 tasks"],
    // read tools / default
    ["get_tracker", { trackerId: "NeetCode 150" }, null, 'get_tracker "NeetCode 150"'],
    ["get_tracker", { trackerId: "t" }, { name: "Res name" }, 'get_tracker "Res name"'],
    ["get_note", { note: "DevTools" }, null, 'get_note "DevTools"'],
    ["get_person", { personName: "Rahim" }, null, 'get_person "Rahim"'],
    ["list_tasks", { day: "today" }, null, 'list_tasks "today"'],
    ["search_notes", { query: "docker" }, null, 'search_notes "docker"'],
    ["list_tasks", {}, null, "list_tasks"],
    ["list_trackers", {}, {}, "list_trackers"],
    // priority order of the default branch: name > trackerId > note > personName > day > query
    ["x", { trackerId: "T", note: "N", personName: "P", day: "D", query: "Q" }, null, 'x "T"'],
    ["x", { note: "N", personName: "P", day: "D", query: "Q" }, null, 'x "N"'],
    ["x", { personName: "P", day: "D", query: "Q" }, null, 'x "P"'],
    ["x", { day: "D", query: "Q" }, null, 'x "D"'],
    ["x", { query: "Q" }, null, 'x "Q"'],
  ];

  it.each(rows)("%s %j %j -> %s", (tool, args, result, expected) => {
    expect(summarise(tool, args, result)).toBe(expected);
  });

  it("uses safe defaults when args and result are omitted entirely", () => {
    expect(summarise("add_task")).toBe('add_task "" → today');
    expect(summarise("list_tasks")).toBe("list_tasks");
  });

  it("reports a revoked key for the auth tool or the revoked_key error", () => {
    expect(summarise("auth")).toBe("revoked key used");
    expect(summarise("auth", {}, null, "something")).toBe("revoked key used");
    expect(summarise("add_task", { title: "x" }, null, "revoked_key")).toBe("revoked key used");
    // any other error keeps the normal summary
    expect(summarise("add_task", { title: "x", day: "today" }, null, "not_found")).toBe(
      'add_task "x" → today'
    );
  });

  it("cuts a summary longer than 200 chars to 199 + ellipsis, and keeps exactly 200 whole", () => {
    const prefix = 'add_task "';
    const suffix = '" → today';
    const exactTitle = "t".repeat(200 - prefix.length - suffix.length);
    const exact = summarise("add_task", { title: exactTitle });
    expect(exact).toHaveLength(200);
    expect(exact.endsWith("…")).toBe(false);

    const over = summarise("add_task", { title: exactTitle + "t" });
    expect(over).toHaveLength(200);
    expect(over.endsWith("…")).toBe(true);
    expect(over.startsWith(prefix)).toBe(true);

    const huge = summarise("add_task", { title: "z".repeat(1000) });
    expect(huge).toHaveLength(200);
    expect(huge.endsWith("…")).toBe(true);
  });
});
