import { describe, it, expect } from "vitest";
import {
  NotRecurringError,
  actionLine,
  buildDigestEmail,
  dueLabel,
  formatMonthlyTotals,
  monthlyEquivalent,
  monthlyTotals,
  nextDate,
  reminderStage,
  renewalState,
  type DigestRenewalItem,
  type RenewalCycle,
  type RenewalCurrency,
  type RenewalStatus,
} from "@/lib/domain/renewals";

/** Pins the renewal formulas of 07-LOGIC section 4 at their boundaries (mutation-testing follow-up, V16c). */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

describe("renewalState boundaries", () => {
  it("is ended / no_date / overdue / due_soon / upcoming around the reminder window", () => {
    expect(renewalState("ended", "2026-11-10", "2026-11-01")).toBe("ended");
    expect(renewalState("active", null, "2026-11-01")).toBe("no_date");
    expect(renewalState("active", "2026-10-31", "2026-11-01")).toBe("overdue");
    expect(renewalState("active", "2026-11-01", "2026-11-01")).toBe("due_soon");
    expect(renewalState("active", "2026-11-08", "2026-11-01")).toBe("due_soon"); // 7 days
    expect(renewalState("active", "2026-11-09", "2026-11-01")).toBe("upcoming"); // 8 days
  });

  it("uses at least one day as the window, even when remindDaysBefore is 0", () => {
    expect(renewalState("active", "2026-11-02", "2026-11-01", 0)).toBe("due_soon");
    expect(renewalState("active", "2026-11-03", "2026-11-01", 0)).toBe("upcoming");
    expect(renewalState("active", "2026-11-04", "2026-11-01", 3)).toBe("due_soon");
    expect(renewalState("active", "2026-11-05", "2026-11-01", 3)).toBe("upcoming");
  });
});

describe("dueLabel", () => {
  it("is empty without a day count or a date", () => {
    expect(dueLabel(null, "2026-12-01")).toBe("");
    expect(dueLabel(5, null)).toBe("");
    expect(dueLabel(null, null)).toBe("");
  });

  it("labels overdue, today, tomorrow and the 2..60 day range", () => {
    expect(dueLabel(-5, "2026-11-01")).toBe("5 days overdue");
    expect(dueLabel(-2, "2026-11-01")).toBe("2 days overdue");
    expect(dueLabel(-1, "2026-11-01")).toBe("1 day overdue");
    expect(dueLabel(0, "2026-11-01")).toBe("Today");
    expect(dueLabel(1, "2026-11-01")).toBe("Tomorrow");
    expect(dueLabel(2, "2026-11-01")).toBe("In 2 days");
    expect(dueLabel(60, "2026-11-01")).toBe("In 60 days");
  });

  it("switches to a date after 60 days, with the right month name for all 12 months", () => {
    MONTHS.forEach((name, i) => {
      const mm = String(i + 1).padStart(2, "0");
      expect(dueLabel(61, `2027-${mm}-05`)).toBe(`5 ${name} 2027`);
    });
  });
});

type ActionInput = Parameters<typeof actionLine>[0];
/** actionLine with today defaulting to 2026-11-01 */
const act = (r: ActionInput, today = "2026-11-01") => actionLine(r, today);

