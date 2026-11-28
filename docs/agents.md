# Connecting AI Agents to Life Dashboard

Life Dashboard exposes a remote Model Context Protocol (MCP) server at `/api/mcp` using the official Streamable HTTP transport. This document explains how Muhammad Rony's agents (**Antigravity**, **Claude Code**, and **Muse**) connect, authenticate, and interact with the system safely.

---

## 1. Server Architecture & Endpoints

- **Primary Production URL**: `https://dashboard.rhrony05.me/api/mcp`
- **Fallback / Vercel URL**: `https://life-rony.vercel.app/api/mcp`
- **Protocol**: Model Context Protocol (MCP) standard over stateless Streamable HTTP.
- **Authentication**: `Authorization: Bearer ld_<43_characters>`
- **Safety Boundary**: Agents operate under scoped permissions and rate limits (120 calls/minute, 3,000 calls/day). Agents can do everything Rony does in the app. Deleting needs a separate delete scope per area, which is never on by default and which Rony switches on or off per key (section 5).

---

## 2. Generating an API Key

1. Log into Life Dashboard as owner (`muhammadrony147@gmail.com`).
2. Navigate to **Settings** (`/settings`) → **API Keys**.
3. Click **New key**.
4. Type or select the agent's preset name (e.g. `Antigravity`, `Muse`, or `Claude Code`).
5. Choose appropriate scopes (new keys default to read-only).
6. Click **Create key** and copy the revealed secret (`ld_...`). The raw secret is shown **only once** and never stored in plain text.

---

## 3. Client Configuration

### A. Google Antigravity
Add to your project's `.gemini/antigravity/mcp_config.json` (or workspace configuration):

```json
{
  "mcpServers": {
    "life-dashboard": {
      "serverUrl": "https://dashboard.rhrony05.me/api/mcp",
      "headers": {
        "Authorization": "Bearer ld_YOUR_ANTIGRAVITY_KEY"
      }
    }
  }
}
```

### B. Claude Code
Run in your terminal:

```bash
claude mcp add --transport http life-dashboard https://dashboard.rhrony05.me/api/mcp --header "Authorization: Bearer ld_YOUR_CLAUDE_CODE_KEY"
```

### C. Muse / Generic Streamable HTTP Clients
Configure in your agent's settings or MCP connection manager:
- **Server URL**: `https://dashboard.rhrony05.me/api/mcp`
- **Transport**: `Streamable HTTP`
- **Headers**:
  - `Authorization`: `Bearer ld_YOUR_MUSE_KEY`
  - `Content-Type`: `application/json`

---

## 4. Recommended Agent Scopes

| Agent | Purpose | Recommended Scopes |
|---|---|---|
| **Muse** | Daily planning, habits, money logging, renewals, quick links and notes (every read + write scope) | `tasks:read`, `tasks:write`, `trackers:read`, `trackers:write`, `money:read`, `money:write`, `renewals:read`, `renewals:write`, `links:read`, `links:write`, `notes:read`, `notes:write`, `activity:read` |
| **Antigravity** | Architecture, trackers, automation, system tasks | `tasks:read`, `tasks:write`, `trackers:read`, `trackers:write`, `renewals:read`, `renewals:write`, `money:read`, `links:read`, `activity:read` |
| **Claude Code** | Terminal coding, task execution, tracker updates | `tasks:read`, `tasks:write`, `trackers:read`, `trackers:write`, `renewals:read`, `renewals:write`, `money:read`, `links:read`, `activity:read` |

No preset includes a delete scope, not even Muse's. Delete is a separate, deliberate step (section 5).

---

## 5. Giving an Agent Delete Permission

Each area has its own delete scope. A delete scope gives only the delete tools of that area: it does not give read or write, and read or write never give delete.

