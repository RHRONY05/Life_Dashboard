import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  personBalance,
  settleEntry,
  moneyTotals,
  withBalances,
  AlreadySettledError,
  parseIouText,
  IouKind,
  EntryLike,
  EntryWithDate,
} from "@/lib/domain/money";
import { weekRange } from "@/lib/domain/spending";
import { addDays, isValidCalendarDate } from "@/lib/domain/dates";
import { nextDate, diffDays } from "@/lib/domain/renewals";
import { csvCell, formatSpendingCsv, SpendingCsvRow } from "@/lib/domain/csv";

const NUM_RUNS = 200;
const MAX_IOU_AMOUNT = 10_000_000;

const iouKindArb: fc.Arbitrary<IouKind> = fc.constantFrom(
  "lent",
  "paid",
  "borrowed",
  "received"
);

const iouEntryArb: fc.Arbitrary<EntryLike> = fc.record({
  kind: iouKindArb,
  amount: fc.integer({ min: 1, max: 1_000_000 }),
});

/**
 * Independent oracle directly from 07-LOGIC.md §3:
 * lent / paid => +amount, borrowed / received => -amount.
 */
function oracleBalance(entries: EntryLike[]): number {
  let total = 0;
  for (const e of entries) {
    if (e.kind === "lent" || e.kind === "paid") {
      total += e.amount;
    } else {
      total -= e.amount;
    }
  }
  return total;
}

// Valid calendar dates across 1970..2100 built from fc.date() mapped to UTC YYYY-MM-DD
const calendarDateArb: fc.Arbitrary<string> = fc
  .date({
    min: new Date("1970-01-01T00:00:00.000Z"),
    max: new Date("2100-12-31T00:00:00.000Z"),
    noInvalidDate: true,
  })
  .map((d) => {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  });

const richUnicodeTextArb: fc.Arbitrary<string> = fc
  .array(
    fc.oneof(
      fc.string({ unit: "binary", maxLength: 30 }),
      fc.string({ unit: "grapheme", maxLength: 20 }),
      fc.constantFrom(
        "\r\n",
        "\n",
        "\r",
        '"',
        ",",
        "৳",
        "রহিম",
        "ঢাকা বাস",
        ""
      )
    ),
    { maxLength: 10 }
  )
  .map((parts) => parts.join(""));

