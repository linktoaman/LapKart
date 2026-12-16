import { expect, test } from '@playwright/test';

for (const { path, heading } of [
  { path: '/', heading: 'Welcome to LapKart' },
  { path: '/admin', heading: 'Admin Dashboard' },
]) {
  test(`A fresh browser opens ${path} without signing in`, {
    tag: ['@FEAT-001', '@FAC-001'],
  }, async ({ page }) => {
    const accessRequests: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith('/api/v1/access/')) {
        accessRequests.push(pathname);
      }
    });

    const entry = await page.goto(path);
    expect(entry?.status()).toBe(200);
    expect(entry?.request().redirectedFrom()).toBeNull();
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('link', { name: /sign[ -]in/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /sign[ -]in/i })).toHaveCount(0);
    expect(accessRequests).toEqual([]);
  });
}

test('The synthetic preview reports API health', {
  tag: ['@FEAT-001', '@FAC-001'],
}, async ({ request }) => {
  const health = await request.get('/api/health');
  expect(health.status()).toBe(200);
  expect(await health.json()).toEqual({ status: 'ok' });
});