| Delete scope | Tools it adds |
|---|---|
| `tasks:delete` | `delete_task`, `delete_list` (with every item in it), `clear_done_in_list` |
| `trackers:delete` | `delete_tracker` (with all its items), `delete_tracker_item` |
| `money:delete` | `delete_money_entry`, `delete_person` (with all their entries), `delete_expense`, `delete_payment_todo` |
| `renewals:delete` | `delete_renewal` |
| `links:delete` | `delete_link` |
| `notes:delete` | `delete_note` (with all its sub-pages and images) |

**How Rony switches it on (or off):**
1. Open **Settings** → **API keys** and find the agent's key (e.g. Muse).
2. Edit its scopes, tick the delete scope you want (they are in their own red "Allow deleting" group), and save. The same key keeps working: nothing to copy or paste again.
3. The agent sees the new delete tools on its **next** request. Untick the scope and save to take the permission away; that also applies on the next request.

Behind the scenes this is `PATCH /api/keys/[id]` with the key's new scope list (`.agent/04-API.md`). A revoked key can't be changed; make a new key instead.

> **Safety warning.** Deletes are **permanent**: there is no Undo and no trash, and deleting a list, tracker, person or page also deletes everything inside it. Only give a delete scope to an agent you trust, only for the area it needs, and preferably only for as long as you need it. Tell the agent exactly what to delete. Every delete shows in **Settings → Activity** in red, with what was deleted (for example `delete_expense ৳120 food "biryani"`), so check it after the agent is done.

Paste this line into the agent's instructions when you give it a delete scope:

```text
You may delete items in Rony's Life Dashboard only when Rony clearly asks you to delete that specific item. Deletes are permanent. Before deleting, look the item up (list/get tools) and name it back to Rony; for a list, tracker, person or page, also say what is inside it that will be deleted too.
```

---

## 6. Agent Operating Rules & Best Practices

1. **Call `whoami` First**: Verify which agent identity, permissions, and user ID you are operating under.
2. **Never Invent IDs**: Always retrieve IDs from `get_board`, `list_tasks`, `get_tracker`, or `list_notes` before calling update tools.
3. **Delete only when Rony clearly asks**: delete tools appear only if Rony gave your key a delete scope (section 5). Deletes are permanent (there is no undo). Without the scope, ask Rony to delete it in the app.
4. **Dates are in Asia/Dhaka**: When scheduling or querying tasks, use calendar dates in `Asia/Dhaka` (`YYYY-MM-DD`). Never move tasks backwards into the past.
5. **Rate Limits**: Requests are capped at 120 tool calls per rolling 60 seconds and 3,000 per rolling 24 hours. Cache board state where possible.
6. **Use the batch tools**: `add_tasks` (up to 20 tasks) and `add_expenses` (up to 20 expenses) count as one call. Valid items are created in order; bad ones come back in `failed` with their index, so resend only those.
7. **Preview imports**: call `import_ious` with `dryRun: true` first and show Rony the parsed lines; then call it again without `dryRun`. People who already exist and lines with errors are skipped, like in the app's Import dialog.
8. **Quick links** need the `links:write` scope (`add_link`, `update_link`).

---

## 7. Ready-to-Paste Routine: Muse's NeetCode 150 Routine

Paste this prompt directly into Muse's system instructions or daily cron trigger:

```text
You have access to Rony's Life Dashboard via the `life-dashboard` MCP server.
You are responsible for managing his daily NeetCode 150 progress.

Daily Routine:
1. Every morning at 11:00 AM (Asia/Dhaka):
   - Call `get_tracker` for tracker "NeetCode 150".
   - Find the next two items whose status is "todo".
   - Call `schedule_item` for each item with `day: "today"`.
   - Remind Rony in chat: "Today's 2 NeetCode problems have been added to your Today board."

2. When Rony tells you "Done" or confirms he finished a problem:
   - Call `set_item_status` with `itemId` and `status: "done"`.
   - Confirm to Rony with the problem name and updated tracker progress percentage.
```
