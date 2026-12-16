import { expect } from '@playwright/test';
import { expectSessionRole } from '../../support/pilot-access';
import {
  expectCatalogProduct, expectWishlistEnabled, openWishlist, removeSaved, savedName, saveProduct, test,
} from '../../support/wishlist';

test('Saved laptops and accessories persist across sign-in and can be removed', {
  tag: ['@FEAT-007', '@FAC-001'],
}, async ({ page, wishlist }) => {
  const notebook = wishlist.product('alderfield-notebook');
  const sleeve = wishlist.product('alderfield-sleeve');

  await test.step('Given Wishlist has been approved for the pilot and is enabled', async () => {
    await expectWishlistEnabled(page);
    await wishlist.seed();
  });

  await test.step('And a signed-in shopper has an empty wishlist', async () => {
    await wishlist.signIn(page);
    await openWishlist(page);
    await expect(page.getByRole('main').getByRole('button', { name: /^remove\b/i })).toHaveCount(0);
  });

  await test.step('And the catalog offers an Alderfield Notebook and an Alderfield Sleeve', async () => {
    await expectCatalogProduct(page, notebook);
    await expectCatalogProduct(page, sleeve);
  });

  await test.step('When the shopper saves the notebook and the sleeve, signs out, and signs back in to the same account', async () => {
    await saveProduct(page, notebook);
    await saveProduct(page, sleeve);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL('/sign-in');
    await expectSessionRole(page, null);
    await wishlist.signIn(page);
  });

  await test.step("Then both the notebook and the sleeve are still in the shopper's wishlist", async () => {
    await openWishlist(page);
    await expect(savedName(page, notebook)).toBeVisible();
    await expect(savedName(page, sleeve)).toBeVisible();
  });

  await test.step('When the shopper removes the sleeve from the wishlist', async () => {
    await removeSaved(page, sleeve);
  });

  await test.step('Then only the notebook remains in the wishlist', async () => {
    await expect(savedName(page, sleeve)).toHaveCount(0);
    await expect(savedName(page, notebook)).toBeVisible();
    await expect(page.getByRole('main').getByRole('button', { name: /^remove\b/i })).toHaveCount(1);
  });
});
