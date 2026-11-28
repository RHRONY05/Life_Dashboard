import { describe, it, expect } from "vitest";
import { parseIouText } from "@/lib/domain/money";

/**
 * 07-LOGIC section 3: a dash right after the separator is part of the separator, not a sign.
 * The separator regex strips one run of separator characters, so a second dash can remain;
 * it must be dropped too (V16c review: removing that branch flipped these results).
 */
describe("parseIouText leading dash after the separator", () => {
  it.each([
    ["Rahim = - -500", 500],
    ["Rahim : = - 500", 500],
    ["Rahim: – -5", 5],
  ])("%s gives a positive balance of %i", (line, balance) => {
    const [row] = parseIouText(line);
    expect(row.error).toBeNull();
    expect(row.name).toBe("Rahim");
    expect(row.balance).toBe(balance);
  });
});
