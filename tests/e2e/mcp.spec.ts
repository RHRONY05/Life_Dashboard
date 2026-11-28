import { test, expect } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createTestAgentKey } from "../helpers/agent-key";
import { resetUserData, getE2EUserId } from "../helpers/reset";
import { getAdminClient } from "@/lib/supabase/admin";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseContent(res: any): any {
  return JSON.parse(res.content[0].text);
}

test.describe("MCP Server E2E (Streamable HTTP)", () => {
  let e2eUserId: string;

  test.beforeAll(async () => {
    e2eUserId = await getE2EUserId();
  });

  test.beforeEach(async () => {
    await resetUserData(e2eUserId);
  });

  test("Case 1: No key or invalid key returns 401 with WWW-Authenticate", async ({ request, baseURL }) => {
    const url = `${baseURL}/api/mcp`;

    // 1. No Authorization header
    const resNoHeader = await request.post(url, {
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      },
    });
    expect(resNoHeader.status()).toBe(401);
    expect(resNoHeader.headers()["www-authenticate"]).toBe('Bearer realm="life-dashboard"');
    const bodyNoHeader = await resNoHeader.json();
    expect(bodyNoHeader).toEqual({ error: "unauthorized" });

    // 2. Badly formatted key
    const resBadKey = await request.post(url, {
      headers: {
        Authorization: "Bearer invalid_key_format",
      },
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      },
    });
    expect(resBadKey.status()).toBe(401);

    // 3. Valid format but non-existent key
    const resNonExistent = await request.post(url, {
      headers: {
        Authorization: "Bearer ld_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      },
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      },
    });
    expect(resNonExistent.status()).toBe(401);
  });

  test("Case 2: Read-only key sees get_board but not add_task in tools/list", async ({ baseURL }) => {
    const secret = await createTestAgentKey("Reader Agent", ["tasks:read"]);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseURL}/api/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${secret}`,
        },
      },
    });

    await client.connect(transport);

    const toolList = await client.listTools();
    const toolNames = toolList.tools.map((t) => t.name);

    expect(toolNames).toContain("whoami");
    expect(toolNames).toContain("get_board");
    expect(toolNames).toContain("list_tasks");
    expect(toolNames).toContain("get_lists");

    // Write tools should NOT be present
    expect(toolNames).not.toContain("add_task");
    expect(toolNames).not.toContain("complete_task");
    expect(toolNames).not.toContain("create_list");

    await client.close();
  });

  test("Case 3 & 4: Read+write key executes tasks/trackers and populates audit log", async ({ baseURL }) => {
    const secret = await createTestAgentKey("Worker Agent", [
      "tasks:read",
      "tasks:write",
      "trackers:read",
      "trackers:write",
    ]);

    const client = new Client({ name: "test-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseURL}/api/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${secret}`,
        },
      },
    });

    await client.connect(transport);

    // 1. add_task
    const addRes = await client.callTool({
      name: "add_task",
      arguments: {
        title: "MCP test task",
        note: "Added via MCP client",
      },
    });
    expect(addRes.isError).toBeFalsy();
    const taskJson = parseContent(addRes);
    expect(taskJson.title).toBe("MCP test task");
    const taskId = taskJson.id;

    // 2. get_board
    const boardRes = await client.callTool({
      name: "get_board",
      arguments: {},
    });
    expect(boardRes.isError).toBeFalsy();
    const boardJson = parseContent(boardRes);
    const todayTask = boardJson.columns.today.find((t: { id: string }) => t.id === taskId);
    expect(todayTask).toBeDefined();

    // 3. complete_task
    const completeRes = await client.callTool({
      name: "complete_task",
      arguments: { taskId },
    });
    expect(completeRes.isError).toBeFalsy();
    const completeJson = parseContent(completeRes);
    expect(completeJson.done).toBe(true);

    // 4. create_tracker with 2 items
    const trackerRes = await client.callTool({
      name: "create_tracker",
      arguments: {
        name: "MCP Tracker",
        description: "Created by worker",
        items: [
          { title: "Item 1", groupName: "Group A" },
          { title: "Item 2", groupName: "Group A" },
        ],
      },
    });
    expect(trackerRes.isError).toBeFalsy();
    const trackerJson = parseContent(trackerRes);
    const trackerId = trackerJson.id;

    // Fetch tracker detail to get item id
    const getTrackerRes = await client.callTool({
      name: "get_tracker",
      arguments: { trackerId },
    });
    const trackerDetail = parseContent(getTrackerRes);
    const firstItemId = trackerDetail.groups[0].items[0].id;

    // 5. schedule_item
    const schedRes = await client.callTool({
      name: "schedule_item",
      arguments: {
        itemId: firstItemId,
        day: "today",
      },
    });
    expect(schedRes.isError).toBeFalsy();

    await client.close();

    // Case 4: Verify audit log entries in DB
    const admin = getAdminClient();
    const { data: auditRows } = await admin
      .from("agent_audit")
      .select("*")
      .eq("user_id", e2eUserId)
      .order("id", { ascending: true });

    expect(auditRows).toBeDefined();
    expect(auditRows!.length).toBeGreaterThanOrEqual(4);

    const toolsCalled = auditRows!.map((r) => r.tool);
    expect(toolsCalled).toContain("add_task");
    expect(toolsCalled).toContain("get_board");
    expect(toolsCalled).toContain("complete_task");
    expect(toolsCalled).toContain("create_tracker");
    expect(toolsCalled).toContain("schedule_item");

    // All results should be "ok"
    for (const row of auditRows!) {
      expect(row.result).toBe("ok");
    }
  });

  test("Case 5: Revoked key immediately gets 401 and denied audit row", async ({ request, baseURL }) => {
    const secret = await createTestAgentKey("Revocable Agent", ["tasks:read"]);
    const admin = getAdminClient();

    // Revoke the key directly in DB
    const nowIso = new Date().toISOString();
    await admin
      .from("api_keys")
      .update({ revoked_at: nowIso })
      .eq("user_id", e2eUserId)
      .eq("name", "Revocable Agent");

    // Attempt request with revoked key
    const res = await request.post(`${baseURL}/api/mcp`, {
      headers: {
        Authorization: `Bearer ${secret}`,
      },
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "whoami",
          arguments: {},
        },
      },
    });

    expect(res.status()).toBe(401);

    // Check denied audit entry was recorded
    const { data: auditRows } = await admin
      .from("agent_audit")
      .select("*")
      .eq("user_id", e2eUserId)
      .eq("tool", "auth")
      .eq("result", "denied");

    expect(auditRows).toBeDefined();
    expect(auditRows!.length).toBeGreaterThan(0);
    expect(auditRows![0].summary).toBe("revoked key used");
  });

  test("Case 6: 31 rapid calls triggers rate_limited on 31st call", async ({ baseURL }) => {
    const secret = await createTestAgentKey("Speedy Agent", ["tasks:read"]);
    const client = new Client({ name: "speed-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseURL}/api/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${secret}`,
        },
      },
    });

    await client.connect(transport);

    // Perform 30 rapid calls
    for (let i = 0; i < 30; i++) {
      const res = await client.callTool({
        name: "whoami",
        arguments: {},
      });
      expect(res.isError).toBeFalsy();
    }

    // 31st call should be rate limited
    const limitedRes = await client.callTool({
      name: "whoami",
      arguments: {},
    });

    expect(limitedRes.isError).toBe(true);
    const content = (limitedRes as { content?: Array<{ type: string; text?: string }> }).content;
    const text = content?.[0]?.text ?? "";
    expect(text).toMatch(/^rate_limited: try again in \d+ seconds$/);

    await client.close();
  });

  test("Case 7: Notes & Canvas agent tools (create, get, list, sub-page, append, stale conflict, and scope isolation)", async ({ baseURL }) => {
    const secret = await createTestAgentKey("Canvas Agent", [
      "notes:read",
      "notes:write",
    ]);

    const client = new Client({ name: "canvas-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseURL}/api/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${secret}`,
        },
      },
    });

    await client.connect(transport);

    // 1. create_note
    const createRes = await client.callTool({
      name: "create_note",
      arguments: {
        title: "Parent Page",
        markdown: "# Section One\nContent for section one\n\n# Section Two\nContent for section two",
      },
    });
    expect(createRes.isError).toBeFalsy();
    const createdPage = parseContent(createRes);
    expect(createdPage.title).toBe("Parent Page");

    // 2. get_note by title
    const getRes = await client.callTool({
      name: "get_note",
      arguments: {
        note: "Parent Page",
      },
    });
    expect(getRes.isError).toBeFalsy();
    const noteData = parseContent(getRes);
    expect(noteData.markdown).toContain("Section One");
    const parentUpdatedAt = noteData.updatedAt;

    // 3. list_notes returns headings and paths
    const listRes = await client.callTool({
      name: "list_notes",
      arguments: {},
    });
    expect(listRes.isError).toBeFalsy();
    const listData = parseContent(listRes);
    const foundParent = listData.pages.find((p: { title: string }) => p.title === "Parent Page");
    expect(foundParent).toBeDefined();
    expect(foundParent.headings).toContain("Section One");
    expect(foundParent.headings).toContain("Section Two");

    // 4. create_note with parent -> path is "Parent / Child"
    const subRes = await client.callTool({
      name: "create_note",
      arguments: {
        title: "Child Page",
        parent: "Parent Page",
        markdown: "Sub page content",
      },
    });
    expect(subRes.isError).toBeFalsy();
    const subData = parseContent(subRes);
    expect(subData.path).toBe("Parent Page / Child Page");

    // 5. append_to_note under a heading
    const appendRes = await client.callTool({
      name: "append_to_note",
      arguments: {
        note: "Parent Page",
        underHeading: "Section One",
        markdown: "- Appended bullet point",
      },
    });
    expect(appendRes.isError).toBeFalsy();

    // Verify get_note has appended item
    const getUpdatedRes = await client.callTool({
      name: "get_note",
      arguments: { note: "Parent Page" },
    });
    const updatedNote = parseContent(getUpdatedRes);
    expect(updatedNote.markdown).toContain("- Appended bullet point");

    // 6. replace_note_section with stale expectedUpdatedAt returns conflict: stale
    const replaceRes = await client.callTool({
      name: "replace_note_section",
      arguments: {
        note: "Parent Page",
        heading: "Section One",
        markdown: "New section content",
        expectedUpdatedAt: parentUpdatedAt, // stale timestamp before append
      },
    });
    expect(replaceRes.isError).toBe(true);
    const replaceContent = (replaceRes as { content?: Array<{ type: string; text?: string }> }).content;
    const replaceErrText = replaceContent?.[0]?.text ?? "";
    expect(replaceErrText).toContain("conflict: stale");

    await client.close();

    // 7. Key without notes:write doesn't see write tools
    const readSecret = await createTestAgentKey("Canvas Reader", ["notes:read"]);
    const readClient = new Client({ name: "read-client", version: "1.0.0" });
    const readTransport = new StreamableHTTPClientTransport(new URL(`${baseURL}/api/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${readSecret}`,
        },
      },
    });
    await readClient.connect(readTransport);
    const readTools = await readClient.listTools();
    const readToolNames = readTools.tools.map((t) => t.name);

    expect(readToolNames).toContain("list_notes");
    expect(readToolNames).toContain("get_note");
    expect(readToolNames).not.toContain("create_note");
    expect(readToolNames).not.toContain("append_to_note");
    expect(readToolNames).not.toContain("replace_note_section");
    expect(readToolNames).not.toContain("update_note");

    await readClient.close();
  });

  test("Case 8: V11 fixes (invalid_input mapping, scopes, SDK validation, LIKE escaping, ambiguity)", async ({ baseURL }) => {
    type ToolRes = { isError?: boolean; content?: Array<{ type: string; text?: string }> };
    const textOf = (r: unknown) => (r as ToolRes).content?.[0]?.text ?? "";
    const connect = async (secret: string) => {
      const c = new Client({ name: "v11-client", version: "1.0.0" });
      await c.connect(
        new StreamableHTTPClientTransport(new URL(`${baseURL}/api/mcp`), {
          requestInit: { headers: { Authorization: `Bearer ${secret}` } },
        })
      );
      return c;
    };
    const call = (c: Client, name: string, args: Record<string, unknown>) =>
      c.callTool({ name, arguments: args });

    const secret = await createTestAgentKey("V11 Agent", [
      "tasks:read",
      "tasks:write",
      "money:read",
      "money:write",
      "renewals:write",
      "notes:read",
      "notes:write",
    ]);
    const client = await connect(secret);

    // Bug 8 + 4 (advertised schema stays informative) via tools/list
    const tools = (await client.listTools()).tools;
    const addExpenseTool = tools.find((t) => t.name === "add_expense")!;
    expect(addExpenseTool.description).toContain("fun, giving or other");
    const props = addExpenseTool.inputSchema.properties as Record<string, { type?: string; enum?: string[] }>;
    expect(Object.keys(props)).toEqual(expect.arrayContaining(["amount", "category", "note", "spentOn"]));
    expect(props.amount.type).toBe("integer");
    expect(props.category.enum).toContain("giving");
    expect(addExpenseTool.inputSchema.required).toEqual(expect.arrayContaining(["amount", "category"]));

    // Bug 1: InvalidInputError -> invalid_input (not server_error)
    const futureExpense = await call(client, "add_expense", { amount: 10, category: "food", spentOn: "2999-01-01" });
    expect(futureExpense.isError).toBe(true);
    expect(textOf(futureExpense)).toMatch(/^invalid_input:/);

    const futureMoney = await call(client, "add_money_entry", {
      personName: "Future Fred",
      kind: "lent",
      amount: 10,
      occurredOn: "2999-01-01",
    });
    expect(futureMoney.isError).toBe(true);
    expect(textOf(futureMoney)).toMatch(/^invalid_input:/);

    const badDate = await call(client, "add_task", { title: "Impossible", day: "2026-13-45" });
    expect(badDate.isError).toBe(true);
    expect(textOf(badDate)).toMatch(/^invalid_input:/);

    const noDate = await call(client, "add_renewal", { name: "No date", category: "subscription", cycle: "monthly" });
    expect(noDate.isError).toBe(true);
    expect(textOf(noDate)).toMatch(/^invalid_input: renewsOn required/);

    const freeRenewal = await call(client, "add_renewal", { name: "Free tier", category: "credit", cycle: "free" });
    expect(freeRenewal.isError).toBeFalsy();
    const renewalId = parseContent(freeRenewal).id as string;

    const toMonthly = await call(client, "update_renewal", { renewalId, cycle: "monthly" });
    expect(toMonthly.isError).toBe(true);
    expect(textOf(toMonthly)).toMatch(/^invalid_input: renewsOn required/);

    // Bug 3: update_note needs expectedUpdatedAt when markdown is given
    const created = await call(client, "create_note", { title: "V11 Page", markdown: "# Hi\n\nBody" });
    expect(created.isError).toBeFalsy();
    const noExpected = await call(client, "update_note", { note: "V11 Page", markdown: "# Replaced" });
    expect(noExpected.isError).toBe(true);
    expect(textOf(noExpected)).toMatch(/^invalid_input: .*expectedUpdatedAt/);
    const renamed = await call(client, "update_note", { note: "V11 Page", title: "V11 Page Renamed" });
    expect(renamed.isError).toBeFalsy();

    // Bug 4: wrong-type input reaches runTool (invalid_input text + audit row)
    const wrongType = await call(client, "add_expense", { amount: "abc", category: "food" });
    expect(wrongType.isError).toBe(true);
    expect(textOf(wrongType)).toMatch(/^invalid_input: amount/);

    // Bug 7 + 8: add_expense returns { expense, summary } at one level, giving is accepted
    const okExpense = await call(client, "add_expense", { amount: 50, category: "giving", note: "zakat" });
    expect(okExpense.isError).toBeFalsy();
    const okBody = parseContent(okExpense);
    expect(okBody.expense.amount).toBe(50);
    expect(okBody.expense.category).toBe("giving");
    expect(okBody.summary.summary).toBeUndefined();
    expect(okBody.summary).toHaveProperty("month");

    // Bug 5: names match literally (_ and % are not wildcards)
    const listA = parseContent(await call(client, "create_list", { name: "a_c" }));
    await call(client, "create_list", { name: "abc" });
    const item = await call(client, "add_list_item", { list: "a_c", title: "Underscore item" });
    expect(item.isError).toBeFalsy();
    expect(parseContent(item).listId).toBe(listA.id);

    await call(client, "add_money_entry", { personName: "Rim", kind: "lent", amount: 10 });
    const wildcard = await call(client, "get_person_history", { personName: "R_m" });
    expect(wildcard.isError).toBe(true);
    expect(textOf(wildcard)).toMatch(/^not_found:/);

    // Bug 6: two open payments with the same title -> conflict: ambiguous (ids: ...)
    const p1 = parseContent(await call(client, "add_payment_todo", { title: "Donation", amount: 100 }));
    const p2 = parseContent(await call(client, "add_payment_todo", { title: "Donation", amount: 200 }));
    const ambiguous = await call(client, "mark_payment_paid", { todo: "donation" });
    expect(ambiguous.isError).toBe(true);
    const ambText = textOf(ambiguous);
    expect(ambText).toMatch(/^conflict: ambiguous \(ids: /);
    expect(ambText).toContain(p1.id);
    expect(ambText).toContain(p2.id);

    // Past dates keep the documented past_date text (not invalid_input)
    const pastAdd = await call(client, "add_task", { title: "Old", day: "2020-01-01" });
    expect(pastAdd.isError).toBe(true);
    expect(textOf(pastAdd)).toMatch(/^past_date:/);
    const todayTask = parseContent(await call(client, "add_task", { title: "Move me" }));
    const pastMove = await call(client, "move_task", { taskId: todayTask.id, day: "2020-01-01" });
    expect(pastMove.isError).toBe(true);
    expect(textOf(pastMove)).toMatch(/^past_date:/);

    // '*' is not a wildcard: a new person is created, and '*' finds no payment
    const rimId = parseContent(await call(client, "add_money_entry", { personName: "Rim", kind: "lent", amount: 5 })).person.id;
    const starPerson = parseContent(await call(client, "add_money_entry", { personName: "R*", kind: "lent", amount: 5 })).person;
    expect(starPerson.name).toBe("R*");
    expect(starPerson.id).not.toBe(rimId);
    const starPay = await call(client, "mark_payment_paid", { todo: "*" });
    expect(starPay.isError).toBe(true);
    expect(textOf(starPay)).toMatch(/^not_found:/);

    await client.close();

    // Audit: invalid input is logged, no server_error anywhere
    const admin = getAdminClient();
    const { data: rows } = await admin.from("agent_audit").select("tool, result, error").eq("user_id", e2eUserId);
    const expenseErrors = rows!.filter((r) => r.tool === "add_expense" && r.result === "error");
    expect(expenseErrors).toHaveLength(2);
    expect(expenseErrors.every((r) => r.error?.startsWith("invalid_input:"))).toBe(true);
    expect(rows!.some((r) => r.error === "server_error")).toBe(false);

    // Bug 2: schedule_item needs only trackers:write
    const trackerSecret = await createTestAgentKey("V11 Tracker Writer", ["trackers:write"]);
    const trackerClient = await connect(trackerSecret);
    const tracker = parseContent(
      await call(trackerClient, "create_tracker", { name: "V11 Tracker", items: [{ title: "Item one" }] })
    );
    const { data: itemRows } = await admin
      .from("tracker_items")
      .select("id")
      .eq("user_id", e2eUserId)
      .eq("tracker_id", tracker.id);
    const scheduled = await call(trackerClient, "schedule_item", { itemId: itemRows![0].id, day: "tomorrow" });
    expect(scheduled.isError).toBeFalsy();
    const scheduledBody = parseContent(scheduled);
    expect(scheduledBody.task.id).toBeDefined();
    expect(scheduledBody.task.task).toBeUndefined();
    const { data: linkedTasks } = await admin
      .from("tasks")
      .select("title")
      .eq("user_id", e2eUserId)
      .eq("tracker_item_id", itemRows![0].id);
    expect(linkedTasks).toHaveLength(1);
    expect(linkedTasks![0].title).toContain("Item one");
    const pastSchedule = await call(trackerClient, "schedule_item", { itemId: itemRows![0].id, day: "2020-01-01" });
    expect(pastSchedule.isError).toBe(true);
    expect(textOf(pastSchedule)).toMatch(/^past_date:/);
    await trackerClient.close();
  });

  test("Case 9: V12 read tools (list_expenses, get_iou_reminder, get_activity) and the activity:read scope", async ({ baseURL }) => {
    type ToolRes = { isError?: boolean; content?: Array<{ type: string; text?: string }> };
    const textOf = (r: unknown) => (r as ToolRes).content?.[0]?.text ?? "";
    const connect = async (secret: string) => {
      const c = new Client({ name: "v12-client", version: "1.0.0" });
      await c.connect(
        new StreamableHTTPClientTransport(new URL(`${baseURL}/api/mcp`), {
          requestInit: { headers: { Authorization: `Bearer ${secret}` } },
        })
      );
      return c;
    };
    const call = (c: Client, name: string, args: Record<string, unknown> = {}) =>
      c.callTool({ name, arguments: args });

    const secret = await createTestAgentKey("V12 Agent", ["money:read", "money:write", "activity:read"]);
    const client = await connect(secret);

    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toEqual(expect.arrayContaining(["list_expenses", "get_iou_reminder", "get_activity"]));

    // Month helpers based on the app's own "today" so the test works at month boundaries
    const today = parseContent(await call(client, "whoami")).today as string;
    const currentMonth = today.slice(0, 7);
    const [y, m] = currentMonth.split("-").map(Number);
    const past = new Date(Date.UTC(y, m - 1 - 2, 10));
    const pastMonth = `${past.getUTCFullYear()}-${String(past.getUTCMonth() + 1).padStart(2, "0")}`;

    await call(client, "add_expense", { amount: 300, category: "bills", note: "Old internet", spentOn: `${pastMonth}-10` });
    await call(client, "add_expense", { amount: 120, category: "food", note: "Lunch biryani" });
    await call(client, "add_expense", { amount: 40, category: "transport", note: "Rickshaw" });

    // default = this month
    const cur = parseContent(await call(client, "list_expenses"));
    expect(cur.month).toBe(currentMonth);
    expect(cur.expenses.map((e: { note: string }) => e.note).sort()).toEqual(["Lunch biryani", "Rickshaw"]);
    expect(cur.total).toBe(160);
    expect(cur.count).toBe(2);
    expect(cur.truncated).toBe(false);

    // past month
    const old = parseContent(await call(client, "list_expenses", { month: pastMonth }));
    expect(old.expenses).toHaveLength(1);
    expect(old.expenses[0].note).toBe("Old internet");
    expect(old.total).toBe(300);

    // search (all time when no month), category filter, limit
    const found = parseContent(await call(client, "list_expenses", { query: "internet" }));
    expect(found.month).toBeNull();
    expect(found.expenses).toHaveLength(1);
    const cat = parseContent(await call(client, "list_expenses", { category: "transport" }));
    expect(cat.expenses).toHaveLength(1);
    expect(cat.expenses[0].category).toBe("transport");
    const limited = parseContent(await call(client, "list_expenses", { limit: 1 }));
    expect(limited.expenses).toHaveLength(1);
    expect(limited.truncated).toBe(true);
    expect(limited.total).toBe(160);

    // month + query together
    const monthQuery = parseContent(await call(client, "list_expenses", { month: currentMonth, query: "biryani" }));
    expect(monthQuery.expenses).toHaveLength(1);
    const pastQuery = parseContent(await call(client, "list_expenses", { month: pastMonth, query: "biryani" }));
    expect(pastQuery.expenses).toHaveLength(0);

    // future / malformed month
    const future = await call(client, "list_expenses", { month: "2999-01" });
    expect(future.isError).toBe(true);
    expect(textOf(future)).toMatch(/^invalid_input:/);
    const badMonth = await call(client, "list_expenses", { month: "last month" });
    expect(badMonth.isError).toBe(true);
    expect(textOf(badMonth)).toMatch(/^invalid_input:/);

    // get_iou_reminder
    await call(client, "add_money_entry", { personName: "Rim", kind: "lent", amount: 100 });
    const reminder = parseContent(await call(client, "get_iou_reminder", { personName: "rim" }));
    expect(reminder.person.name).toBe("Rim");
    expect(reminder.person.balance).toBe(100);
    expect(reminder.text).toContain("Rim");
    const wildcard = await call(client, "get_iou_reminder", { personName: "R*" });
    expect(wildcard.isError).toBe(true);
    expect(textOf(wildcard)).toMatch(/^not_found:/);
    await call(client, "add_money_entry", { personName: "Rim", kind: "received", amount: 100 });
    const settled = await call(client, "get_iou_reminder", { personName: "Rim" });
    expect(settled.isError).toBe(true);
    expect(textOf(settled)).toMatch(/^conflict: already_settled/);

    // get_activity: newest first, no args, filters
    const act = parseContent(await call(client, "get_activity", { limit: 5 }));
    expect(act.entries).toHaveLength(5);
    expect(Object.keys(act.entries[0]).sort()).toEqual(
      expect.arrayContaining(["at", "durationMs", "keyName", "result", "summary", "tool"])
    );
    expect(act.entries[0]).not.toHaveProperty("args");
    expect(act.entries[0].tool).toBe("get_iou_reminder");
    expect(act.entries[0].error).toMatch(/^conflict/);
    const byKey = parseContent(await call(client, "get_activity", { keyName: "V12 Agent", limit: 100 }));
    expect(byKey.entries.every((e: { keyName: string }) => e.keyName === "V12 Agent")).toBe(true);
    const ci = parseContent(await call(client, "get_activity", { keyName: "v12 agent", limit: 100 }));
    expect(ci.entries.length).toBeGreaterThan(0);
    const none = parseContent(await call(client, "get_activity", { keyName: "Nobody" }));
    expect(none.entries).toEqual([]);
    const later = parseContent(await call(client, "get_activity", { since: "2999-01-01T00:00:00Z" }));
    expect(later.entries).toEqual([]);
    const badLimit = await call(client, "get_activity", { limit: 500 });
    expect(badLimit.isError).toBe(true);
    expect(textOf(badLimit)).toMatch(/^invalid_input:/);
    await client.close();

    // A money:read key without activity:read neither sees nor can call get_activity, and cannot write
    const noActivity = await connect(await createTestAgentKey("V12 No Activity", ["money:read"]));
    const names = (await noActivity.listTools()).tools.map((t) => t.name);
    expect(names).toContain("list_expenses");
    expect(names).toContain("get_iou_reminder");
    expect(names).not.toContain("get_activity");
    expect(names).not.toContain("add_expense");
    let blocked = false;
    try {
      const r = await call(noActivity, "get_activity");
      blocked = r.isError === true;
    } catch {
      blocked = true;
    }
    expect(blocked).toBe(true);
    let writeBlocked = false;
    try {
      const r = await call(noActivity, "add_expense", { amount: 5, category: "food" });
      writeBlocked = r.isError === true;
    } catch {
      writeBlocked = true;
    }
    expect(writeBlocked).toBe(true);
    await noActivity.close();

    // A tasks:read + activity:read key must not see the money rows written by the V12 agent
    const tasksActivity = await connect(await createTestAgentKey("V12 Tasks Activity", ["tasks:read", "activity:read"]));
    await call(tasksActivity, "get_board");
    const visible = parseContent(await call(tasksActivity, "get_activity", { limit: 100 }));
    const seenTools = new Set(visible.entries.map((e: { tool: string }) => e.tool));
    expect(seenTools.has("get_board")).toBe(true);
    for (const t of ["add_money_entry", "add_expense", "list_expenses", "get_iou_reminder"]) {
      expect(seenTools.has(t)).toBe(false);
    }
    await tasksActivity.close();

    // A tasks-only key sees none of the three
    const tasksOnly = await connect(await createTestAgentKey("V12 Tasks Only", ["tasks:read"]));
    const taskNames = (await tasksOnly.listTools()).tools.map((t) => t.name);
    for (const n of ["list_expenses", "get_iou_reminder", "get_activity"]) expect(taskNames).not.toContain(n);
    await tasksOnly.close();
  });
});
