import { describe, it, expect } from "vitest";
import {
  addDays,
  assertNotPast,
  isValidCalendarDate,
  resolveDayRef,
  InvalidDateError,
  PastDateError,
} from "@/lib/domain/dates";
import {
  CATEGORIES,
  CATEGORY_META,
  getMonthLabel,
  summariseSpending,
  ExpenseLike,
} from "@/lib/domain/spending";
import {
  AlreadySettledError,
  dueLabel,
  extractRecentAndLastNote,
  formatShortDate,
  nextMonthly,
  parseIouText,
  reminderTask,
  reminderText,
  settleEntry,
  sinceSettled,
  withBalances,
  EntryWithDate,
} from "@/lib/domain/money";

describe("Mutation-kill unit tests: dates.ts", () => {
  it("sets default error messages and names on PastDateError and InvalidDateError", () => {
    const pastErr = new PastDateError();
    expect(pastErr.name).toBe("PastDateError");
    expect(pastErr.message).toBe("Cannot schedule a task in the past");

    const invalidErr = new InvalidDateError();
    expect(invalidErr.name).toBe("InvalidDateError");
    expect(invalidErr.message).toBe("Invalid calendar date");
  });

  it("addDays throws InvalidDateError with descriptive message for malformed inputs", () => {
    expect(() => addDays("2026-11", 1)).toThrow(InvalidDateError);
    expect(() => addDays("2026-11", 1)).toThrow("Invalid date format: 2026-11");

    expect(() => addDays("2026-xx-01", 1)).toThrow(InvalidDateError);
    expect(() => addDays("2026-xx-01", 1)).toThrow("Invalid date format: 2026-xx-01");

    expect(() => addDays("2026-11-01-01", 1)).toThrow(InvalidDateError);
  });

  it("isValidCalendarDate enforces ^ and $ anchors and rejects out-of-range month/day", () => {
    expect(isValidCalendarDate("x2026-11-02")).toBe(false);
    expect(isValidCalendarDate("2026-11-02x")).toBe(false);
    expect(isValidCalendarDate("2026-11-02T00:00:00Z")).toBe(false);

    expect(isValidCalendarDate("2026-00-15")).toBe(false);
    expect(isValidCalendarDate("2026-13-15")).toBe(false);
    expect(isValidCalendarDate("2026-05-00")).toBe(false);
    expect(isValidCalendarDate("2026-05-32")).toBe(false);
  });

  it("resolveDayRef and assertNotPast include contextual details in error messages", () => {
    expect(() => resolveDayRef("2026-02-30", "2026-11-02")).toThrow(
      "Invalid day reference or date: 2026-02-30"
    );
    expect(() => assertNotPast("2026-11-01", "2026-11-02")).toThrow(
      "Date 2026-11-01 is in the past relative to today (2026-11-02)"
    );
  });
});

