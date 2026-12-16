import { expect } from '@playwright/test';
import {
  compareButton, comparisonTable, expectColumns, openAnonymousComparisonStorefront, shortlist, test,
} from '../../support/comparison';

test('The shopper replaces a laptop after reaching the three-model limit', {
  tag: ['@FEAT-003', '@FAC-002'],
}, async ({ page, comparison }) => {
  const dell = comparison.product('dell-alder-14');
  const hp = comparison.product('hp-cove-15');
  const lenovo = comparison.product('lenovo-vale-13');
  const asus = comparison.product('asus-summit-17');
  const table = comparisonTable(page);

  await test.step('Given an anonymous visitor selects Dell Alder 14, HP Cove 15, and Lenovo Vale 13 from the public catalog', async () => {
    await openAnonymousComparisonStorefront(page);
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    for (const laptop of [dell, hp, lenovo]) await compareButton(page, laptop).click();
    await expect(shortlist(page, 3)).toBeVisible();
  });
  await test.step('When the shopper tries to add ASUS Summit 17 from the laptop catalog', async () => {
    await compareButton(page, asus).click();
  });
  await test.step('Then the shopper is told that up to three laptops can be compared and one must be removed first', async () => {
    await expect(page.getByRole('status').filter({ hasText: /up to three laptops.*remove one first/i })).toBeVisible();
  });
  await test.step('When the shopper opens the comparison', async () => {
    await shortlist(page, 3).click();
  });
  await test.step('Then it still shows Dell Alder 14, HP Cove 15, and Lenovo Vale 13 without ASUS Summit 17', async () => {
    await expectColumns(table, [dell, hp, lenovo]);
    await expect(table.getByRole('link', { name: asus.name, exact: true })).toHaveCount(0);
  });
  await test.step('When the shopper removes HP Cove 15, returns to the catalog to add ASUS Summit 17, and reopens the comparison', async () => {
    await table.getByRole('button', { name: `Remove ${hp.name} from comparison`, exact: true }).click();
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    await compareButton(page, asus).click();
    await shortlist(page, 3).click();
  });
  await test.step('Then the comparison shows Dell Alder 14, Lenovo Vale 13, and ASUS Summit 17 without HP Cove 15', async () => {
    await expectColumns(table, [dell, lenovo, asus]);
    await expect(table.getByRole('link', { name: hp.name, exact: true })).toHaveCount(0);
  });
});
