// Unit tests for the helpers added for V16d (bugs found by the fuzz and concurrency tests).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";

vi.mock("@/lib/services/audit", () => ({ recordAudit: vi.fn(async () => {}) }));

import { containsInvalidText, hasInvalidText, stripInvalidText, INVALID_TEXT_MESSAGE } from "@/lib/domain/text";
import { isUniqueViolation, isGatewayHtmlError } from "@/lib/db-errors";
import { reorderUpdates } from "@/lib/domain/board";
import { sanitiseArgs } from "@/lib/domain/audit";
import { cleanString, CreateTaskSchema, UpdateNoteSchema } from "@/lib/schemas";
import { runTool, toolErrorText } from "@/lib/agent/run-tool";
import { recordAudit } from "@/lib/services/audit";
import type { Ctx } from "@/lib/ctx";

const NUL = "\u0000";
const HIGH = "\ud800"; // lone high surrogate
const LOW = "\udc00"; // lone low surrogate
const EMOJI = "\u{1F600}"; // a valid surrogate pair

describe("text: NUL and lone surrogates (F1)", () => {
  it("hasInvalidText finds NUL and both kinds of lone surrogate, not valid pairs", () => {
    expect(hasInvalidText(`a${NUL}b`)).toBe(true);
    expect(hasInvalidText(`a${HIGH}`)).toBe(true);
    expect(hasInvalidText(`${HIGH}b`)).toBe(true);
    expect(hasInvalidText(`a${LOW}b`)).toBe(true);
    expect(hasInvalidText(`${LOW}${HIGH}`)).toBe(true);
    expect(hasInvalidText(`ok ${EMOJI} বাংলা \r\n <b>`)).toBe(false);
    expect(hasInvalidText("")).toBe(false);
  });

  it("stripInvalidText removes only the bad characters", () => {
    expect(stripInvalidText(`a${NUL}b${HIGH}c${LOW}d${EMOJI}`)).toBe(`abcd${EMOJI}`);
    expect(stripInvalidText(EMOJI.slice(0, 1))).toBe("");
  });

  it("containsInvalidText walks values, keys and arrays at any depth", () => {
    expect(containsInvalidText({ a: [{ b: `x${NUL}` }] })).toBe(true);
    expect(containsInvalidText({ [`k${HIGH}`]: 1 })).toBe(true);
    expect(containsInvalidText({ a: [1, null, true, "ok", { b: EMOJI }] })).toBe(false);
    expect(containsInvalidText(null)).toBe(false);
    expect(containsInvalidText(`${NUL}`)).toBe(true);
    // 5000-deep nesting does not overflow the stack
    let deep: unknown = `x${NUL}`;
    for (let i = 0; i < 5000; i++) deep = { d: deep };
    expect(containsInvalidText(deep)).toBe(true);
  });

  it("cleanString and the owner schemas reject them with the shared message", () => {
    const r = cleanString().trim().min(1).safeParse(`a${NUL}`);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe(INVALID_TEXT_MESSAGE);
    expect(CreateTaskSchema.safeParse({ title: `x${HIGH}`, dueOn: "today" }).success).toBe(false);
    expect(CreateTaskSchema.safeParse({ title: `x ${EMOJI}`, dueOn: "today" }).success).toBe(true);
    // the editor document is checked deep inside
    const bad = UpdateNoteSchema.safeParse({ baseUpdatedAt: "t", doc: { content: [{ text: `a${NUL}` }] } });
    expect(bad.success).toBe(false);
  });

  it("sanitiseArgs strips them from values and keys, also after the 200-char cut", () => {
    expect(sanitiseArgs({ title: `a${NUL}b`, [`k${HIGH}`]: LOW })).toEqual({ title: "ab", k: "" });
    // 199 chars then an emoji: the cut splits the pair, the lone half is removed
    const long = "x".repeat(198) + EMOJI + "tail";
    const out = sanitiseArgs({ s: long }) as { s: string };
    expect(hasInvalidText(out.s)).toBe(false);
    expect(out.s.endsWith("…")).toBe(true);
  });
});

