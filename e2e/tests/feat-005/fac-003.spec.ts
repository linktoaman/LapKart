import { reviewCart, submitOrder } from '../../support/checkout';
import {
  captureTrackingLink, expectReceipt, openCart, test, withFreshTrackingPage,
} from '../../support/order-tracking';

test('A saved private receipt preserves purchase details after a price change and removal', {
  tag: ['@FEAT-005', '@FAC-003'],
}, async ({ browser, page, tracking }) => {
  await tracking.seed();
  const order = tracking.hubOrder();
  const [line] = order.lines;
  await openCart(page, order.lines);
  await reviewCart(page, order.fictional_details);
  const { url } = await captureTrackingLink(page, await submitOrder(page, 'success'));

  await tracking.reprice('hub-repriced');
  await withFreshTrackingPage(browser, url, async (freshPage) => {
    await expectReceipt(freshPage, line, order.currency, order.final_total_minor);
  });
  await tracking.unlist('hub-unlisted-after-reprice');
  await withFreshTrackingPage(browser, url, async (freshPage) => {
    await expectReceipt(freshPage, line, order.currency, order.final_total_minor);
  });
});