function utcDayOfWeek(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function daysInCalendarMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Minimal RFC-4180 CSV parser supporting CRLF, quoted fields, doubled quotes,
 * embedded commas, and embedded CR/LF newlines.
 */
function parseRfc4180Csv(input: string): string[][] {
  const content = input.startsWith("\uFEFF") ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];

    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && content[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

describe("Property-based tests (fast-check)", () => {
  describe("Money / IOU invariants", () => {
    it("personBalance matches the 07-LOGIC oracle, is an integer, and is order-independent", () => {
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

            // withBalances final running balance matches personBalance
            if (entries.length > 0) {
              const dated: EntryWithDate[] = entries.map((e, idx) => ({
                ...e,
                occurredOn: addDays("2026-01-01", idx),
              }));
              const ledger = withBalances(dated);
              expect(ledger[ledger.length - 1].balanceAfter).toBe(bal);
            }
          }
        ),
        { numRuns: NUM_RUNS }
      );
    });

    it("settleEntry brings any non-zero balance to 0 and throws AlreadySettledError at 0", () => {
      fc.assert(
        fc.property(fc.array(iouEntryArb, { maxLength: 50 }), (entries) => {
          const bal = personBalance(entries);
          if (bal === 0) {
            expect(() => settleEntry(bal)).toThrow(AlreadySettledError);
          } else {
            const settlement = settleEntry(bal);
            expect(Number.isInteger(settlement.amount)).toBe(true);
            expect(settlement.amount).toBeGreaterThan(0);
            expect(personBalance([...entries, settlement])).toBe(0);
          }
        }),
        { numRuns: NUM_RUNS }
      );
    });

    it("moneyTotals satisfies owedToMe === sum(max(b,0)), iOwe === sum(max(-b,0)), and net === owedToMe - iOwe", () => {
      fc.assert(
        fc.property(
          fc.array(
            fc.record({ balance: fc.integer({ min: -1_000_000, max: 1_000_000 }) }),
            { maxLength: 30 }
          ),
          (people) => {
            const totals = moneyTotals(people);
            const expectedOwedToMe = people.reduce(
              (sum, p) => sum + Math.max(p.balance, 0),
              0
            );
            const expectedIOwe = people.reduce(
              (sum, p) => sum + Math.max(-p.balance, 0),
              0
            );

            expect(totals.owedToMe).toBe(expectedOwedToMe);
            expect(totals.iOwe).toBe(expectedIOwe);
            expect(totals.net).toBe(expectedOwedToMe - expectedIOwe);
          }
        ),
        { numRuns: NUM_RUNS }
      );
    });
  });

  describe("Spending week invariants (Saturday -> Friday)", () => {
    it("weekRange contains the date, starts on Saturday, ends on Friday, and spans 7 days", () => {
      fc.assert(
        fc.property(calendarDateArb, (dateStr) => {
          const { from, to } = weekRange(dateStr);

          expect(isValidCalendarDate(from)).toBe(true);
          expect(isValidCalendarDate(to)).toBe(true);
          expect(from <= dateStr && dateStr <= to).toBe(true);
          expect(utcDayOfWeek(from)).toBe(6); // Saturday
          expect(utcDayOfWeek(to)).toBe(5); // Friday
          expect(addDays(from, 6)).toBe(to);
          expect(weekRange(from)).toEqual({ from, to });
          expect(weekRange(to)).toEqual({ from, to });
        }),
        { numRuns: NUM_RUNS }
      );
    });
  });

  describe("Renewals nextDate invariants", () => {
    const boundaryDateArb = fc.constantFrom(
      "2027-01-31",
      "2028-01-31",
      "2028-02-29",
      "2024-02-29",
      "2026-12-31"
    );

    const renewalDateArb = fc.oneof(
      { weight: 5, arbitrary: calendarDateArb },
      { weight: 1, arbitrary: boundaryDateArb }
    );

    it("advances monthly/yearly dates forward by one cycle and stays a valid calendar date", () => {
      fc.assert(
        fc.property(
          fc.constantFrom<"monthly" | "yearly">("monthly", "yearly"),
          renewalDateArb,
          (cycle, dateStr) => {
            const next = nextDate(cycle, dateStr);
            expect(isValidCalendarDate(next)).toBe(true);
            expect(next > dateStr).toBe(true);

            const [y1, m1, d1] = dateStr.split("-").map(Number);
            const [y2, m2, d2] = next.split("-").map(Number);
            const deltaDays = diffDays(next, dateStr);

            if (cycle === "monthly") {
              expect(y2 * 12 + m2 - (y1 * 12 + m1)).toBe(1);
              expect(d2).toBe(Math.min(d1, daysInCalendarMonth(y2, m2)));
              expect(deltaDays).toBeGreaterThanOrEqual(28);
              expect(deltaDays).toBeLessThanOrEqual(31);
            } else {
              expect(y2 - y1).toBe(1);
              expect(m2).toBe(m1);
              expect(d2).toBe(Math.min(d1, daysInCalendarMonth(y2, m2)));
              expect(deltaDays).toBeGreaterThanOrEqual(365);
              expect(deltaDays).toBeLessThanOrEqual(366);
            }
          }
        ),
        { numRuns: NUM_RUNS }
      );
    });
  });

  describe("IOU import parser (parseIouText)", () => {
    it("never throws on arbitrary binary/grapheme strings and keeps amounts safe integers in 1..10,000,000", () => {
      fc.assert(
        fc.property(richUnicodeTextArb, (text) => {
          const parsed = parseIouText(text);
          expect(Array.isArray(parsed)).toBe(true);

          for (const line of parsed) {
            expect(line.lineNo).toBeGreaterThanOrEqual(1);
            for (const term of line.terms) {
              expect(Number.isSafeInteger(term.amount)).toBe(true);
              expect(term.amount).toBeGreaterThanOrEqual(1);
              expect(term.amount).toBeLessThanOrEqual(MAX_IOU_AMOUNT);
              expect(term.sign === 1 || term.sign === -1).toBe(true);
            }
          }
        }),
        { numRuns: NUM_RUNS }
      );
    });

    it("rejects non-decimal or oversized digit-heavy tokens (e.g. hex/exp/binary/float/>10M) cleanly without producing invalid terms", () => {
      const digitHeavyArb = fc.oneof(
        fc.stringMatching(/^[0-9a-fxXeE.,k]{1,25}$/),
        fc.stringMatching(/^[0-9]{1,20}k?$/),
        fc.stringMatching(/^(?:0[xX][0-9a-fA-F]{1,6}|0[bB][01]{1,6}|[0-9]{1,3}[eE][0-9]{1,2}|[0-9]{1,4}\.0)$/)
      );

      fc.assert(
        fc.property(digitHeavyArb, (token) => {
          const parsed = parseIouText(`Rafi dibe ${token}`);
          expect(parsed.length).toBe(1);

          for (const term of parsed[0].terms) {
            expect(Number.isSafeInteger(term.amount)).toBe(true);
            expect(term.amount).toBeGreaterThanOrEqual(1);
            expect(term.amount).toBeLessThanOrEqual(MAX_IOU_AMOUNT);
          }
        }),
        { numRuns: NUM_RUNS }
      );
    });

    it("parses generated valid IOU lines with safe integer amounts in 1..10,000,000", () => {
      const nameArb = fc
        .stringMatching(/^[A-Za-z][A-Za-z0-9 ]{0,20}$/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 1 && !/\b(?:dibe|pabe)\b/i.test(s));
      const sepArb = fc.constantFrom(" dibe - ", " pabe - ", " = ", ": ", " - ");
      const termListArb = fc.array(
        fc.record({
          sign: fc.constantFrom("+", "-"),
          amount: fc.integer({ min: 1, max: 50_000 }),
          suffix: fc.constantFrom("", " tk", " taka", "৳"),
        }),
        { minLength: 1, maxLength: 6 }
      );

      fc.assert(
        fc.property(nameArb, sepArb, termListArb, (name, sep, terms) => {
          const expr = terms
            .map((t, idx) => `${idx === 0 && t.sign === "+" ? "" : `${t.sign} `}${t.amount}${t.suffix}`)
            .join(" ");
          const line = `${name}${sep}${expr}`;
          const res = parseIouText(line);

          expect(res.length).toBe(1);
          expect(res[0].error).toBeNull();
          expect(res[0].terms.length).toBe(terms.length);
          for (const parsedTerm of res[0].terms) {
            expect(Number.isSafeInteger(parsedTerm.amount)).toBe(true);
            expect(parsedTerm.amount).toBeGreaterThanOrEqual(1);
            expect(parsedTerm.amount).toBeLessThanOrEqual(MAX_IOU_AMOUNT);
          }
        }),
        { numRuns: NUM_RUNS }
      );
    });
  });

  describe("CSV escaping & round-trip safety", () => {
    it("csvCell safely escapes CR/LF, quotes, commas, and Bengali text so RFC-4180 parsing round-trips", () => {
      const cellValueArb = fc.oneof(
        richUnicodeTextArb,
        fc.integer({ min: -1_000_000, max: 1_000_000 }),
        fc.constant(null),
        fc.constant(undefined)
      );

      fc.assert(
        fc.property(fc.array(cellValueArb, { minLength: 1, maxLength: 8 }), (values) => {
          const encodedRow = values.map(csvCell).join(",") + "\r\n";
          const parsedRows = parseRfc4180Csv(encodedRow);

          expect(parsedRows.length).toBe(1);
          expect(parsedRows[0]).toEqual(
            values.map((v) => (v === null || v === undefined ? "" : String(v)))
          );
        }),
        { numRuns: NUM_RUNS }
      );
    });

    it("formatSpendingCsv preserves row count and exact cell values for notes with CR/LF, quotes, commas, and Bengali", () => {
      const rowArb: fc.Arbitrary<SpendingCsvRow> = fc.record({
        spentOn: calendarDateArb,
        category: fc.constantFrom("food", "transport", "study", "giving", "other"),
        amount: fc.integer({ min: 1, max: 500_000 }),
        note: fc.option(richUnicodeTextArb, { nil: null }),
        createdBy: fc.oneof(
          fc.constant("owner"),
          fc.string({ unit: "grapheme", minLength: 1, maxLength: 30 })
        ),
      });

      fc.assert(
        fc.property(fc.array(rowArb, { maxLength: 15 }), (rows) => {
          const csv = formatSpendingCsv(rows);
          expect(csv.startsWith("\uFEFF")).toBe(true);
          expect(csv.endsWith("\r\n")).toBe(true);

          const parsed = parseRfc4180Csv(csv);
          expect(parsed.length).toBe(rows.length + 1);
          expect(parsed[0]).toEqual([
            "date",
            "category",
            "amount_bdt",
            "note",
            "created_by",
          ]);

          for (let i = 0; i < rows.length; i++) {
            expect(parsed[i + 1]).toEqual([
              rows[i].spentOn,
              rows[i].category,
              String(rows[i].amount),
              rows[i].note ?? "",
              rows[i].createdBy,
            ]);
          }
        }),
        { numRuns: NUM_RUNS }
      );
    });
  });
});