describe("db-errors", () => {
  it("isUniqueViolation reads the code or the wrapped message, and the constraint", () => {
    const pg = { code: "23505", message: 'duplicate key value violates unique constraint "people_user_name_unique"', details: "Key (...)" };
    expect(isUniqueViolation(pg)).toBe(true);
    expect(isUniqueViolation(pg, "people_user_name_unique")).toBe(true);
    expect(isUniqueViolation(pg, "trackers_user_name_unique")).toBe(false);
    expect(isUniqueViolation(new Error(`Failed to create: ${pg.message}`))).toBe(true);
    expect(isUniqueViolation({ code: "23503", message: "foreign key" })).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation("23505")).toBe(false);
  });

  it("isGatewayHtmlError is true only for an HTML page without a database code", () => {
    expect(isGatewayHtmlError({ message: "<!DOCTYPE html><html><title>Attention Required! | Cloudflare</title>" })).toBe(true);
    expect(isGatewayHtmlError(new Error("Failed to update: <html lang=en>blocked"))).toBe(true);
    expect(isGatewayHtmlError({ code: "22P02", message: "<html> invalid input syntax" })).toBe(false);
    expect(isGatewayHtmlError({ message: "relation does not exist" })).toBe(false);
    expect(isGatewayHtmlError(undefined)).toBe(false);
  });
});

describe("reorderUpdates (equal positions, concurrency case d)", () => {
  const rows = (...p: number[]) => p.map((position, i) => ({ id: String.fromCharCode(97 + i), position }));

  it("swaps two distinct positions", () => {
    expect(reorderUpdates(rows(1, 2, 3), "b", "up")).toEqual([
      { id: "b", position: 1 },
      { id: "a", position: 2 },
    ]);
  });

  it("returns [] at the edges and for an unknown id", () => {
    expect(reorderUpdates(rows(1, 2), "a", "up")).toEqual([]);
    expect(reorderUpdates(rows(1, 2), "b", "down")).toEqual([]);
    expect(reorderUpdates(rows(1, 2), "z", "up")).toEqual([]);
  });

  it("renumbers the whole home 1..n when any tie exists, writing only what changes", () => {
    // a,b,c all at 1: moving a down gives b,a,c = 1,2,3; b already has 1
    expect(reorderUpdates(rows(1, 1, 1), "a", "down")).toEqual([
      { id: "a", position: 2 },
      { id: "c", position: 3 },
    ]);
    expect(reorderUpdates(rows(4, 5, 5), "c", "up")).toEqual([
      { id: "a", position: 1 },
      { id: "c", position: 2 },
      { id: "b", position: 3 },
    ]);
  });

  it("[5,6,6]: moving the first down gives b,a,c (no tie-break surprise)", () => {
    const out = reorderUpdates(rows(5, 6, 6), "a", "down");
    const pos = new Map([["a", 5], ["b", 6], ["c", 6]]);
    for (const w of out) pos.set(w.id, w.position);
    const order = [...pos.entries()].sort((x, y) => x[1] - y[1]).map(([k]) => k);
    expect(order).toEqual(["b", "a", "c"]);
    expect(new Set(pos.values()).size).toBe(3);
  });
});

describe("runTool (V16d)", () => {
  const ctx = { db: {}, userId: "u", actor: { type: "owner", email: "x" } } as unknown as Ctx;
  beforeEach(() => {
    vi.mocked(recordAudit).mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("rejects NUL / lone surrogates before Zod, never calls the handler, still audits", async () => {
    const handler = vi.fn(async () => ({}));
    for (const args of [{ title: `a${NUL}` }, { nested: [{ x: HIGH }] }, { [`k${LOW}`]: 1 }]) {
      const res = await runTool(ctx, "add_task", null, z.object({ title: z.string() }).passthrough(), args, handler);
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toBe("invalid_input: text contains invalid characters");
    }
    // also when the tool has no schema
    const res = await runTool(ctx, "get_board", null, null, { day: NUL }, handler);
    expect(res.content[0].text).toBe("invalid_input: text contains invalid characters");
    expect(handler).not.toHaveBeenCalled();
    expect(recordAudit).toHaveBeenCalledTimes(4);
  });

  it("maps a raw 23505 to conflict: duplicate and a gateway HTML page to invalid_input", () => {
    expect(toolErrorText("t", { code: "23505", message: "duplicate key value violates unique constraint" }).text).toBe(
      "conflict: duplicate"
    );
    expect(toolErrorText("t", { message: "<!DOCTYPE html><html>Attention Required" }).text).toBe(
      "invalid_input: that name can't be looked up; use the id instead"
    );
    // a genuine database error is not hidden
    expect(toolErrorText("t", { code: "42P01", message: "relation does not exist" }).text).toBe("server_error");
  });
});
