"use client";

import { useEffect } from "react";

/**
 * Sets `data-hydrated="1"` on <html> once React has hydrated the page content.
 * E2E tests wait for it before typing or clicking (tests/e2e/helpers/hydration.ts).
 *
 * Render it INSIDE each page's content, not in the root layout: every route has a
 * loading.tsx, i.e. a Suspense boundary around the page, and React hydrates the layout
 * before that boundary. A marker in the layout would fire while the inputs still have
 * no handlers. It stays set during client-side navigation, so use it after a full load.
 */
export function HydrationMark() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = "1";
  }, []);
  return null;
}
