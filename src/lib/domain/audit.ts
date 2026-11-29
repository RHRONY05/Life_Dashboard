/**
 * Domain logic for agent audit logging (07 §6).
 */

import { stripInvalidText } from "./text";

const SENSITIVE_KEY_REGEX = /key|secret|token|password|authorization/i;

/**
 * The agent tools that permanently delete something (V14; each needs an `X:delete` scope).
 * The Activity table shows their rows in red: `isDeleteTool(row.tool)`. Pure (no imports), so
 * client components can use it; a unit test keeps it equal to the `:delete` tools in TOOL_SCOPE.
 */
export const DELETE_TOOLS = [
  "delete_task",
  "delete_list",
  "clear_done_in_list",
  "delete_tracker",
  "delete_tracker_item",
  "delete_money_entry",
  "delete_person",
  "delete_expense",
  "delete_payment_todo",
  "delete_renewal",
  "delete_link",
  "delete_note",
] as const;

export function isDeleteTool(tool: string): boolean {
  return (DELETE_TOOLS as readonly string[]).includes(tool);
}

const KIND_LABEL: Record<string, string> = {
  lent: "lent",
  borrowed: "borrowed",
  received: "paid back",
  paid: "paid",
};

/** "1 item", "3 items", "1 entry", "2 entries". */
function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The first 8 characters of an id argument, for summaries of calls that failed. */
function shortId(v: unknown): string {
  return typeof v === "string" ? v.slice(0, 8) : "";
}

/**
 * Summary of a delete tool call: WHAT was deleted (title / amount / person / path), read from the
 * tool's `{ deleted }` result (07 §6). A failed call has no result, so it falls back to the argument.
 */
function summariseDelete(
  tool: string,
  args: Record<string, unknown>,
  result?: Record<string, unknown> | null
): string {
  const d = (result?.deleted ?? null) as Record<string, unknown> | null;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const note = (v: unknown) => (typeof v === "string" && v ? ` "${v}"` : "");

  switch (tool) {
    case "delete_task":
      return d ? `delete_task "${str(d.title)}"` : `delete_task ${shortId(args.taskId)}`;
    case "delete_list":
      return d
        ? `delete_list "${str(d.name)}" (${count(num(d.items), "item", "items")})`
        : `delete_list "${str(args.list)}"`;
    case "clear_done_in_list": {
      const list = result?.list as { name?: string } | undefined;
      const name = list?.name || str(args.list);
      return typeof result?.deleted === "number"
        ? `clear_done_in_list "${name}" (${result.deleted} done)`
        : `clear_done_in_list "${name}"`;
    }
    case "delete_tracker":
      return d
        ? `delete_tracker "${str(d.name)}" (${count(num(d.items), "item", "items")})`
        : `delete_tracker ${shortId(args.trackerId)}`;
    case "delete_tracker_item":
      return d ? `delete_tracker_item "${str(d.title)}"` : `delete_tracker_item ${shortId(args.itemId)}`;
    case "delete_money_entry": {
      if (!d) return `delete_money_entry ${shortId(args.entryId)}`;
      const kind = KIND_LABEL[str(d.kind)] ?? str(d.kind);
      return `delete_money_entry ${str(d.personName)} ${kind} ৳${num(d.amount)}${note(d.note)}`;
    }
    case "delete_person":
      return d
        ? `delete_person "${str(d.name)}" (${count(num(d.entries), "entry", "entries")})`
        : `delete_person "${str(args.personName)}"`;
    case "delete_expense":
      return d
        ? `delete_expense ৳${num(d.amount)} ${str(d.category)}${note(d.note)}`
        : `delete_expense ${shortId(args.expenseId)}`;
    case "delete_payment_todo":
      return d
        ? `delete_payment_todo "${str(d.title)}" ৳${num(d.amount)}`
        : `delete_payment_todo ${shortId(args.todoId)}`;
    case "delete_renewal":
      return d ? `delete_renewal "${str(d.name)}"` : `delete_renewal ${shortId(args.renewalId)}`;
    case "delete_link":
      return d ? `delete_link "${str(d.title)}"` : `delete_link ${shortId(args.linkId)}`;
    case "delete_note": {
      if (!d) return `delete_note "${str(args.note)}"`;
      const sub = num(d.subPages);
      return `delete_note "${str(d.path) || str(d.title)}"${sub > 0 ? ` (+${count(sub, "sub-page", "sub-pages")})` : ""}`;
    }
    default:
      return tool;
  }
}

