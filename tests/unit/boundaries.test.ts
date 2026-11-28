import { describe, it, expect } from "vitest";
import {
  todayIn,
  addDays,
  boardDates,
  resolveDayRef,
  assertNotPast,
  isValidCalendarDate,
  msUntilNextMidnight,
  PastDateError,
  InvalidDateError,
} from "@/lib/domain/dates";
import { buildBoard, columnOf, TaskItem } from "@/lib/domain/board";
import {
  weekRange,
  monthRange,
  summariseSpending,
  ExpenseLike,
} from "@/lib/domain/spending";
import { nextDate } from "@/lib/domain/renewals";

const DHAKA_TZ = "Asia/Dhaka";

function makeTask(id: string, dueOn: string, done = false): TaskItem {
  return {
    id,
    title: `Task ${id}`,
    note: null,
    dueOn,
    listId: null,
    done,
    doneAt: done ? `${dueOn}T12:00:00Z` : null,
    position: 1,
    movedCount: 0,
    createdBy: "owner",
    trackerItemId: null,
  };
}

describe("Boundary & timezone tests (Asia/Dhaka UTC+6)", () => {
  describe("dates.ts: 23:59:59 vs 00:00:00 Dhaka and UTC instants", () => {
    it("flips calendar date at 18:00:00Z (00:00:00 Asia/Dhaka)", () => {
      // 2026-11-01 23:59:59.999 Dhaka = 2026-11-01T17:59:59.999Z
      const beforeMidnight = new Date("2026-11-01T17:59:59.999Z");
      // 2026-11-02 00:00:00.000 Dhaka = 2026-11-01T18:00:00.000Z
      const atMidnight = new Date("2026-11-01T18:00:00.000Z");

      expect(todayIn(beforeMidnight, DHAKA_TZ)).toBe("2026-11-01");
      expect(todayIn(atMidnight, DHAKA_TZ)).toBe("2026-11-02");

      // Note: In UTC it is still Nov 1, while Dhaka is already Nov 2
      expect(todayIn(atMidnight, "UTC")).toBe("2026-11-01");
    });

    it("computes msUntilNextMidnight accurately at boundary instants", () => {
      expect(
        msUntilNextMidnight(new Date("2026-11-01T17:59:59.000Z"), DHAKA_TZ)
      ).toBe(1000);
      expect(
        msUntilNextMidnight(new Date("2026-11-01T17:59:59.999Z"), DHAKA_TZ)
      ).toBe(1);
      expect(
        msUntilNextMidnight(new Date("2026-11-01T18:00:00.000Z"), DHAKA_TZ)
      ).toBe(86_400_000);
    });

    it("handles month end Jan 31 -> Feb 1 across Dhaka midnight", () => {
      const jan31Night = new Date("2026-01-31T17:59:59Z"); // 23:59:59 Dhaka
      const feb1Midnight = new Date("2026-01-31T18:00:00Z"); // 00:00:00 Dhaka

      expect(todayIn(jan31Night, DHAKA_TZ)).toBe("2026-01-31");
      expect(todayIn(feb1Midnight, DHAKA_TZ)).toBe("2026-02-01");
      expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
      expect(addDays("2026-02-01", -1)).toBe("2026-01-31");

      // Non-leap Feb 28 -> Mar 1
      expect(todayIn(new Date("2026-02-28T17:59:59Z"), DHAKA_TZ)).toBe("2026-02-28");
      expect(todayIn(new Date("2026-02-28T18:00:00Z"), DHAKA_TZ)).toBe("2026-03-01");
      expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    });

    it("handles leap day 2028-02-29 across midnight and calendar arithmetic", () => {
      const feb28Night = new Date("2028-02-28T17:59:59Z"); // 23:59:59 Dhaka
      const leapMidnight = new Date("2028-02-28T18:00:00Z"); // 2028-02-29 00:00:00 Dhaka
      const leapNight = new Date("2028-02-29T17:59:59Z"); // 2028-02-29 23:59:59 Dhaka
      const mar1Midnight = new Date("2028-02-29T18:00:00Z"); // 2028-03-01 00:00:00 Dhaka

      expect(todayIn(feb28Night, DHAKA_TZ)).toBe("2028-02-28");
      expect(todayIn(leapMidnight, DHAKA_TZ)).toBe("2028-02-29");
      expect(todayIn(leapNight, DHAKA_TZ)).toBe("2028-02-29");
      expect(todayIn(mar1Midnight, DHAKA_TZ)).toBe("2028-03-01");

      expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
      expect(addDays("2028-02-29", 1)).toBe("2028-03-01");
      expect(addDays("2028-03-01", -1)).toBe("2028-02-29");

      expect(isValidCalendarDate("2028-02-29")).toBe(true);
      expect(isValidCalendarDate("2026-02-29")).toBe(false);
      expect(isValidCalendarDate("2100-02-29")).toBe(false);
      expect(isValidCalendarDate("2000-02-29")).toBe(true);
      expect(msUntilNextMidnight(leapMidnight, DHAKA_TZ)).toBe(86_400_000);
    });

    it("handles year end Dec 31 -> Jan 1 across Dhaka midnight", () => {
      const dec31Night = new Date("2026-12-31T17:59:59Z"); // 2026-12-31 23:59:59 Dhaka
      const jan1Midnight = new Date("2026-12-31T18:00:00Z"); // 2027-01-01 00:00:00 Dhaka

      expect(todayIn(dec31Night, DHAKA_TZ)).toBe("2026-12-31");
      expect(todayIn(jan1Midnight, DHAKA_TZ)).toBe("2027-01-01");
      expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
      expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    });

    it("resolves 'today' and 'tomorrow' across midnight using injected clocks", () => {
      const clocks = [
        {
          label: "month-end before midnight",
          clock: new Date("2026-01-31T17:59:59Z"),
          expectedToday: "2026-01-31",
          expectedTomorrow: "2026-02-01",
        },
        {
          label: "month-end at midnight",
          clock: new Date("2026-01-31T18:00:00Z"),
          expectedToday: "2026-02-01",
          expectedTomorrow: "2026-02-02",
        },
        {
          label: "leap-day eve before midnight",
          clock: new Date("2028-02-28T17:59:59Z"),
          expectedToday: "2028-02-28",
          expectedTomorrow: "2028-02-29",
        },
        {
          label: "leap-day at midnight",
          clock: new Date("2028-02-28T18:00:00Z"),
          expectedToday: "2028-02-29",
          expectedTomorrow: "2028-03-01",
        },
        {
          label: "year-end before midnight",
          clock: new Date("2026-12-31T17:59:59Z"),
          expectedToday: "2026-12-31",
          expectedTomorrow: "2027-01-01",
        },
        {
          label: "year-end at midnight",
          clock: new Date("2026-12-31T18:00:00Z"),
          expectedToday: "2027-01-01",
          expectedTomorrow: "2027-01-02",
        },
      ];

      for (const c of clocks) {
        const today = todayIn(c.clock, DHAKA_TZ);
        expect(resolveDayRef("today", today)).toBe(c.expectedToday);
        expect(resolveDayRef("tomorrow", today)).toBe(c.expectedTomorrow);
        expect(() => assertNotPast(c.expectedToday, today)).not.toThrow();
        expect(() => assertNotPast(addDays(today, -1), today)).toThrow(PastDateError);
      }

      expect(() => resolveDayRef("2026-02-29", "2026-02-28")).toThrow(InvalidDateError);
      expect(() => resolveDayRef("2028-02-29", "2028-02-28")).not.toThrow();
    });
  });

  describe("board.ts: column assignment across midnight boundaries", () => {
    it("shifts task columns naturally without auto-moving dueOn across year-end midnight", () => {
      const task = makeTask("ye", "2026-12-31");

      const clockDec30 = new Date("2026-12-30T17:59:59Z"); // 2026-12-30 Dhaka
      const clockDec31 = new Date("2026-12-30T18:00:00Z"); // 2026-12-31 Dhaka
      const clockJan01 = new Date("2026-12-31T18:00:00Z"); // 2027-01-01 Dhaka
      const clockJan02 = new Date("2027-01-01T18:00:00Z"); // 2027-01-02 Dhaka

      const datesDec30 = boardDates(todayIn(clockDec30, DHAKA_TZ));
      expect(columnOf(task.dueOn!, datesDec30)).toBe("tomorrow");
      expect(buildBoard([task], datesDec30).columns.tomorrow.map((t) => t.id)).toEqual(["ye"]);

      const datesDec31 = boardDates(todayIn(clockDec31, DHAKA_TZ));
      expect(columnOf(task.dueOn!, datesDec31)).toBe("today");
      expect(buildBoard([task], datesDec31).columns.today.map((t) => t.id)).toEqual(["ye"]);

      const datesJan01 = boardDates(todayIn(clockJan01, DHAKA_TZ));
      expect(columnOf(task.dueOn!, datesJan01)).toBe("yesterday");
      expect(buildBoard([task], datesJan01).columns.yesterday.map((t) => t.id)).toEqual(["ye"]);

      const datesJan02 = boardDates(todayIn(clockJan02, DHAKA_TZ));
      expect(columnOf(task.dueOn!, datesJan02)).toBe("older");
      expect(buildBoard([task], datesJan02).olderUnfinished.map((t) => t.id)).toEqual(["ye"]);
    });

    it("handles leap-day 2028-02-29 tasks on the board", () => {
      const leapTask = makeTask("leap", "2028-02-29");
      const doneFeb28 = makeTask("done28", "2028-02-28", true);

      const datesFeb28 = boardDates(todayIn(new Date("2028-02-28T10:00:00Z"), DHAKA_TZ));
      expect(datesFeb28).toEqual({
        yesterday: "2028-02-27",
        today: "2028-02-28",
        tomorrow: "2028-02-29",
      });
      const board28 = buildBoard([leapTask, doneFeb28], datesFeb28);
      expect(board28.columns.today.map((t) => t.id)).toEqual(["done28"]);
      expect(board28.columns.tomorrow.map((t) => t.id)).toEqual(["leap"]);

      const datesFeb29 = boardDates(todayIn(new Date("2028-02-28T18:00:00Z"), DHAKA_TZ));
      expect(datesFeb29).toEqual({
        yesterday: "2028-02-28",
        today: "2028-02-29",
        tomorrow: "2028-03-01",
      });
      const board29 = buildBoard([leapTask, doneFeb28], datesFeb29);
      expect(board29.columns.yesterday.map((t) => t.id)).toEqual(["done28"]);
      expect(board29.columns.today.map((t) => t.id)).toEqual(["leap"]);

      const datesMar01 = boardDates(todayIn(new Date("2028-02-29T18:00:00Z"), DHAKA_TZ));
      expect(datesMar01).toEqual({
        yesterday: "2028-02-29",
        today: "2028-03-01",
        tomorrow: "2028-03-02",
      });
      const boardMar1 = buildBoard([leapTask], datesMar01);
      expect(boardMar1.columns.yesterday.map((t) => t.id)).toEqual(["leap"]);
    });
  });

  describe("spending.ts: Friday/Saturday week edge, month-end, leap month, year-end", () => {
    it("flips Saturday->Friday week at 18:00:00Z (Friday 23:59:59 -> Saturday 00:00:00 Dhaka)", () => {
      // 2026-11-06 is Friday; 2026-11-07 is Saturday
      const fridayNight = new Date("2026-11-06T17:59:59Z");
      const saturdayMidnight = new Date("2026-11-06T18:00:00Z");

      const friDate = todayIn(fridayNight, DHAKA_TZ);
      const satDate = todayIn(saturdayMidnight, DHAKA_TZ);

      expect(friDate).toBe("2026-11-06");
      expect(satDate).toBe("2026-11-07");
      expect(weekRange(friDate)).toEqual({ from: "2026-10-31", to: "2026-11-06" });
      expect(weekRange(satDate)).toEqual({ from: "2026-11-07", to: "2026-11-13" });

      const expenses: ExpenseLike[] = [
        { spentOn: "2026-11-06", category: "food", amount: 300 },
        { spentOn: "2026-11-07", category: "transport", amount: 50 },
      ];

      const friSummary = summariseSpending(expenses, friDate, 5000);
      expect(friSummary.today).toBe(300);
      expect(friSummary.week).toBe(300);
      expect(friSummary.month).toBe(350);

      const satSummary = summariseSpending(expenses, satDate, 5000);
      expect(satSummary.today).toBe(50);
      expect(satSummary.week).toBe(50);
      expect(satSummary.month).toBe(350);
    });

    it("handles week ranges spanning month-end and year-end, and leap-year February monthRange", () => {
      // 2026-01-31 is Saturday: week is 2026-01-31..2026-02-06
      expect(weekRange("2026-01-31")).toEqual({ from: "2026-01-31", to: "2026-02-06" });
      expect(monthRange("2026-01-31")).toEqual({ from: "2026-01-01", to: "2026-01-31" });
      expect(monthRange("2026-02-01")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
      expect(monthRange("2028-02-29")).toEqual({ from: "2028-02-01", to: "2028-02-29" });

      // 2026-12-31 is Thursday, 2027-01-01 is Friday: same Sat->Fri week 2026-12-26..2027-01-01
      const expenses: ExpenseLike[] = [
        { spentOn: "2026-12-31", category: "food", amount: 400 },
        { spentOn: "2027-01-01", category: "study", amount: 250 },
      ];

      const dec31Today = todayIn(new Date("2026-12-31T17:59:59Z"), DHAKA_TZ);
      const jan01Today = todayIn(new Date("2026-12-31T18:00:00Z"), DHAKA_TZ);

      const decSummary = summariseSpending(expenses, dec31Today, 2000);
      expect(decSummary.today).toBe(400);
      expect(decSummary.week).toBe(650);
      expect(decSummary.month).toBe(400);

      const janSummary = summariseSpending(expenses, jan01Today, 2000);
      expect(janSummary.today).toBe(250);
      // Week still spans Dec 26..Jan 1, while month resets to January 2027
      expect(janSummary.week).toBe(650);
      expect(janSummary.month).toBe(250);
      expect(janSummary.monthLabel).toBe("January 2027");
    });
  });

  describe("renewals.ts: nextDate month-end and leap-year boundaries", () => {
    it("clamps Jan 31 monthly renewals to Feb 28 (non-leap) and Feb 29 (leap)", () => {
      expect(nextDate("monthly", "2026-01-31")).toBe("2026-02-28");
      expect(nextDate("monthly", "2027-01-31")).toBe("2027-02-28");
      expect(nextDate("monthly", "2028-01-31")).toBe("2028-02-29");
      expect(nextDate("monthly", "2026-03-31")).toBe("2026-04-30");
      expect(nextDate("monthly", "2026-12-31")).toBe("2027-01-31");
    });

    it("clamps Feb 29 yearly renewals to Feb 28 in the following non-leap year", () => {
      expect(nextDate("yearly", "2024-02-29")).toBe("2025-02-28");
      expect(nextDate("yearly", "2028-02-29")).toBe("2029-02-28");
      expect(nextDate("yearly", "2027-02-28")).toBe("2028-02-28");
    });
  });
});
