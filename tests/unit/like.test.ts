import { describe, it, expect } from "vitest";
import { escapeLike, exactNameMatches } from "@/lib/domain/like";

describe("escapeLike", () => {
  it("leaves plain names untouched", () => {
    expect(escapeLike("Rahim")).toBe("Rahim");
  });
  it("escapes % and _ wildcards", () => {
    expect(escapeLike("100%_done")).toBe("100" + "\\" + "%" + "\\" + "_done");
  });
  it("escapes backslashes", () => {
    expect(escapeLike("a\\b")).toBe("a\\\\b");
    expect(escapeLike("\\%")).toBe("\\\\\\%");
  });
  it("handles an empty string", () => {
    expect(escapeLike("")).toBe("");
  });
});

describe("escapeLike with *", () => {
  it("maps * to the single-char wildcard _ (PostgREST turns * into %)", () => {
    expect(escapeLike("*")).toBe("_");
    expect(escapeLike("R*")).toBe("R_");
  });
});

describe("exactNameMatches", () => {
  const rows = [{ name: "Rim" }, { name: "R*" }, { name: "rim " }];
  it("filters case-insensitively and exactly", () => {
    expect(exactNameMatches(rows, "name", "RIM")).toHaveLength(2);
    expect(exactNameMatches(rows, "name", "R*")).toEqual([{ name: "R*" }]);
    expect(exactNameMatches(rows, "name", "*")).toEqual([]);
  });
  it("handles null rows", () => {
    expect(exactNameMatches(null, "name", "x")).toEqual([]);
  });
});
