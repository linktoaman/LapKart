import { expect, test } from '@playwright/test';
import { expectNoAccessPrompt, pilotRecords } from '../../support/pilot-access';

test('A fresh visitor places a simulated order from the storefront', {
  tag: ['@FEAT-001', '@FAC-001'],
}, async ({ page }) => {
  const records = pilotRecords('FAC-001');
  const [hub] = records('products');
  const [storefront] = records('navigation_surfaces');
  const [delivery] = records('fictional_details');
  const [payment] = records('payment_simulations');

  await test.step('Given the Linden Travel Hub is published and in stock', async () => {
    expect(hub.published).toBe(true);
    expect(hub.stock).toBeGreaterThan(0);
  });

  await test.step('And the visitor has no existing session', async () => {
    expect(await page.context().storageState()).toEqual({ cookies: [], origins: [] });
  });

  await test.step('When the visitor opens the storefront and adds the hub to their cart', async () => {
    await page.goto(storefront.path);
    await expect(page.getByRole('heading', { name: 'Welcome to LapKart', exact: true })).toBeVisible();
    await expectNoAccessPrompt(page);
    await page.getByRole('link', { name: 'Browse accessories', exact: true }).click();
    await page.getByRole('link', { name: `View details for ${hub.name}`, exact: true }).click();
    await expectNoAccessPrompt(page);
    await page.getByRole('button', { name: 'Add to cart', exact: true }).click();
    await expect(page.getByText(`${hub.name} added to cart.`, { exact: true })).toBeVisible();
  });

  await test.step("And completes checkout using the pilot's fictional sample delivery details and a successful simulated payment", async () => {
    await page.getByRole('link', { name: 'View cart', exact: true }).click();
    await expectNoAccessPrompt(page);
    await page.getByRole('link', { name: 'Continue to checkout', exact: true }).click();
    await expectNoAccessPrompt(page);
    await page.getByLabel('Fictional name', { exact: true }).fill(delivery.customer_name);
    await page.getByLabel('Fictional street', { exact: true }).fill(delivery.street);
    await page.getByLabel('Fictional city', { exact: true }).fill(delivery.city);
    await page.getByLabel('Fictional postal code', { exact: true }).fill(delivery.postal_code);
    await page.getByRole('button', { name: 'Review order', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Review and payment', exact: true })).toBeVisible();
    await expectNoAccessPrompt(page);
    expect(payment.simulated_outcome).toBe('success');
    await page.getByRole('radio', { name: 'Successful', exact: true }).check();
    await page.getByRole('button', { name: 'Place simulated order', exact: true }).click();
  });

  await test.step('Then the visitor sees confirmation that the simulated order was placed', async () => {
    await expect(page.getByRole('heading', { name: 'Simulated order placed', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Purchased items', exact: true })
      .getByText(hub.name, { exact: true })).toBeVisible();
  });

  await test.step('And the visitor was not asked to sign in or provide an access email at any point', async () => {
    await expectNoAccessPrompt(page);
  });
});
