import { describe, it, expect } from "vitest";
import { assertScope, scopeSatisfies, ScopeError, Ctx } from "@/lib/ctx";

const agent = (scopes: string[]): Ctx =>
  ({ db: {}, userId: "u", actor: { type: "agent", keyId: "k", name: "Muse", scopes } }) as unknown as Ctx;

describe("assertScope (write includes read)", () => {
  it("lets a write scope satisfy the read scope of the same family", () => {
    expect(() => assertScope(agent(["money:write"]), "money:read")).not.toThrow();
    expect(() => assertScope(agent(["money:write"]), "money:write")).not.toThrow();
    expect(scopeSatisfies(["notes:write"], "notes:read")).toBe(true);
  });

  it("never lets read satisfy write, or one family satisfy another", () => {
    expect(() => assertScope(agent(["money:read"]), "money:write")).toThrow(ScopeError);
    expect(() => assertScope(agent(["tasks:write"]), "money:read")).toThrow(ScopeError);
    expect(scopeSatisfies(["links:write"], "activity:read")).toBe(false);
    expect(scopeSatisfies([], "tasks:read")).toBe(false);
  });

  it("is a no-op for the owner", () => {
    const owner = { db: {}, userId: "u", actor: { type: "owner", email: "x" } } as unknown as Ctx;
    expect(() => assertScope(owner, "money:write")).not.toThrow();
  });

  it("never lets read or write satisfy delete, nor delete satisfy read or write (V14)", () => {
    expect(() => assertScope(agent(["money:read", "money:write"]), "money:delete")).toThrow(ScopeError);
    expect(() => assertScope(agent(["money:delete"]), "money:read")).toThrow(ScopeError);
    expect(() => assertScope(agent(["money:delete"]), "money:write")).toThrow(ScopeError);
    expect(() => assertScope(agent(["tasks:delete"]), "money:delete")).toThrow(ScopeError);
    expect(() => assertScope(agent(["money:delete"]), "money:delete")).not.toThrow();
    const owner = { db: {}, userId: "u", actor: { type: "owner", email: "x" } } as unknown as Ctx;
    expect(() => assertScope(owner, "notes:delete")).not.toThrow();
  });
});
