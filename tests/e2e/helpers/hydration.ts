import type { Page } from "@playwright/test";

/**
 * Wait until React has hydrated the page (the app sets html[data-hydrated="1"]
 * from <HydrationMark />). Call right after goto() in specs that type or click
 * straight away; SSR HTML is interactive-looking before its handlers exist.
 */
export async function waitForHydration(page: Page) {
  await page.waitForSelector('html[data-hydrated="1"]', { state: "attached" });
}
