// Step 2 in the MCP Request Flow: Register the tools available to this agent based on granted scopes.
// Each tool is bound to a scope (or null for whoami). Tools outside the agent's scopes are
// never registered, so the agent cannot even discover them. Handlers route through runTool().

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Ctx } from "@/lib/ctx";
import { runTool, toolErrorText, invalidInputText } from "@/lib/agent/run-tool";
import { permissiveInput } from "@/lib/agent/permissive-shape";
import {
  DayRefSchema,
  IouKinds,
  SpendingCategories,
  RenewalCategories,
  RenewalCurrencies,
  RenewalCycles,
  RenewalStatuses,
  PaymentTodoRepeat,
  AgentListNotesSchema,
  AgentGetNoteSchema,
  AgentCreateNoteSchema,
  AgentAppendToNoteSchema,
  AgentReplaceNoteSectionSchema,
  AgentUpdateNoteSchema,
  CreateListSchema,
  UpdateTrackerSchema,
  UpdateTrackerItemSchema,
  UpdateEntrySchema,
  UpdatePersonSchema,
  ImportIousSchema,
  CreateExpenseSchema,
  UpdateExpenseSchema,
  SetBudgetSchema,
  UpdatePaymentTodoSchema,
  CreateLinkSchema,
  UpdateLinkSchema,
  Scope,
} from "@/lib/schemas";
import { todayIn, isValidCalendarDate } from "@/lib/domain/dates";
import { escapeLike, exactNameMatches } from "@/lib/domain/like";
import { ConflictError, NotFoundError } from "@/lib/errors";

// Service imports
import {
  getBoard,
  listTasks,
  createTask,
  updateTask,
  moveUnfinished,
  deleteTask,
} from "@/lib/services/tasks";
import { getLists, createList, updateList, deleteList, clearDone } from "@/lib/services/lists";
import {
  listTrackers,
  getTracker,
  createTracker,
  updateTracker,
  addTrackerItems,
  updateTrackerItem,
  scheduleTrackerItem,
  deleteTracker,
  deleteTrackerItem,
} from "@/lib/services/trackers";
import {
  getMoneyOverview,
  getPersonEntries,
  getPersonReminderWithPerson,
  createEntry as createMoneyEntry,
  updateEntry,
  settlePerson,
  renamePerson,
  importIous,
  deleteEntry,
  deletePerson,
} from "@/lib/services/money";
import {
  getSpendingSummary,
  createExpense,
  listMonthExpenses,
  updateExpense,
  setBudget,
  deleteExpenseRow,
} from "@/lib/services/spending";
import { listActivity } from "@/lib/services/audit";
import {
  listPaymentTodos,
  createPaymentTodo,
  markPaymentPaid,
  updatePaymentTodo,
  undoPaymentPaid,
  deletePaymentTodo,
} from "@/lib/services/payment-todos";
import {
  listRenewals,
  createRenewal,
  updateRenewal,
  markRenewed,
  markEnded,
  deleteRenewal,
} from "@/lib/services/renewals";
import { listLinks, createLink, updateLink, deleteLink } from "@/lib/services/links";
import {
  listNotesTree,
  getNoteForAgent,
  createNoteForAgent,
  appendToNote,
  replaceNoteSection,
  updateNoteForAgent,
  deleteNoteForAgent,
} from "@/lib/services/notes";

// Finds a person by id or by exact (case-insensitive) name; the name lookup never uses wildcards.
async function resolvePersonId(ctx: Ctx, nameOrId: string): Promise<string> {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(nameOrId);
  let query = ctx.db.from("people").select("id, name").eq("user_id", ctx.userId);
  if (isUuid) {
    query = query.eq("id", nameOrId);
  } else {
    query = query.ilike("name", escapeLike(nameOrId.trim()));
  }
  const { data: people, error } = await query.limit(20);
  if (error) throw error;
  const person = (isUuid ? people : exactNameMatches(people, "name", nameOrId))?.[0];
  if (!person) {
    throw new NotFoundError(`No person found named '${nameOrId}'`);
  }
  return person.id;
}

// Finds one of Rony's lists by id or by exact (case-insensitive) name; the name lookup never uses wildcards.
async function resolveListId(ctx: Ctx, list: string): Promise<string> {
  return (await resolveList(ctx, list)).id;
}

// The same lookup, returning the list's id and name (the delete tools report the name).
async function resolveList(ctx: Ctx, list: string): Promise<{ id: string; name: string }> {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(list);
  let query = ctx.db.from("task_lists").select("id, name").eq("user_id", ctx.userId);
  if (isUuid) {
    query = query.eq("id", list);
  } else {
    query = query.ilike("name", escapeLike(list.trim()));
  }
  const { data: listRows, error } = await query.limit(20);
  if (error) throw error;
  const listRow = (isUuid ? listRows : exactNameMatches(listRows, "name", list))?.[0];
  if (!listRow) {
    throw new NotFoundError(`No list found matching '${list}'`);
  }
  return { id: listRow.id, name: listRow.name };
}

// The last sentence of every delete tool's description (05 §4).
const DELETE_WARNING =
  "This is permanent and cannot be undone: only do it when Rony has clearly asked you to delete this.";

// The input of add_task, and one item of add_tasks.
const AddTaskInput = z.object({
  title: z.string().trim().min(1).max(200),
  note: z.string().max(1000).nullable().optional(),
  day: DayRefSchema.optional(),
});

// Update tools must change something: at least one field besides the id.
const NO_CHANGE = "Give at least one field to change";
function hasChange(idKey: string) {
  return (data: Record<string, unknown>) =>
    Object.entries(data).some(([k, v]) => k !== idKey && v !== undefined);
}

const MAX_BATCH = 20;

type BatchFailure = { index: number; error: string };

/**
 * Batch tools (add_tasks, add_expenses): every item is validated first with the strict item
 * schema, then the valid ones are created in order through the same service as the single tool.
 * A bad item never hides the others: it goes to `failed` with its index and the tool error text.
 * The whole call is one tools/call, so it counts once for the rate limit and writes one audit row.
 */
async function runBatch<TItem, TCreated>(
  toolName: string,
  items: unknown[],
  itemSchema: z.ZodType<TItem>,
  create: (item: TItem) => Promise<TCreated>
): Promise<{ created: { index: number; value: TCreated }[]; failed: BatchFailure[] }> {
  const failed: BatchFailure[] = [];
  const valid: { index: number; item: TItem }[] = [];
  items.forEach((raw, index) => {
    const parsed = itemSchema.safeParse(raw ?? {});
    if (parsed.success) valid.push({ index, item: parsed.data });
    else failed.push({ index, error: invalidInputText(parsed.error) });
  });

  const created: { index: number; value: TCreated }[] = [];
  for (const { index, item } of valid) {
    try {
      created.push({ index, value: await create(item) });
    } catch (err) {
      failed.push({ index, error: toolErrorText(toolName, err).text });
    }
  }
  failed.sort((a, b) => a.index - b.index);
  return { created, failed };
}

