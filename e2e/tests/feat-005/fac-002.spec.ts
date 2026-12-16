import { expect } from '@playwright/test';
import { expectPlaced, reviewCart, submitOrder } from '../../support/checkout';
import { expectReceipt, openCart, openTrackingLink, saveTrackingLink, test } from '../../support/order-tracking';

test('A saved private link shows current progress and preserves the original receipt', {
  tag: ['@FEAT-005', '@FAC-002'],
}, async ({ freshPage, page, tracking }) => {
  const order = tracking.hubOrder();
  const [line] = order.lines;
  const packed = tracking.statusUpdate('hub-order-packed');
  const corrected = tracking.statusUpdate('hub-order-corrected');
  const price = tracking.productUpdate('hub-repriced');
  const hub = tracking.product(price.product_id);
  const unlisted = tracking.productCheckpoint('hub-unlisted-after-reprice');
  const progress = freshPage.getByRole('region', { name: 'Simulated progress', exact: true }).getByRole('status');
  const staffStatus = (status: string) => page.getByRole('heading', { name: `Current status: ${status}`, exact: true });
  const originalReceipt = () => expectReceipt(freshPage, line, order.currency, order.final_total_minor);
  let orderId: string;
  let savedLink: URL;

  await test.step('Given a shopper has saved the private tracking link from confirmation after a successful simulated purchase of one Alder Travel Hub at $25.00', async () => {
    await tracking.seed();
    await openCart(page, order.lines);
    await reviewCart(page, order.fictional_details);
    orderId = await expectPlaced(page, await submitOrder(page, tracking.outcome('tracking-simulated-success')));
    savedLink = await saveTrackingLink(page, orderId);
  });
  await test.step('When an authorized staff member advances the order from Placed to Packed', async () => {
    await page.goto('/admin');
    const orderLink = page.getByRole('link', { name: `View order ${orderId}`, exact: true });
    await expect(orderLink, 'The staff dashboard must expose the newly placed order').toBeVisible();
    await orderLink.click();
    await expect(staffStatus(packed.expected_status)).toBeVisible();
    await page.getByRole('button', { name: `Mark as ${packed.status}`, exact: true }).click();
    await expect(staffStatus(packed.status)).toBeVisible();
  });
  await test.step('And the shopper opens the saved link in a fresh browser without signing in', async () => {
    await openTrackingLink(freshPage, savedLink);
  });
  await test.step('Then tracking shows Packed', async () => {
    await expect(progress).toHaveText(`Current status: ${packed.status}`);
  });
  await test.step('And the receipt lists one Alder Travel Hub at $25.00 and a final total of $25.00', async () => {
    await originalReceipt();
  });
  await test.step('When the staff member corrects the status because the order was marked Packed prematurely', async () => {
    await expect(staffStatus(corrected.expected_status)).toBeVisible();
    await page.getByLabel('Target status', { exact: true }).selectOption({ label: corrected.status });
    await page.getByLabel('Correction reason', { exact: true }).selectOption({ label: 'Reversed a premature update' });
    await page.getByRole('button', { name: 'Record correction', exact: true }).click();
    await expect(staffStatus(corrected.status)).toBeVisible();
  });
  await test.step('And the shopper reopens the saved link', async () => {
    await openTrackingLink(freshPage, savedLink);
  });
  await test.step('Then tracking shows Placed instead of Packed', async () => {
    await expect(progress).toHaveText(`Current status: ${corrected.status}`);
  });
  await test.step("When the staff member raises the hub's catalog price to $32.00", async () => {
    await page.goto('/admin');
    await page.getByRole('link', { name: `Edit ${hub.name}`, exact: true }).click();
    await page.getByLabel('Price (minor units)', { exact: true }).fill(String(price.price_minor));
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.getByText('Listing saved.', { exact: true })).toBeVisible();
  });
  await test.step('And the shopper reopens the saved link', async () => {
    await openTrackingLink(freshPage, savedLink);
  });
  await test.step('Then the receipt still lists one Alder Travel Hub at $25.00 and a final total of $25.00', async () => {
    await originalReceipt();
  });
  await test.step('When the staff member removes the hub from the storefront', async () => {
    await page.getByRole('button', { name: 'Unpublish', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: `Unpublish ${unlisted.name}?`, exact: true });
    await dialog.getByRole('button', { name: 'Confirm unpublish', exact: true }).click();
    await expect(page.getByText('Listing unpublished. Simulated order history was preserved.', { exact: true })).toBeVisible();
  });
  await test.step('And the shopper reopens the saved link', async () => {
    await openTrackingLink(freshPage, savedLink);
  });
  await test.step('Then the receipt still lists one Alder Travel Hub at $25.00 and a final total of $25.00', async () => {
    await originalReceipt();
  });
});
