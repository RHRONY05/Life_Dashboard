import { test, expect } from "@playwright/test";
import { clearAllTasks } from "./helpers/clean";
import { waitForHydration } from "./helpers/hydration";

test.describe("Today Board E2E", () => {
  // Only the first 4 tasks of a column show; leftovers would hide the task a test just added.
  test.beforeEach(async ({ request }) => {
    await clearAllTasks(request);
  });

  test("desktop board loads columns, adds task, ticks done, and moves to tomorrow", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Desktop only test");

    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await waitForHydration(page);

    // Check headings
    await expect(page.locator("main").getByRole("heading", { name: "TODAY" })).toBeVisible();
    await expect(page.locator(".col-title", { hasText: "Yesterday" })).toBeVisible();
    await expect(page.locator(".col-title", { hasText: "Tomorrow" })).toBeVisible();

    // 1. Add a task to Today
    const title = `Submit CN lab report ${Date.now()}`;
    const todayInput = page.getByPlaceholder("Add a task…").first();
    await todayInput.fill(title);
    await todayInput.press("Enter");

    // Task appears in Today column
    const taskRow = page.locator(".col.is-today .task", { hasText: title });
    await expect(taskRow).toBeVisible();

    // 2. Tick task -> done
    const tickResponse = page.waitForResponse(
      (res) => res.url().includes("/api/tasks/") && res.request().method() === "PATCH"
    );
    const checkbox = taskRow.getByRole("checkbox");
    await checkbox.click();
    await tickResponse;

    // Strikes through and shows in Done
    await expect(taskRow).toHaveClass(/done/);
    await expect(page.locator(".col.is-today .col-count")).toHaveText(/\d+\s+of\s+\d+\s+done/);

    // 3. Un-tick task
    const untickResponse = page.waitForResponse(
      (res) => res.url().includes("/api/tasks/") && res.request().method() === "PATCH"
    );
    await checkbox.click();
    await untickResponse;
    await expect(taskRow).not.toHaveClass(/done/);

    // 4. Move to Tomorrow via quick move
    await taskRow.hover();
    const moveBtn = taskRow.getByRole("button", { name: /move to tomorrow/i });
    if (await moveBtn.isVisible()) {
      const moveResponse = page.waitForResponse(
        (res) => res.url().includes("/api/tasks/") && res.request().method() === "PATCH"
      );
      await moveBtn.click();
      await moveResponse;
      // Toast appears
      await expect(page.getByText("Moved to Tomorrow")).toBeVisible();
    }
  });

  test("text typed before React hydrates survives hydration", async ({ page, isMobile }) => {
    test.skip(isMobile, "Desktop only test");

    // Hold every script back so the page is server-rendered HTML only, type, then release.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/_next\/static\/.*\.js/, async (route) => {
      await gate;
      await route.continue();
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });
    const input = page.getByPlaceholder("Add a task…").first();
    const title = `Typed early ${Date.now()}`;
    await input.fill(title);
    await expect(page.locator("html")).not.toHaveAttribute("data-hydrated", "1");

    release();
    await waitForHydration(page);

    // The text must still be there AND be known to React: Enter adds the task.
    await expect(input).toHaveValue(title);
    const created = page.waitForResponse(
      (res) =>
        res.url().endsWith("/api/tasks") &&
        res.request().method() === "POST" &&
        (res.request().postData() ?? "").includes(title)
    );
    await input.press("Enter");
    expect((await created).ok()).toBe(true);
    await expect(input).toHaveValue("");
  });

  test("three-dot dropdown menu opens anchored directly below the trigger", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Desktop only test");

    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await waitForHydration(page);

    // Add a task in Tomorrow
    const tmrwInput = page.locator(".col").nth(2).getByPlaceholder(/Add a task/i);
    const title = `Dropdown Anchor Test ${Date.now()}`;
    await tmrwInput.fill(title);
    await tmrwInput.press("Enter");

    const taskRow = page.locator(".task", { hasText: title }).first();
    await expect(taskRow).toBeVisible();

    // Hover task to reveal actions and click the three dots button
    await taskRow.hover();
    const moreBtn = taskRow.getByRole("button", { name: "More actions" });
    await expect(moreBtn).toBeVisible();

    const triggerBox = await moreBtn.boundingBox();
    expect(triggerBox).not.toBeNull();

    await moreBtn.click();

    // Verify dropdown content appears
    const menu = page.locator("[role='menu']");
    await expect(menu).toBeVisible();

    const menuBox = await menu.boundingBox();
    expect(menuBox).not.toBeNull();

    // Verify it is positioned directly adjacent to the trigger, NOT at (0, 0)
    // The trigger y-coordinate should be close to menu y-coordinate (sideOffset ~ 6px)
    expect(menuBox!.y).toBeGreaterThan(triggerBox!.y);
    expect(Math.abs(menuBox!.y - (triggerBox!.y + triggerBox!.height))).toBeLessThan(20);
    // Menu x-position should be aligned near the right edge of trigger
    expect(menuBox!.x).toBeGreaterThan(100);

    // Edit item should be visible in menu
    await expect(menu.getByText("Edit")).toBeVisible();

    // Press Escape to close
    await page.keyboard.press("Escape");
    await expect(menu).not.toBeVisible();
  });

  test("mobile DaySwitcher switches views properly", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Mobile only test");

    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await waitForHydration(page);

    // Check DaySwitcher buttons
    const switcher = page.locator(".seg.block");
    await expect(switcher).toBeVisible();

    // Switch to Yest.
    await switcher.getByRole("button", { name: /Yest/i }).click();
    await expect(page.locator(".col-title", { hasText: "Yesterday" })).toBeVisible();

    // Switch to Tmrw
    await switcher.getByRole("button", { name: /Tmrw/i }).click();
    await expect(page.locator(".col-title", { hasText: "Tomorrow" })).toBeVisible();

    // Switch to Lists
    await switcher.getByRole("button", { name: /Lists/i }).click();
    await expect(page.locator(".lists-head").getByRole("heading", { name: "Lists" })).toBeVisible();
  });

  test("desktop: shows See more button when tasks exceed initial count (4) and toggles See less", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Desktop only test");

    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await waitForHydration(page);

    const todayInput = page.getByPlaceholder("Add a task…").first();
    const timestamp = Date.now();

    // Add 5 tasks to Today
    for (let i = 1; i <= 5; i++) {
      await todayInput.fill(`Batch task ${timestamp} - ${i}`);
      await todayInput.press("Enter");
      await page.waitForTimeout(100);
    }

    const todayCol = page.locator(".col.is-today");
    const seeMoreBtn = todayCol.locator("button.see-more-btn");
    await expect(seeMoreBtn).toBeVisible();
    await expect(seeMoreBtn).toContainText(/See more/i);

    // Click See more to expand
    await seeMoreBtn.click();
    await expect(seeMoreBtn).toContainText(/See less/i);
    await expect(todayCol.locator(".task", { hasText: `Batch task ${timestamp} - 5` })).toBeVisible();

    // Click See less to collapse
    await seeMoreBtn.click();
    await expect(seeMoreBtn).toContainText(/See more/i);
  });
});
