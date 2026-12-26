import { defineConfig, devices } from '@playwright/test';
import { sync } from './scripts/records/sync.mjs';

// A server left running from earlier would show old spots otherwise.
sync();

// CHROME_PATH lets a machine with its own Chromium skip the Playwright download.
const executablePath = process.env.CHROME_PATH || undefined;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // Scoring every spot takes 2 s here and past 5 s on a busy GitHub machine. Waits end as soon as they pass.
  expect: { timeout: 15000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    // Tests run as a phone that has used the app before. tests/e2e/new-phone.spec.js starts blank.
    storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:4173', localStorage: [{ name: 'hf.phone.v1', value: 'before' }] }] },
    // The offline service worker would answer requests the tests mock.
    // tests/e2e/offline.spec.js turns it back on.
    serviceWorkers: 'block'
  },
  projects: [
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 7'], launchOptions: { executablePath } }
    }
  ],
  webServer: {
    command: 'node scripts/serve.mjs 4173',
    url: 'http://127.0.0.1:4173/index.html',
    reuseExistingServer: !process.env.CI && !process.env.SITE_DIR
  }
});
