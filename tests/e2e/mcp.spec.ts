import { test, expect } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createTestAgentKey } from "../helpers/agent-key";
import { resetUserData, getE2EUserId } from "../helpers/reset";
import { getAdminClient } from "@/lib/supabase/admin";
import { updateKeyScopes } from "@/lib/services/keys";
import type { Ctx } from "@/lib/ctx";
import type { Scope } from "@/lib/schemas";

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

  test("Case 6: rate limit 120 per 60 s (121st call blocked) and 3000 per 24 h (counted past 1000 rows)", async ({ baseURL }) => {
    const admin = getAdminClient();
    type ToolRes = { isError?: boolean; content?: Array<{ type: string; text?: string }> };
    const textOf = (r: unknown) => (r as ToolRes).content?.[0]?.text ?? "";
    const connect = async (secret: string) => {
      const c = new Client({ name: "speed-client", version: "1.0.0" });
      await c.connect(
        new StreamableHTTPClientTransport(new URL(`${baseURL}/api/mcp`), {
          requestInit: { headers: { Authorization: `Bearer ${secret}` } },
        })
      );
      return c;
    };
    const keyIdOf = async (name: string) => {
      const { data } = await admin
        .from("api_keys")
        .select("id")
        .eq("user_id", e2eUserId)
        .eq("name", name)
        .is("revoked_at", null)
        .single();
      return data!.id as string;
    };
    // Earlier calls of a key, written straight into agent_audit (ageS(i) = seconds ago of row i)
    const seedCalls = async (keyName: string, count: number, ageS: (i: number) => number) => {
      const keyId = await keyIdOf(keyName);
      const nowMs = Date.now();
      const rows = Array.from({ length: count }, (_, i) => ({
        user_id: e2eUserId,
        key_id: keyId,
        key_name: keyName,
        tool: "whoami",
        result: "ok",
        summary: "whoami",
        args: {},
        duration_ms: 1,
        created_at: new Date(nowMs - ageS(i) * 1000).toISOString(),
      }));
      for (let i = 0; i < rows.length; i += 1000) {
        const { error } = await admin.from("agent_audit").insert(rows.slice(i, i + 1000));
        expect(error).toBeNull();
      }
    };

    // 1. Minute window: 110 earlier calls in the last ~45 s, then 10 real ones (the 111th–120th) are ok,
    //    and the 121st is rate_limited.
    const speedy = await connect(await createTestAgentKey("Speedy Agent", ["tasks:read"]));
    await seedCalls("Speedy Agent", 110, (i) => 5 + i * 0.4);
    for (let i = 0; i < 10; i++) {
      const res = await speedy.callTool({ name: "whoami", arguments: {} });
      expect(res.isError).toBeFalsy();
    }
    const limited = await speedy.callTool({ name: "whoami", arguments: {} });
    expect(limited.isError).toBe(true);
    expect(textOf(limited)).toMatch(/^rate_limited: try again in \d+ seconds$/);
    const retry = Number(textOf(limited).match(/(\d+) seconds/)![1]);
    expect(retry).toBeGreaterThanOrEqual(1);
    expect(retry).toBeLessThanOrEqual(60);
    await speedy.close();

    // 2. Day window: 2999 earlier calls spread from 2 h to 20 h ago (far more than PostgREST's
    //    1000-row page). The 3000th call is ok, the 3001st is blocked until the oldest one leaves
    //    the 24 h window (about 4 h).
    const daily = await connect(await createTestAgentKey("Daily Agent", ["tasks:read"]));
    await seedCalls("Daily Agent", 2999, (i) => 7200 + (i * 64800) / 2998);
    const ok3000 = await daily.callTool({ name: "whoami", arguments: {} });
    expect(ok3000.isError).toBeFalsy();
    const blocked = await daily.callTool({ name: "whoami", arguments: {} });
    expect(blocked.isError).toBe(true);
    const dayRetry = Number(textOf(blocked).match(/^rate_limited: try again in (\d+) seconds$/)![1]);
    // 86400 − 72000 = 14400 s, minus the few seconds the test took
    expect(dayRetry).toBeGreaterThan(14000);
    expect(dayRetry).toBeLessThanOrEqual(14400);
    await daily.close();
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

  test("Case 10: V13 write tools (today, trackers, money, links, batches) and read-only denial", async ({ baseURL }) => {
    test.setTimeout(180_000); // ~90 tool calls against a dev server
    type ToolRes = { isError?: boolean; content?: Array<{ type: string; text?: string }> };
    const textOf = (r: unknown) => (r as ToolRes).content?.[0]?.text ?? "";
    const connect = async (secret: string) => {
      const c = new Client({ name: "v13-client", version: "1.0.0" });
      await c.connect(
        new StreamableHTTPClientTransport(new URL(`${baseURL}/api/mcp`), {
          requestInit: { headers: { Authorization: `Bearer ${secret}` } },
        })
      );
      return c;
    };
    let calls = 0; // the main key stays well under 120 calls per minute
    const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
      calls++;
      return c.callTool({ name, arguments: args });
    };
    const ok = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
      const res = await call(c, name, args);
      expect(res.isError, `${name}: ${textOf(res)}`).toBeFalsy();
      return parseContent(res);
    };
    const fails = async (c: Client, name: string, args: Record<string, unknown>, prefix: RegExp) => {
      const res = await call(c, name, args);
      expect(res.isError, `${name} should fail`).toBe(true);
      expect(textOf(res)).toMatch(prefix);
    };
    const MISSING = "00000000-0000-4000-8000-000000000000";
    const admin = getAdminClient();
    const KEY = "V13 Muse";

    const client = await connect(
      await createTestAgentKey(KEY, [
        "tasks:read",
        "tasks:write",
        "trackers:read",
        "trackers:write",
        "money:read",
        "money:write",
        "links:read",
        "links:write",
      ])
    );

    const NEW_TOOLS = [
      "move_unfinished",
      "reorder_task",
      "rename_list",
      "reorder_list",
      "add_tasks",
      "update_tracker",
      "update_tracker_item",
      "update_money_entry",
      "settle_person",
      "rename_person",
      "import_ious",
      "update_expense",
      "set_budget",
      "update_payment_todo",
      "undo_payment_paid",
      "add_expenses",
      "add_link",
      "update_link",
    ];
    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(NEW_TOOLS));
    // Batch tools advertise the real item shape
    const addTasksTool = tools.find((t) => t.name === "add_tasks")!;
    const tasksProp = (addTasksTool.inputSchema.properties as Record<string, { maxItems?: number; items?: { properties?: object } }>).tasks;
    expect(tasksProp.maxItems).toBe(20);
    expect(Object.keys(tasksProp.items!.properties!)).toEqual(expect.arrayContaining(["title", "note", "day"]));

    const today = (await ok(client, "whoami")).today as string;
    const [ty, tm, td] = today.split("-").map(Number);
    const daysAgo = (n: number) => new Date(Date.UTC(ty, tm - 1, td - n)).toISOString().slice(0, 10);

    // ── Today ──
    // add_tasks: valid items are created in order, bad ones are reported by index
    const batch = await ok(client, "add_tasks", {
      tasks: [
        { title: "Batch A" },
        { title: "" },
        { title: "Batch C", day: "tomorrow" },
        { title: "Too old", day: "2020-01-01" },
      ],
    });
    expect(batch.created.map((c: { index: number; task: { title: string } }) => [c.index, c.task.title])).toEqual([
      [0, "Batch A"],
      [2, "Batch C"],
    ]);
    expect(batch.failed).toHaveLength(2);
    expect(batch.failed[0].index).toBe(1);
    expect(batch.failed[0].error).toMatch(/^invalid_input: title/);
    expect(batch.failed[1]).toEqual({ index: 3, error: "past_date: use today or later" });
    const batchA = batch.created[0].task;
    await fails(
      client,
      "add_tasks",
      { tasks: Array.from({ length: 21 }, (_, i) => ({ title: `T${i}` })) },
      /^invalid_input: tasks/
    );

    // move_unfinished: two unfinished tasks from older days come to today (a done one stays)
    const { error: seedErr } = await admin.from("tasks").insert([
      { user_id: e2eUserId, title: "Old one", due_on: daysAgo(2), position: 1 },
      { user_id: e2eUserId, title: "Old two", due_on: daysAgo(1), position: 1 },
      { user_id: e2eUserId, title: "Old done", due_on: daysAgo(1), position: 2, done_at: new Date().toISOString() },
    ]);
    expect(seedErr).toBeNull();
    expect(await ok(client, "move_unfinished")).toEqual({ moved: 2 });
    expect(await ok(client, "move_unfinished")).toEqual({ moved: 0 });
    const todayTitles = async () =>
      ((await ok(client, "list_tasks", { day: "today" })).tasks as { title: string; done: boolean }[])
        .filter((t) => !t.done)
        .map((t) => t.title);
    expect(await todayTitles()).toEqual(["Batch A", "Old one", "Old two"]);

    // reorder_task: one place down, then back up; unknown id → not_found
    await ok(client, "reorder_task", { taskId: batchA.id, direction: "down" });
    expect(await todayTitles()).toEqual(["Old one", "Batch A", "Old two"]);
    await ok(client, "reorder_task", { taskId: batchA.id, direction: "up" });
    expect(await todayTitles()).toEqual(["Batch A", "Old one", "Old two"]);
    await fails(client, "reorder_task", { taskId: MISSING, direction: "up" }, /^not_found:/);
    await fails(client, "reorder_task", { taskId: batchA.id, direction: "left" }, /^invalid_input: direction/);

    // rename_list / reorder_list (by name, case-insensitive)
    await ok(client, "create_list", { name: "Later" });
    await ok(client, "create_list", { name: "Week" });
    const renamed = await ok(client, "rename_list", { list: "later", name: "To do later" });
    expect(renamed.name).toBe("To do later");
    await fails(client, "rename_list", { list: "To do later", name: "week" }, /^conflict:/);
    await fails(client, "rename_list", { list: "Nope", name: "X" }, /^not_found:/);
    await ok(client, "reorder_list", { list: "Week", direction: "up" });
    const lists = (await ok(client, "get_lists")).lists as { name: string }[];
    expect(lists.map((l) => l.name)).toEqual(["Week", "To do later"]);

    // ── Trackers ──
    const tracker = await ok(client, "create_tracker", { name: "V13 Tracker", items: [{ title: "Two Sum" }] });
    const itemId = (await ok(client, "get_tracker", { trackerId: tracker.id })).groups[0].items[0].id as string;
    const archived = await ok(client, "update_tracker", {
      trackerId: tracker.id,
      name: "V13 Tracker Renamed",
      description: "LeetCode basics",
      archived: true,
    });
    expect(archived).toMatchObject({ name: "V13 Tracker Renamed", description: "LeetCode basics", archived: true });
    expect((await ok(client, "list_trackers")).trackers).toHaveLength(0);
    expect((await ok(client, "update_tracker", { trackerId: tracker.id, archived: false })).archived).toBe(false);
    await fails(client, "update_tracker", { trackerId: tracker.id }, /^invalid_input: Give at least one field/);
    await fails(client, "update_tracker", { trackerId: MISSING, name: "X" }, /^not_found:/);
    const item = await ok(client, "update_tracker_item", {
      itemId,
      title: "Two Sum (easy)",
      url: "https://leetcode.com/problems/two-sum/",
      note: "hash map",
      groupName: "Arrays",
    });
    expect(item).toMatchObject({ title: "Two Sum (easy)", groupName: "Arrays", note: "hash map", status: "todo" });
    await fails(client, "update_tracker_item", { itemId, url: "ftp://x" }, /^invalid_input: url/);
    // status stays in set_item_status: it is not an input here
    await fails(client, "update_tracker_item", { itemId, status: "done" }, /^invalid_input: Give at least one field/);

    // ── Money ──
    const lent = await ok(client, "add_money_entry", { personName: "Rafi", kind: "lent", amount: 500 });
    const fixed = await ok(client, "update_money_entry", { entryId: lent.entry.id, amount: 450, note: "lunch" });
    expect(fixed.entry).toMatchObject({ amount: 450, note: "lunch" });
    expect(fixed.person.balance).toBe(450);
    await fails(client, "update_money_entry", { entryId: lent.entry.id, occurredOn: "2999-01-01" }, /^invalid_input:/);
    await fails(client, "update_money_entry", { entryId: MISSING, amount: 1 }, /^not_found:/);

    expect((await ok(client, "rename_person", { personName: "rafi", newName: "Rafi Khan" })).name).toBe("Rafi Khan");
    await ok(client, "add_money_entry", { personName: "Saimun", kind: "lent", amount: 10 });
    await fails(client, "rename_person", { personName: "Rafi Khan", newName: "saimun" }, /^conflict:/);
    await fails(client, "rename_person", { personName: "Nobody", newName: "X" }, /^not_found:/);

    const settled = await ok(client, "settle_person", { personName: "Rafi Khan" });
    expect(settled.person.balance).toBe(0);
    expect(settled.entry).toMatchObject({ kind: "received", amount: 450 });
    await fails(client, "settle_person", { personName: "Rafi Khan" }, /^conflict: already_settled/);
    await fails(client, "settle_person", { personName: "Nobody" }, /^not_found:/);

    // import_ious: dryRun previews and writes nothing; the real import skips errors and existing people
    const text = "Juman dibe-280 tk\nRafi Khan dibe 100\nhello";
    const preview = await ok(client, "import_ious", { text, dryRun: true });
    expect(preview.lines).toHaveLength(3);
    expect(preview.lines[0]).toMatchObject({ name: "Juman", direction: "owes_me", balance: 280, existing: null });
    expect(preview.lines[1].existing).not.toBeNull();
    expect(preview.lines[2].error).toBe("no_amount");
    const { data: noJuman } = await admin.from("people").select("id").eq("user_id", e2eUserId).eq("name", "Juman");
    expect(noJuman).toHaveLength(0);
    expect(await ok(client, "import_ious", { text })).toEqual({ people: 1, entries: 1 });
    const people = (await ok(client, "get_balances")).people as { id: string; name: string; balance: number }[];
    expect(people.find((p) => p.name === "Juman")?.balance).toBe(280);
    expect(people.find((p) => p.name === "Rafi Khan")?.balance).toBe(0);
    await fails(client, "import_ious", { text: "" }, /^invalid_input: text/);

    // add_expenses: one call, partial failure
    const expBatch = await ok(client, "add_expenses", {
      expenses: [
        { amount: 120, category: "food", note: "lunch" },
        { amount: -5, category: "food" },
        { amount: 50, category: "transport", spentOn: "2999-01-01" },
      ],
    });
    expect(expBatch.created).toHaveLength(1);
    expect(expBatch.created[0].index).toBe(0);
    expect(expBatch.created[0].expense).toMatchObject({ amount: 120, category: "food" });
    expect(expBatch.failed.map((f: { index: number }) => f.index)).toEqual([1, 2]);
    expect(expBatch.failed.every((f: { error: string }) => f.error.startsWith("invalid_input:"))).toBe(true);
    expect(expBatch.summary.today).toBe(120);
    const expenseId = expBatch.created[0].expense.id as string;

    const updatedExp = await ok(client, "update_expense", { expenseId, amount: 150, category: "fun" });
    expect(updatedExp.expense).toMatchObject({ amount: 150, category: "fun" });
    expect(updatedExp.summary.today).toBe(150);
    await fails(client, "update_expense", { expenseId: MISSING, amount: 1 }, /^not_found:/);
    await fails(client, "update_expense", { expenseId, spentOn: "2999-01-01" }, /^invalid_input:/);

    expect((await ok(client, "set_budget", { amount: 15000 })).budget).toBe(15000);
    await fails(client, "set_budget", { amount: 0 }, /^invalid_input: amount/);
    expect((await ok(client, "set_budget", { amount: null })).budget).toBeNull();

    // payment todos: update, pay, undo
    const todo = await ok(client, "add_payment_todo", { title: "Mahfil", amount: 500 });
    const changed = await ok(client, "update_payment_todo", { todoId: todo.id, amount: 600, dueOn: today, note: "LED" });
    expect(changed).toMatchObject({ amount: 600, dueOn: today, note: "LED" });
    await fails(client, "update_payment_todo", { todoId: MISSING, amount: 1 }, /^not_found:/);
    await ok(client, "mark_payment_paid", { todo: todo.id });
    const undone = await ok(client, "undo_payment_paid", { todoId: todo.id });
    expect(undone.todo).toMatchObject({ id: todo.id, paidOn: null });
    expect(undone.summary.today).toBe(150); // the 600 spending entry is gone again
    await fails(client, "undo_payment_paid", { todoId: todo.id }, /^invalid_input:/);
    await fails(client, "undo_payment_paid", { todoId: MISSING }, /^not_found:/);

    // ── Links ──
    const link = await ok(client, "add_link", { title: "GitHub", url: "https://github.com/rhrony05", icon: "github" });
    expect(link).toMatchObject({ title: "GitHub", icon: "github" });
    await fails(client, "add_link", { title: "Bad", url: "https://x.dev", icon: "rocket" }, /^invalid_input: icon/);
    await fails(client, "add_link", { title: "Bad", url: "ftp://x.dev" }, /^invalid_input: url/);
    expect((await ok(client, "update_link", { linkId: link.id, title: "GH" })).title).toBe("GH");
    await fails(client, "update_link", { linkId: MISSING, title: "X" }, /^not_found:/);
    const { error: linkSeedErr } = await admin.from("links").insert(
      Array.from({ length: 11 }, (_, i) => ({
        user_id: e2eUserId,
        title: `Seed ${i}`,
        url: `https://example.com/${i}`,
        icon: "link",
        position: 10 + i,
      }))
    );
    expect(linkSeedErr).toBeNull();
    await fails(client, "add_link", { title: "13th", url: "https://example.com/13" }, /^conflict: limit_reached/);

    expect(calls).toBeLessThan(120);
    await client.close();

    // created_by is the key name on everything the key wrote
    const by = (rows: { created_by: string }[] | null) => [...new Set((rows ?? []).map((r) => r.created_by))];
    expect(by((await admin.from("tasks").select("created_by").eq("id", batchA.id)).data)).toEqual([KEY]);
    expect(by((await admin.from("task_lists").select("created_by").eq("user_id", e2eUserId)).data)).toEqual([KEY]);
    expect(by((await admin.from("expenses").select("created_by").eq("user_id", e2eUserId)).data)).toEqual([KEY]);
    expect(by((await admin.from("payment_todos").select("created_by").eq("id", todo.id)).data)).toEqual([KEY]);
    expect(by((await admin.from("iou_entries").select("created_by").eq("id", settled.entry.id)).data)).toEqual([KEY]);
    const jumanId = people.find((p) => p.name === "Juman")!;
    expect(
      by((await admin.from("iou_entries").select("created_by").eq("person_id", jumanId.id)).data)
    ).toEqual([KEY]);

    // Audit: each batch is ONE row with a count summary; no server_error anywhere
    const { data: rows } = await admin
      .from("agent_audit")
      .select("tool, result, summary, error, key_name")
      .eq("user_id", e2eUserId)
      .order("id", { ascending: true });
    const batchRows = rows!.filter((r) => r.tool === "add_tasks");
    expect(batchRows).toHaveLength(2);
    expect(batchRows[0]).toMatchObject({ result: "ok", summary: "add_tasks 2 tasks (2 failed)" });
    expect(batchRows[1].result).toBe("error");
    expect(rows!.filter((r) => r.tool === "add_expenses").map((r) => r.summary)).toEqual([
      "add_expenses 1 expenses (2 failed)",
    ]);
    expect(rows!.some((r) => r.error === "server_error")).toBe(false);
    for (const t of NEW_TOOLS) expect(rows!.some((r) => r.tool === t && r.result === "ok")).toBe(true);

    // A read-only key sees none of the new write tools and cannot call them
    const reader = await connect(
      await createTestAgentKey("V13 Reader", ["tasks:read", "trackers:read", "money:read", "links:read"])
    );
    const readerTools = (await reader.listTools()).tools.map((t) => t.name);
    for (const t of NEW_TOOLS) expect(readerTools).not.toContain(t);
    for (const [name, args] of [
      ["add_link", { title: "X", url: "https://x.dev" }],
      ["add_tasks", { tasks: [{ title: "X" }] }],
      ["set_budget", { amount: 1 }],
      ["move_unfinished", {}],
    ] as const) {
      let blocked = false;
      try {
        const r = await reader.callTool({ name, arguments: args });
        blocked = r.isError === true;
      } catch {
        blocked = true;
      }
      expect(blocked, `${name} must be blocked for a read-only key`).toBe(true);
    }
    expect((await reader.callTool({ name: "list_links", arguments: {} })).isError).toBeFalsy();
    await reader.close();
    const { data: lateLinks } = await admin.from("links").select("title").eq("user_id", e2eUserId).eq("title", "X");
    expect(lateLinks).toHaveLength(0);
    const { data: budgetRow } = await admin
      .from("user_settings")
      .select("monthly_budget_bdt")
      .eq("user_id", e2eUserId)
      .maybeSingle();
    expect(budgetRow?.monthly_budget_bdt ?? null).toBeNull();

    // Write includes read: a money:write-only key can use write tools whose services read balances
    // or the spending summary, but read tools are still not listed for it.
    const writer = await connect(await createTestAgentKey("V13 Money Writer", ["money:write"]));
    const writerTools = (await writer.listTools()).tools.map((t) => t.name);
    expect(writerTools).toContain("update_money_entry");
    expect(writerTools).not.toContain("get_balances");
    const wEntry = await ok(writer, "add_money_entry", { personName: "Writer Pal", kind: "lent", amount: 200 });
    const wFixed = await ok(writer, "update_money_entry", { entryId: wEntry.entry.id, amount: 250 });
    expect(wFixed.person.balance).toBe(250);
    const wExpense = await ok(writer, "add_expense", { amount: 30, category: "food" });
    expect(wExpense.summary).toHaveProperty("month");
    expect((await ok(writer, "settle_person", { personName: "Writer Pal" })).person.balance).toBe(0);
    await writer.close();
  });

  test("Case 11: V14 delete scopes (hidden by default, owner switches them on and off per key)", async ({ baseURL, request }) => {
    test.setTimeout(180_000);
    type ToolRes = { isError?: boolean; content?: Array<{ type: string; text?: string }> };
    const textOf = (r: unknown) => (r as ToolRes).content?.[0]?.text ?? "";
    const admin = getAdminClient();
    const KEY = "V14 Muse";
    const DELETE_TOOLS = [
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
    ];
    const READ_WRITE: Scope[] = [
      "tasks:read", "tasks:write", "trackers:read", "trackers:write", "money:read", "money:write",
      "renewals:read", "renewals:write", "links:read", "links:write", "notes:read", "notes:write",
      "activity:read",
    ];
    const ownerCtx: Ctx = { db: admin, userId: e2eUserId, actor: { type: "owner", email: "e2e" } };

    // The owner route is owner-only: no session → 401.
    const unauth = await request.patch(`${baseURL}/api/keys/00000000-0000-4000-8000-000000000000`, {
      data: { scopes: ["money:delete"] },
    });
    expect(unauth.status()).toBe(401);

    const secret = await createTestAgentKey(KEY, READ_WRITE); // every read + write scope (the Muse preset)
    const { data: keyRow } = await admin
      .from("api_keys")
      .select("id")
      .eq("user_id", e2eUserId)
      .eq("name", KEY)
      .single();
    const keyId = keyRow!.id as string;

    const client = new Client({ name: "v14-client", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${baseURL}/api/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${secret}` } },
      })
    );
    const toolNames = async () => (await client.listTools()).tools.map((t) => t.name);
    const ok = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await client.callTool({ name, arguments: args });
      expect(res.isError, `${name}: ${textOf(res)}`).toBeFalsy();
      return parseContent(res);
    };
    const blocked = async (name: string, args: Record<string, unknown>) => {
      try {
        const r = await client.callTool({ name, arguments: args });
        return r.isError === true;
      } catch {
        return true;
      }
    };
    const expenseIds = async () =>
      ((await admin.from("expenses").select("id").eq("user_id", e2eUserId)).data || []).map((r) => r.id);

    // 1. No delete scope: none of the 12 delete tools is listed, and calling one deletes nothing.
    let names = await toolNames();
    for (const t of DELETE_TOOLS) expect(names).not.toContain(t);
    const keep = (await ok("add_expense", { amount: 80, category: "transport" })).expense;
    const gone = (await ok("add_expense", { amount: 120, category: "food", note: "biryani" })).expense;
    expect(await blocked("delete_expense", { expenseId: gone.id })).toBe(true);
    expect((await expenseIds()).sort()).toEqual([keep.id, gone.id].sort());

    // 2. Owner switches money:delete on (the PATCH /api/keys/[id] service) → the very next call sees it.
    await updateKeyScopes(ownerCtx, keyId, { scopes: [...READ_WRITE, "money:delete"] });
    names = await toolNames();
    for (const t of ["delete_money_entry", "delete_person", "delete_expense", "delete_payment_todo"]) {
      expect(names).toContain(t);
    }
    for (const t of ["delete_task", "delete_note", "delete_link", "delete_renewal", "delete_tracker"]) {
      expect(names).not.toContain(t);
    }
    const del = await ok("delete_expense", { expenseId: gone.id });
    expect(del.deleted).toMatchObject({ id: gone.id, amount: 120, category: "food", note: "biryani" });
    expect(await expenseIds()).toEqual([keep.id]); // exactly that row
    const again = await client.callTool({ name: "delete_expense", arguments: { expenseId: gone.id } });
    expect(again.isError).toBe(true);
    expect(textOf(again)).toMatch(/^not_found:/);
    const { data: auditRows } = await admin
      .from("agent_audit")
      .select("summary")
      .eq("user_id", e2eUserId)
      .eq("tool", "delete_expense")
      .eq("result", "ok");
    expect(auditRows?.map((r) => r.summary)).toEqual(['delete_expense ৳120 food "biryani"']);

    // 3. Owner switches it off again → the next call can't see or use it.
    await updateKeyScopes(ownerCtx, keyId, { scopes: READ_WRITE });
    expect(await toolNames()).not.toContain("delete_expense");
    expect(await blocked("delete_expense", { expenseId: keep.id })).toBe(true);
    expect(await expenseIds()).toEqual([keep.id]);

    // 4. One delete tool per family, with every delete scope on.
    await updateKeyScopes(ownerCtx, keyId, {
      scopes: [...READ_WRITE, "tasks:delete", "trackers:delete", "money:delete", "renewals:delete", "links:delete", "notes:delete"],
    });
    names = await toolNames();
    for (const t of DELETE_TOOLS) expect(names).toContain(t);

    const task = await ok("add_task", { title: "V14 throwaway" });
    expect((await ok("delete_task", { taskId: task.id })).deleted.title).toBe("V14 throwaway");
    const missing = await client.callTool({ name: "delete_task", arguments: { taskId: task.id } });
    expect(textOf(missing)).toMatch(/^not_found:/);

    await ok("create_list", { name: "V14 List" });
    const doneItem = await ok("add_list_item", { list: "V14 List", title: "Done one" });
    await ok("add_list_item", { list: "V14 List", title: "Open one" });
    await ok("complete_task", { taskId: doneItem.id });
    const cleared = await ok("clear_done_in_list", { list: "v14 list" });
    expect(cleared.deleted).toBe(1);
    expect(cleared.list.name).toBe("V14 List");
    expect((await ok("delete_list", { list: "V14 List" })).deleted).toMatchObject({ name: "V14 List", items: 1 });

    const tracker = await ok("create_tracker", { name: "V14 Tracker", items: [{ title: "A" }, { title: "B" }] });
    const trackerFull = await ok("get_tracker", { trackerId: tracker.id });
    const trackerItems: { id: string; title: string }[] = trackerFull.groups.flatMap(
      (g: { items: { id: string; title: string }[] }) => g.items
    );
    const itemA = trackerItems.find((i) => i.title === "A")!;
    expect((await ok("delete_tracker_item", { itemId: itemA.id })).deleted.title).toBe("A");
    expect((await ok("delete_tracker", { trackerId: tracker.id })).deleted).toMatchObject({ name: "V14 Tracker", items: 1 });

    const { entry } = await ok("add_money_entry", { personName: "V14 Pal", kind: "lent", amount: 300, note: "tea" });
    await ok("add_money_entry", { personName: "V14 Pal", kind: "lent", amount: 50 });
    expect((await ok("delete_money_entry", { entryId: entry.id })).deleted).toMatchObject({ personName: "V14 Pal", amount: 300 });
    expect((await ok("delete_person", { personName: "v14 pal" })).deleted).toMatchObject({ name: "V14 Pal", entries: 1 });
    const todo = await ok("add_payment_todo", { title: "V14 Gift", amount: 500 });
    expect((await ok("delete_payment_todo", { todoId: todo.id })).deleted).toMatchObject({ title: "V14 Gift", amount: 500 });

    const renewal = await ok("add_renewal", {
      name: "V14 Hosting",
      category: "hosting",
      amount: 5,
      currency: "USD",
      cycle: "monthly",
      renewsOn: "2026-12-30",
    });
    expect((await ok("delete_renewal", { renewalId: renewal.id })).deleted.name).toBe("V14 Hosting");

    const link = await ok("add_link", { title: "V14 Link", url: "https://example.com/v14" });
    expect((await ok("delete_link", { linkId: link.id })).deleted.title).toBe("V14 Link");

    await ok("create_note", { title: "V14 Parent", markdown: "# Top" });
    await ok("create_note", { title: "V14 Child", markdown: "child", parent: "V14 Parent" });
    expect((await ok("delete_note", { note: "V14 Parent" })).deleted).toMatchObject({
      title: "V14 Parent",
      path: "V14 Parent",
      subPages: 1,
    });

    // Nothing of these is left, the first expense is untouched, and the Activity log says what went.
    for (const table of ["tasks", "task_lists", "trackers", "tracker_items", "people", "iou_entries", "payment_todos", "renewals", "links", "notes"] as const) {
      const { data } = await admin.from(table).select("id").eq("user_id", e2eUserId);
      expect(data, table).toHaveLength(0);
    }
    expect(await expenseIds()).toEqual([keep.id]);
    const { data: deleteRows } = await admin
      .from("agent_audit")
      .select("summary")
      .eq("user_id", e2eUserId)
      .eq("result", "ok")
      .in("tool", DELETE_TOOLS);
    const summaries = (deleteRows || []).map((r) => r.summary);
    for (const s of [
      'delete_task "V14 throwaway"',
      'clear_done_in_list "V14 List" (1 done)',
      'delete_list "V14 List" (1 item)',
      'delete_tracker_item "A"',
      'delete_tracker "V14 Tracker" (1 item)',
      'delete_money_entry V14 Pal lent ৳300 "tea"',
      'delete_person "V14 Pal" (1 entry)',
      'delete_payment_todo "V14 Gift" ৳500',
      'delete_renewal "V14 Hosting"',
      'delete_link "V14 Link"',
      'delete_note "V14 Parent" (+1 sub-page)',
    ]) {
      expect(summaries).toContain(s);
    }

    // get_activity shows the delete rows to this key (it holds scopes of every family).
    const activity = await ok("get_activity", { limit: 100 });
    expect(activity.entries.some((e: { tool: string }) => e.tool === "delete_note")).toBe(true);

    await client.close();
  });
});
