import { expect } from '@playwright/test';
import { button, openRetailerDashboard, openRetailerOrder, test } from '../../support/admin-operations';

test('An anonymous retailer visitor advances an order one stage at a time', {
  tag: ['@FEAT-006', '@FAC-003'],
}, async ({ admin, page }) => {
  const order = admin.record('orders', 'ceda6000000040008000000000000001');
  const nextButtons = page.getByRole('region', { name: /^Current status:/ }).getByRole('button', { name: /^Mark as / });

  async function expectStage(current: string, next?: string) {
    await expect(page.getByRole('heading', { name: `Current status: ${current}`, exact: true })).toBeVisible();
    await expect(nextButtons).toHaveCount(next ? 1 : 0);
    if (next) await expect(nextButtons).toHaveAccessibleName(`Mark as ${next}`);
    if (next) await expect(nextButtons).toBeEnabled();
  }

  await test.step('Given a fresh browser can view simulated orders without signing in', async () => {
    await openRetailerDashboard(page);
    await expect(page.getByRole('region', { name: 'Simulated orders', exact: true })).toBeVisible();
  });
  await test.step('And a simulated order for two Cedar Travel Hubs and one Cedar Sleeve is Placed', async () => {
    const listed = page.getByRole('listitem').filter({
      has: page.getByRole('link', { name: `View order ${order.id}`, exact: true }),
    });
    await expect(listed.getByText(`${order.status} · $85.00`, { exact: true })).toBeVisible();
  });
  await test.step('When the visitor opens that order', async () => {
    await openRetailerOrder(page, order);
  });
  await test.step('Then the summary shows items, quantities and total but not private details', async () => {
    const summary = page.getByRole('region', { name: 'Order summary', exact: true });
    const rows = summary.getByRole('listitem');
    await expect(rows).toHaveCount(order.lines.length);
    for (const line of order.lines) {
      const item = rows.filter({ has: page.getByText(line.name, { exact: true }) });
      await expect(item.getByText(`Quantity: ${line.quantity}`, { exact: true })).toBeVisible();
    }
    await expect(summary.getByText('Total: $85.00', { exact: true })).toBeVisible();
    for (const detail of Object.values(order.fictional_details)) {
      await expect(page.getByText(detail, { exact: true })).toHaveCount(0);
    }
    await expect(page.locator('main a[href^="/orders/"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Recorded corrections' })).toHaveCount(0);
  });
  await test.step('And the order shows Placed with Packed as the only standard next stage', async () => {
    await expectStage('Placed', 'Packed');
  });
  await test.step('When the visitor advances the order to Packed', async () => {
    await button(page, 'Mark as Packed').click();
  });
  await test.step('Then the order shows Packed with Shipped as the only standard next stage', async () => {
    await expectStage('Packed', 'Shipped');
  });
  await test.step('When the visitor advances the order to Shipped', async () => {
    await button(page, 'Mark as Shipped').click();
  });
  await test.step('Then the order shows Shipped with Delivered as the only standard next stage', async () => {
    await expectStage('Shipped', 'Delivered');
  });
  await test.step('When the visitor advances the order to Delivered', async () => {
    await button(page, 'Mark as Delivered').click();
  });
  await test.step('Then the order shows Delivered and no further standard advance is available', async () => {
    await expectStage('Delivered');
  });
});
