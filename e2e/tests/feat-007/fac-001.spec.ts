import { expect } from '@playwright/test';
import {
  expectCatalogProduct, openWishlist, removeButtons, removeSaved, savedName, saveProduct, test,
} from '../../support/wishlist';

test('Saved items survive reopening the same browser but do not follow the shopper to a fresh browser', {
  tag: ['@FEAT-007', '@FAC-001'],
}, async ({ page: freshPage, browser, baseURL, wishlist }, testInfo) => {
  const notebook = wishlist.product('alderfield-notebook');
  const sleeve = wishlist.product('alderfield-sleeve');
  const originalBrowser = wishlist.browserState('original-browser');
  const freshBrowser = wishlist.browserState('fresh-browser');
  const profilePath = testInfo.outputPath('wishlist-browser-profile');
  const openProfile = () => browser.browserType().launchPersistentContext(profilePath, {
    baseURL, ignoreHTTPSErrors: true,
  });

  let profile = await openProfile();
  try {
    let page = await profile.newPage();
    await test.step('Given Wishlist has been approved for the pilot and is enabled', async () => {
      await openWishlist(page);
    });
    await test.step('And a shopper has no saved items in their browser', async () => {
      await expect(removeButtons(page)).toHaveCount(originalBrowser.saved_product_ids.length);
    });
    await test.step('And the catalog offers an Alderfield Notebook and an Alderfield Sleeve', async () => {
      await wishlist.seed();
      await expectCatalogProduct(page, notebook);
      await expectCatalogProduct(page, sleeve);
    });
    await test.step('When the shopper saves the notebook and the sleeve, then closes and reopens the same browser', async () => {
      await saveProduct(page, notebook);
      await saveProduct(page, sleeve);
      await openWishlist(page);
      await expect(savedName(page, notebook)).toBeVisible();
      await expect(savedName(page, sleeve)).toBeVisible();
      await profile.close();
      profile = await openProfile();
      page = await profile.newPage();
      await openWishlist(page);
    });
    await test.step('Then both the notebook and the sleeve are still saved', async () => {
      await expect(savedName(page, notebook)).toBeVisible();
      await expect(savedName(page, sleeve)).toBeVisible();
    });
    await test.step('When the shopper removes the sleeve from the wishlist', async () => {
      await removeSaved(page, sleeve);
    });
    await test.step('Then only the notebook remains saved, even after refreshing the wishlist', async () => {
      const expectOnlyNotebook = async () => {
        await expect(savedName(page, notebook)).toBeVisible();
        await expect(savedName(page, sleeve)).toHaveCount(0);
        await expect(removeButtons(page)).toHaveCount(1);
      };
      await expectOnlyNotebook();
      await page.reload();
      await expectOnlyNotebook();
    });
    await test.step('When the shopper opens the wishlist in a fresh browser', async () => {
      await openWishlist(freshPage);
    });
    await test.step('Then neither the notebook nor the sleeve is saved there', async () => {
      await expect(savedName(freshPage, notebook)).toHaveCount(0);
      await expect(savedName(freshPage, sleeve)).toHaveCount(0);
      await expect(removeButtons(freshPage)).toHaveCount(freshBrowser.saved_product_ids.length);
    });
  } finally {
    await profile.close();
  }
});
