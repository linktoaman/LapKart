import { expect } from '@playwright/test';
import {
  compareButton, comparisonTable, expectAlignedRows, expectColumns, expectRowValues, shortlist, test,
} from '../../support/comparison';
import { openStorefront } from '../../support/storefront';

test('Two and then three laptops show specifications side by side', {
  tag: ['@FEAT-003', '@FAC-001'],
}, async ({ page, comparison }) => {
  const dell = comparison.product('dell-alder-14');
  const hp = comparison.product('hp-cove-15');
  const lenovo = comparison.product('lenovo-vale-13');
  const table = comparisonTable(page);

  await test.step('Given a signed-in shopper has an empty comparison shortlist', async () => {
    await openStorefront(page);
    await expect(shortlist(page, 0)).toBeVisible();
  });
  await test.step('And the laptop catalog includes Dell Alder 14, HP Cove 15, and Lenovo Vale 13 with no published storage capacity for Lenovo Vale 13', async () => {
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    for (const laptop of [dell, hp, lenovo]) await expect(compareButton(page, laptop)).toBeVisible();
    expect(lenovo.specs.storage_gb).toBeNull();
  });
  await test.step('When the shopper selects Dell Alder 14 and HP Cove 15 for comparison and opens the comparison', async () => {
    await compareButton(page, dell).click();
    await compareButton(page, hp).click();
    await shortlist(page, 2).click();
  });
  await test.step('Then the comparison shows those two laptops side by side', async () => {
    await expectColumns(table, [dell, hp]);
  });
  await test.step('And the price, processor, RAM, storage, screen size, dimensions, and ports and capabilities rows align under the corresponding laptops', async () => {
    await expectAlignedRows(table, [dell, hp]);
  });
  await test.step('And Dell Alder 14 shows a price of $849.00 and 16 GB of RAM while HP Cove 15 shows a price of $1,099.00 and 32 GB of RAM', async () => {
    await expectRowValues(table, 'Price', [dell, hp], ['$849.00', '$1,099.00']);
    await expectRowValues(table, 'RAM', [dell, hp], ['16 GB', '32 GB']);
  });
  await test.step('When the shopper returns to the laptop catalog, adds Lenovo Vale 13, and reopens the comparison', async () => {
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    await compareButton(page, lenovo).click();
    await shortlist(page, 3).click();
  });
  await test.step('Then all three laptops appear in the same aligned rows', async () => {
    await expectColumns(table, [dell, hp, lenovo]);
    await expectAlignedRows(table, [dell, hp, lenovo]);
  });
  await test.step('And the storage row shows 512 GB for Dell Alder 14, 1024 GB for HP Cove 15, and Unavailable for Lenovo Vale 13', async () => {
    await expectRowValues(table, 'Storage', [dell, hp, lenovo], ['512 GB', '1024 GB', 'Unavailable']);
  });
});