/**
 * Sanitises tool arguments:
 * - Drops keys matching /key|secret|token|password|authorization/i
 * - Strings > 200 chars are cut to 200 chars and end with …
 * - Arrays > 20 items keep the first 20 plus {"_truncated": <rest>}
 * - If the JSON is still > 2048 bytes → { "_truncated": true, "keys": [top-level keys] }
 */
export function sanitiseArgs(args: unknown): unknown {
  if (args === null || args === undefined) {
    return {};
  }

  function clean(val: unknown): unknown {
    if (typeof val === "string") {
      // NUL and lone surrogates are stripped (after the cut, which can split an emoji) so the
      // audit row can always be stored (V16d, F1).
      if (val.length > 200) {
        return stripInvalidText(val.slice(0, 199)) + "…";
      }
      return stripInvalidText(val);
    }

    if (Array.isArray(val)) {
      if (val.length > 20) {
        const sliced = val.slice(0, 20).map(clean);
        sliced.push({ _truncated: val.length - 20 });
        return sliced;
      }
      return val.map(clean);
    }

    // typeof null is "object": a null argument (e.g. { amount: null }, { note: null }) stays null
    if (typeof val === "object" && val !== null) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (SENSITIVE_KEY_REGEX.test(k)) {
          continue;
        }
        out[stripInvalidText(k)] = clean(v);
      }
      return out;
    }

    return val;
  }

  const sanitised = clean(args);
  const json = JSON.stringify(sanitised);

  if (Buffer.byteLength(json, "utf8") > 2048) {
    const topKeys =
      typeof args === "object" && args !== null
        ? Object.keys(args)
            .filter((k) => !SENSITIVE_KEY_REGEX.test(k))
            .map(stripInvalidText)
        : [];
    return {
      _truncated: true,
      keys: topKeys,
    };
  }

  return sanitised;
}

/**
 * Builds a human-readable summary (≤ 200 chars) for an agent tool call.
 */
