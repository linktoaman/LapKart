import { expect, test } from '@playwright/test';
import { detailsLink, expectLoadedImage, expectProductDetail, openHome, results, openStorefront, storefrontFixture } from '../../support/storefront';

test('A shopper inspects a laptop and a sold-out accessory', {
  tag: ['@FEAT-002', '@FAC-002'],
}, async ({ page }) => {
  let fixture: Awaited<ReturnType<typeof storefrontFixture>>;
  const specifications = page.getByRole('region', { name: 'Specifications', exact: true });
  const listings = results(page);
  const specification = (label: string) => specifications.getByText(label, { exact: true })
    .and(specifications.getByRole('term')).locator('..').getByRole('definition');

  await test.step('Given a signed-in shopper can browse Dell laptops and USB Hubs', async () => {
    fixture = await storefrontFixture('FAC-002');
    await openStorefront(page);
  });
  await test.step('When the shopper selects Dell in the laptop catalog', async () => {
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    await page.getByRole('combobox', { name: 'Brand', exact: true }).selectOption({ label: 'Dell' });
  });
  await test.step('Then the results show Dell laptops including Dell Meadow 14', async () => {
    await expect(detailsLink(listings, fixture.product('dell-meadow-14'))).toBeVisible();
    await expect(listings.getByRole('article').filter({
      hasNot: page.getByText('Dell', { exact: true }),
    })).toHaveCount(0);
  });
  await test.step('When the shopper opens Dell Meadow 14', async () => {
    await detailsLink(listings, fixture.product('dell-meadow-14')).click();
  });
  await test.step('Then the shopper sees its product image, a price of $849.00, and 16 GB of RAM', async () => {
    const laptop = fixture.product('dell-meadow-14');
    await expectProductDetail(page, laptop);
    await expectLoadedImage(page, fixture.imageAlt(laptop));
    await expect(specifications.getByText('$849.00', { exact: true })).toBeVisible();
    await expect(specification('RAM')).toHaveText('16 GB');
  });
  await test.step('And the laptop is marked in stock', async () => {
    await expect(specifications.getByText(/^In stock\b/)).toBeVisible();
  });
  await test.step('When the shopper browses accessories and selects USB Hubs', async () => {
    await openHome(page);
    await page.getByRole('link', { name: 'Browse accessories', exact: true }).click();
    await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption({ label: 'USB Hubs' });
  });
  await test.step('Then the results show the Northstar Docklet USB Hub', async () => {
    await expect(detailsLink(listings, fixture.product('northstar-docklet'))).toBeVisible();
  });
  await test.step('When the shopper opens the Northstar Docklet USB Hub', async () => {
    await detailsLink(listings, fixture.product('northstar-docklet')).click();
  });
  await test.step('Then the shopper sees its product image, a price of $39.00, and USB-C listed as a required capability', async () => {
    const hub = fixture.product('northstar-docklet');
    await expectProductDetail(page, hub);
    await expectLoadedImage(page, fixture.imageAlt(hub));
    await expect(specifications.getByText('$39.00', { exact: true })).toBeVisible();
    await expect(specification('Required capabilities')).toHaveText('USB-C');
  });
  await test.step('And the hub is marked out of stock and cannot be added to the cart', async () => {
    await expect(specifications.getByText('Out of stock', { exact: true })).toBeVisible();
    const addToCart = page.getByRole('button', { name: 'Add to cart', exact: true });
    await expect(addToCart.and(page.getByRole('button', { disabled: false }))).toHaveCount(0);
  });
});
