import { describe, it, expect } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerToolsForAgent } from "@/lib/agent/tools";
import { SCOPES, TOOL_SCOPE, ToolName, Scope } from "@/lib/domain/keys";
import type { Ctx } from "@/lib/ctx";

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
    expect(names).toHaveLength(59);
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
});
