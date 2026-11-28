import { describe, it, expect } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerToolsForAgent } from "@/lib/agent/tools";
import { SCOPES, TOOL_SCOPE, ToolName, Scope } from "@/lib/domain/keys";
import type { Ctx } from "@/lib/ctx";
import { DELETE_SCOPES } from "@/lib/schemas";
import { DELETE_TOOLS } from "@/lib/domain/audit";

// Registers the tools on a stand-in server that only records names, so the real gating
// (one `hasScope` check per tool) can be compared with TOOL_SCOPE without a database.
function registeredFor(scopes: Scope[]): string[] {
  const names: string[] = [];
  const fake = {
    tool: (name: string) => names.push(name),
    registerTool: (name: string) => names.push(name),
  } as unknown as McpServer;
  const ctx = {
    db: {},
    userId: "u",
    actor: { type: "agent", keyId: "k", name: "Test", scopes },
  } as unknown as Ctx;
  registerToolsForAgent(fake, ctx);
  return names;
}

describe("MCP tool registry", () => {
  it("registers every tool in TOOL_SCOPE exactly once for a key with all scopes", () => {
    const names = registeredFor([...SCOPES]);
    expect(names).toHaveLength(71);
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual(Object.keys(TOOL_SCOPE).sort());
  });

  it("registers only whoami plus the tools of each single scope", () => {
    for (const scope of SCOPES) {
      const expected = (Object.keys(TOOL_SCOPE) as ToolName[]).filter(
        (t) => TOOL_SCOPE[t] === null || TOOL_SCOPE[t] === scope
      );
      expect([...registeredFor([scope])].sort()).toEqual(expected.sort());
    }
  });

  it("gives a read-only key none of the V13 write tools", () => {
    const names = registeredFor(["tasks:read", "trackers:read", "money:read", "links:read"]);
    for (const t of ["move_unfinished", "add_tasks", "update_tracker", "import_ious", "add_expenses", "add_link", "update_link"]) {
      expect(names).not.toContain(t);
    }
  });

  it("gives a key with every read + write scope (the Muse preset) none of the V14 delete tools", () => {
    const readWrite = SCOPES.filter((s) => !s.endsWith(":delete"));
    const names = registeredFor(readWrite);
    expect(names).toHaveLength(59);
    for (const t of DELETE_TOOLS) expect(names).not.toContain(t);
  });

  it("registers each delete tool only for its own delete scope (delete implies no read or write)", () => {
    const families: Record<string, string[]> = {
      "tasks:delete": ["delete_task", "delete_list", "clear_done_in_list"],
      "trackers:delete": ["delete_tracker", "delete_tracker_item"],
      "money:delete": ["delete_money_entry", "delete_person", "delete_expense", "delete_payment_todo"],
      "renewals:delete": ["delete_renewal"],
      "links:delete": ["delete_link"],
      "notes:delete": ["delete_note"],
    };
    for (const scope of DELETE_SCOPES) {
      expect([...registeredFor([scope])].sort()).toEqual(["whoami", ...families[scope]].sort());
    }
    const moneyAll = registeredFor(["money:read", "money:write", "money:delete"]);
    expect(moneyAll).toContain("delete_expense");
    expect(moneyAll).not.toContain("delete_task");
  });
});
