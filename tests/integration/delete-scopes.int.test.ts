import { describe, it, expect, beforeEach } from "vitest";
import { getAdminClient } from "@/lib/supabase/admin";
import { resetUserData, getE2EUserId } from "../helpers/reset";
import { Ctx, ScopeError } from "@/lib/ctx";
import { createKey, revokeKey, updateKeyScopes, listKeys } from "@/lib/services/keys";
import { UpdateKeyScopesSchema, Scope } from "@/lib/schemas";
import { createExpense, deleteExpense, deleteExpenseRow } from "@/lib/services/spending";
import { createEntry, deleteEntry, deletePerson } from "@/lib/services/money";
import {
  createPaymentTodo,
  markPaymentPaid,
  undoPaymentPaid,
  deletePaymentTodo,
} from "@/lib/services/payment-todos";
import { createRenewal, deleteRenewal } from "@/lib/services/renewals";
import { createTask, deleteTask } from "@/lib/services/tasks";
import { createList, deleteList, clearDone } from "@/lib/services/lists";
import { createLink, deleteLink } from "@/lib/services/links";
import { createTracker, deleteTracker } from "@/lib/services/trackers";
import { createNote, deleteNote, deleteNoteForAgent } from "@/lib/services/notes";
import { ConflictError, NotFoundError } from "@/lib/errors";

