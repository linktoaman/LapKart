import { expect } from '@playwright/test';
import {
  expectCatalogProduct, openWishlist, removeSaved, savedName, saveProduct, test, wishlistSelected,
} from '../../support/wishlist';

test.skip(() => !wishlistSelected, 'Requires an approved build with browser-local wishlist enabled.');

test('Anonymous saved items survive a browser restart but do not follow a fresh browser', {
  tag: ['@FEAT-007', '@FAC-001'],
}, async ({ browser, baseURL, wishlist }, testInfo) => {
  const notebook = wishlist.product('alderfield-notebook');
  const sleeve = wishlist.product('alderfield-sleeve');
  const profilePath = testInfo.outputPath('wishlist-browser-profile');
  const options = { baseURL, ignoreHTTPSErrors: true };
  const browserType = browser.browserType();
  const openProfile = () => browserType.launchPersistentContext(profilePath, options);
  await wishlist.seed();

  const firstSession = await openProfile();
  try {
    const page = await firstSession.newPage();
    await openWishlist(page);
    await expect(page.getByRole('main').getByRole('button', { name: /^remove\b/i })).toHaveCount(0);
    await expectCatalogProduct(page, notebook);
    await expectCatalogProduct(page, sleeve);
    await saveProduct(page, notebook);
    await saveProduct(page, sleeve);
    await openWishlist(page);
    await expect(savedName(page, notebook)).toBeVisible();
    await expect(savedName(page, sleeve)).toBeVisible();
  } finally {
    await firstSession.close();
  }

  const restartedSession = await openProfile();
  try {
    const page = await restartedSession.newPage();
    await openWishlist(page);
    await expect(savedName(page, notebook)).toBeVisible();
    await expect(savedName(page, sleeve)).toBeVisible();
    await removeSaved(page, sleeve);
    await expect(savedName(page, sleeve)).toHaveCount(0);
    await page.reload();
    await expect(savedName(page, notebook)).toBeVisible();
    await expect(savedName(page, sleeve)).toHaveCount(0);
  } finally {
    await restartedSession.close();
  }

  const freshSession = await browser.newContext(options);
  try {
    const page = await freshSession.newPage();
    await openWishlist(page);
    await expect(savedName(page, notebook)).toHaveCount(0);
    await expect(page.getByRole('main').getByRole('button', { name: /^remove\b/i })).toHaveCount(0);
  } finally {
    await freshSession.close();
  }
});