describe("Mutation-kill unit tests: spending.ts", () => {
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

  it("summariseSpending omits zero-amount categories from byCategory", () => {
    const expenses: ExpenseLike[] = [
      { spentOn: "2026-11-02", category: "food", amount: 100 },
      { spentOn: "2026-11-02", category: "other", amount: 0 },
    ];
    const summary = summariseSpending(expenses, "2026-11-02", 1000);
    expect(summary.byCategory).toEqual([
      { category: "food", amount: 100, pct: 100 },
    ]);
  });

  it("summariseSpending guards category pct against division by zero when monthTotal is 0", () => {
    const expenses: ExpenseLike[] = [
      { spentOn: "2026-11-02", category: "food", amount: 100 },
      { spentOn: "2026-11-02", category: "other", amount: -100 },
    ];
    const summary = summariseSpending(expenses, "2026-11-02", null);
    expect(summary.month).toBe(0);
    expect(summary.byCategory).toEqual([
      { category: "food", amount: 100, pct: 0 },
    ]);
  });

  it("getMonthLabel formats all 12 calendar months accurately", () => {
    const expected = [
      ["2026-01-15", "January 2026"],
      ["2026-02-15", "February 2026"],
      ["2026-03-15", "March 2026"],
      ["2026-04-15", "April 2026"],
      ["2026-05-15", "May 2026"],
      ["2026-06-15", "June 2026"],
      ["2026-07-15", "July 2026"],
      ["2026-08-15", "August 2026"],
      ["2026-09-15", "September 2026"],
      ["2026-10-15", "October 2026"],
      ["2026-11-15", "November 2026"],
      ["2026-12-15", "December 2026"],
    ] as const;

    for (const [iso, label] of expected) {
      expect(getMonthLabel(iso)).toBe(label);
    }
  });

  it("CATEGORY_META defines exact label and icon for every category", () => {
    expect(Object.keys(CATEGORY_META)).toEqual([...CATEGORIES]);
    expect(CATEGORY_META).toEqual({
      food: { label: "Food", icon: "utensils" },
      transport: { label: "Transport", icon: "bus" },
      study: { label: "Study", icon: "book-open" },
      bills: { label: "Bills", icon: "receipt" },
      health: { label: "Health", icon: "heart-pulse" },
      shopping: { label: "Shopping", icon: "shopping-bag" },
      fun: { label: "Fun", icon: "gamepad-2" },
      giving: { label: "Giving", icon: "hand-heart" },
      other: { label: "Other", icon: "circle-dot" },
    });
  });
});

