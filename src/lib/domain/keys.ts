import { createHash, randomBytes } from "node:crypto";
import { SCOPES, Scope } from "@/lib/schemas";

export { SCOPES };
export type { Scope };

export type ToolName =
  | "whoami"
  | "get_board"
  | "list_tasks"
  | "add_task"
  | "update_task"
  | "complete_task"
  | "reopen_task"
  | "move_task"
  | "get_lists"
  | "create_list"
  | "add_list_item"
  | "move_to_list"
  | "list_trackers"
  | "get_tracker"
  | "create_tracker"
  | "add_tracker_items"
  | "set_item_status"
  | "schedule_item"
  | "get_balances"
  | "get_person_history"
  | "add_money_entry"
  | "get_spending"
  | "add_expense"
  | "list_payment_todos"
  | "add_payment_todo"
  | "mark_payment_paid"
  | "list_renewals"
  | "add_renewal"
  | "update_renewal"
  | "mark_renewed"
  | "mark_ended"
  | "list_links"
  | "list_expenses"
  | "get_iou_reminder"
  | "get_activity"
  | "list_notes"
  | "get_note"
  | "create_note"
  | "append_to_note"
  | "replace_note_section"
  | "update_note"
  // V13 write tools
  | "move_unfinished"
  | "reorder_task"
  | "rename_list"
  | "reorder_list"
  | "add_tasks"
  | "update_tracker"
  | "update_tracker_item"
  | "update_money_entry"
  | "settle_person"
  | "rename_person"
  | "import_ious"
  | "update_expense"
  | "set_budget"
  | "update_payment_todo"
  | "undo_payment_paid"
  | "add_expenses"
  | "add_link"
  | "update_link"
  // V14 delete tools (each needs its family's :delete scope; never in a default or preset)
  | "delete_task"
  | "delete_list"
  | "clear_done_in_list"
  | "delete_tracker"
  | "delete_tracker_item"
  | "delete_money_entry"
  | "delete_person"
  | "delete_expense"
  | "delete_payment_todo"
  | "delete_renewal"
  | "delete_link"
  | "delete_note";

export const TOOL_SCOPE: Record<ToolName, Scope | null> = {
  whoami: null,
  get_board: "tasks:read",
  list_tasks: "tasks:read",
  add_task: "tasks:write",
  update_task: "tasks:write",
  complete_task: "tasks:write",
  reopen_task: "tasks:write",
  move_task: "tasks:write",
  get_lists: "tasks:read",
  create_list: "tasks:write",
  add_list_item: "tasks:write",
  move_to_list: "tasks:write",
  list_trackers: "trackers:read",
  get_tracker: "trackers:read",
  create_tracker: "trackers:write",
  add_tracker_items: "trackers:write",
  set_item_status: "trackers:write",
  schedule_item: "trackers:write",
  get_balances: "money:read",
  get_person_history: "money:read",
  add_money_entry: "money:write",
  get_spending: "money:read",
  add_expense: "money:write",
  list_payment_todos: "money:read",
  add_payment_todo: "money:write",
  mark_payment_paid: "money:write",
  list_renewals: "renewals:read",
  add_renewal: "renewals:write",
  update_renewal: "renewals:write",
  mark_renewed: "renewals:write",
  mark_ended: "renewals:write",
  list_links: "links:read",
  list_expenses: "money:read",
  get_iou_reminder: "money:read",
  get_activity: "activity:read",
  list_notes: "notes:read",
  get_note: "notes:read",
  create_note: "notes:write",
  append_to_note: "notes:write",
  replace_note_section: "notes:write",
  update_note: "notes:write",
  move_unfinished: "tasks:write",
  reorder_task: "tasks:write",
  rename_list: "tasks:write",
  reorder_list: "tasks:write",
  add_tasks: "tasks:write",
  update_tracker: "trackers:write",
  update_tracker_item: "trackers:write",
  update_money_entry: "money:write",
  settle_person: "money:write",
  rename_person: "money:write",
  import_ious: "money:write",
  update_expense: "money:write",
  set_budget: "money:write",
  update_payment_todo: "money:write",
  undo_payment_paid: "money:write",
  add_expenses: "money:write",
  add_link: "links:write",
  update_link: "links:write",
  delete_task: "tasks:delete",
  delete_list: "tasks:delete",
  clear_done_in_list: "tasks:delete",
  delete_tracker: "trackers:delete",
  delete_tracker_item: "trackers:delete",
  delete_money_entry: "money:delete",
  delete_person: "money:delete",
  delete_expense: "money:delete",
  delete_payment_todo: "money:delete",
  delete_renewal: "renewals:delete",
  delete_link: "links:delete",
  delete_note: "notes:delete",
};