// V14: delete scopes (05 §3) and PATCH /api/keys/[id] (04 Agents).
describe("V14 delete scopes (Integration)", () => {
  let e2eUserId: string;
  let admin: ReturnType<typeof getAdminClient>;
  let ownerCtx: Ctx;
  const agent = (scopes: Scope[], userId?: string): Ctx => ({
    db: admin,
    userId: userId ?? e2eUserId,
    actor: { type: "agent", keyId: "00000000-0000-0000-0000-0000000000d1", name: "Muse", scopes },
  });

  beforeEach(async () => {
    admin = getAdminClient();
    e2eUserId = await getE2EUserId();
    await resetUserData(e2eUserId);
    ownerCtx = {
      db: admin,
      userId: e2eUserId,
      actor: { type: "owner", email: process.env.E2E_EMAIL || "e2e+vocab@gmail.com" },
    };
  });

  describe("updateKeyScopes", () => {
    it("owner switches money:delete on and off an active key; never returns key_hash", async () => {
      const { key } = await createKey(ownerCtx, { name: "Muse", scopes: ["money:read", "money:write"] });
      expect(key.scopes).not.toContain("money:delete");

      const on = await updateKeyScopes(ownerCtx, key.id, {
        scopes: ["money:read", "money:write", "money:delete", "money:delete"],
      });
      expect(on.scopes).toEqual(["money:read", "money:write", "money:delete"]); // deduped
      expect((on as unknown as { key_hash?: string }).key_hash).toBeUndefined();
      const { data: row } = await admin.from("api_keys").select("scopes").eq("id", key.id).single();
      expect(row?.scopes).toEqual(["money:read", "money:write", "money:delete"]);

      const off = await updateKeyScopes(ownerCtx, key.id, { scopes: ["money:read", "money:write"] });
      expect(off.scopes).toEqual(["money:read", "money:write"]);
      expect((await listKeys(ownerCtx))[0].scopes).toEqual(["money:read", "money:write"]);
    });

    it("rejects a revoked key (409 revoked), an unknown key (404) and an agent caller", async () => {
      const { key } = await createKey(ownerCtx, { name: "Old", scopes: ["tasks:read"] });
      await revokeKey(ownerCtx, key.id);
      await expect(updateKeyScopes(ownerCtx, key.id, { scopes: ["tasks:delete"] })).rejects.toThrow(
        ConflictError
      );
      const { data: row } = await admin.from("api_keys").select("scopes").eq("id", key.id).single();
      expect(row?.scopes).toEqual(["tasks:read"]);

      await expect(
        updateKeyScopes(ownerCtx, "00000000-0000-0000-0000-00000000dead", { scopes: ["tasks:read"] })
      ).rejects.toThrow(NotFoundError);

      const { key: live } = await createKey(ownerCtx, { name: "Live", scopes: ["tasks:read"] });
      const allScopes = agent(["tasks:read", "tasks:write", "tasks:delete", "activity:read"]);
      await expect(updateKeyScopes(allScopes, live.id, { scopes: ["tasks:delete"] })).rejects.toThrow(
        ScopeError
      );
      const { data: liveRow } = await admin.from("api_keys").select("scopes").eq("id", live.id).single();
      expect(liveRow?.scopes).toEqual(["tasks:read"]);
    });

    it("the route schema rejects unknown scopes and an empty list, and dedupes", () => {
      expect(UpdateKeyScopesSchema.safeParse({ scopes: ["money:nuke"] }).success).toBe(false);
      expect(UpdateKeyScopesSchema.safeParse({ scopes: [] }).success).toBe(false);
      expect(UpdateKeyScopesSchema.safeParse({}).success).toBe(false);
      expect(UpdateKeyScopesSchema.parse({ scopes: ["links:delete", "links:delete"] }).scopes).toEqual([
        "links:delete",
      ]);
    });
  });

  describe("delete services need the family's :delete scope", () => {
    it("deleteExpense: ScopeError without money:delete; with it, exactly one row of its own user", async () => {
      const keep = await createExpense(ownerCtx, { amount: 80, category: "transport" });
      const gone = await createExpense(ownerCtx, { amount: 120, category: "food", note: "biryani" });

      // read + write is not enough
      const rw = agent(["money:read", "money:write"]);
      await expect(deleteExpenseRow(rw, gone.expense.id)).rejects.toThrow(ScopeError);
      await expect(deleteExpense(rw, gone.expense.id)).rejects.toThrow(ScopeError);

      // a delete-only key of ANOTHER user deletes nothing of this user's
      const stranger = agent(["money:delete"], "00000000-0000-0000-0000-00000000beef");
      expect(await deleteExpenseRow(stranger, gone.expense.id)).toBeNull();

      let { data: rows } = await admin.from("expenses").select("id").eq("user_id", e2eUserId);
      expect(rows).toHaveLength(2);

      // money:delete alone (no read, no write) deletes exactly that row and says what it was
      const deleter = agent(["money:delete"]);
      const deleted = await deleteExpenseRow(deleter, gone.expense.id);
      expect(deleted).toMatchObject({ id: gone.expense.id, amount: 120, category: "food", note: "biryani" });
      ({ data: rows } = await admin.from("expenses").select("id").eq("user_id", e2eUserId));
      expect(rows?.map((r) => r.id)).toEqual([keep.expense.id]);

      // gone already → null (the tool reports not_found; the owner route stays idempotent)
      expect(await deleteExpenseRow(deleter, gone.expense.id)).toBeNull();
    });

    it("undoPaymentPaid still works with money:write only (its inline delete is part of the Undo)", async () => {
      const writer = agent(["money:write"]);
      const todo = await createPaymentTodo(writer, { title: "Home", amount: 3000, category: "giving" });
      const paid = await markPaymentPaid(writer, todo.id);
      const undone = await undoPaymentPaid(writer, todo.id);
      expect(undone.todo.paidOn).toBeNull();
      const { data: exp } = await admin.from("expenses").select("id").eq("id", paid.expense.id);
      expect(exp).toHaveLength(0);

      // but deleting the todo itself needs money:delete
      await expect(deletePaymentTodo(writer, todo.id)).rejects.toThrow(ScopeError);
      const removed = await deletePaymentTodo(agent(["money:delete"]), todo.id);
      expect(removed).toMatchObject({ title: "Home", amount: 3000 });
    });

    it("deleteEntry / deletePerson report the person and the entries that went", async () => {
      const { entry } = await createEntry(ownerCtx, { personName: "Rafi", kind: "lent", amount: 500, note: "lunch" });
      await createEntry(ownerCtx, { personName: "Rafi", kind: "received", amount: 200 });

      await expect(deleteEntry(agent(["money:write"]), entry.id)).rejects.toThrow(ScopeError);
      const deleter = agent(["money:delete"]);
      expect(await deleteEntry(deleter, entry.id)).toMatchObject({
        personName: "Rafi",
        kind: "lent",
        amount: 500,
        note: "lunch",
      });

      await expect(deletePerson(agent(["money:write"]), entry.personId)).rejects.toThrow(ScopeError);
      expect(await deletePerson(deleter, entry.personId)).toMatchObject({ name: "Rafi", entries: 1 });
      const { data: left } = await admin.from("iou_entries").select("id").eq("user_id", e2eUserId);
      expect(left).toHaveLength(0);
    });

    it("deleteRenewal: the old hard agent block is now renewals:delete", async () => {
      const r = await createRenewal(ownerCtx, {
        name: "Vercel Pro",
        category: "hosting",
        amount: 20,
        currency: "USD",
        cycle: "monthly",
        renewsOn: "2026-12-20",
        autoRenew: true,
      });
      await expect(deleteRenewal(agent(["renewals:read", "renewals:write"]), r.id)).rejects.toThrow(ScopeError);
      expect(await deleteRenewal(agent(["renewals:delete"]), r.id)).toEqual({ id: r.id, name: "Vercel Pro" });
      expect(await deleteRenewal(ownerCtx, r.id)).toBeNull(); // owner: idempotent
    });

    it("tasks, lists, trackers, links and notes each need their own :delete scope", async () => {
      const task = await createTask(ownerCtx, { title: "Buy milk", dueOn: "today" });
      await expect(deleteTask(agent(["tasks:write"]), task.id)).rejects.toThrow(ScopeError);
      await expect(deleteTask(agent(["money:delete"]), task.id)).rejects.toThrow(ScopeError);
      expect(await deleteTask(agent(["tasks:delete"]), task.id)).toEqual({ id: task.id, title: "Buy milk" });

      const list = await createList(ownerCtx, { name: "Later" });
      const item = await createTask(ownerCtx, { title: "Read", listId: list.id });
      await createTask(ownerCtx, { title: "Write", listId: list.id });
      await admin.from("tasks").update({ done_at: new Date().toISOString() }).eq("id", item.id);
      await expect(clearDone(agent(["tasks:write"]), list.id)).rejects.toThrow(ScopeError);
      expect(await clearDone(agent(["tasks:delete"]), list.id)).toEqual({ deleted: 1 });
      await expect(deleteList(agent(["tasks:write"]), list.id)).rejects.toThrow(ScopeError);
      expect(await deleteList(agent(["tasks:delete"]), list.id)).toEqual({ id: list.id, name: "Later", items: 1 });
      const { data: listTasks } = await admin.from("tasks").select("id").eq("list_id", list.id);
      expect(listTasks).toHaveLength(0);

      const tracker = await createTracker(ownerCtx, { name: "NeetCode", itemsText: "Two Sum\nValid Anagram" });
      await expect(deleteTracker(agent(["trackers:write"]), tracker.id)).rejects.toThrow(ScopeError);
      expect(await deleteTracker(agent(["trackers:delete"]), tracker.id)).toMatchObject({ name: "NeetCode", items: 2 });

      const link = await createLink(ownerCtx, { title: "GitHub", url: "https://github.com" });
      await expect(deleteLink(agent(["links:write"]), link.id)).rejects.toThrow(ScopeError);
      expect(await deleteLink(agent(["links:delete"]), link.id)).toMatchObject({ title: "GitHub" });

      const parent = await createNote(ownerCtx, { title: "DevTools", bodyMd: "" });
      await createNote(ownerCtx, { title: "Backend tips", bodyMd: "", parentId: parent.id });
      await expect(deleteNote(agent(["notes:write"]), parent.id)).rejects.toThrow(ScopeError);
      expect(await deleteNoteForAgent(agent(["notes:delete"]), "devtools")).toMatchObject({
        title: "DevTools",
        path: "DevTools",
        subPages: 1,
      });
      const { data: notesLeft } = await admin.from("notes").select("id").eq("user_id", e2eUserId);
      expect(notesLeft).toHaveLength(0);
    });
  });
});