describe("actionLine", () => {
  const base = { autoRenew: true, renewsOn: "2026-11-12", amount: 20 as number | null };

  it("is empty without a renewal date", () => {
    expect(act({ ...base, renewsOn: null })).toBe("");
  });

  it("auto-renewing: shows the charge in the right currency, 'free' for 0 and no price for null", () => {
    expect(act({ ...base, currency: "USD" })).toBe("Renews Thu 12 Nov · charges $20.00");
    expect(act({ ...base, amount: 0.5, currency: "USD" })).toBe("Renews Thu 12 Nov · charges $0.50");
    expect(act({ ...base, amount: 500, currency: "BDT" })).toBe("Renews Thu 12 Nov · charges ৳500");
    expect(act({ ...base, amount: 500 })).toBe("Renews Thu 12 Nov · charges ৳500");
    expect(act({ ...base, amount: 499.6 })).toBe("Renews Thu 12 Nov · charges ৳500");
    expect(act({ ...base, amount: 0 })).toBe("Renews Thu 12 Nov · charges free");
    expect(act({ ...base, amount: null })).toBe("Renews Thu 12 Nov");
  });

  it("not auto-renewing: 'Ends' with ' · free' only for a zero amount", () => {
    expect(act({ ...base, autoRenew: false, amount: 0 })).toBe("Ends Thu 12 Nov · free");
    expect(act({ ...base, autoRenew: false, amount: 20 })).toBe("Ends Thu 12 Nov");
    expect(act({ ...base, autoRenew: false, amount: null })).toBe("Ends Thu 12 Nov");
  });

  it("shows the year only when the date is not in the current year (06-UI)", () => {
    expect(act({ ...base, renewsOn: "2026-12-31" })).toMatch(/^Renews Thu 31 Dec · /);
    expect(act({ ...base, renewsOn: "2027-03-12" })).toMatch(/^Renews Fri 12 Mar 2027 · /);
    expect(act({ ...base, renewsOn: "2025-03-12" })).toMatch(/^Renews Wed 12 Mar 2025 · /);
  });

  it("follows today's year instead of a fixed one", () => {
    expect(act({ ...base, renewsOn: "2027-03-12" }, "2027-01-05")).toMatch(/^Renews Fri 12 Mar · /);
    expect(act({ ...base, renewsOn: "2026-12-31" }, "2027-01-05")).toMatch(/^Renews Thu 31 Dec 2026 · /);
    expect(act({ ...base, renewsOn: "2028-03-12" }, "2027-01-05")).toMatch(/^Renews Sun 12 Mar 2028 · /);
  });

  it("names every weekday and month correctly", () => {
    // 2026-11-01 is a Sunday
    WEEKDAYS.forEach((w, i) => {
      expect(act({ autoRenew: false, renewsOn: `2026-11-0${i + 1}`, amount: null })).toBe(
        `Ends ${w} ${i + 1} Nov`
      );
    });
    MONTHS.forEach((name, i) => {
      const mm = String(i + 1).padStart(2, "0");
      const line = act({ autoRenew: false, renewsOn: `2026-${mm}-10`, amount: null });
      expect(line).toMatch(new RegExp(`^Ends \\w{3} 10 ${name}$`));
    });
  });
});

describe("nextDate", () => {
  it("advances monthly by one month, clamping to the month length", () => {
    expect(nextDate("monthly", "2026-01-05")).toBe("2026-02-05");
    expect(nextDate("monthly", "2026-11-15")).toBe("2026-12-15");
    expect(nextDate("monthly", "2026-12-15")).toBe("2027-01-15");
    expect(nextDate("monthly", "2026-01-31")).toBe("2026-02-28");
    expect(nextDate("monthly", "2028-01-31")).toBe("2028-02-29");
    expect(nextDate("monthly", "2026-03-31")).toBe("2026-04-30");
  });

  it("advances yearly by one year, clamping 29 Feb", () => {
    expect(nextDate("yearly", "2026-03-12")).toBe("2027-03-12");
    expect(nextDate("yearly", "2026-01-05")).toBe("2027-01-05");
    expect(nextDate("yearly", "2028-02-29")).toBe("2029-02-28");
    expect(nextDate("yearly", "2027-12-31")).toBe("2028-12-31");
  });

  it("refuses one_time, free and unknown cycles with NotRecurringError", () => {
    for (const cycle of ["one_time", "free", "weekly"]) {
      expect(() => nextDate(cycle as RenewalCycle, "2026-11-01")).toThrow(NotRecurringError);
    }
    try {
      nextDate("one_time", "2026-11-01");
    } catch (e) {
      expect((e as Error).name).toBe("NotRecurringError");
      expect((e as Error).message).toBe("Only monthly and yearly renewals can be renewed");
    }
    try {
      nextDate("weekly" as RenewalCycle, "2026-11-01");
    } catch (e) {
      expect(e).toBeInstanceOf(NotRecurringError);
    }
  });
});

describe("monthlyEquivalent and monthlyTotals", () => {
  const r = (
    status: RenewalStatus,
    cycle: RenewalCycle,
    amount: number | null,
    currency: RenewalCurrency = "BDT"
  ) => ({ status, cycle, amount, currency });

  it("monthly counts fully, yearly is divided by 12, everything else is 0", () => {
    expect(monthlyEquivalent(r("active", "monthly", 500))).toBe(500);
    expect(monthlyEquivalent(r("active", "yearly", 1200))).toBe(100);
    expect(monthlyEquivalent(r("active", "one_time", 500))).toBe(0);
    expect(monthlyEquivalent(r("active", "free", 500))).toBe(0);
    expect(monthlyEquivalent(r("active", "weekly" as RenewalCycle, 500))).toBe(0);
    expect(monthlyEquivalent(r("ended", "monthly", 500))).toBe(0);
    expect(monthlyEquivalent(r("active", "monthly", null))).toBe(0);
    expect(monthlyEquivalent(r("active", "monthly", 0))).toBe(0);
    expect(monthlyEquivalent(r("active", "monthly", -5))).toBe(0);
    expect(monthlyEquivalent(r("active", "monthly", 0.01))).toBe(0.01);
  });

  it("sums per currency, rounds BDT to whole taka and USD to cents, and skips unknown currencies", () => {
    const totals = monthlyTotals([
      r("active", "monthly", 100.4),
      r("active", "yearly", 1000), // 83.33
      r("active", "monthly", 9.999, "USD"),
      r("active", "yearly", 10, "USD"), // 0.8333
      r("ended", "monthly", 999),
      r("active", "monthly", 7, "EUR" as RenewalCurrency),
    ]);
    expect(totals).toEqual({ BDT: 184, USD: 10.83 });
    expect(monthlyTotals([])).toEqual({ BDT: 0, USD: 0 });
  });

  it("formats totals for the page header", () => {
    expect(formatMonthlyTotals({ BDT: 1234567, USD: 3.5 })).toBe("≈ ৳12,34,567 / month · $3.50 / month");
    expect(formatMonthlyTotals({ BDT: 0, USD: 0 })).toBe("≈ ৳0 / month · $0.00 / month");
  });
});

