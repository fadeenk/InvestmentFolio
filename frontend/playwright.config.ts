import { defineConfig, devices } from '@playwright/test'

// Browser tests for layout, which happy-dom cannot measure. Run: npm --workspace=frontend run test:e2e
const PORT = 3123

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 90_000,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    command: `npx nuxt dev --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    timeout: 180_000,
    reuseExistingServer: !process.env.CI,
    // No market data in these tests: the Worker URL points at a closed port.
    env: { NUXT_PUBLIC_WORKER_URL: 'http://127.0.0.1:9', E2E: '1' },
  },
})
