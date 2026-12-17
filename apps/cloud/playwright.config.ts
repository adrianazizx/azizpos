/**
 * Browser test of the owner dashboard (`next start` on a built app) against the shop a real till
 * synced in apps/desktop/test/cloud-dashboard.test.ts (schema cloud_dashboard_test of
 * TEST_DATABASE_URL). Uses the installed Google Chrome, so nothing is downloaded.
 */
import crypto from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

const PORT = 3210;
const db = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://localhost/azizpos_test');
db.searchParams.set('options', '-c search_path=cloud_dashboard_test');

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  workers: 1,
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: { baseURL: `http://localhost:${PORT}`, channel: 'chrome', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome' } }],
  webServer: {
    command: `pnpm exec next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      DATABASE_URL: db.toString(),
      BETTER_AUTH_SECRET: crypto.randomBytes(32).toString('base64'),
      BETTER_AUTH_URL: `http://localhost:${PORT}`,
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
});
