// Step 3 in the MCP Request Flow: Run individual tools safely.
// Enforces rolling rate limits (120/min, 3000/day), parses inputs via Zod, verifies scopes,
// calls backend service functions, translates error states into agent-actionable texts,
// and records an audit row for every tool call.

import { Ctx, ScopeError } from "@/lib/ctx";
import { Scope } from "@/lib/schemas";
import { rateLimit, RATE_LIMIT_PER_DAY, RATE_LIMIT_PER_MINUTE, RateWindow } from "@/lib/domain/keys";
import { summarise } from "@/lib/domain/audit";
import { recordAudit } from "@/lib/services/audit";
import { ConflictError, InvalidInputError, NotFoundError } from "@/lib/errors";
import { PastDateError } from "@/lib/domain/dates";
import { containsInvalidText, INVALID_TEXT_MESSAGE } from "@/lib/domain/text";
import { BLOCKED_LOOKUP_MESSAGE, isGatewayHtmlError, isUniqueViolation } from "@/lib/db-errors";
import { ZodError, ZodType } from "zod";

export interface ToolExecutionResult {
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/**
 * Reads what rateLimit() needs for one key from agent_audit (rate_limited rows excluded), in at
 * most three small queries. The 24 h window is a COUNT (head request), because a plain select is
 * capped at 1000 rows by PostgREST and would silently never reach the 3000/day limit.
 */
async function readRateWindow(ctx: Ctx, keyId: string, now: Date): Promise<RateWindow> {
  const since60s = new Date(now.getTime() - 60 * 1000).toISOString();
  const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

  const [recentRes, dayRes] = await Promise.all([
    ctx.db
      .from("agent_audit")
      .select("created_at")
      .eq("key_id", keyId)
      .neq("result", "rate_limited")
      .gte("created_at", since60s)
      .order("created_at", { ascending: false })
      .limit(RATE_LIMIT_PER_MINUTE),
    ctx.db
      .from("agent_audit")
      .select("id", { count: "exact", head: true })
      .eq("key_id", keyId)
      .neq("result", "rate_limited")
      .gte("created_at", since24h),
  ]);

  const recent = (recentRes.data || []).map((r) => new Date(r.created_at));
  const dayCount = dayRes.count ?? 0;

  // Only at the daily limit: the 3000th newest counted row decides when a call is free again.
  let dayEdge: Date | null = null;
  if (dayCount >= RATE_LIMIT_PER_DAY) {
    const { data: edgeRows } = await ctx.db
      .from("agent_audit")
      .select("created_at")
      .eq("key_id", keyId)
      .neq("result", "rate_limited")
      .gte("created_at", since24h)
      .order("created_at", { ascending: false })
      .range(RATE_LIMIT_PER_DAY - 1, RATE_LIMIT_PER_DAY - 1);
    dayEdge = edgeRows?.[0] ? new Date(edgeRows[0].created_at) : null;
  }

  return { recent, dayCount, dayEdge };
}

/** `invalid_input: <path>: <first issue>`, the text for any Zod failure (05 §5). */
export function invalidInputText(error: ZodError): string {
  const firstIssue = error.issues[0];
  const field = firstIssue?.path?.length ? `${firstIssue.path.join(".")}: ` : "";
  return `invalid_input: ${field}${firstIssue?.message || "Invalid input"}`;
}

/**
 * Maps an error thrown by a service (or a tool handler) to the one-line tool text of 05 §5 and
 * the audit result. Also used by the batch tools to report each failed item.
 */
export function toolErrorText(
  toolName: string,
  error: unknown
): { text: string; auditResult: "denied" | "error" } {
  if (error instanceof ScopeError) {
    return { text: `missing_scope: ${error.message}`, auditResult: "denied" };
  }
  if (error instanceof NotFoundError) {
    return { text: `not_found: ${error.message}`, auditResult: "error" };
  }
  if (
    error instanceof InvalidInputError &&
    (error.details as { reason?: string } | undefined)?.reason === "past_date"
  ) {
    return { text: "past_date: use today or later", auditResult: "error" };
  }
  if (error instanceof InvalidInputError) {
    return { text: `invalid_input: ${error.message}`, auditResult: "error" };
  }
  if (error instanceof ConflictError) {
    return { text: `conflict: ${error.reason || error.message}`, auditResult: "error" };
  }
  if (error instanceof PastDateError) {
    return { text: "past_date: use today or later", auditResult: "error" };
  }
  // A race the service did not handle itself: two callers inserted the same unique value at once.
  if (isUniqueViolation(error)) {
    return { text: "conflict: duplicate", auditResult: "error" };
  }
  // The gateway in front of the database refused the request (HTML page, not JSON).
  if (isGatewayHtmlError(error)) {
    return { text: `invalid_input: ${BLOCKED_LOOKUP_MESSAGE}`, auditResult: "error" };
  }
  if (error instanceof Error) {
    const msg = error.message;
    if (msg.includes("past_date") || msg.toLowerCase().includes("in the past")) {
      return { text: "past_date: use today or later", auditResult: "error" };
    }
    if (msg.startsWith("not_found:") || msg.startsWith("conflict:")) {
      return { text: msg, auditResult: "error" };
    }
  }
  console.error(`[MCP Tool Error] ${toolName}:`, error);
  return { text: "server_error", auditResult: "error" };
}

/**
 * The audit row must never change a tool's outcome: a successful write stays a success and an
 * error keeps its own text, even if building or inserting the audit row fails. Failures are
 * logged on the server only.
 */
async function safeRecordAudit(
  db: Ctx["db"],
  params: Parameters<typeof recordAudit>[1]
): Promise<void> {
  try {
    await recordAudit(db, params);
  } catch (err) {
    console.error(`[MCP Audit Error] ${params.tool}:`, err);
  }
}

function safeSummarise(...args: Parameters<typeof summarise>): string {
  try {
    return summarise(...args);
  } catch (err) {
    console.error(`[MCP Audit Error] summary for ${args[0]}:`, err);
    return args[0];
  }
}

/**
 * Runs a tool invocation through the full pipeline:
 * 1. Rate limiting check
 * 2. Zod input parsing
 * 3. Scope assertion
 * 4. Service handler execution
 * 5. Error mapping & agent_audit logging
 */
export async function runTool<TInput, TOutput>(
  ctx: Ctx,
  toolName: string,
  requiredScope: Scope | null,
  schema: ZodType<TInput> | null,
  rawArgs: unknown,
  handler: (args: TInput, ctx: Ctx) => Promise<TOutput>
): Promise<ToolExecutionResult> {
  const start = Date.now();
  const actor = ctx.actor.type === "agent" ? ctx.actor : null;
  const keyId = actor?.keyId ?? null;
  const keyName = actor?.name ?? "unknown";

  // 1. Rate limiting check (per key: 120 / 60s, 3000 / 24h; excludes rate_limited rows)
  if (keyId) {
    const now = new Date();
    const rl = rateLimit(await readRateWindow(ctx, keyId, now), now);

    if (!rl.ok) {
      const errText = `rate_limited: try again in ${rl.retryAfterS} seconds`;
      const durationMs = Date.now() - start;
      const summary = safeSummarise(toolName, (rawArgs as Record<string, unknown>) || {}, null, errText);

      await safeRecordAudit(ctx.db, {
        userId: ctx.userId,
        keyId,
        keyName,
        tool: toolName,
        result: "rate_limited",
        summary,
        args: rawArgs,
        error: errText,
        durationMs,
      });

      return {
        isError: true,
        content: [{ type: "text", text: errText }],
      };
    }
  }

  // 2. Validate input: first the characters no column can store (NUL, lone surrogates), then the schema
  let parsedArgs = rawArgs as TInput;
  const parseRes = containsInvalidText(rawArgs)
    ? ({ success: false, errText: `invalid_input: ${INVALID_TEXT_MESSAGE}` } as const)
    : schema
    ? schema.safeParse(rawArgs ?? {})
    : null;
  if (parseRes) {
    if (!parseRes.success) {
      const errText = "errText" in parseRes ? parseRes.errText : invalidInputText(parseRes.error);
      const durationMs = Date.now() - start;
      const summary = safeSummarise(toolName, (rawArgs as Record<string, unknown>) || {}, null, errText);

      await safeRecordAudit(ctx.db, {
        userId: ctx.userId,
        keyId,
        keyName,
        tool: toolName,
        result: "error",
        summary,
        args: rawArgs,
        error: errText,
        durationMs,
      });

      return {
        isError: true,
        content: [{ type: "text", text: errText }],
      };
    }
    parsedArgs = parseRes.data;
  }

  // 3. Defense in depth: Check scope
  if (requiredScope && (!actor || !actor.scopes.includes(requiredScope))) {
    const errText = `missing_scope: ${requiredScope}`;
    const durationMs = Date.now() - start;
    const summary = safeSummarise(toolName, (rawArgs as Record<string, unknown>) || {}, null, errText);

    await safeRecordAudit(ctx.db, {
      userId: ctx.userId,
      keyId,
      keyName,
      tool: toolName,
      result: "denied",
      summary,
      args: rawArgs,
      error: errText,
      durationMs,
    });

    return {
      isError: true,
      content: [{ type: "text", text: errText }],
    };
  }

  // 4. Call backend service function
  try {
    const output = await handler(parsedArgs, ctx);
    const durationMs = Date.now() - start;
    const summary = safeSummarise(
      toolName,
      (rawArgs as Record<string, unknown>) || {},
      (output as Record<string, unknown>) || {}
    );

    await safeRecordAudit(ctx.db, {
      userId: ctx.userId,
      keyId,
      keyName,
      tool: toolName,
      result: "ok",
      summary,
      args: rawArgs,
      durationMs,
    });

    const structuredContent =
      typeof output === "object" && output !== null && !Array.isArray(output)
        ? (output as Record<string, unknown>)
        : undefined;

    return {
      content: [{ type: "text", text: JSON.stringify(output) }],
      ...(structuredContent ? { structuredContent } : {}),
    };
  } catch (error: unknown) {
    const durationMs = Date.now() - start;
    const { text: errText, auditResult } = toolErrorText(toolName, error);

    const summary = safeSummarise(toolName, (rawArgs as Record<string, unknown>) || {}, null, errText);

    await safeRecordAudit(ctx.db, {
      userId: ctx.userId,
      keyId,
      keyName,
      tool: toolName,
      result: auditResult,
      summary,
      args: rawArgs,
      error: errText,
      durationMs,
    });

    return {
      isError: true,
      content: [{ type: "text", text: errText }],
    };
  }
}
