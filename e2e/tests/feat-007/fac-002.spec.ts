import { expect } from '@playwright/test';
import {
  expectCart, expectCatalogProduct, expectWishlistEnabled, moveExplanation, moveSaved, openWishlist, savedName, test,
} from '../../support/wishlist';

test('A move adds one unit, but unavailable items and stock limits prevent moves', {
  tag: ['@FEAT-007', '@FAC-002'],
}, async ({ page, wishlist }) => {
  const notebook = wishlist.product('alderfield-notebook');
  const sleeve = wishlist.product('alderfield-sleeve');
  const hub = wishlist.product('alderfield-hub');
  const stand = wishlist.product('alderfield-stand');

  await test.step('Given Wishlist has been approved for the pilot and is enabled', async () => {
    await expectWishlistEnabled(page);
    await wishlist.seed();
  });

  await test.step('And a signed-in shopper has saved an Alderfield Notebook, an Alderfield Sleeve, an Alderfield Hub, and an Alderfield Stand', async () => {
    await wishlist.signIn(page);
    await wishlist.seedSavedItems(page);
  });

  await test.step('And the cart contains one notebook with room for another and two sleeves, the full available sleeve stock', async () => {
    await wishlist.seedCart();
    await expectCart(page, [[notebook, 1], [sleeve, 2]]);
    await expectCatalogProduct(page, notebook);
    await expectCatalogProduct(page, sleeve);
  });

  await test.step('And the hub is out of stock and the stand is no longer listed for sale', async () => {
    await wishlist.applyAvailability();
    await expectCatalogProduct(page, hub);
    await expectCatalogProduct(page, stand);
    await openWishlist(page);
    for (const product of [notebook, sleeve, hub, stand]) {
      await expect(savedName(page, product)).toBeVisible();
    }
  });

  await test.step('When the shopper moves the notebook from the wishlist to the cart', async () => {
    await moveSaved(page, notebook);
  });

  await test.step('Then the cart contains two notebooks and the notebook is removed from the wishlist', async () => {
    await expect(savedName(page, notebook)).toHaveCount(0);
    await expectCart(page, [[notebook, 2]]);
  });

  await test.step('When the shopper tries to move the sleeve to the cart', async () => {
    await moveSaved(page, sleeve);
  });

  await test.step('Then the shopper is told that the cart already contains all available sleeve stock', async () => {
    await expect(moveExplanation(page, sleeve, /(?:cart.*(?:all available|stock limit|only .* available)|(?:all available|stock limit|only .* available).*cart)/i)).toBeVisible();
  });

  await test.step('And the sleeve remains saved and its cart quantity stays at two', async () => {
    await expect(savedName(page, sleeve)).toBeVisible();
    await expectCart(page, [[sleeve, 2]]);
  });

  await test.step('When the shopper tries to move the hub to the cart', async () => {
    await moveSaved(page, hub);
  });

  await test.step('Then the shopper is told that the hub is out of stock', async () => {
    await expect(moveExplanation(page, hub, /out of stock|sold out/i)).toBeVisible();
  });

  await test.step('And the hub remains saved and is not added to the cart', async () => {
    await expect(savedName(page, hub)).toBeVisible();
    await expectCart(page, [[notebook, 2]], [hub]);
  });

  await test.step('When the shopper tries to move the stand to the cart', async () => {
    await moveSaved(page, stand);
  });

  await test.step('Then the shopper is told that the stand is no longer available for sale', async () => {
    await expect(moveExplanation(page, stand, /no longer (?:available|listed|for sale)|not (?:available|listed) for sale|delisted/i)).toBeVisible();
  });

  await test.step('And the stand remains saved and is not added to the cart', async () => {
    await expect(savedName(page, stand)).toBeVisible();
    await expectCart(page, [[notebook, 2]], [stand]);
  });
});
