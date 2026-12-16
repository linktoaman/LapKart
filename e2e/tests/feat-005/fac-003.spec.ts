import { expectReceipt, openHistory, reopenOrder, test, trackOrder } from '../../support/order-tracking';

test('A receipt preserves purchase details after a price change and removal', {
  tag: ['@FEAT-005', '@FAC-003'],
}, async ({ page, tracking }) => {
  test.setTimeout(60_000);
  const shopper = 'tracking-shopper-one';
  const order = tracking.order(shopper);
  const [line] = order.lines;

  await test.step('Given a signed-in shopper bought one Alder Travel Hub at $25.00 for an order total of $25.00', async () => {
    await tracking.seed();
    await tracking.saveOrder(order);
    await tracking.signIn(page, shopper);
  });
  await test.step("When an authorized staff member raises the hub's catalog price to $32.00", async () => {
    await tracking.reprice('hub-repriced');
  });
  await test.step('And the shopper opens the receipt from their order history', async () => {
    await openHistory(page);
    await trackOrder(page, order).click();
  });
  await test.step('Then the receipt still lists one Alder Travel Hub at $25.00 and an order total of $25.00', async () => {
    await expectReceipt(page, line, order.currency, order.final_total_minor);
  });
  await test.step('When the staff member removes the hub from the storefront', async () => {
    await tracking.unlist('hub-unlisted-after-reprice');
  });
  await test.step('And the shopper reopens the receipt', async () => {
    await reopenOrder(page, order);
  });
  await test.step('Then the receipt still lists one Alder Travel Hub at $25.00 and an order total of $25.00', async () => {
    await expectReceipt(page, line, order.currency, order.final_total_minor);
  });
});