describe("reminderStage", () => {
  it("maps days left to a stage with the default 7-day window", () => {
    expect(reminderStage(-1)).toBe("overdue");
    expect(reminderStage(-30)).toBe("overdue");
    expect(reminderStage(0)).toBe("today");
    expect(reminderStage(1)).toBe("day_before");
    expect(reminderStage(2)).toBe("early");
    expect(reminderStage(7)).toBe("early");
    expect(reminderStage(8)).toBeNull();
  });

  it("respects a custom window", () => {
    expect(reminderStage(2, 1)).toBeNull();
    expect(reminderStage(2, 2)).toBe("early");
    expect(reminderStage(3, 2)).toBeNull();
    expect(reminderStage(1, 0)).toBe("day_before");
  });
});

describe("buildDigestEmail", () => {
  const item = (
    name: string,
    stage: DigestRenewalItem["stage"],
    dueLabelText: string
  ): DigestRenewalItem => ({
    id: name,
    name,
    renewsOn: "2026-11-12",
    daysLeft: 0,
    stage,
    dueLabel: dueLabelText,
    actionLine: `Renews ${name}`,
  });

  it("returns an all-empty digest for no items", () => {
    expect(buildDigestEmail([], "https://x.app")).toEqual({ subject: "", text: "", html: "", count: 0 });
  });

  it("groups by stage in the order Overdue, Today, Tomorrow, Coming up, one heading per group", () => {
    const items = [
      item("E1", "early", "In 5 days"),
      item("T1", "day_before", "Tomorrow"),
      item("O1", "overdue", "2 days overdue"),
      item("N1", "today", "Today"),
      item("O2", "overdue", "1 day overdue"),
    ];
    const copy = [...items];
    const mail = buildDigestEmail(items, "https://x.app/");

    expect(items).toEqual(copy); // input order untouched
    expect(mail.count).toBe(5);
    expect(mail.subject).toBe("Life Dashboard: 5 renewal(s) need attention");
    expect(mail.text).toBe(
      [
        "Overdue:",
        "• O1 — 2 days overdue — Renews O1",
        "• O2 — 1 day overdue — Renews O2",
        "",
        "Today:",
        "• N1 — Today — Renews N1",
        "",
        "Tomorrow:",
        "• T1 — Tomorrow — Renews T1",
        "",
        "Coming up:",
        "• E1 — In 5 days — Renews E1",
        "",
        "Open renewals: https://x.app/renewals",
      ].join("\n")
    );
    expect(mail.html).toBe(
      [
        '<div style="font-family:sans-serif;line-height:1.5;color:#1a1a1a;">',
        "  <p>The following renewals need attention:</p>",
        "  <ul>",
        '    <h3 style="margin-top:16px;margin-bottom:8px;">Overdue</h3>',
        "<li><strong>O1</strong> — 2 days overdue — Renews O1</li>",
        "<li><strong>O2</strong> — 1 day overdue — Renews O2</li>",
        '<h3 style="margin-top:16px;margin-bottom:8px;">Today</h3>',
        "<li><strong>N1</strong> — Today — Renews N1</li>",
        '<h3 style="margin-top:16px;margin-bottom:8px;">Tomorrow</h3>',
        "<li><strong>T1</strong> — Tomorrow — Renews T1</li>",
        '<h3 style="margin-top:16px;margin-bottom:8px;">Coming up</h3>',
        "<li><strong>E1</strong> — In 5 days — Renews E1</li>",
        "  </ul>",
        '  <p><a href="https://x.app/renewals" style="color:#0066cc;">Open renewals</a></p>',
        "</div>",
      ].join("\n")
    );
  });

  it("strips exactly one trailing slash from the app url", () => {
    const one = [item("A", "today", "Today")];
    expect(buildDigestEmail(one, "https://x.app").text).toContain("Open renewals: https://x.app/renewals");
    expect(buildDigestEmail(one, "https://x.app/").text).toContain("Open renewals: https://x.app/renewals");
    expect(buildDigestEmail(one, "https://x.app/a/").html).toContain('href="https://x.app/a/renewals"');
  });
});
