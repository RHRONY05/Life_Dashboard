import { describe, it, expect } from "vitest";
import { z } from "zod";
import { permissiveInput } from "@/lib/agent/permissive-shape";
import { AgentUpdateNoteSchema } from "@/lib/schemas";

const strict = z.object({
  amount: z.number().int().min(1).max(100).describe("whole taka"),
  category: z.enum(["food", "giving"]),
  note: z.string().max(10).nullable().optional(),
});

describe("permissiveInput", () => {
  it("accepts any value (strict validation happens in runTool)", () => {
    const loose = permissiveInput("t", strict);
    expect(loose.safeParse({ amount: "abc" }).success).toBe(true);
    expect(loose.safeParse({}).success).toBe(true);
    expect(strict.safeParse({ amount: "abc" }).success).toBe(false);
  });

  it("still advertises names, types, required and descriptions", () => {
    const json = z.toJSONSchema(permissiveInput("t", strict), { io: "input" }) as {
      properties: Record<string, Record<string, unknown>>;
      required?: string[];
    };
    expect(Object.keys(json.properties)).toEqual(["amount", "category", "note"]);
    expect(json.properties.amount.type).toBe("integer");
    expect(json.properties.amount.description).toBe("whole taka");
    expect(json.properties.category.enum).toEqual(["food", "giving"]);
    expect(json.required).toEqual(["amount", "category"]);
  });

  it("works with a refined object schema", () => {
    const json = z.toJSONSchema(permissiveInput("t2", AgentUpdateNoteSchema), { io: "input" }) as {
      properties: Record<string, unknown>;
      required?: string[];
    };
    expect(Object.keys(json.properties)).toEqual(["note", "title", "markdown", "expectedUpdatedAt"]);
    expect(json.required).toEqual(["note"]);
  });
});

describe("AgentUpdateNoteSchema", () => {
  it("requires expectedUpdatedAt when markdown is given", () => {
    const r = AgentUpdateNoteSchema.safeParse({ note: "n", markdown: "# hi" });
    expect(r.success).toBe(false);
  });
  it("allows a title-only rename without expectedUpdatedAt", () => {
    expect(AgentUpdateNoteSchema.safeParse({ note: "n", title: "New" }).success).toBe(true);
  });
  it("accepts markdown with expectedUpdatedAt", () => {
    expect(
      AgentUpdateNoteSchema.safeParse({ note: "n", markdown: "x", expectedUpdatedAt: "2026-01-01T00:00:00Z" }).success
    ).toBe(true);
  });
});
