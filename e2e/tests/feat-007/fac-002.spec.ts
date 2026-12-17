import { expect, type APIResponse } from '@playwright/test';
import {
  cartItemPath, expectCart, expectCatalogProduct, moveButton, moveFeedback, moveSaved,
  openWishlist, savedName, saveProduct, seedBrowserCart, test, tryBlockedMove,
} from '../../support/wishlist';

test('Retrying an unconfirmed move adds only one unit and blocked items stay saved', {
  tag: ['@FEAT-007', '@FAC-002'],
}, async ({ page, wishlist }) => {
  const saved = wishlist.browserState('browser-with-saved-items').saved_product_ids.map(wishlist.product);
  const write = wishlist.cartWrite('move-notebook');
  const cart = wishlist.cart(write.cart_fixture);
  const notebook = wishlist.product(write.product_id);
  const sleeve = wishlist.product('alderfield-sleeve');
  const hub = wishlist.product('alderfield-hub');
  const stand = wishlist.product('alderfield-stand');
  const originalLines = cart.items.map(({ product_id, quantity }): [typeof notebook, number] => (
    [wishlist.product(product_id), quantity]
  ));
  const updatedLines = originalLines.map(([product, units]): [typeof notebook, number] => (
    [product, product.id === notebook.id ? write.body.quantity : units]
  ));
  const sleeveReason = /already.*(?:all|maximum|stock limit)|all (?:available|in-stock) (?:units|stock|sleeves)|cart.*(?:full stock|equals available stock)/i;
  const hubReason = /out of stock|sold out/i;
  const standReason = /no longer (?:listed|available|for sale)|not (?:listed|available for sale)|delisted|unpublished/i;

  await test.step('Given Wishlist has been approved for the pilot and is enabled', async () => {
    await openWishlist(page);
  });
  await test.step('And a shopper saved an Alderfield Notebook, an Alderfield Sleeve, an Alderfield Hub, and an Alderfield Stand in the current browser while they were available', async () => {
    await wishlist.seed();
    for (const product of saved) {
      await expectCatalogProduct(page, product, true);
      await saveProduct(page, product);
    }
    await openWishlist(page);
    for (const product of saved) await expect(savedName(page, product)).toBeVisible();
  });
  await test.step('And the cart contains one notebook with room for another and two sleeves, the full available sleeve stock', async () => {
    await seedBrowserCart(page, cart, wishlist.product);
    await expectCart(page, originalLines);
    await openWishlist(page);
  });
  await test.step('And the hub has since sold out and the stand is no longer listed for sale', async () => {
    await wishlist.applyAvailability();
    await expectCatalogProduct(page, hub);
    await expectCatalogProduct(page, stand);
    await openWishlist(page);
  });

  const itemPath = cartItemPath(notebook);
  const targets: number[] = [];
  let applied: APIResponse | undefined;
  let allowConfirmation!: () => void;
  const confirmationAllowed = new Promise<void>((resolve) => { allowConfirmation = resolve; });
  try {
    await test.step('When the shopper moves the notebook from the wishlist to the cart', async () => {
      await page.route(`**${itemPath}`, async (route) => {
        const request = route.request();
        if (request.method() !== 'PUT') return route.continue();

        targets.push(request.postDataJSON().quantity);
        if (targets.length === 1) {
          const response = await route.fetch({ maxRetries: 0 });
          await route.abort();
          applied = response;
        } else {
          await confirmationAllowed;
          await route.continue();
        }
      });
      await moveSaved(page, notebook);
    });
    await test.step('And the cart accepts the change but the confirmation is lost', async () => {
      await expect.poll(() => applied?.status()).toBe(200);
      expect(await applied!.json()).toMatchObject({
        lines: expect.arrayContaining([expect.objectContaining({
          product_id: notebook.id, quantity: write.body.quantity,
        })]),
      });
      expect(targets[0]).toBe(write.body.quantity);
    });
    await test.step('Then the notebook remains saved until the move is confirmed', async () => {
      await expect(savedName(page, notebook)).toBeVisible();
    });
    await test.step('When the move is retried for the same notebook with the original requested total of two notebooks', async () => {
      const retry = page.getByRole('main').getByRole('button', { name: /\bretry\b|^try again\b/i })
        .or(moveButton(page, notebook)).filter({ visible: true });
      const enabledRetry = async () => {
        for (const button of await retry.all()) {
          if (await button.isEnabled()) return button;
        }
      };
      await expect.poll(async () => targets.length >= 2 || Boolean(await enabledRetry())).toBe(true);
      if (targets.length < 2) {
        await (await enabledRetry())?.click();
      }
      await expect.poll(() => targets).toEqual([write.body.quantity, write.body.quantity]);
      await expect(savedName(page, notebook)).toBeVisible();
      const response = page.waitForResponse((candidate) => (
        new URL(candidate.url()).pathname === itemPath && candidate.request().method() === 'PUT'
      ));
      allowConfirmation();
      expect((await response).ok()).toBe(true);
    });
    await test.step('Then the cart contains exactly two notebooks and the notebook is removed from the wishlist', async () => {
      await expect(savedName(page, notebook)).toHaveCount(0);
      await expectCart(page, updatedLines);
    });
  } finally {
    allowConfirmation();
  }

  await test.step('When the shopper tries to move the sleeve to the cart', async () => {
    await tryBlockedMove(page, sleeve, sleeveReason);
  });
  await test.step('Then the shopper is told that the cart already contains all available sleeve stock', async () => {
    await expect(moveFeedback(page, sleeve, sleeveReason)).toBeVisible();
  });
  await test.step('And the sleeve remains saved and its cart quantity stays at two', async () => {
    await expect(savedName(page, sleeve)).toBeVisible();
    await expectCart(page, updatedLines);
  });
  await test.step('When the shopper tries to move the hub to the cart', async () => {
    await tryBlockedMove(page, hub, hubReason);
  });
  await test.step('Then the shopper is told that the hub is out of stock', async () => {
    await expect(moveFeedback(page, hub, hubReason)).toBeVisible();
  });
  await test.step('And the hub remains saved and is not added to the cart', async () => {
    await expect(savedName(page, hub)).toBeVisible();
    await expectCart(page, updatedLines, [hub]);
  });
  await test.step('When the shopper tries to move the stand to the cart', async () => {
    await tryBlockedMove(page, stand, standReason);
  });
  await test.step('Then the shopper is told that the stand is no longer available for sale', async () => {
    await expect(moveFeedback(page, stand, standReason)).toBeVisible();
  });
  await test.step('And the stand remains saved and is not added to the cart', async () => {
    await expect(savedName(page, stand)).toBeVisible();
    await expectCart(page, updatedLines, [stand]);
  });
  await test.step('When the shopper refreshes the wishlist', async () => {
    await page.reload();
  });
  await test.step('Then the sleeve, hub, and stand are still saved and the notebook is not', async () => {
    for (const product of [sleeve, hub, stand]) await expect(savedName(page, product)).toBeVisible();
    await expect(savedName(page, notebook)).toHaveCount(0);
  });
});
