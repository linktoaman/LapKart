import { expect, test } from '@playwright/test';
import { activeCriterion, expectLaptopResults, searchLaptops, openStorefront, storefrontFixture } from '../../support/storefront';

test('Price and memory filters narrow a laptop brand search together', {
  tag: ['@FEAT-002', '@FAC-003'],
}, async ({ page }) => {
  let fixture: Awaited<ReturnType<typeof storefrontFixture>>;

  await test.step('Given a signed-in shopper is browsing laptops that vary by brand, price, and memory', async () => {
    fixture = await storefrontFixture('FAC-003');
    await openStorefront(page);
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
  });
  await test.step('When the shopper searches for Dell', async () => {
    await searchLaptops(page, 'Dell');
  });
  await test.step('Then the results show Dell Meadow 14, Dell Meadow Studio 16, and Dell Meadow Go 13', async () => {
    await expectLaptopResults(page, [
      fixture.product('dell-meadow-14'), fixture.product('dell-meadow-studio-16'), fixture.product('dell-meadow-go-13'),
    ]);
  });
  await test.step('When the shopper applies a maximum price of $1,000.00', async () => {
    await page.getByRole('spinbutton', { name: 'Maximum price (USD)', exact: true }).fill('1000');
    await page.getByRole('button', { name: 'Apply price', exact: true }).click();
  });
  await test.step('Then only Dell Meadow 14 and Dell Meadow Go 13 remain', async () => {
    await expectLaptopResults(page, [fixture.product('dell-meadow-14'), fixture.product('dell-meadow-go-13')]);
  });
  await test.step('When the shopper also selects 16 GB of RAM', async () => {
    await page.getByRole('combobox', { name: 'RAM', exact: true }).selectOption({ label: '16 GB' });
  });
  await test.step('Then only Dell Meadow 14 remains, matching the Dell search, the maximum price, and the selected memory', async () => {
    await expectLaptopResults(page, [fixture.product('dell-meadow-14')]);
    await expect(activeCriterion(page, 'Search: Dell')).toBeVisible();
    await expect(activeCriterion(page, 'Maximum price: $1,000.00')).toBeVisible();
    await expect(activeCriterion(page, 'RAM: 16 GB')).toBeVisible();
  });
});
