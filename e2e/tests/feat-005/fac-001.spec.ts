import { expect } from '@playwright/test';
import { expectReviewedDetails, expectReviewedLine, reviewCart, submitOrder } from '../../support/checkout';
import { expectReceipt, money, openHistory, test, trackOrder } from '../../support/order-tracking';

test('A successful simulated purchase shows a complete confirmation', {
  tag: ['@FEAT-005', '@FAC-001'],
}, async ({ page, tracking }) => {
  const shopper = 'tracking-shopper-one';
  const previous = tracking.order(shopper);
  const cart = tracking.cart('sleeve-checkout-cart');
  const cartLine = cart.items[0];
  const sleeve = tracking.product(cartLine.product_id);
  const details = tracking.details('sleeve-checkout-delivery');
  const total = cartLine.quantity * sleeve.price_minor;
  const confirmation = page.getByRole('region', { name: 'Simulated order placed', exact: true });

  await test.step('Given a signed-in shopper has a previous order and has reviewed a new purchase of two Alder Sleeves at $35.00 each', async () => {
    await tracking.seed();
    await tracking.saveOrder(previous);
    await tracking.signIn(page, shopper);
    await openHistory(page);
    await expect(trackOrder(page, previous)).toBeVisible();
    await page.getByRole('link', { name: /^Cart(?: \(\d+\))?$/ }).click();
    await reviewCart(page, details);
    await expectReviewedLine(page, sleeve, `${cartLine.quantity} × ${money(sleeve.price_minor, cart.currency)}`, money(total, cart.currency));
  });
  await test.step('And the shopper entered the fictional delivery details Avery Example, 30 Fictional Way, Exampleville, 00003', async () => {
    await expectReviewedDetails(page, details);
  });
  await test.step('When the shopper places the new order using a successful simulated payment', async () => {
    await submitOrder(page, tracking.outcome('tracking-simulated-success'));
  });
  await test.step("Then the confirmation shows an order number different from the previous order's number", async () => {
    const number = confirmation.getByText(/^Order ID: \S+$/);
    await expect(number).toBeVisible();
    await expect(number).not.toHaveText(`Order ID: ${previous.id}`);
  });
  await test.step("And the new order's status is Placed", async () => {
    await expect(confirmation.getByRole('status')).toHaveText('Current status: Placed');
  });
  await test.step('And the confirmation lists two Alder Sleeves at $35.00 each and a final total of $70.00', async () => {
    await expectReceipt(page, { ...cartLine, name: sleeve.name, unit_price_minor: sleeve.price_minor }, cart.currency, total);
  });
  await test.step('And the confirmation shows Avery Example, 30 Fictional Way, Exampleville, 00003 as the fictional delivery details', async () => {
    const address = confirmation.getByRole('region', { name: 'Fictional delivery address', exact: true });
    await expect(address.getByRole('definition')).toHaveText(Object.values(details));
  });
});
