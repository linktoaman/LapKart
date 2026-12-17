import { expect } from '@playwright/test';
import { openRetailerDashboard, test } from '../../support/admin-operations';

test('Unapproved sales analytics are not offered', {
  tag: ['@FEAT-006', '@FAC-003'],
}, async ({ admin, page }) => {
  await test.step('Given simulated sales analytics are not enabled for the pilot', async () => {
    expect(admin.record('analytics_policies', 'admin-synthetic-analytics-policy').enabled_by_default).toBe(false);
  });
  await test.step('When a fresh visitor opens the retailer dashboard without signing in', async () => {
    await openRetailerDashboard(page);
  });
  await test.step('Then the dashboard shows the retailer tools but does not offer a sales analytics view', async () => {
    const order = admin.record('orders', 'ceda6000000040008000000000000001');
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: 'Add accessory', exact: true })).toBeVisible();
    await expect(main.getByRole('link', { name: `View order ${order.id}`, exact: true })).toBeVisible();
    for (const role of ['heading', 'region', 'link', 'button', 'tab', 'menuitem'] as const) {
      await expect(main.getByRole(role, { name: /sales analytics|analytics|sales report|revenue/i })).toHaveCount(0);
    }
  });
});
