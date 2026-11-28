import type { APIRequestContext } from "@playwright/test";

/**
 * Deletes every task of the e2e user (board columns, older unfinished, and list items).
 *
 * Why: the e2e user's data is not reset between runs. Today and each list card only show
 * their first 4 tasks, so a task added by a test is hidden behind "See more" as soon as
 * earlier runs or specs left 4+ tasks behind. Tests that look for the task they just added
 * must start from an empty board. Uses the owner session routes only.
 */
export async function clearAllTasks(request: APIRequestContext) {
  // Destructive: only against a local server unless explicitly allowed.
  const baseURL = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000";
  const host = new URL(baseURL).hostname;
  if (!["localhost", "127.0.0.1", "[::1]", "::1"].includes(host) && process.env.E2E_ALLOW_REMOTE !== "1") {
    throw new Error(`clearAllTasks refuses to run against ${host}; set E2E_ALLOW_REMOTE=1 to allow it.`);
  }
  const ids: string[] = [];

  const boardRes = await request.get("/api/board");
  if (boardRes.ok()) {
    const board = await boardRes.json();
    for (const col of Object.values(board.columns ?? {})) {
      for (const t of col as { id: string }[]) ids.push(t.id);
    }
    for (const t of board.olderUnfinished ?? []) ids.push(t.id);
  }

  const listsRes = await request.get("/api/lists");
  if (listsRes.ok()) {
    const data = await listsRes.json();
    for (const l of data.lists ?? []) {
      for (const t of [...(l.open ?? []), ...(l.done ?? [])]) ids.push(t.id);
    }
  }

  for (const id of new Set(ids)) {
    await request.delete(`/api/tasks/${id}`);
  }
}
