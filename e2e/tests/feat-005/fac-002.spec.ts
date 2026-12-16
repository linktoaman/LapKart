import { expect } from '@playwright/test';
import { expectSessionRole } from '../../support/pilot-access';
import { openHistory, reopenOrder, test, trackOrder } from '../../support/order-tracking';

test('A returning shopper sees saved progress and a later correction', {
  tag: ['@FEAT-005', '@FAC-002'],
}, async ({ page, tracking }) => {
  test.setTimeout(60_000);
  const shopper = 'tracking-shopper-one';
  const hub = tracking.order(shopper);
  const other = tracking.order('tracking-shopper-two');
  const progress = page.getByRole('region', { name: 'Simulated progress', exact: true }).getByRole('status');

  await test.step('Given a shopper previously placed an order for one Alder Travel Hub and signed out', async () => {
    await tracking.seed();
    await tracking.saveOrder(hub);
    await tracking.signIn(page, shopper);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL('/sign-in');
    await expect(page.getByRole('link', { name: 'My orders', exact: true })).toHaveCount(0);
    await expectSessionRole(page, null);
  });
  await test.step('And another shopper has also placed an order', async () => {
    await tracking.saveOrder(other);
  });
  await test.step('And an authorized staff member has advanced the hub order from Placed to Packed', async () => {
    await tracking.saveStatus('hub-order-packed');
  });
  await test.step('When the first shopper signs back in and opens their order history', async () => {
    await tracking.signIn(page, shopper);
    await openHistory(page);
  });
  await test.step("Then they see their previous hub order but not the other shopper's order", async () => {
    const history = page.getByRole('region', { name: 'My orders', exact: true });
    await expect(history.getByRole('heading', { name: `Order ID: ${hub.id}`, exact: true })).toBeVisible();
    await expect(history.getByRole('heading', { name: `Order ID: ${other.id}`, exact: true })).toHaveCount(0);
    await expect(trackOrder(page, other)).toHaveCount(0);
  });
  await test.step('When they open their hub order', async () => {
    await trackOrder(page, hub).click();
  });
  await test.step('Then the tracking view shows Packed', async () => {
    await expect(progress).toHaveText('Current status: Packed');
  });
  await test.step('When an authorized staff member saves a correction because the order was marked Packed prematurely', async () => {
    await tracking.saveStatus('hub-order-corrected');
  });
  await test.step('And the shopper returns to their order history and reopens the hub order', async () => {
    await reopenOrder(page, hub);
  });
  await test.step('Then the tracking view shows Placed instead of Packed', async () => {
    await expect(progress).toHaveText('Current status: Placed');
  });
});
