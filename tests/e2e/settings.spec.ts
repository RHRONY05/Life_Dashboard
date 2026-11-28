import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";

test.describe("Settings E2E", () => {
  const outboxDir = path.resolve(process.cwd(), "tests/.outbox");

  test.beforeEach(async ({ request }) => {
    // 1. Delete all quick links
    const linksRes = await request.get("/api/links");
    if (linksRes.ok()) {
      const data = await linksRes.json();
      for (const l of data.links || []) {
        await request.delete(`/api/links/${l.id}`);
      }
    }

    // 2. Revoke any active keys
    const keysRes = await request.get("/api/keys");
    if (keysRes.ok()) {
      const data = await keysRes.json();
      for (const k of data.keys || []) {
        if (!k.revokedAt) {
          await request.post(`/api/keys/${k.id}/revoke`);
        }
      }
    }

    // 3. Clear outbox directory
    if (fs.existsSync(outboxDir)) {
      const files = fs.readdirSync(outboxDir);
      for (const f of files) {
        fs.unlinkSync(path.join(outboxDir, f));
      }
    }
  });

  test("desktop: creates key, verifies show-once snippets, confirms close, revokes key, adds quick link visible on Today, and sends test email", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Desktop test");

    await page.goto("/settings");
    await page.waitForLoadState("networkidle");

    // ── 1. Create API Key ──
    await page.getByRole("button", { name: /new key/i }).first().click();
    const dialog = page.locator(".dialog").first();
    await expect(dialog).toBeVisible();

    await dialog.getByPlaceholder(/e\.g\. Muse/i).fill("Test agent");

    // Ensure tasks:write is enabled
    // Scope grid rows: Tasks is the first data row (div:has-text('Tasks'))
    // Click the Write check button for Tasks
    const tasksWriteBtn = dialog.locator(".scope-grid > div:nth-child(6) button");
    await tasksWriteBtn.click();

    await dialog.getByRole("button", { name: "Create key" }).click();

    // ── 2. Show-once dialog ──
    await expect(dialog.getByText("Key for Test agent")).toBeVisible();
    await expect(
      dialog.getByText("Copy this key now. You won't see it again.")
    ).toBeVisible();

    // Check key format
    const secretCode = dialog.locator(".secret code");
    await expect(secretCode).toBeVisible();
    const secretText = await secretCode.textContent();
    expect(secretText).toMatch(/^ld_[A-Za-z0-9_-]{43}$/);
    const prefix = secretText!.slice(0, 11);

    // Check snippet tabs
    await expect(dialog.getByRole("button", { name: "Antigravity" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Claude Code" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Other" })).toBeVisible();

    // Switch to Claude Code tab
    await dialog.getByRole("button", { name: "Claude Code" }).click();
    await expect(dialog.locator(".snippet")).toContainText("claude mcp add");

    // Click Done to attempt closing
    await dialog.getByRole("button", { name: "Done" }).click();

    // Confirm dialog should appear
    const confirmDialog = page.locator(".dialog").last();
    await expect(confirmDialog.getByText("Did you copy the key?")).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Yes, close" }).click();

    // Both dialogs should now be closed
    await expect(page.locator(".dialog")).not.toBeVisible();

    // Key table should now list the key with its prefix
    const row = page.locator("tr", { hasText: prefix });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Test agent");
    await expect(row.locator(".scope.w", { hasText: "tasks rw" })).toBeVisible();

    // ── 3. Revoke Key ──
    await row.getByRole("button", { name: "Revoke" }).click();
    const revokeModal = page.locator(".dialog");
    await expect(revokeModal.getByText("Revoke Test agent's key?")).toBeVisible();
    await revokeModal.getByRole("button", { name: "Revoke" }).click();
    await expect(revokeModal).not.toBeVisible();

    // Row becomes greyed / has text revoked and no Edit permissions action
    await expect(row).toHaveClass(/revoked/);
    await expect(row).toContainText("revoked");
    await expect(
      row.getByRole("button", { name: "Edit permissions" })
    ).toHaveCount(0);

    // ── 4. Quick links: Add link ──
    await page.getByRole("button", { name: /add link/i }).click();
    const linkModal = page.locator(".dialog");
    await expect(linkModal.getByText("Add link")).toBeVisible();

    await linkModal.getByPlaceholder(/e\.g\. Portfolio/i).fill("My Portfolio");
    await linkModal.getByPlaceholder("https://").fill("https://rhrony05.me");
    // Select globe icon
    await linkModal.getByRole("button", { name: "globe" }).click();
    await linkModal.getByRole("button", { name: "Save" }).click();
    await expect(linkModal).not.toBeVisible();

    // Link is visible in Settings
    await expect(page.locator(".lrow", { hasText: "My Portfolio" })).toBeVisible();

    // Navigate to Today and check that the link appears on the rail
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    const linkTile = page.locator('a[href="https://rhrony05.me"]', {
      hasText: "My Portfolio",
    });
    await expect(linkTile).toBeVisible();

    // ── 5. Email reminders: Send test email ──
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "Send test email" }).click();
    await expect(page.getByText("Sent. Check your inbox.")).toBeVisible();

    // Verify outbox file
    const files = fs.readdirSync(outboxDir);
    expect(files.length).toBeGreaterThanOrEqual(1);
    const content = JSON.parse(
      fs.readFileSync(path.join(outboxDir, files[0]), "utf8")
    );
    expect(content.subject).toContain("Life Dashboard test email");
  });

  test("mobile: creates key and adds quick link", async ({ page, isMobile }) => {
    test.skip(!isMobile, "Mobile test");

    await page.goto("/settings");
    await page.waitForLoadState("networkidle");

    // Add quick link on mobile
    await page.getByRole("button", { name: /add link/i }).click();
    const linkModal = page.locator(".dialog");
    await expect(linkModal).toBeVisible();

    await linkModal.getByPlaceholder(/e\.g\. Portfolio/i).fill("Vocab");
    await linkModal.getByPlaceholder("https://").fill("https://vocab.rhrony05.me");
    await linkModal.getByRole("button", { name: "book-open" }).click();
    await linkModal.getByRole("button", { name: "Save" }).click();
    await expect(linkModal).not.toBeVisible();

    await expect(page.getByText("Vocab", { exact: true })).toBeVisible();
  });

  test("desktop: edits key permissions (enable money:delete with confirm, reopen, disable) and passes axe a11y", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Desktop test");

    const screenshotsDir = path.resolve(process.cwd(), "docs/screenshots/v14");
    const captureScreenshots = process.env.CAPTURE_V14_SCREENSHOTS === "1";
    if (captureScreenshots) {
      fs.mkdirSync(screenshotsDir, { recursive: true });
    }

    await page.goto("/settings");
    await page.waitForLoadState("networkidle");

    // 1. Create a key with no delete scopes
    await page.getByRole("button", { name: /new key/i }).first().click();
    const createDialog = page.locator(".dialog").first();
    await expect(createDialog).toBeVisible();

    // Allow deleting is collapsed by default and stale copy is gone
    const createDeleteToggle = createDialog.getByRole("button", {
      name: /allow deleting/i,
    });
    await expect(createDeleteToggle).toHaveAttribute("aria-expanded", "false");
    await expect(
      createDialog.getByText("Agents can never delete anything.")
    ).toHaveCount(0);

    // Selecting a preset never checks delete scopes
    await createDialog.getByRole("button", { name: "Muse", exact: true }).click();
    await expect(createDeleteToggle).toHaveAttribute("aria-expanded", "false");
    await createDialog.getByPlaceholder(/e\.g\. Muse/i).fill("Perm agent");
    await createDialog.getByRole("button", { name: "Create key" }).click();

    const secretText = await createDialog.locator(".secret code").textContent();
    expect(secretText).toMatch(/^ld_[A-Za-z0-9_-]{43}$/);
    const prefix = secretText!.slice(0, 11);

    await createDialog.getByRole("button", { name: "Done" }).click();
    await page
      .locator(".dialog")
      .last()
      .getByRole("button", { name: "Yes, close" })
      .click();
    await expect(page.locator(".dialog")).not.toBeVisible();

    // Row has no delete chips
    const row = page.locator("tr", { hasText: prefix });
    await expect(row).toBeVisible();
    await expect(row.locator('[data-scope-kind="delete"]')).toHaveCount(0);
    await expect(row).not.toContainText(" del");

    // 2. Open Edit permissions, expand Allow deleting, check a11y, enable money:delete
    await row.getByRole("button", { name: "Edit permissions" }).click();
    const editDialog = page.locator("[role='dialog']").first();
    await expect(editDialog).toBeVisible();
    await expect(
      editDialog.getByText("Edit permissions · Perm agent")
    ).toBeVisible();

    const editDeleteToggle = editDialog.getByRole("button", {
      name: /allow deleting/i,
    });
    await expect(editDeleteToggle).toHaveAttribute("aria-expanded", "false");
    await editDeleteToggle.click();
    await expect(editDeleteToggle).toHaveAttribute("aria-expanded", "true");
    await expect(
      editDialog.getByText(
        "Deleting is permanent. Only turn this on for an assistant you trust, and only for what it really needs."
      )
    ).toBeVisible();

    const moneyDelBox = editDialog.getByRole("checkbox", {
      name: "Money delete scope",
    });
    await expect(moneyDelBox).toHaveAttribute("aria-checked", "false");
    await moneyDelBox.click();
    await expect(moneyDelBox).toHaveAttribute("aria-checked", "true");

    // Axe a11y audit of the edit permissions dialog
    const axeResults = await new AxeBuilder({ page })
      .include("[role='dialog']")
      .disableRules(["color-contrast"])
      .analyze();
    const serious = axeResults.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious"
    );
    expect(serious).toEqual([]);

    if (captureScreenshots) {
      await page.screenshot({
        path: path.join(screenshotsDir, "edit-permissions-desktop.png"),
      });
    }

    // 3. Save → confirm step → PATCH succeeds → toast + red chip
    await editDialog.getByRole("button", { name: "Save permissions" }).click();
    const confirmDialog = page.locator("[role='dialog']").last();
    await expect(
      confirmDialog.getByText("Allow Perm agent to delete Money?")
    ).toBeVisible();
    await expect(
      confirmDialog.getByText("This can't be undone for anything it deletes.")
    ).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Allow & save" }).click();

    await expect(page.locator("[role='dialog']")).toHaveCount(0);
    await expect(
      page.getByText("Permissions updated. They apply on the agent's next call.")
    ).toBeVisible();

    const moneyDelChip = row.locator('[data-scope-kind="delete"]', {
      hasText: "money del",
    });
    await expect(moneyDelChip).toBeVisible();

    // 4. Reopen Edit permissions → money:delete is already checked
    await row.getByRole("button", { name: "Edit permissions" }).click();
    const reopenDialog = page.locator("[role='dialog']").first();
    await expect(reopenDialog).toBeVisible();
    const reopenedMoneyDel = reopenDialog.getByRole("checkbox", {
      name: "Money delete scope",
    });
    await expect(reopenedMoneyDel).toBeVisible();
    await expect(reopenedMoneyDel).toHaveAttribute("aria-checked", "true");

    // 5. Disable money:delete → saves directly without confirm → chip gone
    await reopenedMoneyDel.click();
    await expect(reopenedMoneyDel).toHaveAttribute("aria-checked", "false");
    await reopenDialog.getByRole("button", { name: "Save permissions" }).click();

    await expect(page.locator("[role='dialog']")).toHaveCount(0);
    await expect(row.locator('[data-scope-kind="delete"]')).toHaveCount(0);
  });

  test("mobile: edits key permissions (enable money:delete with confirm, reopen, disable) and passes axe a11y", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Mobile test");

    const screenshotsDir = path.resolve(process.cwd(), "docs/screenshots/v14");
    const captureScreenshots = process.env.CAPTURE_V14_SCREENSHOTS === "1";
    if (captureScreenshots) {
      fs.mkdirSync(screenshotsDir, { recursive: true });
    }

    await page.goto("/settings");
    await page.waitForLoadState("networkidle");

    // 1. Create a key with no delete scopes
    await page.getByRole("button", { name: /new key/i }).first().click();
    const createDialog = page.locator("[role='dialog']").first();
    await expect(createDialog).toBeVisible();
    await createDialog.getByPlaceholder(/e\.g\. Muse/i).fill("Mobile agent");
    await createDialog.getByRole("button", { name: "Create key" }).click();

    const secretText = await createDialog.locator(".secret code").textContent();
    expect(secretText).toMatch(/^ld_[A-Za-z0-9_-]{43}$/);
    const prefix = secretText!.slice(0, 11);

    await createDialog.getByRole("button", { name: "Done" }).click();
    await page
      .locator("[role='dialog']")
      .last()
      .getByRole("button", { name: "Yes, close" })
      .click();
    await expect(page.locator("[role='dialog']")).toHaveCount(0);

    // Mobile card has no delete chips
    const card = page.locator(`[data-key-card="${prefix}"]`);
    await expect(card).toBeVisible();
    await expect(card.locator('[data-scope-kind="delete"]')).toHaveCount(0);

    // 2. Open Edit permissions, expand Allow deleting, enable money:delete
    await card.getByRole("button", { name: "Edit permissions" }).click();
    const editDialog = page.locator("[role='dialog']").first();
    await expect(editDialog).toBeVisible();

    const editDeleteToggle = editDialog.getByRole("button", {
      name: /allow deleting/i,
    });
    await expect(editDeleteToggle).toHaveAttribute("aria-expanded", "false");
    await editDeleteToggle.click();

    const moneyDelBox = editDialog.getByRole("checkbox", {
      name: "Money delete scope",
    });
    await moneyDelBox.click();
    await expect(moneyDelBox).toHaveAttribute("aria-checked", "true");

    // Check no horizontal overflow on mobile
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(hasOverflow).toBe(false);

    // Axe a11y audit on mobile edit dialog
    const axeResults = await new AxeBuilder({ page })
      .include("[role='dialog']")
      .disableRules(["color-contrast"])
      .analyze();
    const serious = axeResults.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious"
    );
    expect(serious).toEqual([]);

    if (captureScreenshots) {
      await page.screenshot({
        path: path.join(screenshotsDir, "edit-permissions-mobile.png"),
      });
    }

    // 3. Save → confirm → toast + red chip
    await editDialog.getByRole("button", { name: "Save permissions" }).click();
    const confirmDialog = page.locator("[role='dialog']").last();
    await expect(
      confirmDialog.getByText("Allow Mobile agent to delete Money?")
    ).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Allow & save" }).click();

    await expect(page.locator("[role='dialog']")).toHaveCount(0);
    await expect(
      page.getByText("Permissions updated. They apply on the agent's next call.")
    ).toBeVisible();
    await expect(
      card.locator('[data-scope-kind="delete"]', { hasText: "money del" })
    ).toBeVisible();

    // 4. Reopen → checked → disable → chip gone
    await card.getByRole("button", { name: "Edit permissions" }).click();
    const reopenDialog = page.locator("[role='dialog']").first();
    const reopenedMoneyDel = reopenDialog.getByRole("checkbox", {
      name: "Money delete scope",
    });
    await expect(reopenedMoneyDel).toHaveAttribute("aria-checked", "true");
    await reopenedMoneyDel.click();
    await reopenDialog.getByRole("button", { name: "Save permissions" }).click();

    await expect(page.locator("[role='dialog']")).toHaveCount(0);
    await expect(card.locator('[data-scope-kind="delete"]')).toHaveCount(0);
  });

  test("shows exactly one visible New key button; create with a delete scope asks for confirmation", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");

    // Exactly one visible "New key" button per breakpoint (no md:hidden vs .btn leak)
    const visibleNewKeys = await page
      .getByRole("button", { name: /new key/i })
      .evaluateAll(
        (els) =>
          els.filter((el) => {
            const r = (el as HTMLElement).getBoundingClientRect();
            const cs = getComputedStyle(el as HTMLElement);
            return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0;
          }).length
      );
    expect(visibleNewKeys).toBe(1);

    await page.getByRole("button", { name: /new key/i }).locator("visible=true").click();
    const createDialog = page.locator("[role='dialog']").first();
    await createDialog.getByPlaceholder(/e.g. Muse/i).fill("Del agent");
    await createDialog.getByRole("button", { name: /allow deleting/i }).click();
    await createDialog.getByRole("checkbox", { name: "Money delete scope" }).click();
    await createDialog.getByRole("button", { name: "Create key" }).click();

    // Confirm step appears; nothing created yet. Cancel returns to the filled form.
    const confirm = page.locator("[role='dialog']").last();
    await expect(confirm.getByText("Allow Del agent to delete Money?")).toBeVisible();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    const formAgain = page.locator("[role='dialog']").first();
    await expect(formAgain.getByPlaceholder(/e.g. Muse/i)).toHaveValue("Del agent");

    // Confirm → key created with the red "money del" chip
    await formAgain.getByRole("button", { name: "Create key" }).click();
    await page
      .locator("[role='dialog']")
      .last()
      .getByRole("button", { name: "Allow & create" })
      .click();
    const secretText = await page.locator(".secret code").textContent();
    expect(secretText).toMatch(/^ld_[A-Za-z0-9_-]{43}$/);
    const prefix = secretText!.slice(0, 11);
    await page.locator("[role='dialog']").first().getByRole("button", { name: "Done" }).click();
    await page
      .locator("[role='dialog']")
      .last()
      .getByRole("button", { name: "Yes, close" })
      .click();
    await expect(page.locator("[role='dialog']")).toHaveCount(0);

    const holder = isMobile
      ? page.locator(`[data-key-card="${prefix}"]`)
      : page.locator("tr", { hasText: prefix });
    await expect(
      holder.locator('[data-scope-kind="delete"]', { hasText: "money del" })
    ).toBeVisible();

    // Clean up so the 10-active-keys limit is not hit by repeated runs
    await holder.getByRole("button", { name: "Revoke" }).click();
    await page.locator("[role='dialog']").last().getByRole("button", { name: "Revoke" }).click();
    await expect(page.locator("[role='dialog']")).toHaveCount(0);
  });
});
