import { expect } from '@playwright/test';
import { button, openRetailerOrder, openShopperOrder, test } from '../../support/admin-operations';

test('An anonymous correction updates the private tracking view without exposing audit', {
  tag: ['@FEAT-006', '@FAC-004'],
}, async ({ admin, page, retailerPage }) => {
  const correction = admin.record('correction_cases', 'admin-correction-premature-packing');
  const sleeve = admin.record('orders', correction.order_id);
  const other = admin.record('orders', 'ceda6000000040008000000000000003');
  const trackingLink = admin.trackingLink(sleeve);
  const reason = retailerPage.getByLabel('Correction reason', { exact: true });
  const target = retailerPage.getByLabel('Target status', { exact: true });
  const history = retailerPage.getByRole('region', { name: 'Recorded corrections', exact: true });
  const progress = page.getByRole('region', { name: 'Simulated progress', exact: true });

  await test.step('Given the shopper has a separate tracking link showing Packed', async () => {
    await openShopperOrder(page, trackingLink);
    await expect(progress.getByRole('status')).toHaveText('Current status: Packed');
  });
  await test.step('And the retailer view does not show existing correction history', async () => {
    await openRetailerOrder(retailerPage, other);
    await expect(retailerPage.getByRole('heading', { name: 'Current status: Shipped' })).toBeVisible();
    await expect(history).toHaveCount(0);
  });
  await test.step('When a visitor tries to correct the status without a reason', async () => {
    await openRetailerOrder(retailerPage, sleeve);
    await target.selectOption({ label: correction.patch.target_status });
    await button(retailerPage, 'Record correction').click();
    await expect(reason).toHaveAttribute('aria-invalid', 'true');
    await expect(reason).toHaveAccessibleDescription(/choose .*reason/i);
    await retailerPage.reload();
    await expect(retailerPage.getByRole('heading', { name: 'Current status: Packed' })).toBeVisible();
  });
  await test.step('Then a reason allows the correction to persist without showing audit', async () => {
    await target.selectOption({ label: correction.patch.target_status });
    await reason.selectOption({ label: correction.patch.reason });
    await button(retailerPage, 'Record correction').click();
    await expect(retailerPage.getByText('Correction recorded.', { exact: true })).toBeVisible();
    await retailerPage.reload();
    await expect(retailerPage.getByRole('heading', { name: 'Current status: Placed' })).toBeVisible();
    await expect(history).toHaveCount(0);
    await expect(retailerPage.locator('main a[href^="/orders/"]')).toHaveCount(0);
  });
  await test.step('And revisiting private tracking reflects the corrected status', async () => {
    await page.reload();
    await expect(progress.getByRole('status')).toHaveText('Current status: Placed');
    await expect(page.getByText(correction.patch.reason, { exact: true })).toHaveCount(0);
  });
});
