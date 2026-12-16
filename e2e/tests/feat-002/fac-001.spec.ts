import { expect, test } from '@playwright/test';
import { detailsLink, expectProductDetail, openHome, results, openStorefront, storefrontFixture } from '../../support/storefront';

test('Home merchandising leads to the advertised products and selections', {
  tag: ['@FEAT-002', '@FAC-001'],
}, async ({ page }) => {
  let fixture: Awaited<ReturnType<typeof storefrontFixture>>;
  const featured = page.getByRole('region', { name: 'Featured products', exact: true });
  const brands = page.getByRole('region', { name: 'Popular brands', exact: true });
  const categories = page.getByRole('region', { name: 'Shop by category', exact: true });
  const promotions = page.getByRole('region', { name: 'Promotional offers', exact: true });

  await test.step('Given a signed-in shopper has featured products, popular brands, categories, and a curated offer to browse', async () => {
    fixture = await storefrontFixture('FAC-001');
    await openStorefront(page);
  });
  await test.step('When the shopper opens Home', async () => {
    await openHome(page);
  });
  await test.step('Then Featured products, Popular brands, Shop by category, and Promotional offers each show content', async () => {
    const offer = fixture.offerTitle('offer-apple-everyday-work');
    await expect(detailsLink(featured, fixture.product('dell-meadow-14'))).toBeVisible();
    await expect(brands.getByRole('link', { name: 'HP', exact: true })).toBeVisible();
    await expect(categories.getByRole('link', { name: 'USB Hubs', exact: true })).toBeVisible();
    await expect(promotions.getByRole('heading', { name: offer, exact: true })).toBeVisible();
    await expect(promotions.getByRole('link', { name: fixture.product('apple-drift-13').name, exact: true })).toBeVisible();
  });
  await test.step('When the shopper opens the featured Dell Meadow 14', async () => {
    await detailsLink(featured, fixture.product('dell-meadow-14')).click();
  });
  await test.step('Then the Dell Meadow 14 product details open', async () => {
    await expectProductDetail(page, fixture.product('dell-meadow-14'));
  });
  await test.step('When the shopper returns to Home and selects HP from Popular brands', async () => {
    await openHome(page);
    await brands.getByRole('link', { name: 'HP', exact: true }).click();
  });
  await test.step('Then the laptop catalog opens with HP selected and shows HP Harbor 14', async () => {
    const laptop = fixture.product('hp-harbor-14');
    await expect(page).toHaveURL((url) => url.pathname === '/catalog');
    await expect(page.getByRole('heading', { name: 'Laptops', level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Brand', exact: true })).toHaveValue(laptop.brand);
    await expect(detailsLink(results(page), laptop)).toBeVisible();
  });
  await test.step('When the shopper returns to Home and selects USB Hubs from Shop by category', async () => {
    await openHome(page);
    await categories.getByRole('link', { name: 'USB Hubs', exact: true }).click();
  });
  await test.step('Then the accessories catalog opens with USB Hubs selected and shows the Northstar Docklet USB Hub', async () => {
    const hub = fixture.product('northstar-docklet');
    await expect(page).toHaveURL((url) => url.pathname === '/accessories');
    await expect(page.getByRole('heading', { name: 'Accessories', level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Category', exact: true })).toHaveValue(hub.category!);
    await expect(detailsLink(results(page), hub)).toBeVisible();
  });
  await test.step('When the shopper returns to Home and follows the Apple laptops for everyday work offer to Apple Drift 13', async () => {
    await openHome(page);
    const offer = promotions.getByRole('article').filter({ has: page.getByRole('heading', {
      name: fixture.offerTitle('offer-apple-everyday-work'), exact: true,
    }) });
    await offer.getByRole('link', { name: fixture.product('apple-drift-13').name, exact: true }).click();
  });
  await test.step('Then the Apple Drift 13 product details open', async () => {
    await expectProductDetail(page, fixture.product('apple-drift-13'));
  });
});
