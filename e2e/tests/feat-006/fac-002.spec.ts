import { expect } from '@playwright/test';
import { button, expectReceipt, openRetailerOrder, openShopperOrder, test } from '../../support/admin-operations';
import { expectPlaced, expectPrivateTrackingLink, reviewCart, submitOrder, type Placement } from '../../support/checkout';
import { money } from '../../support/order-tracking';

test('A visitor advances and corrects a simulated order without seeing private tracking details', {
  tag: ['@FEAT-006', '@FAC-002'],
}, async ({ admin, page, retailerPage }) => {
  test.setTimeout(60_000);
  const checkout = admin.record('checkout_cases', 'admin-tracking-checkout');
  const cart = admin.record('carts', checkout.cart_id);
  const details = admin.record('fictional_details', checkout.fictional_details_id);
  const payment = admin.record('payment_simulations', checkout.payment_simulation_id);
  const order = admin.record('orders', checkout.order_snapshot_id);
  const skip = admin.record('status_cases', 'admin-reject-status-skip');
  const advance = admin.record('status_cases', 'admin-advance-checkout-order');
  const missingReason = admin.record('status_cases', 'admin-reject-checkout-correction-without-reason');
  const correction = admin.record('status_cases', 'admin-correct-checkout-order');
  const correctionReason = correction.patch.reason!;
  const summary = retailerPage.getByRole('region', { name: 'Order summary', exact: true });
  const status = retailerPage.getByRole('heading', { name: /^Current status:/ });
  const nextButtons = retailerPage.getByRole('button', { name: /^Mark as / });
  const target = retailerPage.getByLabel('Target status', { exact: true });
  const reason = retailerPage.getByLabel('Correction reason', { exact: true });
  const progress = page.getByRole('region', { name: 'Simulated progress', exact: true }).getByRole('status');
  let placement: Placement;
  let trackingLink: string;
  let skipResult: { status: number; code: string };

  await test.step('Given a shopper completes a simulated purchase of two Cedar Travel Hubs and one Cedar Sleeve', async () => {
    let cartQuantity = 0;
    for (const item of cart.items) {
      const product = admin.record('products', item.product_id);
      await page.goto(`/products/${product.id}`);
      await expect(page.getByRole('heading', { name: product.name, exact: true })).toBeVisible();
      for (let quantity = 0; quantity < item.quantity; quantity += 1) {
        await button(page, 'Add to cart').click();
        cartQuantity += 1;
        await expect(page.getByRole('link', { name: `Cart (${cartQuantity})`, exact: true })).toBeVisible();
      }
    }
    await page.getByRole('link', { name: 'View cart', exact: true }).click();
    await reviewCart(page, details);
    const response = await submitOrder(page, payment.simulated_outcome);
    expect(response.ok()).toBe(true);
    placement = await response.json();
    expect(typeof placement.order_id).toBe('string');
    admin.trackCreatedOrder(placement.order_id);
    await expectPlaced(page, response);
    await expectReceipt(page, order);
  });
  await test.step('And the shopper saves the private tracking link from checkout separately', async () => {
    const link = page.getByRole('region', { name: 'Private tracking link', exact: true })
      .getByRole('link', { name: 'Track order', exact: true });
    expectPrivateTrackingLink(placement);
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', placement.tracking_link);
    trackingLink = (await link.getAttribute('href'))!;
  });
  await test.step('When a fresh visitor opens the simulated order in the retailer tools without signing in', async () => {
    await openRetailerOrder(retailerPage, placement.order_id);
  });
  await test.step('Then the summary shows the order ID, both items and their quantities, the $85.00 total, and the Placed status', async () => {
    await expect(retailerPage.getByRole('heading', { name: `Simulated order ${placement.order_id}`, exact: true })).toBeVisible();
    const rows = summary.getByRole('listitem');
    await expect(rows).toHaveCount(order.lines.length);
    for (const line of order.lines) {
      const row = rows.filter({ has: retailerPage.getByText(line.name, { exact: true }) });
      await expect(row.getByText(`Quantity: ${line.quantity}`, { exact: true })).toBeVisible();
    }
    await expect(summary.getByText(`Total: ${money(order.final_total_minor, order.currency)}`, { exact: true })).toBeVisible();
    await expect(status).toHaveText(`Current status: ${order.status}`);
  });
  await test.step("And the summary does not show the shopper's delivery details or private tracking link", async () => {
    const main = retailerPage.getByRole('main');
    for (const detail of Object.values(details)) await expect(main).not.toContainText(detail);
    await expect(main).not.toContainText(trackingLink);
    await expect(main.getByRole('link').and(main.locator('a[href*="#credential="]'))).toHaveCount(0);
    await expect(main.getByRole('heading', { name: 'Private tracking link', exact: true })).toHaveCount(0);
  });
  await test.step('When the visitor attempts to move directly to Shipped as a standard update', async () => {
    skipResult = await retailerPage.evaluate(async ({ orderId, patch }) => {
      const response = await fetch(`/api/v1/admin/orders/${encodeURIComponent(orderId)}/status`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      });
      const body = await response.json();
      return { status: response.status, code: body.code };
    }, { orderId: placement.order_id, patch: skip.patch });
  });
  await test.step('Then the attempt is rejected and the order remains Placed with Packed as the only standard next stage', async () => {
    expect(skipResult).toEqual({ status: 422, code: 'invalid_status_transition' });
    await retailerPage.reload();
    await expect(status).toHaveText(`Current status: ${skip.expected_status}`);
    await expect(nextButtons).toHaveCount(1);
    await expect(nextButtons).toHaveAccessibleName(`Mark as ${advance.patch.target_status}`);
    await expect(nextButtons).toBeEnabled();
  });
  await test.step('When the visitor advances the order to Packed', async () => {
    await button(retailerPage, `Mark as ${advance.patch.target_status}`).click();
  });
  await test.step('Then the order shows Packed and the shopper sees Packed through the saved link', async () => {
    await expect(status).toHaveText(`Current status: ${advance.expected_status}`);
    await openShopperOrder(page, trackingLink);
    await expect(progress).toHaveText(`Current status: ${advance.expected_status}`);
  });
  await test.step('When the visitor tries to correct the order back to Placed without giving a reason', async () => {
    await target.selectOption({ label: missingReason.patch.target_status });
    await button(retailerPage, 'Record correction').click();
  });
  await test.step('Then the visitor is asked to choose a reason and the order remains Packed', async () => {
    await expect(reason).toHaveAccessibleDescription(/choose .*reason/i);
    await expect(status).toHaveText(`Current status: ${missingReason.expected_status}`);
    await retailerPage.reload();
    await expect(status).toHaveText(`Current status: ${missingReason.expected_status}`);
  });
  await test.step('When the visitor saves the correction with the reason “Reversed a premature update”', async () => {
    await target.selectOption({ label: correction.patch.target_status });
    await reason.selectOption({ label: correctionReason });
    await button(retailerPage, 'Record correction').click();
  });
  await test.step('Then the retailer view confirms the correction and shows Placed without exposing correction history', async () => {
    await expect(retailerPage.getByText('Correction recorded.', { exact: true })).toBeVisible();
    await expect(status).toHaveText(`Current status: ${correction.expected_status}`);
    await expect(retailerPage.getByRole('heading', { name: /correction history|recorded corrections/i })).toHaveCount(0);
    await expect(retailerPage.getByText(correctionReason, { exact: true }).and(retailerPage.locator(':not(option)'))).toHaveCount(0);
  });
  await test.step('And the shopper sees Placed through the saved link without seeing the correction reason', async () => {
    await page.reload();
    await expect(progress).toHaveText(`Current status: ${correction.expected_status}`);
    await expect(page.getByRole('main')).not.toContainText(correctionReason);
  });
});
