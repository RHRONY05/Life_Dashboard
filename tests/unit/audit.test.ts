import { describe, it, expect } from "vitest";
import { sanitiseArgs, summarise } from "@/lib/domain/audit";

describe("domain/audit", () => {
  it("cuts a 300-char title string to 200 chars ending with …", () => {
    const longString = "A".repeat(300);
    const input = { title: longString };
    const res = sanitiseArgs(input) as { title: string };
    expect(res.title.length).toBe(200);
    expect(res.title.endsWith("…")).toBe(true);
    expect(res.title).toBe("A".repeat(199) + "…");
  });

  it("drops sensitive keys matching /key|secret|token|password|authorization/i", () => {
    const input = {
      apiKey: "secret_123",
      user_password: "pw",
      oauthToken: "tok",
      authorization: "Bearer x",
      appSecret: "sec",
      safeKeyField: "should drop because has key",
      title: "Legitimate task",
    };
    const res = sanitiseArgs(input) as Record<string, unknown>;
    expect(res).toEqual({
      title: "Legitimate task",
    });
  });

  it("truncates arrays with > 20 items keeping first 20 plus {_truncated: rest}", () => {
    const items = Array.from({ length: 25 }, (_, i) => `item_${i + 1}`);
    const input = { items };
    const res = sanitiseArgs(input) as { items: unknown[] };
    expect(res.items.length).toBe(21);
    expect(res.items.slice(0, 20)).toEqual(items.slice(0, 20));
    expect(res.items[20]).toEqual({ _truncated: 5 });
  });

  it("keeps null values (nested too) instead of crashing", () => {
    expect(sanitiseArgs({ amount: null, note: null })).toEqual({ amount: null, note: null });
    expect(sanitiseArgs({ tasks: [{ title: "x", note: null }, null] })).toEqual({
      tasks: [{ title: "x", note: null }, null],
    });
  });

  it("collapses an object whose JSON exceeds 2048 bytes", () => {
    // Build a 5 KB object
    const bigObj: Record<string, string> = {};
    for (let i = 0; i < 50; i++) {
      bigObj[`field_${i}`] = "x".repeat(100);
    }
    const res = sanitiseArgs(bigObj) as { _truncated: boolean; keys: string[] };
    expect(res._truncated).toBe(true);
    expect(Array.isArray(res.keys)).toBe(true);
    expect(res.keys.length).toBe(50);
  });

  describe("summarise", () => {
    it("summarises add_task", () => {
      const summary = summarise("add_task", {
        title: "Submit CN lab report",
        day: "2026-11-02",
      });
      expect(summary).toBe('add_task "Submit CN lab report" → 2026-11-02');
    });

    it("summarises complete_task with title from result", () => {
      const summary = summarise(
        "complete_task",
        { taskId: "12345678-abcd" },
        { title: "Submit CN lab report" }
      );
      expect(summary).toBe('complete_task "Submit CN lab report"');
    });

    it("summarises complete_task fallback to 8-char id on error", () => {
      const summary = summarise("complete_task", {
        taskId: "12345678-abcd-ef01-2345-6789abcdef01",
      });
      expect(summary).toBe('complete_task "12345678"');
    });

    it("summarises add_money_entry", () => {
      const summary = summarise("add_money_entry", {
        personName: "Rahim",
        kind: "lent",
        amount: 500,
      });
      expect(summary).toBe("add_money_entry Rahim lent ৳500");
    });

    it("summarises mark_renewed", () => {
      const summary = summarise(
        "mark_renewed",
        { renewalId: "r1" },
        { name: "ChatGPT Plus", renewsOn: "2026-12-12" }
      );
      expect(summary).toBe('mark_renewed "ChatGPT Plus" → 2026-12-12');
    });

    it("summarises read tools with main argument", () => {
      const summary = summarise("get_tracker", {
        trackerId: "NeetCode 150",
      });
      expect(summary).toBe('get_tracker "NeetCode 150"');
    });

    it("summarises the V13 batch tools as one row", () => {
      expect(
        summarise("add_tasks", { tasks: [{}, {}, {}, {}, {}] }, { created: [1, 2, 3, 4, 5], failed: [] })
      ).toBe("add_tasks 5 tasks");
      expect(
        summarise("add_expenses", { expenses: [{}, {}, {}] }, { created: [1, 2], failed: [{ index: 1 }] })
      ).toBe("add_expenses 2 expenses (1 failed)");
    });

    it("summarises V13 write tools", () => {
      expect(summarise("move_unfinished", {}, { moved: 3 })).toBe("move_unfinished 3 tasks → today");
      expect(summarise("rename_list", { list: "To do later", name: "Later" }, {})).toBe(
        'rename_list "To do later" → Later'
      );
      expect(
        summarise("settle_person", { personName: "rahim" }, { entry: { amount: 500 }, person: { name: "Rahim" } })
      ).toBe("settle_person Rahim ৳500");
      expect(summarise("rename_person", { personName: "Rahim", newName: "Rahim Khan" }, {})).toBe(
        "rename_person Rahim → Rahim Khan"
      );
      expect(summarise("import_ious", { text: "x", dryRun: true }, { lines: [1, 2] })).toBe(
        "import_ious preview (2 lines)"
      );
      expect(summarise("import_ious", { text: "x" }, { people: 2, entries: 3 })).toBe(
        "import_ious 2 people, 3 entries"
      );
      expect(summarise("set_budget", { amount: 15000 }, {})).toBe("set_budget ৳15000");
      expect(summarise("set_budget", { amount: null }, {})).toBe("set_budget cleared");
      expect(summarise("undo_payment_paid", { todoId: "abcdef123" }, { todo: { title: "Mahfil" } })).toBe(
        'undo_payment_paid "Mahfil"'
      );
      expect(summarise("update_link", { linkId: "abcdef1234" }, null, "not_found: x")).toBe(
        'update_link "abcdef12"'
      );
    });

    it("summarises failed auth", () => {
      const summary = summarise("auth", {}, null, "revoked_key");
      expect(summary).toBe("revoked key used");
    });

    it("summarises V14 delete tools with WHAT was deleted", () => {
      const cases: [string, Record<string, unknown>, Record<string, unknown>, string][] = [
        ["delete_task", { taskId: "t1" }, { deleted: { id: "t1", title: "Buy milk" } }, 'delete_task "Buy milk"'],
        ["delete_list", { list: "later" }, { deleted: { id: "l", name: "To do later", items: 3 } }, 'delete_list "To do later" (3 items)'],
        ["delete_list", { list: "x" }, { deleted: { id: "l", name: "X", items: 1 } }, 'delete_list "X" (1 item)'],
        ["clear_done_in_list", { list: "later" }, { list: { id: "l", name: "To do later" }, deleted: 2 }, 'clear_done_in_list "To do later" (2 done)'],
        ["delete_tracker", { trackerId: "k" }, { deleted: { id: "k", name: "NeetCode 150", items: 150 } }, 'delete_tracker "NeetCode 150" (150 items)'],
        ["delete_tracker_item", { itemId: "i" }, { deleted: { id: "i", title: "Two Sum", trackerId: "k" } }, 'delete_tracker_item "Two Sum"'],
        ["delete_money_entry", { entryId: "e" }, { deleted: { id: "e", personName: "Rafi", kind: "received", amount: 500, note: "lunch" } }, 'delete_money_entry Rafi paid back ৳500 "lunch"'],
        ["delete_person", { personName: "rafi" }, { deleted: { id: "p", name: "Rafi", entries: 4 } }, 'delete_person "Rafi" (4 entries)'],
        ["delete_person", { personName: "sam" }, { deleted: { id: "p", name: "Sam", entries: 1 } }, 'delete_person "Sam" (1 entry)'],
        ["delete_expense", { expenseId: "x" }, { deleted: { id: "x", amount: 120, category: "food", note: "biryani" } }, 'delete_expense ৳120 food "biryani"'],
        ["delete_expense", { expenseId: "x" }, { deleted: { id: "x", amount: 40, category: "transport", note: null } }, "delete_expense ৳40 transport"],
        ["delete_payment_todo", { todoId: "p" }, { deleted: { id: "p", title: "Home", amount: 3000 } }, 'delete_payment_todo "Home" ৳3000'],
        ["delete_renewal", { renewalId: "r" }, { deleted: { id: "r", name: "Vercel Pro" } }, 'delete_renewal "Vercel Pro"'],
        ["delete_link", { linkId: "l" }, { deleted: { id: "l", title: "GitHub", url: "https://github.com" } }, 'delete_link "GitHub"'],
        ["delete_note", { note: "Tips" }, { deleted: { id: "n", title: "Tips", path: "DevTools / Tips", subPages: 2 } }, 'delete_note "DevTools / Tips" (+2 sub-pages)'],
        ["delete_note", { note: "Tips" }, { deleted: { id: "n", title: "Tips", path: "Tips", subPages: 0 } }, 'delete_note "Tips"'],
      ];
      for (const [tool, args, result, expected] of cases) {
        expect(summarise(tool, args, result)).toBe(expected);
      }
    });

    it("summarises a failed delete from its argument", () => {
      expect(summarise("delete_expense", { expenseId: "abcdef12-3456" }, null, "missing_scope: money:delete")).toBe(
        "delete_expense abcdef12"
      );
      expect(summarise("delete_person", { personName: "Rafi" }, null, "not_found: x")).toBe('delete_person "Rafi"');
      expect(summarise("clear_done_in_list", { list: "Later" }, null, "not_found: x")).toBe('clear_done_in_list "Later"');
      expect(summarise("delete_note", { note: "DevTools" }, null, "conflict: ambiguous")).toBe('delete_note "DevTools"');
    });
  });
});
