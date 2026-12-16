import { expect } from '@playwright/test';
import { expectReviewedDetails, expectReviewedLine, reviewCart, submitOrder } from '../../support/checkout';
import {
  captureTrackingLink, expectReceipt, money, openCart, test, withFreshTrackingPage,
} from '../../support/order-tracking';

test('A simulated purchase offers a private receipt link that works in a fresh browser', {
  tag: ['@FEAT-005', '@FAC-001'],
}, async ({ browser, page, tracking }) => {
  await tracking.seed();
  const cart = tracking.cart('sleeve-checkout-cart');
  const [cartLine] = cart.items;
  const sleeve = tracking.product(cartLine.product_id);
  const details = tracking.details('sleeve-checkout-delivery');
  const total = cartLine.quantity * sleeve.price_minor;
  const line = { ...cartLine, name: sleeve.name, unit_price_minor: sleeve.price_minor };

  await openCart(page, cart.items);
  await reviewCart(page, details);
  await expectReviewedLine(page, sleeve, `${cartLine.quantity} × ${money(sleeve.price_minor, cart.currency)}`, money(total, cart.currency));
  await expectReviewedDetails(page, details);
  const { url } = await captureTrackingLink(page, await submitOrder(page, 'success'));
  const guidance = page.getByRole('region', { name: 'Private tracking link', exact: true });
  await expect(guidance).toContainText('Save or bookmark this link');
  await expect(guidance).toContainText('keep it private');
  await expectReceipt(page, line, cart.currency, total);
  await expect(page.getByRole('region', { name: 'Fictional delivery address', exact: true })
    .getByRole('definition')).toHaveText(Object.values(details));

  await page.getByRole('link', { name: 'Back to catalog', exact: true }).click();
  await page.goBack();
  await expect(page.getByText('Confirmation is only available immediately after placing an order.'))
    .toBeVisible();

  await withFreshTrackingPage(browser, url, async (freshPage) => {
    await expect(freshPage.getByRole('heading', { name: 'Track order', exact: true })).toBeVisible();
    await expect(freshPage.getByText('Current status: Placed', { exact: true })).toBeVisible();
    await expectReceipt(freshPage, line, cart.currency, total);
  });
  await withFreshTrackingPage(browser, new URL(url.pathname, url.origin), async (freshPage) => {
    await expect(freshPage.getByText('A valid tracking link is required.', { exact: true })).toBeVisible();
    await expect(freshPage.getByRole('region', { name: 'Purchased items', exact: true })).toHaveCount(0);
    await expect(freshPage.getByRole('region', { name: 'Simulated progress', exact: true })).toHaveCount(0);
  });
});
