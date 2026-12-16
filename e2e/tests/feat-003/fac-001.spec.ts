import { expect, type Locator, type Page } from '@playwright/test';
import {
  compareButton, comparisonTable, expectAlignedRows, expectColumns, expectNoSignInPrompt,
  expectRowValues, openAnonymousLaptopCatalog, shortlist, test, type Product,
} from '../../support/comparison';
import { detailsLink, results } from '../../support/storefront';

test('Two and then three laptops show specifications side by side', {
  tag: ['@FEAT-003', '@FAC-001'],
}, async ({ page, comparison }) => {
  const dell = comparison.product('dell-alder-14');
  const hp = comparison.product('hp-cove-15');
  const lenovo = comparison.product('lenovo-vale-13');
  const table = comparisonTable(page);

  await test.step('Given a fresh visitor opens the public laptop catalog with an empty comparison shortlist', async () => {
    await openAnonymousLaptopCatalog(page);
  });
  await test.step('And Dell Alder 14, HP Cove 15, and Lenovo Vale 13 are published, with no published storage capacity for Lenovo Vale 13', async () => {
    for (const laptop of [dell, hp, lenovo]) await expect(compareButton(page, laptop)).toBeVisible();
    expect(lenovo.specs.storage_gb).toBeNull();
  });
  await test.step('When the visitor selects Dell Alder 14 and HP Cove 15 and opens the comparison', async () => {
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
  await test.step('When the visitor returns to the laptop catalog, adds Lenovo Vale 13, and reopens the comparison', async () => {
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
  await test.step('And the visitor is not asked to sign in', async () => {
    await expectNoSignInPrompt(page, '/compare');
  });
});

test('A visitor replaces a laptop after reaching the three-model limit', {
  tag: ['@FEAT-003', '@FAC-001'],
}, async ({ page, comparison }) => {
  const dell = comparison.product('dell-alder-14');
  const hp = comparison.product('hp-cove-15');
  const lenovo = comparison.product('lenovo-vale-13');
  const asus = comparison.product('asus-summit-17');
  const table = comparisonTable(page);

  await test.step('Given a visitor has selected Dell Alder 14, HP Cove 15, and Lenovo Vale 13 from the public laptop catalog without signing in', async () => {
    await openAnonymousLaptopCatalog(page);
    for (const laptop of [dell, hp, lenovo]) await compareButton(page, laptop).click();
    await expect(shortlist(page, 3)).toBeVisible();
  });
  await test.step('When the visitor tries to add ASUS Summit 17 from the laptop catalog', async () => {
    await compareButton(page, asus).click();
  });
  await test.step('Then the visitor is told that up to three laptops can be compared and one must be removed first', async () => {
    await expect(page.getByRole('status').filter({ hasText: /up to three laptops.*remove one first/i })).toBeVisible();
  });
  await test.step('When the visitor opens the comparison', async () => {
    await shortlist(page, 3).click();
  });
  await test.step('Then it still shows Dell Alder 14, HP Cove 15, and Lenovo Vale 13 without ASUS Summit 17', async () => {
    await expectColumns(table, [dell, hp, lenovo]);
    await expect(table.getByRole('link', { name: asus.name, exact: true })).toHaveCount(0);
  });
  await test.step('When the visitor removes HP Cove 15, returns to the catalog to add ASUS Summit 17, and reopens the comparison', async () => {
    await table.getByRole('button', { name: `Remove ${hp.name} from comparison`, exact: true }).click();
    await expect(shortlist(page, 2)).toBeVisible();
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    await compareButton(page, asus).click();
    await shortlist(page, 3).click();
  });
  await test.step('Then the comparison shows Dell Alder 14, Lenovo Vale 13, and ASUS Summit 17 without HP Cove 15', async () => {
    await expectColumns(table, [dell, lenovo, asus]);
    await expect(table.getByRole('link', { name: hp.name, exact: true })).toHaveCount(0);
  });
});

function recommendations(page: Page) {
  return page.getByRole('region', { name: 'Compatible accessories', exact: true });
}

const noVerifiedRecommendations = 'There are no verified recommendations for this laptop.';

function accessoryCard(region: Locator, product: Product) {
  return region.getByRole('article').filter({
    has: region.page().getByRole('heading', { name: product.name, exact: true }),
  });
}

test('Only verified fit and connection matches are recommended', {
  tag: ['@FEAT-003', '@FAC-001'],
}, async ({ page, comparison }) => {
  const dell = comparison.product('dell-alder-14');
  const fittedBag = comparison.product('northstar-fitted-bag');
  const usbCHub = comparison.product('northstar-relay-usbc');
  const usbAHub = comparison.product('northstar-relay-usba');
  const unmeasuredBag = comparison.product('northstar-unmeasured-bag');
  const fitRule = comparison.rule('synthetic-bag-fit');
  const connectionRule = comparison.rule('synthetic-hub-connection');
  const compatible = recommendations(page);

  await test.step("Given a fresh visitor can browse the published Dell Alder 14 and the catalog's laptop bags and hubs", async () => {
    await openAnonymousLaptopCatalog(page);
    await expect(detailsLink(results(page), dell)).toBeVisible();
    await page.getByRole('link', { name: 'Browse accessories', exact: true }).click();
  });
  await test.step('And Northstar Fitted Laptop Bag fits the laptop and Northstar Relay USB-C Hub uses a port the laptop supports', async () => {
    await expect(detailsLink(results(page), fittedBag)).toBeVisible();
    await expect(detailsLink(results(page), usbCHub)).toBeVisible();
  });
  await test.step('And Northstar Relay USB-A Hub needs a port the laptop does not support and Northstar Unmeasured Laptop Bag has no published maximum laptop width', async () => {
    await expect(detailsLink(results(page), usbAHub)).toBeVisible();
    await expect(detailsLink(results(page), unmeasuredBag)).toBeVisible();
  });
  await test.step('When the visitor opens Dell Alder 14 from the laptop catalog', async () => {
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    await detailsLink(results(page), dell).click();
  });
  await test.step('Then Compatible accessories shows only Northstar Fitted Laptop Bag and Northstar Relay USB-C Hub', async () => {
    await expect(compatible.getByRole('article')).toHaveCount(2);
    await expect(accessoryCard(compatible, fittedBag)).toBeVisible();
    await expect(accessoryCard(compatible, usbCHub)).toBeVisible();
  });
  await test.step("And the bag explanation says the laptop fits within the bag's dimensions and the hub explanation says the laptop supports the hub's required connection", async () => {
    await expect(accessoryCard(compatible, fittedBag)).toContainText(fitRule.reason);
    await expect(accessoryCard(compatible, usbCHub)).toContainText(connectionRule.reason);
  });
  await test.step('And the visitor is not asked to sign in', async () => {
    await expectNoSignInPrompt(page, `/products/${dell.id}`);
  });
  await test.step("When the laptop's width is removed from its published specifications and the visitor reloads the product page", async () => {
    await comparison.publish('alder-without-published-width');
    await page.reload();
  });
  await test.step('Then Northstar Fitted Laptop Bag is no longer recommended', async () => {
    await expect(compatible.getByRole('list').or(
      compatible.getByText(noVerifiedRecommendations, { exact: true }),
    )).toBeVisible();
    await expect(accessoryCard(compatible, fittedBag)).toHaveCount(0);
  });
  await test.step('And Northstar Relay USB-C Hub remains recommended with its connection explanation', async () => {
    await expect(accessoryCard(compatible, usbCHub)).toBeVisible();
    await expect(accessoryCard(compatible, usbCHub)).toContainText(connectionRule.reason);
  });
});

test('A visitor is told when no accessory can be verified', {
  tag: ['@FEAT-003', '@FAC-001'],
}, async ({ page, comparison }) => {
  const asus = comparison.product('asus-summit-17');
  const compatible = recommendations(page);

  await test.step("Given a fresh visitor can browse the published ASUS Summit 17 and the catalog's bags and hubs", async () => {
    await openAnonymousLaptopCatalog(page);
    await expect(detailsLink(results(page), asus)).toBeVisible();
    await page.getByRole('link', { name: 'Browse accessories', exact: true }).click();
  });
  await test.step("And the laptop is too wide for the fitted bag, the other bag has no published maximum laptop width, and neither hub can connect to the laptop's HDMI port", async () => {
    for (const id of ['northstar-fitted-bag', 'northstar-unmeasured-bag', 'northstar-relay-usbc', 'northstar-relay-usba']) {
      await expect(detailsLink(results(page), comparison.product(id))).toBeVisible();
    }
  });
  await test.step('When the visitor opens ASUS Summit 17 from the laptop catalog', async () => {
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    await detailsLink(results(page), asus).click();
  });
  await test.step('Then the product page explains that there are no verified recommendations for this laptop', async () => {
    await expect(compatible.getByRole('status').filter({ hasText: noVerifiedRecommendations })).toHaveText(noVerifiedRecommendations);
  });
  await test.step('And no accessory is shown as compatible', async () => {
    await expect(compatible.getByRole('article')).toHaveCount(0);
  });
});
