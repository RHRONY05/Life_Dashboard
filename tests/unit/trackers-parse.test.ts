import { describe, it, expect } from "vitest";
import { parseTrackerItemsText } from "@/lib/domain/trackers";
import { InvalidInputError } from "@/lib/errors";

/** Edge cases of the tracker paste format (07 section 5) that the happy-path tests do not reach. */
describe("parseTrackerItemsText edge cases", () => {
  it("trims each line, so an indented heading is still a heading", () => {
    const items = parseTrackerItemsText("   ## Arrays  \n   Two Sum   ");
    expect(items).toEqual([{ title: "Two Sum", groupName: "Arrays", url: null }]);
  });

  it("accepts a heading with no space after ##", () => {
    const items = parseTrackerItemsText("##Graphs\nIsland count");
    expect(items[0].groupName).toBe("Graphs");
  });

  it("a bare ## clears the group", () => {
    const items = parseTrackerItemsText("## A\nOne\n##\nTwo");
    expect(items.map((i) => i.groupName)).toEqual(["A", null]);
  });

  it("skips blank and whitespace-only lines", () => {
    expect(parseTrackerItemsText("\n  \n\t\nOne\r\n\r\nTwo")).toHaveLength(2);
  });

  it("strips only a leading bullet or number, not one inside the title", () => {
    const items = parseTrackerItemsText(
      ["- dash", "* star", "1. one", "12. twelve", "Solve 2. sum", "a - b", "-nospace"].join("\n")
    );
    expect(items.map((i) => i.title)).toEqual([
      "dash",
      "star",
      "one",
      "twelve",
      "Solve 2. sum",
      "a - b",
      "-nospace",
    ]);
  });

  it("keeps a lone bullet character as the title", () => {
    expect(parseTrackerItemsText("-")[0].title).toBe("-");
  });

  it("takes the part after the LAST ' | ' as the url when it starts with http(s)://", () => {
    const items = parseTrackerItemsText(
      [
        "Two Sum | https://leetcode.com/two-sum",
        "A | B | http://x.dev/p",
        "a | https://x",
        "Two Sum  | https://y.dev",
        "Spaced |  https://z.dev",
        "Caps | HTTPS://UP.DEV",
      ].join("\n")
    );
    expect(items.map((i) => [i.title, i.url])).toEqual([
      ["Two Sum", "https://leetcode.com/two-sum"],
      ["A | B", "http://x.dev/p"],
      ["a", "https://x"],
      ["Two Sum", "https://y.dev"],
      ["Spaced", "https://z.dev"],
      ["Caps", "HTTPS://UP.DEV"],
    ]);
  });

  it("does not treat non-url text after ' | ' or a url without a separator as a url", () => {
    const items = parseTrackerItemsText(
      [
        "Note | see https://x.dev",
        "Plain | text",
        "xxhttps://foo.com",
        "ab",
        "ftp | ftp://x",
      ].join("\n")
    );
    expect(items.map((i) => [i.title, i.url])).toEqual([
      ["Note | see https://x.dev", null],
      ["Plain | text", null],
      ["xxhttps://foo.com", null],
      ["ab", null],
      ["ftp | ftp://x", null],
    ]);
  });

  it("allows exactly 300 items and rejects 301 with a too_many_items reason", () => {
    const make = (n: number) => Array.from({ length: n }, (_, i) => `Item ${i + 1}`).join("\n");
    expect(parseTrackerItemsText(make(300))).toHaveLength(300);

    let caught: unknown;
    try {
      parseTrackerItemsText(make(301));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(InvalidInputError);
    const err = caught as InvalidInputError;
    expect(err.message).toBe("Max 300 items at a time");
    expect(err.details).toEqual({ reason: "too_many_items", count: 301 });
  });
});
