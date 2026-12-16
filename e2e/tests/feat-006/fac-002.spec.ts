import { expect } from '@playwright/test';
import { button, expectReceipt, openRetailerDashboard, openShopperOrder, test } from '../../support/admin-operations';
import { money } from '../../support/order-tracking';

test('An anonymous visitor corrects listing values without changing a shopper receipt', {
  tag: ['@FEAT-006', '@FAC-002'],
}, async ({ admin, page, retailerPage }) => {
  test.setTimeout(60_000);
  const hub = admin.record('products', 'cedar-travel-hub');
  const sleeve = admin.record('products', 'cedar-sleeve');
  const laptop = admin.record('products', 'cedar-studio-laptop');
  const order = admin.record('orders', 'ceda6000000040008000000000000001');
  const price = retailerPage.getByLabel('Price (minor units)', { exact: true });
  const stock = retailerPage.getByLabel('Stock quantity', { exact: true });
  const results = page.getByRole('region', { name: 'Results', exact: true });
  const search = `/accessories?${new URLSearchParams({ q: hub.name })}`;
  const hubResult = results.getByRole('link', { name: `View details for ${hub.name}`, exact: true });
  const compatible = page.getByRole('region', { name: 'Compatible accessories', exact: true });
  const hubRecommendation = compatible.getByRole('link', { name: `View details for ${hub.name}`, exact: true });

  async function openHub() {
    await page.goto(`/products/${hub.id}`);
    await expect(page.getByRole('heading', { name: hub.name, level: 1, exact: true })).toBeVisible();
  }

  await test.step("Given a shopper's saved receipt lists two Cedar Travel Hubs at $25.00 each and one Cedar Sleeve at $35.00 for a total of $85.00", async () => {
    await openShopperOrder(page, admin.trackingLink(order));
    await expectReceipt(page, order);
  });
  await test.step('And the Cedar Travel Hub appears in accessory browsing, search, and compatible recommendations for the Cedar Studio Laptop', async () => {
    await page.goto('/accessories');
    await expect(hubResult).toBeVisible();
    const unrelated = results.getByRole('link', { name: `View details for ${sleeve.name}`, exact: true });
    await expect(unrelated).toBeVisible();
    await page.goto(search);
    await expect(hubResult).toBeVisible();
    await expect.soft(unrelated, 'Accessory search filters browsing results to the Cedar Travel Hub').toHaveCount(0);
    await page.goto(`/products/${laptop.id}`);
    await expect(hubRecommendation).toBeVisible();
  });
  await test.step('When an anonymous retailer visitor tries to save a negative price and negative stock for the hub', async () => {
    await openRetailerDashboard(retailerPage);
    await retailerPage.getByRole('link', { name: `Edit ${hub.name}`, exact: true }).click();
    await price.fill('-100');
    await stock.fill('-1');
    await button(retailerPage, 'Save changes').click();
  });
  await test.step('Then the price and stock fields each explain that negative values are not allowed', async () => {
    for (const field of [price, stock]) {
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(field).toHaveAccessibleDescription(/from 0 to|non.?negative|cannot be negative|at least 0/i);
    }
  });
  await test.step('And the invalid values are not saved', async () => {
    await retailerPage.reload();
    await expect(price).toHaveValue(String(hub.price_minor));
    await expect(stock).toHaveValue(String(hub.stock));
    await openHub();
    await expect(page.getByText(money(hub.price_minor, hub.currency), { exact: true })).toBeVisible();
    await expect(page.getByText(`In stock · ${hub.stock} available`, { exact: true })).toBeVisible();
  });
  await test.step('When the retailer visitor saves the hub at $28.00 with 3 in stock', async () => {
    await price.fill('2800');
    await stock.fill('3');
    await button(retailerPage, 'Save changes').click();
    await expect(retailerPage.getByText('Listing saved.', { exact: true })).toBeVisible();
  });
  await test.step('Then shoppers can see the new price and stock', async () => {
    await page.reload();
    await expect(page.getByText('$28.00', { exact: true })).toBeVisible();
    await expect(page.getByText('In stock · 3 available', { exact: true })).toBeVisible();
  });
  await test.step('When the retailer visitor confirms unpublishing the hub', async () => {
    await button(retailerPage, 'Unpublish').click();
    await retailerPage.getByRole('dialog', { name: `Unpublish ${hub.name}?`, exact: true })
      .getByRole('button', { name: 'Confirm unpublish', exact: true }).click();
    await expect(retailerPage.getByText('Listing unpublished. Simulated order history was preserved.', { exact: true })).toBeVisible();
  });
  await test.step('Then the hub no longer appears in accessory browsing, search, or compatible recommendations for the Cedar Studio Laptop', async () => {
    await page.goto('/accessories');
    await expect(results.getByRole('status')).toHaveText(/^\d+ (accessory|accessories)$/);
    await expect(hubResult).toHaveCount(0);
    await page.goto(search);
    await expect(results.getByRole('status')).toHaveText(/^\d+ (accessory|accessories)$/);
    await expect(hubResult).toHaveCount(0);
    await expect.soft(results.getByRole('heading', { name: 'No matching products', exact: true }),
      'Searching for the unpublished hub returns no matching products').toBeVisible();
    await page.goto(`/products/${laptop.id}`);
    await expect(compatible.getByRole('article').first().or(
      compatible.getByText('There are no verified recommendations for this laptop.', { exact: true }),
    )).toBeVisible();
    await expect(hubRecommendation).toHaveCount(0);
  });
  await test.step("And the shopper's saved receipt still shows the original items, quantities, prices, and $85.00 total", async () => {
    await openShopperOrder(page, admin.trackingLink(order));
    await expectReceipt(page, order);
  });
});
