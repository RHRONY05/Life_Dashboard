/**
 * Recognises two database failures that are not bugs in the caller's input handling (V16d):
 * - a unique-index violation (Postgres 23505), which a race between two callers can cause;
 * - a non-JSON answer from the gateway in front of Supabase (its Cloudflare WAF answers some
 *   SQL-looking filter values with an HTML "Attention Required" page instead of PostgREST JSON).
 * supabase-js errors are plain `{ code, message, details }` objects (or PostgrestError); some
 * services wrap them in `new Error("Failed to ...: <message>")`, so the message is checked too.
 */

function field(err: unknown, key: "code" | "message" | "details"): string {
  if (err === null || typeof err !== "object") return "";
  const v = (err as Record<string, unknown>)[key];
  return typeof v === "string" ? v : "";
}

/**
 * True for a Postgres unique violation (23505). With `constraint`, only when that index or
 * constraint is the one named in the error.
 */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const message = field(err, "message");
  const isUnique =
    field(err, "code") === "23505" || /duplicate key value violates unique constraint/i.test(message);
  if (!isUnique) return false;
  if (!constraint) return true;
  return message.includes(constraint) || field(err, "details").includes(constraint);
}

/** True when the "error" is an HTML page from the gateway, not a database answer. */
export function isGatewayHtmlError(err: unknown): boolean {
  if (field(err, "code")) return false; // a real PostgREST / Postgres error always has a code
  const message = field(err, "message");
  return /<!doctype html|<html[\s>]/i.test(message);
}

/** The tool text for a gateway-blocked look-up (05 §5). */
export const BLOCKED_LOOKUP_MESSAGE = "that name can't be looked up; use the id instead";
