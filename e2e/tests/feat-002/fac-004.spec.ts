import { expect, test } from '@playwright/test';
import { activeCriterion, expectLaptopResults, laptopSearch, results, searchLaptops, openStorefront, storefrontFixture } from '../../support/storefront';

test('Clearing either conflicting criterion restores results in the laptop catalog', {
  tag: ['@FEAT-002', '@FAC-004'],
}, async ({ page }) => {
  let fixture: Awaited<ReturnType<typeof storefrontFixture>>;
  const brand = page.getByRole('combobox', { name: 'Brand', exact: true });
  const listings = results(page);
  const noMatches = listings.getByRole('heading', { name: 'No matching products', exact: true });

  await test.step('Given a signed-in shopper is browsing a laptop catalog that contains Dell and ASUS laptops', async () => {
    fixture = await storefrontFixture('FAC-004');
    await openStorefront(page);
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
  });
  await test.step('When the shopper searches for Dell and selects ASUS as the brand', async () => {
    await searchLaptops(page, 'Dell');
    await expect(activeCriterion(page, 'Search: Dell')).toBeVisible();
    await brand.selectOption({ label: 'ASUS' });
  });
  await test.step('Then the catalog shows no matching products and offers a way to change or clear the criteria', async () => {
    await expect(noMatches).toBeVisible();
    await expect(listings.getByRole('article')).toHaveCount(0);
    await expect(listings.getByRole('button', { name: 'Clear all', exact: true })).toBeEnabled();
    await expect(activeCriterion(page, 'Brand: ASUS')).toBeEnabled();
    await expect(activeCriterion(page, 'Search: Dell')).toBeEnabled();
  });
  await test.step('When the shopper removes the ASUS filter', async () => {
    await activeCriterion(page, 'Brand: ASUS').click();
  });
  await test.step('Then Dell laptops return in the same catalog with the Dell search still applied', async () => {
    await expect(page).toHaveURL((url) => url.pathname === '/catalog');
    await expectLaptopResults(page, [
      fixture.product('dell-meadow-14'), fixture.product('dell-meadow-studio-16'), fixture.product('dell-meadow-go-13'),
    ]);
    await expect(laptopSearch(page)).toHaveValue('Dell');
    await expect(activeCriterion(page, 'Search: Dell')).toBeVisible();
    await expect(brand).toHaveValue('');
  });
  await test.step('When the shopper selects ASUS again', async () => {
    await brand.selectOption({ label: 'ASUS' });
  });
  await test.step('Then the catalog shows no matching products again', async () => {
    await expect(noMatches).toBeVisible();
    await expect(listings.getByRole('article')).toHaveCount(0);
  });
  await test.step('When the shopper clears only the Dell search', async () => {
    await activeCriterion(page, 'Search: Dell').click();
  });
  await test.step('Then ASUS Field 15 appears in the same catalog with the ASUS filter still applied', async () => {
    await expect(page).toHaveURL((url) => url.pathname === '/catalog');
    await expectLaptopResults(page, [fixture.product('asus-field-15')]);
    await expect(brand).toHaveValue('ASUS');
    await expect(activeCriterion(page, 'Brand: ASUS')).toBeVisible();
    await expect(laptopSearch(page)).toHaveValue('');
  });
});
