import { expect } from '@playwright/test';
import { button, openShopperOrder, openStaffOrder, signInStaff, test } from '../../support/admin-operations';

test('An explained correction updates tracking and leaves a staff record', {
  tag: ['@FEAT-006', '@FAC-004'],
}, async ({ admin, page, staffPage }) => {
  test.setTimeout(60_000);
  const correction = admin.record('correction_cases', 'admin-correction-premature-packing');
  const sleeve = admin.record('orders', correction.order_id);
  const other = admin.record('orders', 'ceda6000000040008000000000000003');
  const [existing] = other.correction_history;
  const history = staffPage.getByRole('region', { name: 'Recorded corrections', exact: true });
  const rows = history.getByRole('listitem');
  const reason = staffPage.getByLabel('Correction reason', { exact: true });
  const progress = page.getByRole('region', { name: 'Simulated progress', exact: true });
  let originalHistory: string[];

  await test.step("Given a shopper's order for one Cedar Sleeve shows Packed even though the update was premature", async () => {
    await admin.signInShopper(page);
    await openShopperOrder(page, sleeve);
    await expect(progress.getByRole('status')).toHaveText('Current status: Packed');
  });
  await test.step('And another order already has a recorded correction', async () => {
    await signInStaff(staffPage);
    await openStaffOrder(staffPage, other);
    await expect(rows).toHaveCount(1);
    await expect(rows.getByText(`${existing.old_status} → ${existing.new_status}`, { exact: true })).toBeVisible();
    await expect(rows.getByText(existing.reason, { exact: true })).toBeVisible();
    originalHistory = await rows.allTextContents();
  });
  await test.step('When an authorized staff member tries to correct the sleeve order to Placed without choosing a reason', async () => {
    await openStaffOrder(staffPage, sleeve);
    await staffPage.getByLabel('Target status', { exact: true }).selectOption({ label: correction.patch.target_status });
    await button(staffPage, 'Record correction').click();
  });
  await test.step('Then the reason field asks for a reason, the order remains Packed, and no correction is recorded for it', async () => {
    await expect(reason).toHaveAttribute('aria-invalid', 'true');
    await expect(reason).toHaveAccessibleDescription(/choose .*reason/i);
    await staffPage.reload();
    await expect(staffPage.getByRole('heading', { name: 'Current status: Packed', exact: true })).toBeVisible();
    await expect(history.getByText('No corrections recorded.', { exact: true })).toBeVisible();
  });
  await test.step('When the staff member chooses “Reversed a premature update” and saves the correction', async () => {
    await staffPage.getByLabel('Target status', { exact: true }).selectOption({ label: correction.patch.target_status });
    await reason.selectOption({ label: correction.patch.reason });
    await button(staffPage, 'Record correction').click();
    await expect(staffPage.getByText('Correction recorded.', { exact: true })).toBeVisible();
  });
  await test.step('Then the staff correction history records Packed as the previous status, Placed as the corrected status, and “Reversed a premature update” as the reason', async () => {
    await staffPage.reload();
    await expect(rows).toHaveCount(1);
    await expect(rows.getByText('Packed → Placed', { exact: true })).toBeVisible();
    await expect(rows.getByText(correction.patch.reason, { exact: true })).toBeVisible();
  });
  await test.step("And the other order's correction is unchanged", async () => {
    await openStaffOrder(staffPage, other);
    await expect(rows).toHaveText(originalHistory);
  });
  await test.step('When the shopper opens tracking for the sleeve order', async () => {
    await page.getByRole('link', { name: 'Back to my orders', exact: true }).click();
    await page.getByRole('link', { name: `Track order ${sleeve.id}`, exact: true }).click();
  });
  await test.step('Then the shopper sees Placed as its current status', async () => {
    await expect(progress.getByRole('status')).toHaveText('Current status: Placed');
  });
});
