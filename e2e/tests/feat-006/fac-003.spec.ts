import { expect } from '@playwright/test';
import { button, expectReceipt, openStaffOrder, signInStaff, test } from '../../support/admin-operations';

test('Staff advance an order one stage at a time', {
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

  await test.step('Given an authorized staff member can view simulated orders', async () => {
    await signInStaff(page);
    await expect(page.getByRole('region', { name: 'Simulated orders', exact: true })).toBeVisible();
  });
  await test.step('And a simulated order for two Cedar Travel Hubs and one Cedar Sleeve is Placed', async () => {
    const listed = page.getByRole('listitem').filter({
      has: page.getByRole('link', { name: `View order ${order.id}`, exact: true }),
    });
    await expect(listed.getByText(order.status, { exact: true })).toBeVisible();
  });
  await test.step('When the staff member opens that order', async () => {
    await openStaffOrder(page, order);
  });
  await test.step('Then the order shows both items with their quantities, the $85.00 total, and the fictional delivery details Alex Example, 60 Fictional Way, Exampleville, 00006', async () => {
    await expectReceipt(page, order);
    const address = page.getByRole('region', { name: 'Fictional delivery address', exact: true });
    for (const detail of Object.values(order.fictional_details)) {
      await expect(address.getByText(detail, { exact: true })).toBeVisible();
    }
  });
  await test.step('And the order shows Placed with Packed as the only standard next stage', async () => {
    await expectStage('Placed', 'Packed');
  });
  await test.step('When the staff member advances the order to Packed', async () => {
    await button(page, 'Mark as Packed').click();
  });
  await test.step('Then the order shows Packed with Shipped as the only standard next stage', async () => {
    await expectStage('Packed', 'Shipped');
  });
  await test.step('When the staff member advances the order to Shipped', async () => {
    await button(page, 'Mark as Shipped').click();
  });
  await test.step('Then the order shows Shipped with Delivered as the only standard next stage', async () => {
    await expectStage('Shipped', 'Delivered');
  });
  await test.step('When the staff member advances the order to Delivered', async () => {
    await button(page, 'Mark as Delivered').click();
  });
  await test.step('Then the order shows Delivered and no further standard advance is available', async () => {
    await expectStage('Delivered');
  });
});
