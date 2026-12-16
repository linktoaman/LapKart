import { expect, test } from '@playwright/test';
import {
  activeCriterion, detailsLink, expectFreshVisitor, expectLoadedImage, expectProductDetail, openHome,
  openStorefront, productSpecifications, results, searchLaptops, specificationValue, storefrontFixture,
} from '../../support/storefront';

test('A fresh visitor follows curated Home links and finds published listings through search', {
  tag: ['@FEAT-002', '@FAC-001'],
}, async ({ page }) => {
  const fixture = await storefrontFixture('FAC-001');
  const meadow = fixture.product('dell-meadow-14');
  const hub = fixture.product('northstar-docklet');
  const featured = page.getByRole('region', { name: 'Featured products', exact: true });
  const brands = page.getByRole('region', { name: 'Popular brands', exact: true });
  const categories = page.getByRole('region', { name: 'Shop by category', exact: true });
  const promotions = page.getByRole('region', { name: 'Promotional offers', exact: true });

  await test.step('Given a first-time visitor has not signed in', async () => {
    await expectFreshVisitor(page);
  });
  await test.step('When the visitor opens Home', async () => {
    await openStorefront(page);
  });
  await test.step('Then Featured products, Popular brands, Shop by category, and Promotional offers each show content', async () => {
    const offer = fixture.offerTitle('offer-apple-everyday-work');
    await expect(detailsLink(featured, meadow)).toBeVisible();
    await expect(brands.getByRole('link', { name: 'HP', exact: true })).toBeVisible();
    await expect(categories.getByRole('link', { name: 'USB Hubs', exact: true })).toBeVisible();
    await expect(promotions.getByRole('heading', { name: offer, exact: true })).toBeVisible();
    await expect(promotions.getByRole('link', { name: fixture.product('apple-drift-13').name, exact: true })).toBeVisible();
  });
  await test.step('When the visitor opens the featured Dell Meadow 14', async () => {
    await detailsLink(featured, meadow).click();
  });
  await test.step('Then the Dell Meadow 14 product details and image are visible', async () => {
    await expectProductDetail(page, meadow);
    await expectLoadedImage(page, fixture.imageAlt(meadow));
  });
  await test.step('When the visitor returns to Home and selects HP from Popular brands', async () => {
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
  await test.step('When the visitor returns to Home and selects USB Hubs from Shop by category', async () => {
    await openHome(page);
    await categories.getByRole('link', { name: 'USB Hubs', exact: true }).click();
  });
  await test.step('Then the accessories catalog opens with USB Hubs selected and shows the Northstar Docklet USB Hub', async () => {
    await expect(page).toHaveURL((url) => url.pathname === '/accessories');
    await expect(page.getByRole('heading', { name: 'Accessories', level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Category', exact: true })).toHaveValue(hub.category!);
    await expect(detailsLink(results(page), hub)).toBeVisible();
  });
  await test.step('When the visitor opens the Northstar Docklet USB Hub from those results', async () => {
    await detailsLink(results(page), hub).click();
  });
  await test.step("Then the hub's product details and image are visible", async () => {
    await expectProductDetail(page, hub);
    await expectLoadedImage(page, fixture.imageAlt(hub));
  });
  await test.step('When the visitor returns to Home and follows the Apple laptops for everyday work offer to Apple Drift 13', async () => {
    await openHome(page);
    const offer = promotions.getByRole('article').filter({ has: page.getByRole('heading', {
      name: fixture.offerTitle('offer-apple-everyday-work'), exact: true,
    }) });
    await offer.getByRole('link', { name: fixture.product('apple-drift-13').name, exact: true }).click();
  });
  await test.step('Then the Apple Drift 13 product details open', async () => {
    await expectProductDetail(page, fixture.product('apple-drift-13'));
  });
  await test.step('When the visitor searches the laptop catalog for Dell', async () => {
    await openHome(page);
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    await searchLaptops(page, 'Dell');
  });
  await test.step('Then the results show Dell Meadow 14, Dell Meadow Studio 16, and Dell Meadow Go 13', async () => {
    await expect(activeCriterion(page, 'Search: Dell')).toBeVisible();
    for (const product of [meadow, fixture.product('dell-meadow-studio-16'), fixture.product('dell-meadow-go-13')]) {
      await expect(detailsLink(results(page), product)).toBeVisible();
    }
  });
  await test.step('When the visitor opens Dell Meadow 14 from the search results', async () => {
    await detailsLink(results(page), meadow).click();
  });
  await test.step("Then the laptop's price of $849.00, 16 GB of RAM, and product image are visible without signing in", async () => {
    await expectProductDetail(page, meadow);
    await expect(productSpecifications(page).getByText('$849.00', { exact: true })).toBeVisible();
    const memory = specificationValue(page, 'RAM');
    await expect(memory).toBeVisible();
    await expect(memory).toHaveText('16 GB');
    await expectLoadedImage(page, fixture.imageAlt(meadow));
    expect((await page.context().cookies(page.url())).map(({ name }) => name)).not.toContain('__Host-lapkart-session');
  });
});
