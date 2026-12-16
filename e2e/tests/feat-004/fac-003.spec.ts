import { expect, type APIResponse, type Response } from '@playwright/test';
import { expectPlaced, expectReviewedDetails, expectReviewedLine, orderPath, reviewCart, submitOrder, test } from '../../support/checkout';

test('A simulated decline is retryable and a repeated success does not place a second order', {
  tag: ['@FEAT-004', '@FAC-003'],
}, async ({ page, checkout }) => {
  const notebook = checkout.product('juniper-notebook');
  const sleeve = checkout.product('juniper-sleeve');
  const details = checkout.details();
  const initialStock = { [notebook.id]: notebook.stock, [sleeve.id]: sleeve.stock };
  const remainingStock = { [notebook.id]: notebook.stock - 1, [sleeve.id]: sleeve.stock - 2 };
  let successful: Response;
  let repeated: APIResponse;
  let receipt: Awaited<ReturnType<typeof expectPlaced>>;

  await test.step('Given a signed-in shopper has reviewed one Juniper Notebook and two Juniper Sleeves with fictional delivery details', async () => {
    await checkout.seed('mixed-cart');
    await checkout.signIn(page);
    await page.goto('/cart');
    await reviewCart(page, details);
  });
  await test.step('When the shopper submits the order with a simulated decline', async () => {
    await submitOrder(page, checkout.outcome('simulated-decline'));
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
  await test.step('When the shopper retries with a simulated success without rebuilding the cart', async () => {
    successful = await submitOrder(page, checkout.outcome('simulated-success'));
  });
  await test.step('Then the shopper receives a confirmation with status Placed', async () => {
    receipt = await expectPlaced(page, successful);
  });
  await test.step('And stock decreases by one notebook and two sleeves', async () => {
    expect((await checkout.snapshot()).stock).toEqual(remainingStock);
  });
  await test.step('When the same successful submission is repeated', async () => {
    const original = successful.request();
    const key = await original.headerValue('idempotency-key');
    const csrf = await original.headerValue('x-csrf-token');
    expect(key).toBeTruthy();
    expect(csrf).toBeTruthy();
    repeated = await page.request.post(orderPath, {
      headers: { 'Idempotency-Key': key!, 'X-CSRF-Token': csrf!, 'Content-Type': 'application/json' },
      data: original.postData()!,
    });
  });
  await test.step('Then the original Placed order is returned and stock does not decrease again', async () => {
    await expect(repeated).toBeOK();
    expect(await repeated.json()).toEqual(receipt);
    expect(await checkout.snapshot()).toMatchObject({
      stock: remainingStock, orders: [{ id: receipt.order_id, status: 'Placed' }],
    });
  });
});
