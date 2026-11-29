import { defineConfig, devices } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// Load .env.local
const envPath = path.resolve(__dirname, ".env.local");
if (fs.existsSync(envPath)) {
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx !== -1) {
      const key = trimmed.slice(0, idx).trim();
      const val = trimmed.slice(idx + 1).trim();
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

// No default: the e2e user must be named explicitly, so a missing value can never fall back to
// the owner account (the e2e helpers delete data).
const e2eEmail = process.env.E2E_EMAIL;
if (!e2eEmail) {
  throw new Error("E2E_EMAIL is not set (.env.local or environment). Refusing to run e2e tests without a dedicated e2e user.");
}
if (e2eEmail === process.env.ALLOWED_EMAIL) {
  throw new Error("E2E_EMAIL equals ALLOWED_EMAIL (the owner). Refusing to run e2e tests against the owner account.");
}

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000",
    trace: "on-first-retry",
    launchOptions: {
      args: ["--host-resolver-rules=MAP vnadntttnwylvarcqwhe.supabase.co 172.64.149.246"],
    },
  },
  projects: [
    {
      name: "setup",
      testMatch: /.*\.setup\.ts/,
    },
    {
      name: "desktop",
      dependencies: ["setup"],
      testIgnore: ["**/*.api.spec.ts", "**/mcp.spec.ts", "**/mcp-fuzz.spec.ts"],
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        storageState: "playwright/.auth/user.json",
      },
    },
    {
      name: "mobile",
      dependencies: ["setup"],
      testIgnore: ["**/*.api.spec.ts", "**/mcp.spec.ts", "**/mcp-fuzz.spec.ts"],
      use: {
        ...devices["Pixel 5"],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        storageState: "playwright/.auth/user.json",
      },
    },
    {
      name: "firefox",
      dependencies: ["setup"],
      testMatch: ["**/smoke.spec.ts", "**/today.spec.ts"],
      use: {
        ...devices["Desktop Firefox"],
        viewport: { width: 1440, height: 900 },
        storageState: "playwright/.auth/user.json",
        launchOptions: { args: [] },
      },
    },
    {
      name: "webkit",
      dependencies: ["setup"],
      testMatch: ["**/smoke.spec.ts", "**/today.spec.ts"],
      use: {
        ...devices["Desktop Safari"],
        viewport: { width: 1440, height: 900 },
        storageState: "playwright/.auth/user.json",
        launchOptions: { args: [] },
      },
    },
    {
      name: "api",
      testMatch: ["**/*.api.spec.ts", "**/mcp.spec.ts", "**/mcp-fuzz.spec.ts"],
    },
  ],
  webServer: {
    command: "npm run dev -- -p 3000",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
    env: {
      ALLOWED_EMAIL: e2eEmail,
      EMAIL_MOCK: "1",
    },
  },
});