export function registerToolsForAgent(server: McpServer, ctx: Ctx): void {
  const actor = ctx.actor.type === "agent" ? ctx.actor : null;
  const scopes = actor ? actor.scopes : [];

  function hasScope(scope: Scope | null): boolean {
    if (!scope) return true;
    return scopes.includes(scope);
  }

  // 1. whoami (always available)
  server.tool(
    "whoami",
    "Shows which key you are using, its scopes, and today's date in Asia/Dhaka.",
    {},
    async (args) => {
      return runTool(ctx, "whoami", null, null, args, async () => {
        const today = todayIn(
          new Date(),
          process.env.APP_TIMEZONE || "Asia/Dhaka"
        );
        return {
          keyName: actor?.name ?? "owner",
          scopes: actor?.scopes ?? [],
          today,
        };
      });
    }
  );

  // 2. get_board (tasks:read)
  if (hasScope("tasks:read")) {
    server.tool(
      "get_board",
      "Gets Rony's board: yesterday, today and tomorrow, plus older unfinished tasks. Done tasks are included with done=true.",
      {},
      async (args) => {
        return runTool(ctx, "get_board", "tasks:read", null, args, async () => {
          return getBoard(ctx);
        });
      }
    );
  }

  // 3. list_tasks (tasks:read)
  if (hasScope("tasks:read")) {
    const schema = z.object({
      day: DayRefSchema,
    });
    server.registerTool(
      "list_tasks",
      {
        description:
          "Lists the tasks on one day.",
        inputSchema: permissiveInput("list_tasks", schema),
      },
      async (args) => {
        return runTool(ctx, "list_tasks", "tasks:read", schema, args, async (a) => {
          return listTasks(ctx, a.day);
        });
      }
    );
  }

  // 4. add_task (tasks:write)
  if (hasScope("tasks:write")) {
    const schema = AddTaskInput;
    server.registerTool(
      "add_task",
      {
        description:
          "Adds a task to a day (default today). Keep titles short and concrete.",
        inputSchema: permissiveInput("add_task", schema),
      },
      async (args) => {
        return runTool(ctx, "add_task", "tasks:write", schema, args, async (a) => {
          return createTask(ctx, {
            title: a.title,
            note: a.note ?? null,
            dueOn: a.day ?? "today",
          });
        });
      }
    );
  }

  // 5. update_task (tasks:write)
  if (hasScope("tasks:write")) {
    const schema = z.object({
      taskId: z.string().uuid(),
      title: z.string().trim().min(1).max(200).optional(),
      note: z.string().max(1000).nullable().optional(),
    }).refine(hasChange("taskId"), { message: NO_CHANGE });
    server.registerTool(
      "update_task",
      {
        description:
          "Changes a task's title or note.",
        inputSchema: permissiveInput("update_task", schema),
      },
      async (args) => {
        return runTool(ctx, "update_task", "tasks:write", schema, args, async (a) => {
          return updateTask(ctx, a.taskId, {
            title: a.title,
            note: a.note,
          });
        });
      }
    );
  }

  // 6. complete_task (tasks:write)
  if (hasScope("tasks:write")) {
    const schema = z.object({
      taskId: z.string().uuid(),
    });
    server.registerTool(
      "complete_task",
      {
        description:
          "Marks a task done. If it is linked to a tracker item, that item is marked done too.",
        inputSchema: permissiveInput("complete_task", schema),
      },
      async (args) => {
        return runTool(ctx, "complete_task", "tasks:write", schema, args, async (a) => {
          return updateTask(ctx, a.taskId, { done: true });
        });
      }
    );
  }

  // 7. reopen_task (tasks:write)
  if (hasScope("tasks:write")) {
    const schema = z.object({
      taskId: z.string().uuid(),
    });
    server.registerTool(
      "reopen_task",
      {
        description:
          "Marks a done task as not done.",
        inputSchema: permissiveInput("reopen_task", schema),
      },
      async (args) => {
        return runTool(ctx, "reopen_task", "tasks:write", schema, args, async (a) => {
          return updateTask(ctx, a.taskId, { done: false });
        });
      }
    );
  }

  // 8. move_task (tasks:write)
  if (hasScope("tasks:write")) {
    const schema = z.object({
      taskId: z.string().uuid(),
      day: DayRefSchema,
    });
    server.registerTool(
      "move_task",
      {
        description:
          "Moves an unfinished task (from a day or a list) to a day: today or later. Done tasks cannot be moved.",
        inputSchema: permissiveInput("move_task", schema),
      },
      async (args) => {
        return runTool(ctx, "move_task", "tasks:write", schema, args, async (a) => {
          return updateTask(ctx, a.taskId, { moveTo: a.day });
        });
      }
    );
  }

  // 9. get_lists (tasks:read)
  if (hasScope("tasks:read")) {
    server.tool(
      "get_lists",
      "Gets Rony's own lists (undated sections like 'To do later' or 'This week's targets') with their open and done items.",
      {},
      async (args) => {
        return runTool(ctx, "get_lists", "tasks:read", null, args, async () => {
          return getLists(ctx);
        });
      }
    );
  }

  // 10. create_list (tasks:write)
  if (hasScope("tasks:write")) {
    const schema = z.object({
      name: z.string().trim().min(1).max(40),
    });
    server.registerTool(
      "create_list",
      {
        description:
          "Creates a new list (max 8). Only do this when Rony asks for a new list.",
        inputSchema: permissiveInput("create_list", schema),
      },
      async (args) => {
        return runTool(ctx, "create_list", "tasks:write", schema, args, async (a) => {
          return createList(ctx, { name: a.name });
        });
      }
    );
  }

  // 11. add_list_item (tasks:write)
  if (hasScope("tasks:write")) {
    const schema = z.object({
      list: z.string().min(1).max(200),
      title: z.string().trim().min(1).max(200),
      note: z.string().max(1000).nullable().optional(),
    });
    server.registerTool(
      "add_list_item",
      {
        description:
          "Adds an item to one of Rony's lists, found by name (case-insensitive) or id.",
        inputSchema: permissiveInput("add_list_item", schema),
      },
      async (args) => {
        return runTool(ctx, "add_list_item", "tasks:write", schema, args, async (a) => {
          return createTask(ctx, {
            title: a.title,
            note: a.note ?? null,
            listId: await resolveListId(ctx, a.list),
          });
        });
      }
    );
  }

  // 12. move_to_list (tasks:write)
  if (hasScope("tasks:write")) {
    const schema = z.object({
      taskId: z.string().uuid(),
      list: z.string().min(1).max(200),
    });
    server.registerTool(
      "move_to_list",
      {
        description:
          "Moves an unfinished task from a day (or another list) into a list. Use move_task to put a list item on a day.",
        inputSchema: permissiveInput("move_to_list", schema),
      },
      async (args) => {
        return runTool(ctx, "move_to_list", "tasks:write", schema, args, async (a) => {
          return updateTask(ctx, a.taskId, {
            moveTo: { listId: await resolveListId(ctx, a.list) },
          });
        });
      }
    );
  }

  // 13. list_trackers (trackers:read)
  if (hasScope("trackers:read")) {
    const schema = z.object({
      includeArchived: z.boolean().optional(),
    });
    server.registerTool(
      "list_trackers",
      {
        description:
          "Lists trackers (named checklists such as 'NeetCode 150') with progress.",
        inputSchema: permissiveInput("list_trackers", schema),
      },
      async (args) => {
        return runTool(ctx, "list_trackers", "trackers:read", schema, args, async (a) => {
          const trackers = await listTrackers(ctx, a.includeArchived ?? false);
          return { trackers };
        });
      }
    );
  }

  // 14. get_tracker (trackers:read)
  if (hasScope("trackers:read")) {
    const schema = z.object({
      trackerId: z.string().uuid(),
    });
    server.registerTool(
      "get_tracker",
      {
        description:
          "Gets one tracker with all its items, grouped.",
        inputSchema: permissiveInput("get_tracker", schema),
      },
      async (args) => {
        return runTool(ctx, "get_tracker", "trackers:read", schema, args, async (a) => {
          return getTracker(ctx, a.trackerId);
        });
      }
    );
  }

  // 15. create_tracker (trackers:write)
  if (hasScope("trackers:write")) {
    const trackerItemInput = z.object({
      title: z.string().trim().min(1).max(200),
      groupName: z.string().max(80).nullable().optional(),
      url: z.string().regex(/^https?:\/\//i).max(500).nullable().optional(),
      note: z.string().max(1000).nullable().optional(),
    });
    const schema = z.object({
      name: z.string().trim().min(1).max(80),
      description: z.string().max(300).nullable().optional(),
      items: z.array(trackerItemInput).max(300).optional(),
    });
    server.registerTool(
      "create_tracker",
      {
        description:
          "Creates a tracker, optionally with its items. Use groupName to group items (e.g. 'Arrays & Hashing').",
        inputSchema: permissiveInput("create_tracker", schema),
      },
      async (args) => {
        return runTool(ctx, "create_tracker", "trackers:write", schema, args, async (a) => {
          return createTracker(ctx, a);
        });
      }
    );
  }

  // 16. add_tracker_items (trackers:write)
  if (hasScope("trackers:write")) {
    const trackerItemInput = z.object({
      title: z.string().trim().min(1).max(200),
      groupName: z.string().max(80).nullable().optional(),
      url: z.string().regex(/^https?:\/\//i).max(500).nullable().optional(),
      note: z.string().max(1000).nullable().optional(),
    });
    const schema = z.object({
      trackerId: z.string().uuid(),
      items: z.array(trackerItemInput).min(1).max(300),
    });
    server.registerTool(
      "add_tracker_items",
      {
        description:
          "Appends items to a tracker.",
        inputSchema: permissiveInput("add_tracker_items", schema),
      },
      async (args) => {
        return runTool(ctx, "add_tracker_items", "trackers:write", schema, args, async (a) => {
          return addTrackerItems(ctx, a.trackerId, { items: a.items });
        });
      }
    );
  }

  // 17. set_item_status (trackers:write)
  if (hasScope("trackers:write")) {
    const schema = z.object({
      itemId: z.string().uuid(),
      status: z.enum(["todo", "done", "skipped"]),
    });
    server.registerTool(
      "set_item_status",
      {
        description:
          "Sets a tracker item to todo, done or skipped. A linked board task follows.",
        inputSchema: permissiveInput("set_item_status", schema),
      },
      async (args) => {
        return runTool(ctx, "set_item_status", "trackers:write", schema, args, async (a) => {
          return updateTrackerItem(ctx, a.itemId, { status: a.status });
        });
      }
    );
  }

  // 18. schedule_item (trackers:write)
  if (hasScope("trackers:write")) {
    const schema = z.object({
      itemId: z.string().uuid(),
      day: DayRefSchema,
    });
    server.registerTool(
      "schedule_item",
      {
        description:
          "Puts a tracker item on the board for a day (creates or moves its linked task).",
        inputSchema: permissiveInput("schedule_item", schema),
      },
      async (args) => {
        return runTool(ctx, "schedule_item", "trackers:write", schema, args, async (a) => {
          // the service already returns { task }
          return scheduleTrackerItem(ctx, a.itemId, { dueOn: a.day });
        });
      }
    );
  }

  // 19. get_balances (money:read)
  if (hasScope("money:read")) {
    server.tool(
      "get_balances",
      "Gets who owes whom. Positive balance = the person owes Rony; negative = Rony owes them. Amounts in taka.",
      {},
      async (args) => {
        return runTool(ctx, "get_balances", "money:read", null, args, async () => {
          return getMoneyOverview(ctx);
        });
      }
    );
  }

  // 20. get_person_history (money:read)
  if (hasScope("money:read")) {
    const schema = z.object({
      personName: z.string().trim().min(1).max(60),
    });
    server.registerTool(
      "get_person_history",
      {
        description:
          "Gets every money entry with one person, newest first, with the balance after each entry.",
        inputSchema: permissiveInput("get_person_history", schema),
      },
      async (args) => {
        return runTool(ctx, "get_person_history", "money:read", schema, args, async (a) => {
          return getPersonEntries(ctx, await resolvePersonId(ctx, a.personName));
        });
      }
    );
  }

  // 21. add_money_entry (money:write)
  if (hasScope("money:write")) {
    const schema = z.object({
      personName: z.string().trim().min(1).max(60),
      kind: z.enum(IouKinds),
      amount: z.number().int().min(1).max(10_000_000),
      note: z.string().max(200).trim().nullable().optional(),
      occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidCalendarDate, "Not a real calendar date").optional(),
    });
    server.registerTool(
      "add_money_entry",
      {
        description:
          "Records money between Rony and a person. kind: lent (Rony gave money), borrowed (Rony received money), received (person paid Rony back), paid (Rony paid the person back). Amount in whole taka. Creates the person if new.",
        inputSchema: permissiveInput("add_money_entry", schema),
      },
      async (args) => {
        return runTool(ctx, "add_money_entry", "money:write", schema, args, async (a) => {
          return createMoneyEntry(ctx, a);
        });
      }
    );
  }

  // 22. get_spending (money:read)
  if (hasScope("money:read")) {
    server.tool(
      "get_spending",
      "Gets how much Rony spent today, this week (Saturday to Friday) and this month, the monthly budget left, and this month's totals per category. Amounts in taka.",
      {},
      async (args) => {
        return runTool(ctx, "get_spending", "money:read", null, args, async () => {
          return getSpendingSummary(ctx);
        });
      }
    );
  }

  // 23. add_expense (money:write)
  if (hasScope("money:write")) {
    const schema = z.object({
      amount: z.number().int().min(1).max(10_000_000),
      category: z.enum(SpendingCategories),
      note: z.string().max(120).trim().nullable().optional(),
      spentOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidCalendarDate, "Not a real calendar date").optional(),
    });
    server.registerTool(
      "add_expense",
      {
        description:
          "Logs money Rony spent (not lending or paying people back; use add_money_entry for that). category: food, transport, study, bills, health, shopping, fun, giving or other. Amount in whole taka.",
        inputSchema: permissiveInput("add_expense", schema),
      },
      async (args) => {
        return runTool(ctx, "add_expense", "money:write", schema, args, async (a) => {
          // createExpense already returns { expense, summary }
          return createExpense(ctx, a);
        });
      }
    );
  }

  // 24. list_payment_todos (money:read)
  if (hasScope("money:read")) {
    server.tool(
      "list_payment_todos",
      "Lists the payments Rony has promised to make (donations, giveaways, money for home) that are still open, with the total, and the ones paid in the last 90 days.",
      {},
      async (args) => {
        return runTool(ctx, "list_payment_todos", "money:read", null, args, async () => {
          return listPaymentTodos(ctx);
        });
      }
    );
  }

  // 25. add_payment_todo (money:write)
  if (hasScope("money:write")) {
    const schema = z.object({
      title: z.string().trim().min(1).max(80),
      amount: z.number().int().min(1).max(10_000_000),
      category: z.enum(SpendingCategories).default("giving"),
      dueOn: DayRefSchema.nullable().optional(),
      repeat: z.enum(PaymentTodoRepeat).default("none"),
      note: z.string().max(200).trim().nullable().optional(),
    });
    server.registerTool(
      "add_payment_todo",
      {
        description:
          "Adds a payment Rony has promised to make but not paid yet (not a debt to a person; use add_money_entry for that). category defaults to giving. Amount in whole taka.",
        inputSchema: permissiveInput("add_payment_todo", schema),
      },
      async (args) => {
        return runTool(ctx, "add_payment_todo", "money:write", schema, args, async (a) => {
          return createPaymentTodo(ctx, a);
        });
      }
    );
  }

  // 26. mark_payment_paid (money:write)
  if (hasScope("money:write")) {
    const schema = z.object({
      todo: z.string().min(1).max(200),
    });
    server.registerTool(
      "mark_payment_paid",
      {
        description:
          "Marks a promised payment as paid after Rony says he paid it, found by id or title (case-insensitive). This logs it as spending.",
        inputSchema: permissiveInput("mark_payment_paid", schema),
      },
      async (args) => {
        return runTool(ctx, "mark_payment_paid", "money:write", schema, args, async (a) => {
          const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(a.todo);
          let query = ctx.db.from("payment_todos").select("id, title").eq("user_id", ctx.userId);
          if (isUuid) {
            query = query.eq("id", a.todo);
          } else {
            query = query.ilike("title", escapeLike(a.todo.trim())).is("paid_on", null);
          }
          const { data: found, error } = await query.limit(20);
          if (error) throw error;
          const items = isUuid ? (found ?? []) : exactNameMatches(found, "title", a.todo);
          if (items.length === 0) {
            throw new NotFoundError(`No open payment todo found matching '${a.todo}'`);
          }
          if (items.length > 1) {
            throw new ConflictError(
              `ambiguous (ids: ${items.map((i) => i.id).join(", ")})`,
              `More than one open payment matches '${a.todo}'; pass one id`
            );
          }
          const item = items[0];
          const res = await markPaymentPaid(ctx, item.id);
          return {
            todo: res.todo,
            expense: res.expense,
            next: res.next,
          };
        });
      }
    );
  }

  // 27. list_renewals (renewals:read)
  if (hasScope("renewals:read")) {
    const schema = z.object({
      status: z.enum(["active", "ended"]).optional(),
      withinDays: z.number().int().min(0).max(365).optional(),
    });
    server.registerTool(
      "list_renewals",
      {
        description:
          "Lists subscriptions, hosting, domains and credits with their next renewal or end date.",
        inputSchema: permissiveInput("list_renewals", schema),
      },
      async (args) => {
        return runTool(ctx, "list_renewals", "renewals:read", schema, args, async (a) => {
          const res = await listRenewals(ctx, a.status);
          if (a.withinDays !== undefined) {
            const maxDays = a.withinDays;
            const filtered = res.renewals.filter(
              (r) => r.daysLeft !== null && r.daysLeft <= maxDays
            );
            return { ...res, renewals: filtered };
          }
          return res;
        });
      }
    );
  }

  // 28. add_renewal (renewals:write)
  if (hasScope("renewals:write")) {
    const schema = z.object({
      name: z.string().trim().min(1).max(80),
      category: z.enum(RenewalCategories),
      project: z.string().trim().max(60).nullable().optional(),
      manageUrl: z.string().trim().max(500).regex(/^https?:\/\//).nullable().optional().or(z.literal("")),
      amount: z.number().min(0).multipleOf(0.01).nullable().optional(),
      currency: z.enum(RenewalCurrencies).default("BDT"),
      cycle: z.enum(RenewalCycles),
      renewsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidCalendarDate, "Not a real calendar date").nullable().optional().or(z.literal("")),
      autoRenew: z.boolean().default(false).optional(),
      remindDaysBefore: z.number().int().min(0).max(60).default(7).optional(),
      notes: z.string().trim().max(500).nullable().optional(),
    });
    server.registerTool(
      "add_renewal",
      {
        description:
          "Adds a subscription, hosting plan, domain or credit. renewsOn is the next charge or end date (required unless cycle is free).",
        inputSchema: permissiveInput("add_renewal", schema),
      },
      async (args) => {
        return runTool(ctx, "add_renewal", "renewals:write", schema, args, async (a) => {
          return createRenewal(ctx, a);
        });
      }
    );
  }

  // 29. update_renewal (renewals:write)
  if (hasScope("renewals:write")) {
    const schema = z.object({
      renewalId: z.string().uuid(),
      name: z.string().trim().min(1).max(80).optional(),
      category: z.enum(RenewalCategories).optional(),
      project: z.string().trim().max(60).nullable().optional(),
      manageUrl: z.string().trim().max(500).regex(/^https?:\/\//).nullable().optional().or(z.literal("")),
      amount: z.number().min(0).multipleOf(0.01).nullable().optional(),
      currency: z.enum(RenewalCurrencies).optional(),
      cycle: z.enum(RenewalCycles).optional(),
      renewsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidCalendarDate, "Not a real calendar date").nullable().optional().or(z.literal("")),
      autoRenew: z.boolean().optional(),
      remindDaysBefore: z.number().int().min(0).max(60).optional(),
      status: z.enum(RenewalStatuses).optional(),
      notes: z.string().trim().max(500).nullable().optional(),
    }).refine(hasChange("renewalId"), { message: NO_CHANGE });
    server.registerTool(
      "update_renewal",
      {
        description:
          "Changes fields of a renewal, e.g. its date or price.",
        inputSchema: permissiveInput("update_renewal", schema),
      },
      async (args) => {
        return runTool(ctx, "update_renewal", "renewals:write", schema, args, async (a) => {
          const { renewalId, ...fields } = a;
          return updateRenewal(ctx, renewalId, fields);
        });
      }
    );
  }

  // 30. mark_renewed (renewals:write)
  if (hasScope("renewals:write")) {
    const schema = z.object({
      renewalId: z.string().uuid(),
    });
    server.registerTool(
      "mark_renewed",
      {
        description:
          "Moves a monthly or yearly renewal's date forward by one cycle after it was paid.",
        inputSchema: permissiveInput("mark_renewed", schema),
      },
      async (args) => {
        return runTool(ctx, "mark_renewed", "renewals:write", schema, args, async (a) => {
          return markRenewed(ctx, a.renewalId);
        });
      }
    );
  }

  // 31. mark_ended (renewals:write)
  if (hasScope("renewals:write")) {
    const schema = z.object({
      renewalId: z.string().uuid(),
    });
    server.registerTool(
      "mark_ended",
      {
        description:
          "Marks a renewal as ended (cancelled or expired).",
        inputSchema: permissiveInput("mark_ended", schema),
      },
      async (args) => {
        return runTool(ctx, "mark_ended", "renewals:write", schema, args, async (a) => {
          return markEnded(ctx, a.renewalId);
        });
      }
    );
  }

  // 32. list_links (links:read)
  if (hasScope("links:read")) {
    server.tool(
      "list_links",
      "Lists Rony's quick links (his other apps and profiles).",
      {},
      async (args) => {
        return runTool(ctx, "list_links", "links:read", null, args, async () => {
          const links = await listLinks(ctx);
          return { links };
        });
      }
    );
  }

  // 32b. list_expenses (money:read)
  if (hasScope("money:read")) {
    const schema = z.object({
      month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "month must be YYYY-MM").optional(),
      query: z.string().trim().min(1).max(100).optional(),
      category: z.enum(SpendingCategories).optional(),
      limit: z.number().int().min(1).max(200).optional(),
    });
    server.registerTool(
      "list_expenses",
      {
        description:
          "Lists Rony's expenses newest first, like the Spending page. month is YYYY-MM (default this month; no future months). query searches notes and categories (without month it searches all time). category filters. limit 1-200 (default 100). Returns total and count of all matches and truncated if more than limit. Amounts in taka.",
        inputSchema: permissiveInput("list_expenses", schema),
      },
      async (args) => {
        return runTool(ctx, "list_expenses", "money:read", schema, args, async (a) => {
          return listMonthExpenses(ctx, a);
        });
      }
    );
  }

  // 32c. get_iou_reminder (money:read)
  if (hasScope("money:read")) {
    const schema = z.object({
      personName: z.string().trim().min(1).max(60),
    });
    server.registerTool(
      "get_iou_reminder",
      {
        description:
          "Gets the ready-to-send reminder message for a person (by name or id). Returns the reminder text when they owe Rony; empty text if Rony owes them; a settled balance gives conflict: already_settled.",
        inputSchema: permissiveInput("get_iou_reminder", schema),
      },
      async (args) => {
        return runTool(ctx, "get_iou_reminder", "money:read", schema, args, async (a) => {
          const personId = await resolvePersonId(ctx, a.personName);
          const { text, person } = await getPersonReminderWithPerson(ctx, personId);
          return { person: { id: person.id, name: person.name, balance: person.balance }, text };
        });
      }
    );
  }

  // 32d. get_activity (activity:read)
  if (hasScope("activity:read")) {
    const schema = z.object({
      limit: z.number().int().min(1).max(100).optional(),
      keyName: z.string().trim().min(1).max(40).optional(),
      since: z.string().datetime({ offset: true }).optional(),
    });
    server.registerTool(
      "get_activity",
      {
        description:
          "Gets the Activity log: what API keys (agents) did in Rony's app, newest first. Filter by keyName (case-insensitive, exact) or since (ISO datetime). You only see rows for tools your own key's scopes cover (e.g. money rows need a money scope). Never includes arguments.",
        inputSchema: permissiveInput("get_activity", schema),
      },
      async (args) => {
        return runTool(ctx, "get_activity", "activity:read", schema, args, async (a) => {
          return listActivity(ctx, a);
        });
      }
    );
  }

  // 33. list_notes (notes:read)
  if (hasScope("notes:read")) {
    server.registerTool(
      "list_notes",
      {
        description:
          "Lists all of Rony's Canvas pages as a tree: each page's id, title, path (e.g. 'DevTools / Backend tips'), depth and section headings, so you can pick the right page and section before editing. His Scratch page is private to his browser and is never listed.",
        inputSchema: permissiveInput("list_notes", AgentListNotesSchema),
      },
      async (args) => {
        return runTool(ctx, "list_notes", "notes:read", AgentListNotesSchema, args, async (a) => {
          return listNotesTree(ctx, a.query);
        });
      }
    );
  }

  // 34. get_note (notes:read)
  if (hasScope("notes:read")) {
    server.registerTool(
      "get_note",
      {
        description:
          "Gets one page as Markdown, found by id, path ('DevTools / Backend tips') or title (case-insensitive). Keep image lines like ![](sb:…) unchanged when you write the page back. Pass updatedAt as expectedUpdatedAt when you replace a section or rewrite the page.",
        inputSchema: permissiveInput("get_note", AgentGetNoteSchema),
      },
      async (args) => {
        return runTool(ctx, "get_note", "notes:read", AgentGetNoteSchema, args, async (a) => {
          return getNoteForAgent(ctx, a.note);
        });
      }
    );
  }

  // 35. create_note (notes:write)
  if (hasScope("notes:write")) {
    server.registerTool(
      "create_note",
      {
        description:
          "Creates a new page in Rony's Canvas from Markdown (headings, lists, checklists, links, code blocks, tables). Give parent (id, path or title) to make it a sub-page; max 3 levels. Only do this when Rony asks.",
        inputSchema: permissiveInput("create_note", AgentCreateNoteSchema),
      },
      async (args) => {
        return runTool(ctx, "create_note", "notes:write", AgentCreateNoteSchema, args, async (a) => {
          return createNoteForAgent(ctx, a);
        });
      }
    );
  }

  // 36. append_to_note (notes:write)
  if (hasScope("notes:write")) {
    server.registerTool(
      "append_to_note",
      {
        description:
          "Adds Markdown to a page without changing what is there: at the end of the section under underHeading (H1–H3, case-insensitive), or at the end of the page. Use this to add an item to a list on a page.",
        inputSchema: permissiveInput("append_to_note", AgentAppendToNoteSchema),
      },
      async (args) => {
        return runTool(ctx, "append_to_note", "notes:write", AgentAppendToNoteSchema, args, async (a) => {
          return appendToNote(ctx, a);
        });
      }
    );
  }

  // 37. replace_note_section (notes:write)
  if (hasScope("notes:write")) {
    server.registerTool(
      "replace_note_section",
      {
        description:
          "Replaces the content under one heading of a page (up to the next heading of the same or a higher level). The heading line itself stays. Rony can undo your last edit.",
        inputSchema: permissiveInput("replace_note_section", AgentReplaceNoteSectionSchema),
      },
      async (args) => {
        return runTool(ctx, "replace_note_section", "notes:write", AgentReplaceNoteSectionSchema, args, async (a) => {
          return replaceNoteSection(ctx, a);
        });
      }
    );
  }

  // 38. update_note (notes:write)
  if (hasScope("notes:write")) {
    server.registerTool(
      "update_note",
      {
        description:
          "Renames a page and/or rewrites its whole Markdown. Prefer append_to_note or replace_note_section for small changes. Pass expectedUpdatedAt (updatedAt from get_note) when you rewrite the Markdown. Rony can undo your last edit.",
        inputSchema: permissiveInput("update_note", AgentUpdateNoteSchema),
      },
      async (args) => {
        return runTool(ctx, "update_note", "notes:write", AgentUpdateNoteSchema, args, async (a) => {
          return updateNoteForAgent(ctx, a);
        });
      }
    );
  }

  // ───────────── V13: everything Rony can do in the app, except delete ─────────────
  // Each tool = strict Zod schema (shared with the owner route where one exists) → the same
  // service function the owner route calls → result.

  // 39. move_unfinished (tasks:write) — POST /api/tasks/move-unfinished
  if (hasScope("tasks:write")) {
    const schema = z.object({});
    server.registerTool(
      "move_unfinished",
      {
        description:
          "Moves every unfinished task from yesterday and older days to today, like the 'Move unfinished to today' button. Returns how many moved.",
        inputSchema: permissiveInput("move_unfinished", schema),
      },
      async (args) => {
        return runTool(ctx, "move_unfinished", "tasks:write", schema, args, async () => {
          return moveUnfinished(ctx, { from: "yesterday_and_older", to: "today" });
        });
      }
    );
  }

  // 40. reorder_task (tasks:write) — PATCH /api/tasks/[id] { reorder }
  if (hasScope("tasks:write")) {
    const schema = z.object({
      taskId: z.string().uuid(),
      direction: z.enum(["up", "down"]),
    });
    server.registerTool(
      "reorder_task",
      {
        description:
          "Moves a task one place up or down within its day or list (open and done tasks are ordered separately; at the top or bottom nothing changes). Task ids come from get_board, list_tasks or get_lists.",
        inputSchema: permissiveInput("reorder_task", schema),
      },
      async (args) => {
        return runTool(ctx, "reorder_task", "tasks:write", schema, args, async (a) => {
          return updateTask(ctx, a.taskId, { reorder: a.direction });
        });
      }
    );
  }

  // 41. rename_list (tasks:write) — PATCH /api/lists/[id] { name }
  if (hasScope("tasks:write")) {
    const schema = z.object({
      list: z.string().min(1).max(200),
      name: CreateListSchema.shape.name,
    });
    server.registerTool(
      "rename_list",
      {
        description:
          "Renames one of Rony's lists, found by name (case-insensitive) or id. List names are unique.",
        inputSchema: permissiveInput("rename_list", schema),
      },
      async (args) => {
        return runTool(ctx, "rename_list", "tasks:write", schema, args, async (a) => {
          return updateList(ctx, await resolveListId(ctx, a.list), { name: a.name });
        });
      }
    );
  }

  // 42. reorder_list (tasks:write) — PATCH /api/lists/[id] { reorder }
  if (hasScope("tasks:write")) {
    const schema = z.object({
      list: z.string().min(1).max(200),
      direction: z.enum(["up", "down"]),
    });
    server.registerTool(
      "reorder_list",
      {
        description:
          "Moves one of Rony's lists one place up or down, found by name (case-insensitive) or id.",
        inputSchema: permissiveInput("reorder_list", schema),
      },
      async (args) => {
        return runTool(ctx, "reorder_list", "tasks:write", schema, args, async (a) => {
          return updateList(ctx, await resolveListId(ctx, a.list), { reorder: a.direction });
        });
      }
    );
  }

  // 43. add_tasks (tasks:write) — batch of add_task
  if (hasScope("tasks:write")) {
    // Advertised in tools/list: the strict item shape. Parsed by runTool: any items (1–20),
    // each one then validated on its own so a bad item is reported, not fatal.
    const advertised = z.object({ tasks: z.array(AddTaskInput).min(1).max(MAX_BATCH) });
    const schema = z.object({ tasks: z.array(z.unknown()).min(1).max(MAX_BATCH) });
    server.registerTool(
      "add_tasks",
      {
        description:
          "Adds up to 20 tasks in one call, each to a day (default today), same fields as add_task. Every item is checked first; the valid ones are created in order and each bad one is listed in failed with its index and error, so resend only those.",
        inputSchema: permissiveInput("add_tasks", advertised),
      },
      async (args) => {
        return runTool(ctx, "add_tasks", "tasks:write", schema, args, async (a) => {
          const { created, failed } = await runBatch("add_tasks", a.tasks, AddTaskInput, (t) =>
            createTask(ctx, { title: t.title, note: t.note ?? null, dueOn: t.day ?? "today" })
          );
          return { created: created.map(({ index, value }) => ({ index, task: value })), failed };
        });
      }
    );
  }

  // 44. update_tracker (trackers:write) — PATCH /api/trackers/[id]
  if (hasScope("trackers:write")) {
    const schema = UpdateTrackerSchema.extend({ trackerId: z.string().uuid() }).refine(
      hasChange("trackerId"),
      { message: NO_CHANGE }
    );
    server.registerTool(
      "update_tracker",
      {
        description:
          "Renames a tracker, changes its description, or archives it (archived: true) or brings it back (archived: false). Tracker ids come from list_trackers (includeArchived: true shows archived ones).",
        inputSchema: permissiveInput("update_tracker", schema),
      },
      async (args) => {
        return runTool(ctx, "update_tracker", "trackers:write", schema, args, async (a) => {
          const { trackerId, ...fields } = a;
          return updateTracker(ctx, trackerId, fields);
        });
      }
    );
  }

  // 45. update_tracker_item (trackers:write) — PATCH /api/tracker-items/[id] (status: set_item_status)
  if (hasScope("trackers:write")) {
    const schema = UpdateTrackerItemSchema.omit({ status: true })
      .extend({ itemId: z.string().uuid() })
      .refine(hasChange("itemId"), { message: NO_CHANGE });
    server.registerTool(
      "update_tracker_item",
      {
        description:
          "Changes a tracker item's title, url, note or groupName (null clears url, note or group). Use set_item_status to change its status. Item ids come from get_tracker.",
        inputSchema: permissiveInput("update_tracker_item", schema),
      },
      async (args) => {
        return runTool(ctx, "update_tracker_item", "trackers:write", schema, args, async (a) => {
          const { itemId, ...fields } = a;
          return updateTrackerItem(ctx, itemId, fields);
        });
      }
    );
  }

  // 46. update_money_entry (money:write) — PATCH /api/money/entries/[id]
  if (hasScope("money:write")) {
    const schema = UpdateEntrySchema.extend({ entryId: z.string().uuid() }).refine(
      hasChange("entryId"),
      { message: NO_CHANGE }
    );
    server.registerTool(
      "update_money_entry",
      {
        description:
          "Fixes one money entry: kind (lent, borrowed, received, paid), amount in whole taka, note, or occurredOn (YYYY-MM-DD, not in the future). Entry ids come from get_person_history. Returns the entry and the person with the new balance.",
        inputSchema: permissiveInput("update_money_entry", schema),
      },
      async (args) => {
        return runTool(ctx, "update_money_entry", "money:write", schema, args, async (a) => {
          const { entryId, ...fields } = a;
          return updateEntry(ctx, entryId, fields);
        });
      }
    );
  }

  // 47. settle_person (money:write) — POST /api/money/people/[id]/settle
  if (hasScope("money:write")) {
    const schema = z.object({
      personName: z.string().trim().min(1).max(60),
    });
    server.registerTool(
      "settle_person",
      {
        description:
          "Settles up with a person (by name or id), like the Settle button: adds one entry that brings their balance to 0. Only do this after Rony says they are square. A balance that is already 0 gives conflict: already_settled.",
        inputSchema: permissiveInput("settle_person", schema),
      },
      async (args) => {
        return runTool(ctx, "settle_person", "money:write", schema, args, async (a) => {
          return settlePerson(ctx, await resolvePersonId(ctx, a.personName));
        });
      }
    );
  }

  // 48. rename_person (money:write) — PATCH /api/money/people/[id]
  if (hasScope("money:write")) {
    const schema = z.object({
      personName: z.string().trim().min(1).max(60),
      newName: UpdatePersonSchema.shape.name,
    });
    server.registerTool(
      "rename_person",
      {
        description:
          "Renames a person in the money ledger, found by name (case-insensitive) or id. Names are unique (case-insensitive); their entries stay.",
        inputSchema: permissiveInput("rename_person", schema),
      },
      async (args) => {
        return runTool(ctx, "rename_person", "money:write", schema, args, async (a) => {
          return renamePerson(ctx, await resolvePersonId(ctx, a.personName), { name: a.newName });
        });
      }
    );
  }

  // 49. import_ious (money:write) — POST /api/money/import (dryRun = the preview step)
  if (hasScope("money:write")) {
    const schema = z.object({
      text: ImportIousSchema.shape.text.min(1, "text is required"),
      dryRun: z.boolean().optional(),
      directions: ImportIousSchema.shape.directions,
    });
    server.registerTool(
      "import_ious",
      {
        description:
          "Imports debts from pasted notes text, one person per line (e.g. 'Rafi dibe 500 + 200', 'Majharul pabe 454 tk'), with the same parser and rules as the app's Import dialog. Call with dryRun: true first: it returns the parsed lines (lineNo, name, direction, terms, balance, error, existing) and writes nothing. The real import skips lines with an error and people who already exist (existing is not null); a line without dibe/pabe counts as the person owing Rony unless directions maps its lineNo to i_owe. Amounts in whole taka. Returns { people, entries } created.",
        inputSchema: permissiveInput("import_ious", schema),
      },
      async (args) => {
        return runTool(ctx, "import_ious", "money:write", schema, args, async (a) => {
          return importIous(ctx, { text: a.text, commit: !a.dryRun, directions: a.directions });
        });
      }
    );
  }

  // 50. update_expense (money:write) — PATCH /api/spending/[id]
  if (hasScope("money:write")) {
    const schema = UpdateExpenseSchema.extend({ expenseId: z.string().uuid() }).refine(
      hasChange("expenseId"),
      { message: NO_CHANGE }
    );
    server.registerTool(
      "update_expense",
      {
        description:
          "Changes an expense's amount (whole taka), category, note or spentOn (YYYY-MM-DD, not in the future). Expense ids come from list_expenses. Returns { expense, summary }.",
        inputSchema: permissiveInput("update_expense", schema),
      },
      async (args) => {
        return runTool(ctx, "update_expense", "money:write", schema, args, async (a) => {
          const { expenseId, ...fields } = a;
          return updateExpense(ctx, expenseId, fields);
        });
      }
    );
  }

  // 51. set_budget (money:write) — PUT /api/settings/budget
  if (hasScope("money:write")) {
    const schema = z.object({
      amount: SetBudgetSchema.shape.monthlyBudget,
    });
    server.registerTool(
      "set_budget",
      {
        description:
          "Sets Rony's monthly spending budget in whole taka, or null to remove it. Only do this when Rony asks. Returns the same summary as get_spending.",
        inputSchema: permissiveInput("set_budget", schema),
      },
      async (args) => {
        return runTool(ctx, "set_budget", "money:write", schema, args, async (a) => {
          return setBudget(ctx, a.amount);
        });
      }
    );
  }

  // 52. update_payment_todo (money:write) — PATCH /api/payment-todos/[id]
  if (hasScope("money:write")) {
    const schema = UpdatePaymentTodoSchema.extend({ todoId: z.string().uuid() }).refine(
      hasChange("todoId"),
      { message: NO_CHANGE }
    );
    server.registerTool(
      "update_payment_todo",
      {
        description:
          "Changes a promised payment: title, amount (whole taka), category, dueOn (YYYY-MM-DD or null), repeat (none or monthly) or note. A paid one only takes a new note. Ids come from list_payment_todos.",
        inputSchema: permissiveInput("update_payment_todo", schema),
      },
      async (args) => {
        return runTool(ctx, "update_payment_todo", "money:write", schema, args, async (a) => {
          const { todoId, ...fields } = a;
          return updatePaymentTodo(ctx, todoId, fields);
        });
      }
    );
  }

  // 53. undo_payment_paid (money:write) — POST /api/payment-todos/[id]/unpaid
  if (hasScope("money:write")) {
    const schema = z.object({
      todoId: z.string().uuid(),
    });
    server.registerTool(
      "undo_payment_paid",
      {
        description:
          "Undoes mark_payment_paid, like the Undo button: the payment is open again, the spending it logged is removed, and so is its next monthly copy if still untouched. Use the id of a paid item from list_payment_todos. Returns { todo, summary }.",
        inputSchema: permissiveInput("undo_payment_paid", schema),
      },
      async (args) => {
        return runTool(ctx, "undo_payment_paid", "money:write", schema, args, async (a) => {
          return undoPaymentPaid(ctx, a.todoId);
        });
      }
    );
  }

  // 54. add_expenses (money:write) — batch of add_expense
  if (hasScope("money:write")) {
    const advertised = z.object({ expenses: z.array(CreateExpenseSchema).min(1).max(MAX_BATCH) });
    const schema = z.object({ expenses: z.array(z.unknown()).min(1).max(MAX_BATCH) });
    server.registerTool(
      "add_expenses",
      {
        description:
          "Logs up to 20 expenses in one call, same fields as add_expense (category: food, transport, study, bills, health, shopping, fun, giving or other; whole taka; spentOn not in the future). Every item is checked first; the valid ones are created in order and each bad one is listed in failed with its index and error, so resend only those. summary is the spending summary after the last one created.",
        inputSchema: permissiveInput("add_expenses", advertised),
      },
      async (args) => {
        return runTool(ctx, "add_expenses", "money:write", schema, args, async (a) => {
          const { created, failed } = await runBatch("add_expenses", a.expenses, CreateExpenseSchema, (e) =>
            createExpense(ctx, e)
          );
          const last = created[created.length - 1];
          return {
            created: created.map(({ index, value }) => ({ index, expense: value.expense })),
            failed,
            summary: last ? last.value.summary : null,
          };
        });
      }
    );
  }

  // 55. add_link (links:write) — POST /api/links
  if (hasScope("links:write")) {
    const schema = CreateLinkSchema;
    server.registerTool(
      "add_link",
      {
        description:
          "Adds a quick link (max 12; the 13th gives conflict: limit_reached). title 1-40 chars; url must start with http:// or https://; icon: link, book-open, graduation-cap, briefcase, user, github, linkedin, globe, code or mail (default link). Only do this when Rony asks.",
        inputSchema: permissiveInput("add_link", schema),
      },
      async (args) => {
        return runTool(ctx, "add_link", "links:write", schema, args, async (a) => {
          return createLink(ctx, a);
        });
      }
    );
  }

  // 56. update_link (links:write) — PATCH /api/links/[id]
  if (hasScope("links:write")) {
    const schema = UpdateLinkSchema.extend({ linkId: z.string().uuid() }).refine(
      hasChange("linkId"),
      { message: NO_CHANGE }
    );
    server.registerTool(
      "update_link",
      {
        description:
          "Changes a quick link's title, url or icon (same rules as add_link). Link ids come from list_links.",
        inputSchema: permissiveInput("update_link", schema),
      },
      async (args) => {
        return runTool(ctx, "update_link", "links:write", schema, args, async (a) => {
          const { linkId, ...fields } = a;
          return updateLink(ctx, linkId, fields);
        });
      }
    );
  }

  // ───────────── V14: delete tools (only with the family's :delete scope) ─────────────
  // Delete scopes are never on by default or in a preset; Rony switches them on per key
  // (PATCH /api/keys/[id]). Each tool calls the same service as the owner DELETE route and
  // returns { deleted: … } so the audit summary says WHAT was deleted (07 §6).

  // 57. delete_task (tasks:delete) — DELETE /api/tasks/[id]
  if (hasScope("tasks:delete")) {
    const schema = z.object({ taskId: z.string().uuid() });
    server.registerTool(
      "delete_task",
      {
        description:
          `Permanently deletes one task (on a day or in a list). A linked tracker item is not changed. Task ids come from get_board, list_tasks or get_lists. ${DELETE_WARNING}`,
        inputSchema: permissiveInput("delete_task", schema),
      },
      async (args) => {
        return runTool(ctx, "delete_task", "tasks:delete", schema, args, async (a) => {
          const deleted = await deleteTask(ctx, a.taskId);
          if (!deleted) throw new NotFoundError(`no task with id ${a.taskId} (use get_board to find ids)`);
          return { deleted };
        });
      }
    );
  }

  // 58. delete_list (tasks:delete) — DELETE /api/lists/[id] (its items are deleted too)
  if (hasScope("tasks:delete")) {
    const schema = z.object({ list: z.string().min(1).max(200) });
    server.registerTool(
      "delete_list",
      {
        description:
          `Permanently deletes one of Rony's lists, found by name (case-insensitive) or id, together with every item in it, open and done. To keep items, move them out first with move_task or move_to_list. ${DELETE_WARNING}`,
        inputSchema: permissiveInput("delete_list", schema),
      },
      async (args) => {
        return runTool(ctx, "delete_list", "tasks:delete", schema, args, async (a) => {
          const deleted = await deleteList(ctx, (await resolveList(ctx, a.list)).id);
          if (!deleted) throw new NotFoundError(`No list found matching '${a.list}'`);
          return { deleted };
        });
      }
    );
  }

  // 59. clear_done_in_list (tasks:delete) — POST /api/lists/[id]/clear-done
  if (hasScope("tasks:delete")) {
    const schema = z.object({ list: z.string().min(1).max(200) });
    server.registerTool(
      "clear_done_in_list",
      {
        description:
          `Permanently deletes the done items of one of Rony's lists, like the 'Clear done' button; the list and its open items stay. Found by name (case-insensitive) or id. Returns how many were deleted. ${DELETE_WARNING}`,
        inputSchema: permissiveInput("clear_done_in_list", schema),
      },
      async (args) => {
        return runTool(ctx, "clear_done_in_list", "tasks:delete", schema, args, async (a) => {
          const list = await resolveList(ctx, a.list);
          const { deleted } = await clearDone(ctx, list.id);
          return { list, deleted };
        });
      }
    );
  }

  // 60. delete_tracker (trackers:delete) — DELETE /api/trackers/[id]
  if (hasScope("trackers:delete")) {
    const schema = z.object({ trackerId: z.string().uuid() });
    server.registerTool(
      "delete_tracker",
      {
        description:
          `Permanently deletes a tracker and all its items. Board tasks scheduled from it stay, unlinked. To hide a tracker instead, use update_tracker with archived: true. Tracker ids come from list_trackers. ${DELETE_WARNING}`,
        inputSchema: permissiveInput("delete_tracker", schema),
      },
      async (args) => {
        return runTool(ctx, "delete_tracker", "trackers:delete", schema, args, async (a) => {
          return { deleted: await deleteTracker(ctx, a.trackerId) };
        });
      }
    );
  }

  // 61. delete_tracker_item (trackers:delete) — DELETE /api/tracker-items/[id]
  if (hasScope("trackers:delete")) {
    const schema = z.object({ itemId: z.string().uuid() });
    server.registerTool(
      "delete_tracker_item",
      {
        description:
          `Permanently deletes one tracker item. A board task scheduled from it stays, unlinked. To skip an item instead, use set_item_status with skipped. Item ids come from get_tracker. ${DELETE_WARNING}`,
        inputSchema: permissiveInput("delete_tracker_item", schema),
      },
      async (args) => {
        return runTool(ctx, "delete_tracker_item", "trackers:delete", schema, args, async (a) => {
          return { deleted: await deleteTrackerItem(ctx, a.itemId) };
        });
      }
    );
  }

  // 62. delete_money_entry (money:delete) — DELETE /api/money/entries/[id]
  if (hasScope("money:delete")) {
    const schema = z.object({ entryId: z.string().uuid() });
    server.registerTool(
      "delete_money_entry",
      {
        description:
          `Permanently deletes one money entry with a person, so their balance changes by that amount. To fix an entry instead, use update_money_entry. Entry ids come from get_person_history. ${DELETE_WARNING}`,
        inputSchema: permissiveInput("delete_money_entry", schema),
      },
      async (args) => {
        return runTool(ctx, "delete_money_entry", "money:delete", schema, args, async (a) => {
          const deleted = await deleteEntry(ctx, a.entryId);
          if (!deleted) throw new NotFoundError(`no money entry with id ${a.entryId} (use get_person_history to find ids)`);
          return { deleted };
        });
      }
    );
  }

  // 63. delete_person (money:delete) — DELETE /api/money/people/[id] (their entries are deleted too)
  if (hasScope("money:delete")) {
    const schema = z.object({ personName: z.string().trim().min(1).max(60) });
    server.registerTool(
      "delete_person",
      {
        description:
          `Permanently deletes a person from the money ledger, found by name (case-insensitive) or id, together with ALL their money entries. To square up instead, use settle_person. ${DELETE_WARNING}`,
        inputSchema: permissiveInput("delete_person", schema),
      },
      async (args) => {
        return runTool(ctx, "delete_person", "money:delete", schema, args, async (a) => {
          const deleted = await deletePerson(ctx, await resolvePersonId(ctx, a.personName));
          if (!deleted) throw new NotFoundError(`No person found named '${a.personName}'`);
          return { deleted };
        });
      }
    );
  }

  // 64. delete_expense (money:delete) — DELETE /api/spending/[id]
  if (hasScope("money:delete")) {
    const schema = z.object({ expenseId: z.string().uuid() });
    server.registerTool(
      "delete_expense",
      {
        description:
          `Permanently deletes one expense from Rony's spending. To fix one instead, use update_expense; to undo a mark_payment_paid, use undo_payment_paid. Expense ids come from list_expenses. ${DELETE_WARNING}`,
        inputSchema: permissiveInput("delete_expense", schema),
      },
      async (args) => {
        return runTool(ctx, "delete_expense", "money:delete", schema, args, async (a) => {
          const deleted = await deleteExpenseRow(ctx, a.expenseId);
          if (!deleted) throw new NotFoundError(`no expense with id ${a.expenseId} (use list_expenses to find ids)`);
          return { deleted };
        });
      }
    );
  }

  // 65. delete_payment_todo (money:delete) — DELETE /api/payment-todos/[id]
  if (hasScope("money:delete")) {
    const schema = z.object({ todoId: z.string().uuid() });
    server.registerTool(
      "delete_payment_todo",
      {
        description:
          `Permanently deletes a promised payment, open or paid. Spending it already logged stays (use undo_payment_paid to remove that). Ids come from list_payment_todos. ${DELETE_WARNING}`,
        inputSchema: permissiveInput("delete_payment_todo", schema),
      },
      async (args) => {
        return runTool(ctx, "delete_payment_todo", "money:delete", schema, args, async (a) => {
          const deleted = await deletePaymentTodo(ctx, a.todoId);
          if (!deleted) throw new NotFoundError(`no payment with id ${a.todoId} (use list_payment_todos to find ids)`);
          return { deleted };
        });
      }
    );
  }

  // 66. delete_renewal (renewals:delete) — DELETE /api/renewals/[id]
  if (hasScope("renewals:delete")) {
    const schema = z.object({ renewalId: z.string().uuid() });
    server.registerTool(
      "delete_renewal",
      {
        description:
          `Permanently deletes a subscription, hosting plan, domain or credit, with its reminders. For one that was cancelled or expired, use mark_ended instead. Renewal ids come from list_renewals. ${DELETE_WARNING}`,
        inputSchema: permissiveInput("delete_renewal", schema),
      },
      async (args) => {
        return runTool(ctx, "delete_renewal", "renewals:delete", schema, args, async (a) => {
          const deleted = await deleteRenewal(ctx, a.renewalId);
          if (!deleted) throw new NotFoundError(`no renewal with id ${a.renewalId} (use list_renewals to find ids)`);
          return { deleted };
        });
      }
    );
  }

  // 67. delete_link (links:delete) — DELETE /api/links/[id]
  if (hasScope("links:delete")) {
    const schema = z.object({ linkId: z.string().uuid() });
    server.registerTool(
      "delete_link",
      {
        description:
          `Permanently deletes a quick link. Link ids come from list_links. ${DELETE_WARNING}`,
        inputSchema: permissiveInput("delete_link", schema),
      },
      async (args) => {
        return runTool(ctx, "delete_link", "links:delete", schema, args, async (a) => {
          return { deleted: await deleteLink(ctx, a.linkId) };
        });
      }
    );
  }

  // 68. delete_note (notes:delete) — DELETE /api/notes/[id] (its sub-pages are deleted too)
  if (hasScope("notes:delete")) {
    const schema = AgentGetNoteSchema;
    server.registerTool(
      "delete_note",
      {
        description:
          `Permanently deletes a Canvas page, found by id, path ('DevTools / Backend tips') or title (case-insensitive), together with ALL its sub-pages and their images. Check children with get_note first and tell Rony what will go. Rony's undo of agent edits cannot bring it back. ${DELETE_WARNING}`,
        inputSchema: permissiveInput("delete_note", schema),
      },
      async (args) => {
        return runTool(ctx, "delete_note", "notes:delete", schema, args, async (a) => {
          return { deleted: await deleteNoteForAgent(ctx, a.note) };
        });
      }
    );
  }
}
