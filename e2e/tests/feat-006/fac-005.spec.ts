import { expect } from '@playwright/test';
import { openRetailerDashboard, test } from '../../support/admin-operations';

test('Sales analytics are not offered unless enabled', {
  tag: ['@FEAT-006', '@FAC-005'],
}, async ({ admin, page }) => {
  await test.step('Given simulated sales analytics are not enabled for the pilot', async () => {
    expect(admin.record('analytics_policies', 'admin-synthetic-analytics-policy').enabled_by_default).toBe(false);
  });
  await test.step('When an anonymous retailer visitor opens the admin dashboard', async () => {
    await openRetailerDashboard(page);
  });
  await test.step('Then the dashboard does not offer a sales analytics view', async () => {
    const order = admin.record('orders', 'ceda6000000040008000000000000001');
    await expect(page.getByRole('link', { name: `View order ${order.id}`, exact: true })).toBeVisible();
    const name = /sales|analytics|revenue|best sellers|low stock/i;
    for (const role of ['heading', 'region', 'link', 'button', 'tab', 'menuitem'] as const) {
      await expect(page.getByRole(role, { name })).toHaveCount(0);
    }
  });
});
