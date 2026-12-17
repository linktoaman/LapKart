import { expect } from '@playwright/test';
import {
  cartItemPath, expectBlockedMove, expectCart, expectCatalogProduct, moveSaved, openWishlist,
  savedName, saveProduct, seedBrowserCart, test, wishlistSelected,
} from '../../support/wishlist';

test.skip(() => !wishlistSelected, 'Requires an approved build with browser-local wishlist enabled.');

test('A lost cart response cannot add twice, and blocked products remain saved', {
  tag: ['@FEAT-007', '@FAC-002'],
}, async ({ page, wishlist }) => {
  const notebook = wishlist.product('alderfield-notebook');
  const sleeve = wishlist.product('alderfield-sleeve');
  const hub = wishlist.product('alderfield-hub');
  const stand = wishlist.product('alderfield-stand');
  const products = [notebook, sleeve, hub, stand];

  await wishlist.seed();
  for (const product of products) {
    await saveProduct(page, product);
  }
  await seedBrowserCart(page, [[notebook, 1], [sleeve, 2]]);
  await expectCart(page, [[notebook, 1], [sleeve, 2]]);
  await wishlist.applyAvailability();
  for (const product of products) {
    await expectCatalogProduct(page, product);
  }
  await openWishlist(page);
  for (const product of products) {
    await expect(savedName(page, product)).toBeVisible();
  }

  const targets: number[] = [];
  await page.route(`**${cartItemPath(notebook)}`, async (route) => {
    const request = route.request();
    if (request.method() !== 'PUT') {
      await route.continue();
      return;
    }
    const { quantity } = request.postDataJSON();
    targets.push(quantity);
    if (targets.length === 1) {
      const upstream = await route.fetch();
      const stillSaved = await savedName(page, notebook).isVisible();
      await route.abort();
      expect(upstream.ok()).toBe(true);
      expect(stillSaved, 'Keep the entry until the cart addition is confirmed.').toBe(true);
    } else {
      await route.continue();
    }
  });

  await moveSaved(page, notebook);
  await expect(savedName(page, notebook)).toHaveCount(0);
  expect(targets.length).toBeGreaterThan(0);
  expect(new Set(targets)).toEqual(new Set([2]));
  await expectCart(page, [[notebook, 2], [sleeve, 2]], [hub, stand]);

  await expectBlockedMove(page, sleeve, /all available|stock limit|only .* available/i);
  await expectBlockedMove(page, hub, /out of stock|sold out/i);
  await expectBlockedMove(page, stand, /no longer|unavailable|delisted/i);
  await expectCart(page, [[notebook, 2], [sleeve, 2]], [hub, stand]);

  await page.reload();
  await expect(savedName(page, notebook)).toHaveCount(0);
  for (const product of [sleeve, hub, stand]) {
    await expect(savedName(page, product)).toBeVisible();
  }
});