/**
 * Tool names whose Activity rows a key may read via get_activity: "auth" and scope-less tools,
 * plus every tool in a scope family (tasks:, money:, ...) the key holds at least one scope of.
 * The owner (Settings UI) is not filtered.
 */
export function visibleAuditTools(scopes: readonly Scope[]): string[] {
  const families = new Set(scopes.map((s) => s.split(":")[0]));
  const tools = (Object.keys(TOOL_SCOPE) as ToolName[]).filter((t) => {
    const scope = TOOL_SCOPE[t];
    return scope === null || families.has(scope.split(":")[0]);
  });
  return ["auth", ...tools];
}

/**
 * Generates an API key: "ld_" + 32 bytes base64url (43 chars) = 46 chars total.
 */
export function generateKey(bytes?: Uint8Array): string {
  const b = bytes ?? randomBytes(32);
  const b64 = Buffer.from(b).toString("base64url");
  return `ld_${b64}`;
}

/**
 * First 11 characters ("ld_" + 8 chars) for display.
 */
export function keyPrefix(key: string): string {
  return key.slice(0, 11);
}

/**
 * SHA-256 hex of the full key.
 */
export function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/**
 * Checks whether string matches the API key format: "ld_" followed by 43 base64url characters.
 */
export function looksLikeKey(s: string): boolean {
  return /^ld_[A-Za-z0-9_-]{43}$/.test(s);
}

export type RateLimitResult =
  | { ok: true }
  | { ok: false; retryAfterS: number };

/** Per-key limits (05 §6): tool calls per rolling 60 s and per rolling 24 h. */
export const RATE_LIMIT_PER_MINUTE = 120;
export const RATE_LIMIT_PER_DAY = 3000;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/**
 * What runTool reads from agent_audit for one key (rows with result = 'rate_limited' excluded):
 * - recent: the newest counted rows of the last 60 s (at most RATE_LIMIT_PER_MINUTE are needed)
 * - dayCount: how many counted rows the last 24 h hold (a count query, not a row fetch, so it is
 *   never capped by PostgREST's 1000-row default)
 * - dayEdge: the RATE_LIMIT_PER_DAY-th newest counted row of the last 24 h (only needed, and only
 *   fetched, when dayCount >= RATE_LIMIT_PER_DAY); when it leaves the window a call is free again
 */
export interface RateWindow {
  recent: Date[];
  dayCount: number;
  dayEdge: Date | null;
}

/**
 * Checks rate limits per key:
 * - RATE_LIMIT_PER_MINUTE (120) tool calls per rolling 60 s
 * - RATE_LIMIT_PER_DAY (3000) tool calls per rolling 24 h
 * retryAfterS = seconds until enough counted rows leave the window for one more call, rounded up (min 1).
 */
export function rateLimit(window: RateWindow, now: Date): RateLimitResult {
  const nowMs = now.getTime();

  // Rolling 60 s: newest first; the 120th newest is the one that must leave the window.
  const last60s = window.recent
    .map((t) => t.getTime())
    .filter((ms) => ms <= nowMs + 15000 && nowMs - ms < MINUTE_MS)
    .sort((a, b) => b - a);
  if (last60s.length >= RATE_LIMIT_PER_MINUTE) {
    const edge = last60s[RATE_LIMIT_PER_MINUTE - 1];
    const retryAfterS = Math.max(1, Math.ceil((MINUTE_MS - (nowMs - edge)) / 1000));
    return { ok: false, retryAfterS };
  }

  // Rolling 24 h
  if (window.dayCount >= RATE_LIMIT_PER_DAY) {
    const edgeMs = window.dayEdge ? window.dayEdge.getTime() : nowMs;
    const retryAfterS = Math.max(1, Math.ceil((DAY_MS - (nowMs - edgeMs)) / 1000));
    return { ok: false, retryAfterS };
  }

  return { ok: true };
}
