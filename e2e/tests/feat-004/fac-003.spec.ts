import { expect, type Request } from '@playwright/test';
import { expectPlaced, expectReviewedDetails, expectReviewedLine, orderPath, reviewCart, submitOrder, test } from '../../support/checkout';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('An anonymous decline is retryable and an uncertain success can be replayed', {
  tag: ['@FEAT-004', '@FAC-003'],
}, async ({ page, checkout }) => {
  const notebook = checkout.product('juniper-notebook');
  const sleeve = checkout.product('juniper-sleeve');
  const details = checkout.details();
  const initialStock = { [notebook.id]: notebook.stock, [sleeve.id]: sleeve.stock };
  const remainingStock = { [notebook.id]: notebook.stock - 1, [sleeve.id]: sleeve.stock - 2 };
  let declined: Request;
  let original: Request;
  let confirmation: unknown;

  await test.step('Given an anonymous shopper has reviewed one Juniper Notebook and two Juniper Sleeves with fictional delivery details', async () => {
    await checkout.seed();
    await checkout.openCart(page, 'mixed-cart');
    await reviewCart(page, details);
  });
  await test.step('When the shopper submits the order with a simulated decline', async () => {
    declined = (await submitOrder(page, checkout.outcome('simulated-decline'))).request();
  });
  await test.step('Then the shopper sees the decline and retains the reviewed items and fictional details', async () => {
    await expect(page.getByText(/The simulated payment was declined/)).toBeVisible();
    await expectReviewedLine(page, notebook, '1 × $800.00', '$800.00');
    await expectReviewedLine(page, sleeve, '2 × $40.00', '$80.00');
    await expectReviewedDetails(page, details);
  });
  await test.step("And no order is created and neither product's stock changes", async () => {
    expect(await checkout.snapshot()).toMatchObject({ stock: initialStock, orders: [] });
  });
  await test.step('When the shopper retries successfully but the committed response is lost', async () => {
    await page.route(`**${orderPath}`, async (route) => {
      original = route.request();
      const response = await route.fetch();
      if (!response.ok()) throw new Error(`Expected committed placement (${response.status()})`);
      confirmation = await response.json();
      await route.abort();
    }, { times: 1 });
    await page.getByRole('radio', { name: 'Successful', exact: true }).check();
    await page.getByRole('button', { name: 'Place simulated order', exact: true }).click();
    await expect(page.getByText(/could not confirm whether the order was placed/)).toBeVisible();
    expect(await original.headerValue('idempotency-key')).not.toBe(await declined.headerValue('idempotency-key'));
    expect(await original.headerValue('origin')).toBe(new URL(page.url()).origin);
    expect(await original.headerValue('x-csrf-token')).toBeNull();
    await expectReviewedDetails(page, details);
    await expectReviewedLine(page, sleeve, '2 × $40.00', '$80.00');
    expect(await checkout.snapshot()).toMatchObject({ stock: remainingStock, orders: [{ status: 'Placed' }] });
  });
  await test.step('Then the browser replays the original request and receives the same confirmation', async () => {
    const [replayed] = await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === orderPath
        && response.request().method() === 'POST'),
      page.getByRole('button', { name: 'Check order status', exact: true }).click(),
    ]);
    const retry = replayed.request();
    expect(await retry.headerValue('idempotency-key')).toBe(await original.headerValue('idempotency-key'));
    expect(retry.postData()).toBe(original.postData());
    const orderId = await expectPlaced(page, replayed);
    expect(JSON.stringify(await replayed.json()) === JSON.stringify(confirmation)).toBe(true);
    expect(await checkout.snapshot()).toMatchObject({
      stock: remainingStock, orders: [{ id: orderId, status: 'Placed' }],
    });
  });
});
