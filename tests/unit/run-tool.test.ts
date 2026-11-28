import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";

// Seam: make every audit insert fail, to prove the audit never changes a tool's outcome.
vi.mock("@/lib/services/audit", () => ({
  recordAudit: vi.fn(async () => {
    throw new Error("audit insert failed");
  }),
}));

import { runTool } from "@/lib/agent/run-tool";
import { recordAudit } from "@/lib/services/audit";
import { NotFoundError } from "@/lib/errors";
import type { Ctx } from "@/lib/ctx";

// Owner ctx: no key id, so no rate-limit queries and no database is needed.
const ctx = { db: {}, userId: "u", actor: { type: "owner", email: "x" } } as unknown as Ctx;

describe("runTool when the audit row cannot be written", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("still returns the successful result", async () => {
    const res = await runTool(ctx, "add_task", null, null, { title: "x" }, async () => ({ id: "t1", title: "x" }));
    expect(res.isError).toBeUndefined();
    expect(res.structuredContent).toEqual({ id: "t1", title: "x" });
    expect(recordAudit).toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });

  it("keeps the original error text of a failing service", async () => {
    const res = await runTool(ctx, "update_task", null, null, {}, async () => {
      throw new NotFoundError("Task not found");
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toBe("not_found: Task not found");
  });

  it("keeps the invalid_input text", async () => {
    const res = await runTool(ctx, "add_task", null, z.object({ title: z.string() }), { title: 1 }, async () => ({}));
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/^invalid_input: title/);
  });
});
