// The Android and iPhone app with no signal and nothing saved yet (sw.js).
import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'allow' });

test('the app says there is no signal and that a running walk is safe', async ({ page, context }) => {
  await page.goto('/manifest.webmanifest');
  await page.evaluate(async () => {
    localStorage.setItem('hf.activeWalk.v1', '{"gps":true}');
    await navigator.serviceWorker.register('/sw.js?app');
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.goto('/');
  await expect(page.locator('h1')).toHaveText('No signal');
  await expect(page.getByText('Your walk is safe on this phone')).toBeVisible();
  await context.setOffline(false);
});