describe("Mutation-kill unit tests: money.ts", () => {
  it("AlreadySettledError preserves default name and message when thrown by settleEntry(0)", () => {
    try {
      settleEntry(0);
      expect.unreachable("Expected settleEntry(0) to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(AlreadySettledError);
      const e = err as AlreadySettledError;
      expect(e.name).toBe("AlreadySettledError");
      expect(e.message).toBe("Person is already settled");
    }
  });

  it("withBalances sorts unsorted entries by occurredOn ascending, then createdAt ascending (missing createdAt first)", () => {
    const unsortedDates: EntryWithDate[] = [
      { id: "c", kind: "lent", amount: 50, occurredOn: "2026-10-10" },
      { id: "a", kind: "lent", amount: 500, occurredOn: "2026-10-01" },
      { id: "b", kind: "received", amount: 200, occurredOn: "2026-10-05" },
    ];
    const sorted = withBalances(unsortedDates);
    expect(sorted.map((e) => e.id)).toEqual(["a", "b", "c"]);
    expect(sorted.map((e) => e.balanceAfter)).toEqual([500, 300, 350]);

    // Same occurredOn tie-break by createdAt
    const sameDay: EntryWithDate[] = [
      { id: "late", kind: "received", amount: 100, occurredOn: "2026-10-01", createdAt: "2026-10-01T14:00:00Z" },
      { id: "early", kind: "lent", amount: 300, occurredOn: "2026-10-01", createdAt: "2026-10-01T08:00:00Z" },
    ];
    const sortedSameDay = withBalances(sameDay);
    expect(sortedSameDay.map((e) => e.id)).toEqual(["early", "late"]);
    expect(sortedSameDay.map((e) => e.balanceAfter)).toEqual([300, 200]);

    // Missing createdAt sorts before present createdAt regardless of input order
    const missingSecond: EntryWithDate[] = [
      { id: "present", kind: "received", amount: 50, occurredOn: "2026-10-01", createdAt: "2026-10-01T08:00:00Z" },
      { id: "missing", kind: "lent", amount: 200, occurredOn: "2026-10-01" },
    ];
    expect(withBalances(missingSecond).map((e) => e.id)).toEqual(["missing", "present"]);

    const missingFirst: EntryWithDate[] = [
      { id: "missing", kind: "lent", amount: 200, occurredOn: "2026-10-01" },
      { id: "present", kind: "received", amount: 50, occurredOn: "2026-10-01", createdAt: "2026-10-01T08:00:00Z" },
    ];
    expect(withBalances(missingFirst).map((e) => e.id)).toEqual(["missing", "present"]);
  });

  it("sinceSettled handles never-settled ledgers and zero balance at index 0", () => {
    const neverSettled: EntryWithDate[] = [
      { kind: "lent", amount: 100, occurredOn: "2026-10-01" },
      { kind: "lent", amount: 200, occurredOn: "2026-10-02" },
      { kind: "lent", amount: 300, occurredOn: "2026-10-03" },
    ];
    expect(sinceSettled(neverSettled).map((e) => e.amount)).toEqual([100, 200, 300]);

    const zeroAtIndex0: EntryWithDate[] = [
      { kind: "lent", amount: 0, occurredOn: "2026-10-01" },
      { kind: "lent", amount: 300, occurredOn: "2026-10-02" },
    ];
    expect(sinceSettled(zeroAtIndex0).map((e) => e.amount)).toEqual([300]);
  });

  it("extractRecentAndLastNote caps recent to last 6 and skips null/whitespace-only notes", () => {
    const entries: EntryWithDate[] = [
      { kind: "lent", amount: 10, occurredOn: "2026-10-01", note: "first" },
      { kind: "lent", amount: 20, occurredOn: "2026-10-02", note: "second" },
      { kind: "lent", amount: 30, occurredOn: "2026-10-03", note: "third" },
      { kind: "lent", amount: 40, occurredOn: "2026-10-04", note: "fourth" },
      { kind: "lent", amount: 50, occurredOn: "2026-10-05", note: "  tea & snacks  " },
      { kind: "lent", amount: 60, occurredOn: "2026-10-06", note: "   " },
      { kind: "lent", amount: 70, occurredOn: "2026-10-07", note: null },
      { kind: "lent", amount: 80, occurredOn: "2026-10-08" },
    ];
    const { recent, lastNote } = extractRecentAndLastNote(entries);
    expect(recent).toHaveLength(6);
    expect(recent.map((r) => r.signed)).toEqual([30, 40, 50, 60, 70, 80]);
    expect(lastNote).toBe("tea & snacks");

    const allBlank = extractRecentAndLastNote([
      { kind: "lent", amount: 100, occurredOn: "2026-10-01", note: null },
      { kind: "lent", amount: 200, occurredOn: "2026-10-02", note: "   " },
    ]);
    expect(allBlank.lastNote).toBeNull();
  });

  it("formatShortDate formats all 12 months and returns malformed dates unchanged", () => {
    const cases = [
      ["2026-01-05", "5 Jan"],
      ["2026-02-06", "6 Feb"],
      ["2026-03-07", "7 Mar"],
      ["2026-04-08", "8 Apr"],
      ["2026-05-09", "9 May"],
      ["2026-06-10", "10 Jun"],
      ["2026-07-11", "11 Jul"],
      ["2026-08-12", "12 Aug"],
      ["2026-09-13", "13 Sep"],
      ["2026-10-14", "14 Oct"],
      ["2026-11-15", "15 Nov"],
      ["2026-12-31", "31 Dec"],
    ] as const;
    for (const [ymd, expected] of cases) {
      expect(formatShortDate(ymd)).toBe(expected);
    }
    expect(formatShortDate("2026-11")).toBe("2026-11");
  });

  it("reminderText handles non-positive balances, non-lent single entry, received paybacks, and 6 vs 7 entries", () => {
    expect(reminderText("Rahim", 0, [])).toBe("");
    expect(reminderText("Rahim", -100, [{ kind: "borrowed", amount: 100, occurredOn: "2026-01-02" }])).toBe("");

    // Single entry of kind "paid" (not "lent") does not use "(from ...)"
    expect(
      reminderText("Rahim", 500, [{ kind: "paid", amount: 500, occurredOn: "2026-01-02" }])
    ).toBe("Hi Rahim, a quick reminder: you owe me ৳500 (৳500 on 2 Jan). Thanks!");

    // Includes a "received" payback
    expect(
      reminderText("Rahim", 300, [
        { kind: "lent", amount: 500, occurredOn: "2026-01-02" },
        { kind: "received", amount: 200, occurredOn: "2026-01-05" },
      ])
    ).toBe(
      "Hi Rahim, a quick reminder: you owe me ৳300 (৳500 on 2 Jan, ৳200 paid back on 5 Jan). Thanks!"
    );

    // Exactly 6 entries: no ellipsis
    const sixEntries = [1, 2, 3, 4, 5, 6].map((d) => ({
      kind: "lent" as const,
      amount: d * 100,
      occurredOn: `2026-01-0${d}`,
    }));
    expect(reminderText("Rahim", 2100, sixEntries)).toBe(
      "Hi Rahim, a quick reminder: you owe me ৳2,100 (৳100 on 1 Jan, ৳200 on 2 Jan, ৳300 on 3 Jan, ৳400 on 4 Jan, ৳500 on 5 Jan, ৳600 on 6 Jan). Thanks!"
    );

    // 7 entries: ellipsis + last 6
    const sevenEntries = [
      ...sixEntries,
      { kind: "lent" as const, amount: 700, occurredOn: "2026-01-07" },
    ];
    expect(reminderText("Rahim", 2800, sevenEntries)).toBe(
      "Hi Rahim, a quick reminder: you owe me ৳2,800 (…, ৳200 on 2 Jan, ৳300 on 3 Jan, ৳400 on 4 Jan, ৳500 on 5 Jan, ৳600 on 6 Jan, ৳700 on 7 Jan). Thanks!"
    );
  });

  it("reminderTask returns settled title when balance is 0", () => {
    expect(reminderTask("Tanvir", 0)).toEqual({ title: "Settled with Tanvir" });
  });

  it("parseIouText handles whitespace, separator edge cases, name length limits, and amount validation", () => {
    // Blank lines, leading/trailing spaces, and multiple internal spaces
    const spaced = parseIouText("   \n  Yousuf   mama = 500  \n\t  ");
    expect(spaced).toHaveLength(1);
    expect(spaced[0].name).toBe("Yousuf mama");
    expect(spaced[0].balance).toBe(500);
    expect(spaced[0].error).toBeNull();

    // Keyword at end of line with no separator chars after it
    const keywordOnly = parseIouText("Rahim dibe");
    expect(keywordOnly).toEqual([
      {
        lineNo: 1,
        raw: "Rahim dibe",
        name: "Rahim",
        direction: "owes_me",
        terms: [],
        balance: 0,
        error: "no_amount",
      },
    ]);

    // Note immediately following keyword without space
    const keywordNote = parseIouText("Rafi dibe(lunch) 500");
    expect(keywordNote[0].error).toBeNull();
    expect(keywordNote[0].terms).toEqual([{ amount: 500, sign: 1, note: "lunch" }]);

    // Tight dash separator without spaces
    const tightDash = parseIouText("Rahim-200");
    expect(tightDash[0].name).toBe("Rahim");
    expect(tightDash[0].balance).toBe(200);
    expect(tightDash[0].error).toBeNull();

    // Hyphen inside name should not be treated as separator
    const hyphenName = parseIouText("Al-Amin = 200");
    expect(hyphenName[0].name).toBe("Al-Amin");
    expect(hyphenName[0].balance).toBe(200);
    expect(hyphenName[0].error).toBeNull();

    // No separator sets empty name
    const noSep = parseIouText("hello");
    expect(noSep[0].name).toBe("");
    expect(noSep[0].error).toBe("no_amount");

    // Empty name & 60 vs 61 char name limit
    const emptyName = parseIouText("= 500");
    expect(emptyName).toEqual([
      {
        lineNo: 1,
        raw: "= 500",
        name: "",
        direction: null,
        terms: [],
        balance: 0,
        error: "no_name",
      },
    ]);

    const name60 = "a".repeat(60);
    const ok60 = parseIouText(`${name60} = 500`);
    expect(ok60[0].error).toBeNull();
    expect(ok60[0].name).toBe(name60);

    const name61 = "a".repeat(61);
    const err61 = parseIouText(`${name61} = 500`);
    expect(err61[0].error).toBe("no_name");
    expect(err61[0].terms).toEqual([]);

    // Post-separator cleanup edge cases
    expect(parseIouText("Rahim : = 200")[0].balance).toBe(200);
    expect(parseIouText("Rahim = == 200")[0].balance).toBe(200);
    expect(parseIouText("Rahim = :200")[0].balance).toBe(200);

    const emptyRest = parseIouText("Rahim = ");
    expect(emptyRest).toEqual([
      {
        lineNo: 1,
        raw: "Rahim = ",
        name: "Rahim",
        direction: null,
        terms: [],
        balance: 0,
        error: "no_amount",
      },
    ]);

    // Compact +/- without spaces, trimmed bad_amount chunk, trimmed note, "2k tk", trailing comma space, zero amount
    const compactTerms = parseIouText("Rahim = 100+200-50");
    expect(compactTerms[0].error).toBeNull();
    expect(compactTerms[0].balance).toBe(250);
    expect(compactTerms[0].terms).toHaveLength(3);

    const badFirstTerm = parseIouText("Rahim = abc + 100");
    expect(badFirstTerm[0].error).toBe('bad_amount: "abc"');

    const paddedNote = parseIouText("Naif dibe 500( kayes )");
    expect(paddedNote[0].terms).toEqual([{ amount: 500, sign: 1, note: "kayes" }]);

    const kBeforeTk = parseIouText("Rahim = 2k tk");
    expect(kBeforeTk[0].error).toBeNull();
    expect(kBeforeTk[0].balance).toBe(2000);

    const spacedComma = parseIouText("Rahim = 500 ,");
    expect(spacedComma[0].error).toBeNull();
    expect(spacedComma[0].balance).toBe(500);

    const zeroAmt = parseIouText("Rahim = 0");
    expect(zeroAmt[0].error).toBe('bad_amount: "0"');
    expect(zeroAmt[0].terms).toEqual([]);

    const zeroKAmt = parseIouText("Rahim = 0k");
    expect(zeroKAmt[0].error).toBe('bad_amount: "0k"');
  });

  it("dueLabel handles no_date with non-null dueOn, null dueOn with other state, and all weekdays & months", () => {
    const today = "2026-01-01";
    expect(dueLabel("2026-01-10", today, "no_date")).toBe("");
    expect(dueLabel(null, today, "upcoming")).toBe("");

    // Cover all 7 days of week and all 12 months in upcoming formatting
    const upcomingCases = [
      ["2026-01-11", "Sun 11 Jan"],
      ["2026-02-09", "Mon 9 Feb"],
      ["2026-03-10", "Tue 10 Mar"],
      ["2026-04-08", "Wed 8 Apr"],
      ["2026-05-07", "Thu 7 May"],
      ["2026-06-12", "Fri 12 Jun"],
      ["2026-07-11", "Sat 11 Jul"],
      ["2026-08-10", "Mon 10 Aug"],
      ["2026-09-10", "Thu 10 Sep"],
      ["2026-10-10", "Sat 10 Oct"],
      ["2026-11-10", "Tue 10 Nov"],
      ["2026-12-10", "Thu 10 Dec"],
    ] as const;

    for (const [dueOn, expected] of upcomingCases) {
      expect(dueLabel(dueOn, today, "upcoming")).toBe(expected);
    }
  });

  it("nextMonthly zero-pads single-digit days", () => {
    expect(nextMonthly("2026-03-05", "2026-03-01")).toBe("2026-04-05");
  });
});
