import { expect } from '@playwright/test';
import { button, expectImage, openRetailerDashboard, test, uploadImage } from '../../support/admin-operations';

test('An anonymous retailer visitor publishes a listing and shoppers see subsequent changes', {
  tag: ['@FEAT-006', '@FAC-001'],
}, async ({ admin, page, retailerPage }) => {
  test.setTimeout(60_000);
  const name = 'Cedar Travel Sleeve';
  const blue = admin.record('image_assets', 'admin-blue-image');
  const plum = admin.record('image_assets', 'admin-plum-image');
  const price = retailerPage.getByLabel('Price (minor units)', { exact: true });
  const stock = retailerPage.getByLabel('Stock quantity', { exact: true });
  const screen = retailerPage.getByLabel('Maximum screen size (inches)', { exact: true });
  const specs = page.getByRole('region', { name: 'Specifications', exact: true });
  const add = button(page, 'Add to cart');

  await test.step('Given an anonymous retailer visitor can add listings and use approved product images', async () => {
    await openRetailerDashboard(retailerPage);
    await retailerPage.getByRole('link', { name: 'Add accessory', exact: true }).click();
    await expect(button(retailerPage, 'Create listing')).toBeEnabled();
  });
  await test.step('And an anonymous shopper can browse the storefront', async () => {
    await page.goto('/accessories');
    await expect(page.getByRole('heading', { name: 'Accessories', exact: true })).toBeVisible();
  });
  await test.step('When the retailer visitor creates and publishes a Cedar Travel Sleeve at $40.00 for screens up to 14 inches with 4 in stock', async () => {
    await retailerPage.getByLabel('Listing name', { exact: true }).fill(name);
    await retailerPage.getByLabel('Currency', { exact: true }).fill('USD');
    await retailerPage.getByLabel('Category', { exact: true }).fill('Laptop Bags');
    await price.fill('4000');
    await screen.fill('14');
    await stock.fill('4');
    await retailerPage.getByRole('checkbox', { name: 'Publish to the pilot catalog', exact: true }).check();
    await button(retailerPage, 'Create listing').click();
    await expect(button(retailerPage, 'Unpublish')).toBeVisible();
  });
  await test.step('And the retailer visitor uploads a blue product image', async () => {
    await uploadImage(retailerPage, blue, 'Upload image');
  });
  await test.step('Then the storefront shows the sleeve at $40.00 with a 14-inch maximum screen size, the blue image, and 4 available', async () => {
    await page.reload();
    await page.getByRole('link', { name: `View details for ${name}`, exact: true }).click();
    await expect(page.getByRole('heading', { name, level: 1, exact: true })).toBeVisible();
    await expect(specs.getByText('$40.00', { exact: true })).toBeVisible();
    await expect(specs.getByText('14 in', { exact: true })).toBeVisible();
    await expect(specs.getByText('In stock · 4 available', { exact: true })).toBeVisible();
    await expectImage(page, blue);
  });
  await test.step('When the retailer visitor changes the price to $45.00, the maximum screen size to 15 inches, and the stock to 2', async () => {
    await price.fill('4500');
    await screen.fill('15');
    await stock.fill('2');
    await button(retailerPage, 'Save changes').click();
    await expect(retailerPage.getByText('Listing saved.', { exact: true })).toBeVisible();
  });
  await test.step('And the retailer visitor replaces the product image with a plum product image', async () => {
    await uploadImage(retailerPage, plum, 'Replace image');
  });
  await test.step('Then the storefront shows $45.00, the 15-inch maximum screen size, the plum image instead of the blue image, and 2 available', async () => {
    await page.reload();
    await expect(specs.getByText('$45.00', { exact: true })).toBeVisible();
    await expect(specs.getByText('15 in', { exact: true })).toBeVisible();
    await expect(specs.getByText('In stock · 2 available', { exact: true })).toBeVisible();
    await expectImage(page, plum);
    await expect(page.getByRole('img', { name: blue.alt, exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: new RegExp(blue.alt) })).toHaveCount(0);
  });
  await test.step('And the shopper can add the sleeve to their cart', async () => {
    await add.click();
    await expect(page.getByText(`${name} added to cart.`, { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Cart (1)', exact: true })).toBeVisible();
  });
  await test.step('When the retailer visitor sets the stock to zero and the shopper revisits the listing', async () => {
    await stock.fill('0');
    await button(retailerPage, 'Save changes').click();
    await expect(retailerPage.getByText('Listing saved.', { exact: true })).toBeVisible();
    await page.reload();
  });
  await test.step('Then the storefront shows the sleeve as out of stock and the shopper cannot add another unit or complete a purchase of it', async () => {
    await expect(specs.getByText('Out of stock', { exact: true })).toBeVisible();
    await expect(add).toBeDisabled();
    await page.getByRole('link', { name: 'View cart', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Cart items', exact: true }).getByText(name, { exact: true })).toBeVisible();
    await expect(button(page, 'Continue to checkout')).toBeDisabled();
    await page.goto('/checkout');
    await expect(page.getByText('Return to your cart to check the items before continuing.', { exact: true })).toBeVisible();
    await expect(button(page, 'Review order')).toBeDisabled();
  });
});
