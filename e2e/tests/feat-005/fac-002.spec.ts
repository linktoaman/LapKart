import { expect, type Page } from '@playwright/test';
import { reviewCart, submitOrder } from '../../support/checkout';
import {
  captureTrackingLink, openCart, test, withFreshTrackingPage,
} from '../../support/order-tracking';

function progress(page: Page) {
  return page.getByRole('region', { name: 'Simulated progress', exact: true }).getByRole('status');
}

test('A saved private tracking link shows progress and a later correction', {
  tag: ['@FEAT-005', '@FAC-002'],
}, async ({ browser, page, tracking }) => {
  await tracking.seed();
  const order = tracking.hubOrder();
  await openCart(page, order.lines);
  await reviewCart(page, order.fictional_details);
  const { orderId, url } = await captureTrackingLink(page, await submitOrder(page, 'success'));

  await tracking.saveStatus('hub-order-packed', orderId);
  await withFreshTrackingPage(browser, url, async (freshPage) => {
    await expect(progress(freshPage)).toHaveText('Current status: Packed');
  });
  await tracking.saveStatus('hub-order-corrected', orderId);
  await withFreshTrackingPage(browser, url, async (freshPage) => {
    await expect(progress(freshPage)).toHaveText('Current status: Placed');
  });
});