export function summarise(
  tool: string,
  args: Record<string, unknown> = {},
  result?: Record<string, unknown> | null,
  error?: string | null
): string {
  if (tool === "auth" || error === "revoked_key") {
    return "revoked key used";
  }

  let text = "";

  if (isDeleteTool(tool)) {
    text = summariseDelete(tool, args, result);
    return text.length > 200 ? text.slice(0, 199) + "…" : text;
  }

  switch (tool) {
    case "add_task":
      text = `add_task "${args.title || ""}" → ${args.day || "today"}`;
      break;

    case "complete_task":
    case "reopen_task":
    case "update_task": {
      const title =
        (result?.title as string) ||
        (typeof args.taskId === "string" ? args.taskId.slice(0, 8) : "");
      text = `${tool} "${title}"`;
      break;
    }

    case "move_task": {
      const title =
        (result?.title as string) ||
        (typeof args.taskId === "string" ? args.taskId.slice(0, 8) : "");
      text = `move_task "${title}" → ${args.day || ""}`;
      break;
    }

    case "create_list":
      text = `create_list "${args.name || ""}"`;
      break;

    case "add_list_item":
      text = `add_list_item "${args.title || ""}" → ${args.list || ""}`;
      break;

    case "move_to_list": {
      const title =
        (result?.title as string) ||
        (typeof args.taskId === "string" ? args.taskId.slice(0, 8) : "");
      text = `move_to_list "${title}" → ${args.list || ""}`;
      break;
    }

    case "create_tracker": {
      const count = Array.isArray(args.items)
        ? args.items.length
        : (result?.itemCount as number) || 0;
      text = `create_tracker "${args.name || ""}" (${count} items)`;
      break;
    }

    case "add_tracker_items": {
      const count = Array.isArray(args.items)
        ? args.items.length
        : (result?.added as number) || 0;
      text = `add_tracker_items ${count} items`;
      break;
    }

    case "set_item_status": {
      const title =
        (result?.title as string) ||
        (typeof args.itemId === "string" ? args.itemId.slice(0, 8) : "");
      text = `set_item_status "${title}" → ${args.status || ""}`;
      break;
    }

    case "schedule_item": {
      const title =
        ((result?.task as { title?: string })?.title ||
          (result?.title as string)) ||
        (typeof args.itemId === "string" ? args.itemId.slice(0, 8) : "");
      text = `schedule_item "${title}" → ${args.day || ""}`;
      break;
    }

    case "add_money_entry": {
      const kindStr =
        args.kind === "lent"
          ? "lent"
          : args.kind === "borrowed"
          ? "borrowed"
          : args.kind === "received"
          ? "paid back"
          : "paid";
      text = `add_money_entry ${args.personName || ""} ${kindStr} ৳${args.amount || 0}`;
      break;
    }

    case "add_expense": {
      const notePart = args.note ? ` "${args.note}"` : "";
      text = `add_expense ৳${args.amount || 0} ${args.category || ""}${notePart}`;
      break;
    }

    case "add_payment_todo":
      text = `add_payment_todo "${args.title || ""}" ৳${args.amount || 0}`;
      break;

    case "mark_payment_paid": {
      const title =
        ((result?.todo as { title?: string })?.title ||
          (result?.title as string)) ||
        (args.todo as string) ||
        "";
      text = `mark_payment_paid "${title}"`;
      break;
    }

    case "add_renewal":
      text = `add_renewal "${args.name || ""}"`;
      break;

    case "update_renewal": {
      const name =
        (result?.name as string) ||
        (args.name as string) ||
        (typeof args.renewalId === "string" ? args.renewalId.slice(0, 8) : "");
      text = `update_renewal "${name}"`;
      break;
    }

    case "mark_renewed": {
      const name =
        (result?.name as string) ||
        (typeof args.renewalId === "string" ? args.renewalId.slice(0, 8) : "");
      const date = (result?.renewsOn as string) || "";
      text = `mark_renewed "${name}" → ${date}`;
      break;
    }

    case "mark_ended": {
      const name =
        (result?.name as string) ||
        (typeof args.renewalId === "string" ? args.renewalId.slice(0, 8) : "");
      text = `mark_ended "${name}"`;
      break;
    }

    case "create_note":
      text = `create_note "${args.title || ""}"${args.parent ? ` in ${args.parent}` : ""}`;
      break;

    case "append_to_note": {
      const lines =
        typeof args.markdown === "string" ? args.markdown.split("\n").length : 0;
      text = `append_to_note "${args.note || ""}"${args.underHeading ? ` under ${args.underHeading}` : ""} (+${lines} lines)`;
      break;
    }

    case "replace_note_section":
      text = `replace_note_section "${args.note || ""}" ${args.heading || ""}`;
      break;

    case "update_note":
      text = `update_note "${args.note || ""}"${args.title ? " (renamed)" : ""}`;
      break;

    // ── V13 write tools ──
    case "move_unfinished":
      text = `move_unfinished ${typeof result?.moved === "number" ? result.moved : 0} tasks → today`;
      break;

    case "reorder_task": {
      const title =
        (result?.title as string) ||
        (typeof args.taskId === "string" ? args.taskId.slice(0, 8) : "");
      text = `reorder_task "${title}" ${args.direction || ""}`;
      break;
    }

    case "rename_list":
      text = `rename_list "${args.list || ""}" → ${args.name || ""}`;
      break;

    case "reorder_list":
      text = `reorder_list "${(result?.name as string) || args.list || ""}" ${args.direction || ""}`;
      break;

    case "add_tasks":
    case "add_expenses": {
      const noun = tool === "add_tasks" ? "tasks" : "expenses";
      const input = tool === "add_tasks" ? args.tasks : args.expenses;
      const created = Array.isArray(result?.created)
        ? result.created.length
        : Array.isArray(input)
        ? input.length
        : 0;
      const failed = Array.isArray(result?.failed) ? result.failed.length : 0;
      text = `${tool} ${created} ${noun}${failed > 0 ? ` (${failed} failed)` : ""}`;
      break;
    }

    case "update_tracker": {
      const name =
        (result?.name as string) ||
        (args.name as string) ||
        (typeof args.trackerId === "string" ? args.trackerId.slice(0, 8) : "");
      const archived =
        args.archived === true ? " (archived)" : args.archived === false ? " (unarchived)" : "";
      text = `update_tracker "${name}"${archived}`;
      break;
    }

    case "update_tracker_item": {
      const title =
        (result?.title as string) ||
        (args.title as string) ||
        (typeof args.itemId === "string" ? args.itemId.slice(0, 8) : "");
      text = `update_tracker_item "${title}"`;
      break;
    }

    case "update_money_entry":
    case "settle_person": {
      const person = result?.person as { name?: string } | undefined;
      const entry = result?.entry as { amount?: number } | undefined;
      const who =
        person?.name ||
        (args.personName as string) ||
        (typeof args.entryId === "string" ? args.entryId.slice(0, 8) : "");
      const amount = entry?.amount ?? args.amount;
      text = `${tool} ${who}${amount !== undefined ? ` ৳${amount}` : ""}`;
      break;
    }

    case "rename_person":
      text = `rename_person ${args.personName || ""} → ${args.newName || ""}`;
      break;

    case "import_ious":
      if (result && Array.isArray(result.lines)) {
        text = `import_ious preview (${result.lines.length} lines)`;
      } else if (result && typeof result.entries === "number") {
        text = `import_ious ${result.people ?? 0} people, ${result.entries} entries`;
      } else {
        text = args.dryRun ? "import_ious preview" : "import_ious";
      }
      break;

    case "update_expense": {
      const expense = result?.expense as { amount?: number; category?: string } | undefined;
      const amount = expense?.amount ?? args.amount;
      const category = expense?.category ?? args.category;
      const what =
        amount !== undefined || category
          ? `${amount !== undefined ? ` ৳${amount}` : ""}${category ? ` ${category}` : ""}`
          : typeof args.expenseId === "string"
          ? ` ${args.expenseId.slice(0, 8)}`
          : "";
      text = `update_expense${what}`;
      break;
    }

    case "set_budget":
      text = typeof args.amount === "number" ? `set_budget ৳${args.amount}` : "set_budget cleared";
      break;

    case "update_payment_todo":
    case "undo_payment_paid": {
      const title =
        ((result?.todo as { title?: string })?.title ||
          (result?.title as string)) ||
        (args.title as string) ||
        (typeof args.todoId === "string" ? args.todoId.slice(0, 8) : "");
      text = `${tool} "${title}"`;
      break;
    }

    case "add_link":
      text = `add_link "${args.title || ""}"`;
      break;

    case "update_link": {
      const title =
        (result?.title as string) ||
        (args.title as string) ||
        (typeof args.linkId === "string" ? args.linkId.slice(0, 8) : "");
      text = `update_link "${title}"`;
      break;
    }

    default: {
      // Read tools and generic tools
      const mainArg =
        (result?.name as string) ||
        (args.trackerId as string) ||
        (args.note as string) ||
        (args.personName as string) ||
        (args.day as string) ||
        (args.query as string);

      if (mainArg) {
        text = `${tool} "${mainArg}"`;
      } else {
        text = tool;
      }
      break;
    }
  }

  if (text.length > 200) {
    return text.slice(0, 199) + "…";
  }

  return text;
}
