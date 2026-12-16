import { expect, type Locator, type Page } from '@playwright/test';
import { openAnonymousComparisonStorefront, test, type Product } from '../../support/comparison';
import { results } from '../../support/storefront';

function detailLink(scope: Locator, product: Product) {
  return scope.getByRole('link', { name: `View details for ${product.name}`, exact: true });
}

function accessoryCard(region: Locator, product: Product) {
  return region.getByRole('article').filter({
    has: region.page().getByRole('heading', { name: product.name, exact: true }),
  });
}

function recommendations(page: Page) {
  return page.getByRole('region', { name: 'Compatible accessories', exact: true });
}

test('Only verified fit and connection matches are recommended', {
  tag: ['@FEAT-003', '@FAC-003'],
}, async ({ page, comparison }) => {
  const dell = comparison.product('dell-alder-14');
  const fittedBag = comparison.product('northstar-fitted-bag');
  const usbCHub = comparison.product('northstar-relay-usbc');
  const usbAHub = comparison.product('northstar-relay-usba');
  const unmeasuredBag = comparison.product('northstar-unmeasured-bag');
  const fitRule = comparison.rule('synthetic-bag-fit');
  const connectionRule = comparison.rule('synthetic-hub-connection');
  const compatible = recommendations(page);

  await test.step('Given an anonymous visitor can browse Dell Alder 14 and laptop bags and hubs with published compatibility rules', async () => {
    await openAnonymousComparisonStorefront(page);
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    await expect(detailLink(results(page), dell)).toBeVisible();
    await page.getByRole('link', { name: 'Browse accessories', exact: true }).click();
  });
  await test.step('And Northstar Fitted Laptop Bag fits the laptop and Northstar Relay USB-C Hub uses a port the laptop supports', async () => {
    await expect(detailLink(results(page), fittedBag)).toBeVisible();
    await expect(detailLink(results(page), usbCHub)).toBeVisible();
  });
  await test.step('And Northstar Relay USB-A Hub needs a port the laptop does not support and Northstar Unmeasured Laptop Bag has no published maximum laptop width', async () => {
    await expect(detailLink(results(page), usbAHub)).toBeVisible();
    await expect(detailLink(results(page), unmeasuredBag)).toBeVisible();
  });
  await test.step('When the shopper opens Dell Alder 14', async () => {
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    await detailLink(results(page), dell).click();
  });
  await test.step('Then Compatible accessories shows only Northstar Fitted Laptop Bag and Northstar Relay USB-C Hub', async () => {
    await expect(compatible.getByRole('article')).toHaveCount(2);
    await expect(accessoryCard(compatible, fittedBag)).toBeVisible();
    await expect(accessoryCard(compatible, usbCHub)).toBeVisible();
    await expect(accessoryCard(compatible, usbAHub)).toHaveCount(0);
    await expect(accessoryCard(compatible, unmeasuredBag)).toHaveCount(0);
  });
  await test.step("And the bag explanation says the laptop fits within the bag's dimensions and the hub explanation says the laptop supports the hub's required connection", async () => {
    await expect(accessoryCard(compatible, fittedBag)).toContainText(fitRule.reason);
    await expect(accessoryCard(compatible, usbCHub)).toContainText(connectionRule.reason);
  });
  await test.step("When the laptop's width is removed from its published specifications and the shopper reloads the product page", async () => {
    await comparison.publish('alder-without-published-width');
    await page.reload();
  });
  await test.step('Then Northstar Fitted Laptop Bag is no longer recommended', async () => {
    await expect(compatible.getByRole('status')).toBeAttached();
    await expect(compatible.getByRole('status')).not.toHaveText('Checking for verified accessories…');
    await expect(accessoryCard(compatible, fittedBag)).toHaveCount(0);
  });
  await test.step('And Northstar Relay USB-C Hub remains recommended with its connection explanation', async () => {
    await expect(accessoryCard(compatible, usbCHub)).toBeVisible();
    await expect(accessoryCard(compatible, usbCHub)).toContainText(connectionRule.reason);
  });
});

test('The shopper is told when no accessory can be verified', {
  tag: ['@FEAT-003', '@FAC-003'],
}, async ({ page, comparison }) => {
  const asus = comparison.product('asus-summit-17');
  const compatible = recommendations(page);

  await test.step("Given an anonymous visitor can browse ASUS Summit 17 and the catalog's bags and hubs", async () => {
    await openAnonymousComparisonStorefront(page);
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    await expect(detailLink(results(page), asus)).toBeVisible();
    await page.getByRole('link', { name: 'Browse accessories', exact: true }).click();
  });
  await test.step("And the laptop is too wide for the fitted bag, the other bag has no published maximum laptop width, and neither hub can connect to the laptop's HDMI port", async () => {
    for (const id of ['northstar-fitted-bag', 'northstar-unmeasured-bag', 'northstar-relay-usbc', 'northstar-relay-usba']) {
      await expect(detailLink(results(page), comparison.product(id))).toBeVisible();
    }
  });
  await test.step('When the shopper opens ASUS Summit 17', async () => {
    await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
    await detailLink(results(page), asus).click();
  });
  await test.step('Then the product page explains that there are no verified recommendations for this laptop', async () => {
    await expect(compatible.getByRole('status')).toHaveText('There are no verified recommendations for this laptop.');
  });
  await test.step('And no accessory is shown as compatible', async () => {
    await expect(compatible.getByRole('article')).toHaveCount(0);
  });
});
