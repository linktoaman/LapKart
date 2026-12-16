import { expect, test } from '@playwright/test';
import { expectNoAccessPrompt, pilotRecords } from '../../support/pilot-access';

test('A fresh visitor updates a listing and advances a simulated order', {
  tag: ['@FEAT-001', '@FAC-002'],
}, async ({ page }) => {
  const records = pilotRecords('FAC-002');
  const [sleeve] = records('products');
  const [order] = records('orders');
  const [retailer] = records('navigation_surfaces');
  const listingLink = page.getByRole('link', { name: `Edit ${sleeve.name}`, exact: true });
  const orderLink = page.getByRole('link', { name: `View order ${order.id}`, exact: true });
  const dashboardLink = page.getByRole('link', { name: 'Back to dashboard', exact: true });
  const fit = page.getByLabel('Maximum screen size (inches)', { exact: true });
  const price = page.getByLabel('Price (minor units)', { exact: true });
  const stock = page.getByLabel('Stock quantity', { exact: true });

  await test.step('Given the Linden Laptop Sleeve is available to edit in the retailer catalog', async () => {
    expect(sleeve.published).toBe(true);
  });

  await test.step('And a simulated order for the sleeve is Placed', async () => {
    expect(order.status).toBe('Placed');
    expect(order.lines).toContainEqual(expect.objectContaining({ product_id: sleeve.id }));
  });

  await test.step('And the visitor has no existing session or assigned role', async () => {
    expect(await page.context().storageState()).toEqual({ cookies: [], origins: [] });
  });

  await test.step('When the visitor opens the retailer tools and saves a 15-inch fit, a price of $32.00, and 6 units in stock for the sleeve', async () => {
    await page.goto(retailer.path);
    await expect(page.getByRole('heading', { name: 'Admin Dashboard', exact: true })).toBeVisible();
    await expectNoAccessPrompt(page);
    await listingLink.click();
    await expectNoAccessPrompt(page);
    await fit.fill('15');
    await price.fill('3200');
    await stock.fill('6');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.getByText('Listing saved.', { exact: true })).toBeVisible();
  });

  await test.step('Then reopening the listing shows the saved fit, price, and stock', async () => {
    await dashboardLink.click();
    await listingLink.click();
    await expect(fit).toHaveValue('15');
    await expect(price).toHaveValue('3200');
    await expect(stock).toHaveValue('6');
    await expectNoAccessPrompt(page);
  });

  await test.step('When the visitor opens the order and advances it once from Placed to Packed', async () => {
    await dashboardLink.click();
    await orderLink.click();
    await expect(page.getByRole('heading', { name: 'Current status: Placed', exact: true })).toBeVisible();
    await expectNoAccessPrompt(page);
    await page.getByRole('button', { name: 'Mark as Packed', exact: true }).click();
    await expect(page.getByText('Simulated status updated.', { exact: true })).toBeVisible();
  });

  await test.step('Then reopening the order shows Packed', async () => {
    await dashboardLink.click();
    await orderLink.click();
    await expect(page.getByRole('heading', { name: 'Current status: Packed', exact: true })).toBeVisible();
  });

  await test.step('And the visitor was not asked to sign in or obtain a role at any point', async () => {
    await expectNoAccessPrompt(page);
  });
});
