import { describe, it, expect } from "vitest";
import {
  generateKey,
  keyPrefix,
  hashKey,
  looksLikeKey,
  rateLimit,
  RATE_LIMIT_PER_MINUTE,
  RATE_LIMIT_PER_DAY,
  TOOL_SCOPE,
  visibleAuditTools,
  SCOPES,
  ToolName,
} from "@/lib/domain/keys";
import { DELETE_SCOPES } from "@/lib/schemas";
import { DELETE_TOOLS, isDeleteTool } from "@/lib/domain/audit";

describe("domain/keys", () => {
  it("matches worked example 1 (32 x 0x00)", () => {
    const bytes = new Uint8Array(32);
    bytes.fill(0);

    const key = generateKey(bytes);
    expect(key).toBe("ld_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    expect(key.length).toBe(46);

    const prefix = keyPrefix(key);
    expect(prefix).toBe("ld_AAAAAAAA");
    expect(prefix.length).toBe(11);

    const hash = hashKey(key);
    expect(hash).toBe(
      "3e80ee88cbe9d5073143a84c599e51f7713a4427c4099bab46aa021d756d206a"
    );
  });

  it("matches worked example 2 (0x00..0x1f)", () => {
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      bytes[i] = i;
    }

    const key = generateKey(bytes);
    expect(key).toBe("ld_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8");
    expect(key.length).toBe(46);

    const prefix = keyPrefix(key);
    expect(prefix).toBe("ld_AAECAwQF");
    expect(prefix.length).toBe(11);

    const hash = hashKey(key);
    expect(hash).toBe(
      "219f2fa0e0d4d910e3c9a6b65d91c29d50068ddfe2f991abb48b1cf28eb92556"
    );
  });

  it("validates looksLikeKey format strictly", () => {
    const valid = "ld_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    expect(looksLikeKey(valid)).toBe(true);

    // 45 chars (too short)
    expect(looksLikeKey(valid.slice(0, 45))).toBe(false);
    // 47 chars (too long)
    expect(looksLikeKey(valid + "A")).toBe(false);
    // contains '+' (not base64url)
    expect(looksLikeKey(valid.slice(0, 45) + "+")).toBe(false);
    // missing prefix
    expect(looksLikeKey("xx_" + valid.slice(3))).toBe(false);
  });

  describe("rateLimit (120 / 60 s, 3000 / 24 h)", () => {
    const now = new Date("2026-11-04T12:00:00.000Z");
    const ago = (s: number) => new Date(now.getTime() - s * 1000);
    // n calls, the newest 1 s ago, then one per `step` seconds back
    const calls = (n: number, step = 0.4) => Array.from({ length: n }, (_, i) => ago(1 + i * step));

    it("exposes the documented limits", () => {
      expect(RATE_LIMIT_PER_MINUTE).toBe(120);
      expect(RATE_LIMIT_PER_DAY).toBe(3000);
    });

    it("allows the 120th call (119 counted in the last 60 s)", () => {
      expect(rateLimit({ recent: calls(119), dayCount: 119, dayEdge: null }, now)).toEqual({ ok: true });
    });

    it("blocks the 121st call; retry = 60 − age of the 120th newest, rounded up", () => {
      // 119 calls in the last ~48 s, and the 120th (oldest) one 50 s ago
      const recent = [...calls(119), ago(50)];
      expect(rateLimit({ recent, dayCount: 120, dayEdge: null }, now)).toEqual({ ok: false, retryAfterS: 10 });
    });

    it("ignores calls older than 60 s in the minute window", () => {
      const recent = [...calls(119), ago(61), ago(70)];
      expect(rateLimit({ recent, dayCount: 121, dayEdge: null }, now)).toEqual({ ok: true });
    });

    it("rounds a fractional retry up and never returns less than 1 s", () => {
      const recent = [...calls(119, 0.1), ago(59.5)];
      expect(rateLimit({ recent, dayCount: 120, dayEdge: null }, now)).toEqual({ ok: false, retryAfterS: 1 });
      const recent2 = [...calls(119, 0.1), ago(20.2)];
      expect(rateLimit({ recent: recent2, dayCount: 120, dayEdge: null }, now)).toEqual({
        ok: false,
        retryAfterS: 40,
      });
    });

    it("allows 2999 calls in 24 h", () => {
      expect(rateLimit({ recent: [], dayCount: 2999, dayEdge: null }, now)).toEqual({ ok: true });
    });

    it("blocks at 3000 calls in 24 h; retry = until the 3000th newest leaves the window", () => {
      // 86400 − 80000 = 6400
      expect(rateLimit({ recent: [], dayCount: 3000, dayEdge: ago(80000) }, now)).toEqual({
        ok: false,
        retryAfterS: 6400,
      });
    });

    it("counts beyond 1000 rows (no PostgREST row cap): 2500 in 24 h is still ok", () => {
      expect(rateLimit({ recent: calls(10), dayCount: 2500, dayEdge: null }, now)).toEqual({ ok: true });
    });

    it("checks the minute window before the day window", () => {
      const recent = [...calls(119), ago(50)];
      expect(rateLimit({ recent, dayCount: 3000, dayEdge: ago(80000) }, now)).toEqual({
        ok: false,
        retryAfterS: 10,
      });
    });
  });

  it("visibleAuditTools limits get_activity to the key's scope families", () => {
    const tools = visibleAuditTools(["tasks:read", "activity:read"]);
    expect(tools).toContain("auth");
    expect(tools).toContain("whoami");
    expect(tools).toContain("get_board");
    expect(tools).toContain("add_task");
    expect(tools).toContain("get_activity");
    expect(tools).not.toContain("add_money_entry");
    expect(tools).not.toContain("list_expenses");
    expect(visibleAuditTools(["money:read"])).toContain("add_money_entry");
    expect(visibleAuditTools(["money:read"])).toContain("import_ious");
    expect(tools).not.toContain("add_link");
    // links:write rows (add_link, update_link) are visible to any links-scoped key
    const linkTools = visibleAuditTools(["links:read", "activity:read"]);
    expect(linkTools).toContain("add_link");
    expect(linkTools).toContain("update_link");
    expect(linkTools).not.toContain("add_tasks");
  });

  it("maps the V13 write tools to their write scopes", () => {
    expect(SCOPES).toContain("links:write");
    expect(TOOL_SCOPE.add_link).toBe("links:write");
    expect(TOOL_SCOPE.update_link).toBe("links:write");
    expect(TOOL_SCOPE.add_tasks).toBe("tasks:write");
    expect(TOOL_SCOPE.move_unfinished).toBe("tasks:write");
    expect(TOOL_SCOPE.add_expenses).toBe("money:write");
    expect(TOOL_SCOPE.import_ious).toBe("money:write");
    expect(TOOL_SCOPE.update_tracker_item).toBe("trackers:write");
  });

  it("gates every V14 delete tool by its family's :delete scope, and nothing else by one", () => {
    expect(DELETE_SCOPES).toEqual([
      "tasks:delete",
      "trackers:delete",
      "money:delete",
      "renewals:delete",
      "links:delete",
      "notes:delete",
    ]);
    for (const s of DELETE_SCOPES) expect(SCOPES).toContain(s);
    const deleteTools = (Object.keys(TOOL_SCOPE) as ToolName[]).filter((t) =>
      TOOL_SCOPE[t]?.endsWith(":delete")
    );
    expect(deleteTools.sort()).toEqual([...DELETE_TOOLS].sort());
    expect(TOOL_SCOPE.delete_task).toBe("tasks:delete");
    expect(TOOL_SCOPE.clear_done_in_list).toBe("tasks:delete");
    expect(TOOL_SCOPE.delete_tracker_item).toBe("trackers:delete");
    expect(TOOL_SCOPE.delete_person).toBe("money:delete");
    expect(TOOL_SCOPE.delete_expense).toBe("money:delete");
    expect(TOOL_SCOPE.delete_renewal).toBe("renewals:delete");
    expect(TOOL_SCOPE.delete_link).toBe("links:delete");
    expect(TOOL_SCOPE.delete_note).toBe("notes:delete");
    // isDeleteTool (Activity rows in red) matches exactly these tools
    for (const t of Object.keys(TOOL_SCOPE)) {
      expect(isDeleteTool(t)).toBe(deleteTools.includes(t as ToolName));
    }
  });

  it("shows delete rows in get_activity to any key of that scope family", () => {
    const moneyReader = visibleAuditTools(["money:read", "activity:read"]);
    expect(moneyReader).toContain("delete_expense");
    expect(moneyReader).toContain("delete_person");
    expect(moneyReader).not.toContain("delete_task");
    expect(visibleAuditTools(["tasks:delete"])).toContain("clear_done_in_list");
    expect(visibleAuditTools(["notes:read"])).toContain("delete_note");
  });

  it("has a scope entry (or null for whoami) for every tool", () => {
    const allTools = Object.keys(TOOL_SCOPE) as ToolName[];
    expect(allTools.length).toBe(71);

    for (const tool of allTools) {
      const scope = TOOL_SCOPE[tool];
      if (tool === "whoami") {
        expect(scope).toBeNull();
      } else {
        expect(scope).not.toBeNull();
        expect(SCOPES).toContain(scope);
      }
    }
  });
});
