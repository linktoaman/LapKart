import { expect } from '@playwright/test';
import { expectPlaced, reviewCart, submitOrder } from '../../support/checkout';
import { openCart, openTrackingLink, saveTrackingLink, test } from '../../support/order-tracking';

test('An incomplete tracking link shows a friendly message', {
  tag: ['@FEAT-005', '@FAC-003'],
}, async ({ freshPage, page, tracking }) => {
  let savedLink: URL;

  await test.step('Given a shopper has completed a successful simulated purchase of two Alder Sleeves and saved the private tracking link from confirmation', async () => {
    await tracking.seed();
    const cart = tracking.cart('sleeve-checkout-cart');
    await openCart(page, cart.items);
    await reviewCart(page, tracking.details('sleeve-checkout-delivery'));
    const orderId = await expectPlaced(page, await submitOrder(page, tracking.outcome('tracking-simulated-success')));
    savedLink = await saveTrackingLink(page, orderId);
  });
  await test.step('When the shopper opens an incomplete copy of that link in a fresh browser', async () => {
    const incompleteLink = new URL(savedLink);
    incompleteLink.hash = '';
    await openTrackingLink(freshPage, incompleteLink);
  });
  await test.step('Then the tracking page explains that a valid tracking link is required', async () => {
    await expect(freshPage.getByText('A valid tracking link is required.', { exact: true })).toBeVisible();
  });
  await test.step('And no receipt or order progress is shown', async () => {
    for (const name of ['Purchased items', 'Order summary', 'Fictional delivery address', 'Simulated progress']) {
      await expect(freshPage.getByRole('region', { name, exact: true })).toHaveCount(0);
    }
  });
});
