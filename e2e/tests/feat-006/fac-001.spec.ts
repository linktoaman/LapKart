import { expect } from '@playwright/test';
import { button, expectImage, expectReceipt, openRetailerDashboard, openShopperOrder, test, uploadImage } from '../../support/admin-operations';
import { money } from '../../support/order-tracking';

test('A visitor publishes and edits listings without signing in', {
  tag: ['@FEAT-006', '@FAC-001'],
}, async ({ admin, page, retailerPage }) => {
  test.setTimeout(60_000);
  const laptop = admin.record('products', 'cedar-studio-laptop');
  const memory = admin.record('product_updates', 'admin-edit-laptop-memory').patch.specs?.ram_gb;
  const sleeve = admin.record('product_creates', 'admin-publish-travel-sleeve');
  const edit = admin.record('product_updates', 'admin-edit-travel-sleeve').patch;
  const zeroStock = admin.record('product_updates', 'admin-zero-travel-sleeve-stock').patch.stock;
  const { name } = sleeve;
  const blue = admin.record('image_assets', 'admin-blue-image');
  const plum = admin.record('image_assets', 'admin-plum-image');
  const price = retailerPage.getByLabel('Price (minor units)', { exact: true });
  const stock = retailerPage.getByLabel('Stock quantity', { exact: true });
  const screen = retailerPage.getByLabel('Maximum screen size (inches)', { exact: true });
  const specs = page.getByRole('region', { name: 'Specifications', exact: true });
  const add = button(page, 'Add to cart');

  await test.step('Given the Cedar Studio Laptop is published with 16 GB of memory', async () => {
    await page.goto(`/products/${laptop.id}`);
    await expect(page.getByRole('heading', { name: laptop.name, exact: true })).toBeVisible();
    await expect(specs.getByText(`${laptop.specs.ram_gb} GB`, { exact: true })).toBeVisible();
  });
  await test.step('And a fresh visitor opens the retailer tools without signing in', async () => {
    await openRetailerDashboard(retailerPage);
  });
  await test.step('When the visitor changes the laptop memory to 32 GB', async () => {
    await retailerPage.getByRole('link', { name: `Edit ${laptop.name}`, exact: true }).click();
    await retailerPage.getByLabel('RAM (GB)', { exact: true }).fill(String(memory));
    await button(retailerPage, 'Save changes').click();
    await expect(retailerPage.getByText('Listing saved.', { exact: true })).toBeVisible();
  });
  await test.step('And the visitor publishes a Cedar Travel Sleeve at $40.00 for screens up to 14 inches with 4 in stock', async () => {
    await openRetailerDashboard(retailerPage);
    await retailerPage.getByRole('link', { name: 'Add accessory', exact: true }).click();
    await retailerPage.getByLabel('Listing name', { exact: true }).fill(name);
    await retailerPage.getByLabel('Brand', { exact: true }).fill(sleeve.brand);
    await retailerPage.getByLabel('Model', { exact: true }).fill(sleeve.model);
    await retailerPage.getByLabel('Description', { exact: true }).fill(sleeve.description);
    await retailerPage.getByLabel('Currency', { exact: true }).fill(sleeve.currency);
    await retailerPage.getByLabel('Category', { exact: true }).fill(sleeve.category);
    await price.fill(String(sleeve.price_minor));
    await screen.fill(String(sleeve.specs.max_screen_inches));
    await stock.fill(String(sleeve.stock));
    await retailerPage.getByRole('checkbox', { name: 'Publish to the pilot catalog', exact: true }).setChecked(sleeve.published);
    await button(retailerPage, 'Create listing').click();
    await expect(button(retailerPage, 'Unpublish')).toBeVisible();
  });
  await test.step('And the visitor uploads a synthetic blue product image', async () => {
    await uploadImage(retailerPage, blue, 'Upload image');
  });
  await test.step('Then shoppers see 32 GB of memory on the laptop listing', async () => {
    await page.reload();
    await expect(page.getByRole('heading', { name: laptop.name, exact: true })).toBeVisible();
    await expect(specs.getByText(`${memory} GB`, { exact: true })).toBeVisible();
  });
  await test.step('And shoppers see the sleeve at $40.00 with a 14-inch maximum screen size, the blue image, and 4 available', async () => {
    await page.goto('/accessories');
    await page.getByRole('link', { name: `View details for ${name}`, exact: true }).click();
    await expect(page.getByRole('heading', { name, level: 1, exact: true })).toBeVisible();
    await expect(specs.getByText('$40.00', { exact: true })).toBeVisible();
    await expect(specs.getByText('14 in', { exact: true })).toBeVisible();
    await expect(specs.getByText('In stock · 4 available', { exact: true })).toBeVisible();
    await expectImage(page, blue);
  });
  await test.step('When the visitor changes the sleeve price to $45.00, the maximum screen size to 15 inches, and the stock to 2', async () => {
    await price.fill(String(edit.price_minor));
    await screen.fill(String(edit.specs?.max_screen_inches));
    await stock.fill(String(edit.stock));
    await button(retailerPage, 'Save changes').click();
    await expect(retailerPage.getByText('Listing saved.', { exact: true })).toBeVisible();
  });
  await test.step('And the visitor replaces the sleeve image with a synthetic plum image', async () => {
    await uploadImage(retailerPage, plum, 'Replace image');
  });
  await test.step('Then shoppers see $45.00, the 15-inch maximum screen size, the plum image instead of the blue image, and 2 available', async () => {
    await page.reload();
    await expect(specs.getByText('$45.00', { exact: true })).toBeVisible();
    await expect(specs.getByText('15 in', { exact: true })).toBeVisible();
    await expect(specs.getByText('In stock · 2 available', { exact: true })).toBeVisible();
    await expectImage(page, plum);
    await expect(page.getByRole('img', { name: blue.alt, exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: new RegExp(blue.alt) })).toHaveCount(0);
  });
  await test.step('And a shopper can add the sleeve to their cart', async () => {
    await add.click();
    await expect(page.getByText(`${name} added to cart.`, { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Cart (1)', exact: true })).toBeVisible();
  });
  await test.step('When the visitor sets the sleeve stock to zero', async () => {
    await stock.fill(String(zeroStock));
    await button(retailerPage, 'Save changes').click();
    await expect(retailerPage.getByText('Listing saved.', { exact: true })).toBeVisible();
  });
  await test.step('Then the sleeve is still listed but marked out of stock', async () => {
    await page.reload();
    await expect(page.getByRole('heading', { name, level: 1, exact: true })).toBeVisible();
    await expect(specs.getByText('Out of stock', { exact: true })).toBeVisible();
  });
  await test.step('And the shopper cannot add another sleeve or buy the one already in the cart', async () => {
    await expect(add).toBeDisabled();
    await page.getByRole('link', { name: 'View cart', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Cart items', exact: true }).getByText(name, { exact: true })).toBeVisible();
    await expect(button(page, 'Continue to checkout')).toBeDisabled();
    await page.goto('/checkout');
    await expect(page.getByText('Return to your cart to check the items before continuing.', { exact: true })).toBeVisible();
    await expect(button(page, 'Review order')).toBeDisabled();
  });
});

test('Invalid catalog edits and unpublication do not alter a saved receipt', {
  tag: ['@FEAT-006', '@FAC-001'],
}, async ({ admin, page, retailerPage }) => {
  test.setTimeout(60_000);
  const hub = admin.record('products', 'cedar-travel-hub');
  const sleeve = admin.record('products', 'cedar-sleeve');
  const laptop = admin.record('products', 'cedar-studio-laptop');
  const order = admin.record('orders', 'ceda6000000040008000000000000001');
  const invalid = admin.record('product_updates', 'admin-invalid-hub-edit').patch;
  const edit = admin.record('product_updates', 'admin-edit-hub').patch;
  const price = retailerPage.getByLabel('Price (minor units)', { exact: true });
  const stock = retailerPage.getByLabel('Stock quantity', { exact: true });
  const results = page.getByRole('region', { name: 'Results', exact: true });
  const count = results.getByRole('status');
  const search = `/accessories?${new URLSearchParams({ q: hub.name })}`;
  const hubLink = { name: `View details for ${hub.name}`, exact: true };
  const hubResult = results.getByRole('link', hubLink);
  const compatible = page.getByRole('region', { name: 'Compatible accessories', exact: true });
  const hubRecommendation = compatible.getByRole('link', hubLink);
  const specs = page.getByRole('region', { name: 'Specifications', exact: true });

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
    await expect.soft(unrelated, 'Searching for the hub filters out the unrelated sleeve').toHaveCount(0);
    await page.goto(`/products/${laptop.id}`);
    await expect(hubRecommendation).toBeVisible();
  });
  await test.step('When a visitor tries to save a negative price and negative stock for the hub without signing in', async () => {
    await openRetailerDashboard(retailerPage);
    await retailerPage.getByRole('link', { name: `Edit ${hub.name}`, exact: true }).click();
    await price.fill(String(invalid.price_minor));
    await stock.fill(String(invalid.stock));
    await button(retailerPage, 'Save changes').click();
  });
  await test.step('Then both fields explain that negative values are not allowed', async () => {
    for (const field of [price, stock]) {
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(field).toHaveAccessibleDescription(/from 0 to|non.?negative|cannot be negative|at least 0/i);
    }
  });
  await test.step('And the existing price and stock remain unchanged', async () => {
    await retailerPage.reload();
    await expect(price).toHaveValue(String(hub.price_minor));
    await expect(stock).toHaveValue(String(hub.stock));
    await page.goto(`/products/${hub.id}`);
    await expect(specs.getByText(money(hub.price_minor, hub.currency), { exact: true })).toBeVisible();
    await expect(specs.getByText(`In stock · ${hub.stock} available`, { exact: true })).toBeVisible();
  });
  await test.step('When the visitor saves the hub at $28.00 with 3 in stock', async () => {
    await price.fill(String(edit.price_minor));
    await stock.fill(String(edit.stock));
    await button(retailerPage, 'Save changes').click();
    await expect(retailerPage.getByText('Listing saved.', { exact: true })).toBeVisible();
  });
  await test.step('Then shoppers see the new price and stock', async () => {
    await page.reload();
    await expect(specs.getByText('$28.00', { exact: true })).toBeVisible();
    await expect(specs.getByText('In stock · 3 available', { exact: true })).toBeVisible();
  });
  await test.step('When the visitor confirms unpublishing the hub', async () => {
    await button(retailerPage, 'Unpublish').click();
    await retailerPage.getByRole('dialog', { name: `Unpublish ${hub.name}?`, exact: true })
      .getByRole('button', { name: 'Confirm unpublish', exact: true }).click();
    await expect(button(retailerPage, 'Unpublish')).toHaveCount(0);
  });
  await test.step('Then the hub no longer appears in accessory browsing, search, or compatible recommendations for the Cedar Studio Laptop', async () => {
    await page.goto('/accessories');
    await expect(count).toHaveText(/^\d+ (accessory|accessories)$/);
    await expect(hubResult).toHaveCount(0);
    await page.goto(search);
    await expect(count).toHaveText(/^\d+ (accessory|accessories)$/);
    await expect(hubResult).toHaveCount(0);
    await expect.soft(results.getByRole('heading', { name: 'No matching products', exact: true })).toBeVisible();
    await page.goto(`/products/${laptop.id}`);
    await expect(compatible.getByRole('article').first().or(
      compatible.getByText('There are no verified recommendations for this laptop.', { exact: true }),
    )).toBeVisible();
    await expect(hubRecommendation).toHaveCount(0);
  });
  await test.step("And the saved receipt still shows the original items, quantities, prices, and $85.00 total", async () => {
    await openShopperOrder(page, admin.trackingLink(order));
    await expectReceipt(page, order);
  });
});
