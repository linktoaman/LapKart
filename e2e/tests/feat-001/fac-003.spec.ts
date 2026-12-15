import { expect, test } from '@playwright/test';
import { expectSessionRole } from '../../support/pilot-access';

test('An authorized administrator signs in through the retailer and signs out', {
  tag: ['@FEAT-001', '@FAC-003'],
}, async ({ page }) => {
  const staffSignIn = page.getByRole('heading', { name: 'Staff sign-in', exact: true });
  const dashboard = page.getByRole('heading', { name: 'Admin Dashboard', exact: true });

  await test.step('Given a signed-out staff member is authorized to access the Admin Dashboard', async () => {
    await page.goto('/admin/sign-in');
    await expect(staffSignIn).toBeVisible();
    await expectSessionRole(page, null);
  });

  await test.step("When the staff member starts staff sign-in and completes the retailer's identity verification", async () => {
    await page.getByRole('link', { name: 'Sign in with retailer', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Retailer identity verification', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Verify retailer identity', exact: true }).click();
  });

  await test.step('Then the staff member reaches the Admin Dashboard', async () => {
    await expect(page).toHaveURL('/admin');
    await expect(dashboard).toBeVisible();
    await expectSessionRole(page, 'admin');
  });

  await test.step('When the staff member signs out', async () => {
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  });

  await test.step('Then the staff member returns to staff sign-in and no longer has access to the Admin Dashboard', async () => {
    await expect(page).toHaveURL('/admin/sign-in');
    await expect(staffSignIn).toBeVisible();
    await expectSessionRole(page, null);
    await page.goto('/admin');
    await expect(page).toHaveURL('/admin/sign-in');
    await expect(staffSignIn).toBeVisible();
    await expect(dashboard).toHaveCount(0);
  });
});
