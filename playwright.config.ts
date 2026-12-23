import { existsSync } from "node:fs";
import { chromium, defineConfig, devices } from "@playwright/test";

// Use a dedicated port so tests never reuse a running `astro dev` server.
const port = Number(process.env.E2E_PORT || 4329);
const baseURL = `http://127.0.0.1:${port}`;

// Fall back to a system Chrome where Playwright can't install its own (e.g. Ubuntu 20.04).
const systemChrome = ["/usr/bin/google-chrome", "/usr/bin/chromium-browser", "/usr/bin/chromium"];
const chromiumExecutable =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (existsSync(chromium.executablePath())
    ? undefined
    : systemChrome.find((path) => existsSync(path)));

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: {
    timeout: 5_000,
  },
  fullyParallel: true,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    launchOptions: chromiumExecutable ? { executablePath: chromiumExecutable } : {},
    trace: "on-first-retry",
  },
  webServer: {
    command: `PUBLIC_FOURTHWALL_STOREFRONT_TOKEN=e2e-public-token PUBLIC_FOURTHWALL_SHOP_DOMAIN=shop.example.com bun run build && PORT=${port} node scripts/serve-dist.mjs`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile-chrome",
      use: { ...devices["Pixel 7"] },
    },
  ],
});
