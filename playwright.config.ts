/**
 * End-to-end tests in plain-browser mode: Vite serves the UI, the shell injects
 * a sample project and features fall back to in-memory backends (no Tauri, no
 * network). Run with `pnpm e2e`.
 */
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.OPENIDEA_E2E_PORT ?? 1450);
// PromenADE: upstream's specs run on a vanilla build (VITE_PROMENADE_VANILLA=1, vite.config.ts),
// which behaves like upstream OpenIDEA; PromenADE's own specs on its workbench, one port up.
const PROMENADE_PORT = PORT + 1;
const PROMENADE_SPECS = /[\\/]promenade[^\\/]*\.spec\.ts$/;
const chrome = {
  ...devices["Desktop Chrome"],
  viewport: { width: 1400, height: 900 },
  // The specs use the macOS keymap (⌘-shortcuts) on every host OS.
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1400, height: 900 },
    trace: "retain-on-failure",
    // The workbench keeps indeterminate progress animations running; screenshots
    // are taken explicitly with `animations: "disabled"` instead.
    screenshot: "off",
  },
  projects: [
    {
      name: "webkit",
      testMatch: [
        "backgroundImage.spec.ts",
        "paneHighlightDrag.spec.ts",
        "customEditorTabSplit.spec.ts",
        "markdownPreviewSelection.spec.ts",
        "selectionDomDuringDrag.spec.ts",
        "agentSelectionDrag.spec.ts",
        "debugValueLayout.spec.ts",
        "gitInlineBlameLayout.spec.ts",
        "runConfigScrollbarGutter.spec.ts",
      ],
      use: { ...devices["Desktop Safari"], viewport: { width: 1400, height: 900 } },
    },
    { name: "chromium", testIgnore: PROMENADE_SPECS, use: chrome },
    {
      name: "promenade",
      testMatch: PROMENADE_SPECS,
      use: { ...chrome, baseURL: `http://localhost:${PROMENADE_PORT}` },
    },
  ],
  webServer: [
    { port: PORT, vanilla: "1" },
    { port: PROMENADE_PORT, vanilla: "0" },
  ].map(({ port, vanilla }) => ({
    command: `pnpm exec vite --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: { VITE_PROMENADE_VANILLA: vanilla },
    stdout: "ignore" as const,
    stderr: "pipe" as const,
  })),
});
