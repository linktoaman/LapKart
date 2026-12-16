import { expect, type Response } from '@playwright/test';
import { expectPlaced, expectReviewedDetails, expectReviewedLine, reviewCart, submitOrder } from '../../support/checkout';
import { expectReceipt, linkGuidance, money, openCart, saveTrackingLink, test } from '../../support/order-tracking';

test('A successful simulated purchase offers a private tracking link', {
  tag: ['@FEAT-005', '@FAC-001'],
}, async ({ page, tracking }) => {
  const cart = tracking.cart('sleeve-checkout-cart');
  const [cartLine] = cart.items;
  const sleeve = tracking.product(cartLine.product_id);
  const details = tracking.details('sleeve-checkout-delivery');
  const total = cartLine.quantity * sleeve.price_minor;
  const line = { ...cartLine, name: sleeve.name, unit_price_minor: sleeve.price_minor };
  let response: Response;
  let orderId: string;

  await test.step('Given a shopper has reviewed a simulated purchase of two Alder Sleeves at $35.00 each', async () => {
    await tracking.seed();
    await openCart(page, cart.items);
    await reviewCart(page, details);
    await expectReviewedLine(page, sleeve, `${cartLine.quantity} × ${money(sleeve.price_minor, cart.currency)}`, money(total, cart.currency));
  });
  await test.step('And the shopper entered the fictional delivery details Avery Example, 30 Fictional Way, Exampleville, 00003', async () => {
    await expectReviewedDetails(page, details);
  });
  await test.step('When the shopper places the order using a successful simulated payment', async () => {
    response = await submitOrder(page, tracking.outcome('tracking-simulated-success'));
  });
  await test.step('Then the confirmation shows a public order ID and a status of Placed', async () => {
    orderId = await expectPlaced(page, response);
  });
  await test.step('And the confirmation lists two Alder Sleeves at $35.00 each and a final total of $70.00', async () => {
    await expectReceipt(page, line, cart.currency, total);
  });
  await test.step('And the confirmation shows Avery Example, 30 Fictional Way, Exampleville, 00003 as the fictional delivery details', async () => {
    const address = page.getByRole('region', { name: 'Fictional delivery address', exact: true });
    await expect(address.getByRole('definition')).toHaveText(Object.values(details));
  });
  await test.step('And the shopper can save the private tracking link shown on the confirmation', async () => {
    await saveTrackingLink(page, orderId);
  });
  await test.step('And the confirmation advises the shopper to save or bookmark the link and keep it private', async () => {
    await expect(linkGuidance(page)).toContainText('Save or bookmark this link');
    await expect(linkGuidance(page)).toContainText('keep it private');
  });
});
