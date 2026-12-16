import { expect, test, type Page } from '@playwright/test';
import { expectNoAccessControls, expectNoAccessPrompt, pilotRecords } from '../../support/pilot-access';

test('Public navigation omits access controls and former access destinations do not sign anyone in', {
  tag: ['@FEAT-001', '@FAC-003'],
}, async ({ page, context }) => {
  const records = pilotRecords('FAC-003');
  const [storefront, retailer] = records('navigation_surfaces');
  const destinations = records('retired_destinations');
  const retailerPage = await context.newPage();
  const destinationPages = new Map<string, Page>();

  await test.step('Given the visitor has no existing session', async () => {
    expect(await context.storageState()).toEqual({ cookies: [], origins: [] });
  });

  await test.step('When the visitor opens the storefront and the retailer tools', async () => {
    await page.goto(storefront.path);
    await expect(page.getByRole('heading', { name: 'Welcome to LapKart', exact: true })).toBeVisible();
    await retailerPage.goto(retailer.path);
    await expect(retailerPage.getByRole('heading', { name: 'Admin Dashboard', exact: true })).toBeVisible();
  });

  await test.step('Then neither navigation offers sign-in, registration, or sign-out', async () => {
    for (const surface of [page, retailerPage]) {
      const navigation = surface.getByRole('navigation', { name: 'Primary navigation', exact: true });
      await expect(navigation).toBeVisible();
      await expectNoAccessControls(navigation);
    }
  });

  await test.step('When the visitor opens the former shopper sign-in page, shopper email-link destination, and staff sign-in page directly', async () => {
    for (const { path } of destinations) {
      const destination = await context.newPage();
      destinationPages.set(path, destination);
      await destination.goto(path);
    }
  });

  await test.step('Then each destination reports that the page is unavailable without offering a sign-in flow', async () => {
    for (const [path, destination] of destinationPages) {
      await expect(destination).toHaveURL(path);
      await expect(destination.getByRole('heading', { name: 'This page is not available', exact: true })).toBeVisible();
      await expectNoAccessPrompt(destination);
    }
  });

  await test.step('And none of the former destinations signs the visitor in', async () => {
    expect(await context.cookies()).not.toContainEqual(expect.objectContaining({ name: '__Host-lapkart-session' }));
  });
});
