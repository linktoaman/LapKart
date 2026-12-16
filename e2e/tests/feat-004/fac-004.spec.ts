import { expect, type Response } from '@playwright/test';
import { cartLine, expectPlaced, expectReviewedLine, expectTotal, reviewCart, saveQuantity, submitOrder, test } from '../../support/checkout';

const tags = { tag: ['@FEAT-004', '@FAC-004'] };
const reviewAgain = /check stock and quantities, then review the new total/i;

test('A stock change after review rejects the whole mixed order', tags, async ({ page, checkout }) => {
  const notebook = checkout.product('juniper-notebook');
  const sleeve = checkout.product('juniper-sleeve');
  const details = checkout.details();
  let stockAfterChange: Record<string, number>;

  await test.step('Given a signed-in shopper has reviewed one Juniper Notebook and two Juniper Sleeves with fictional delivery details', async () => {
    await checkout.seed('mixed-cart');
    await checkout.signIn(page);
    await page.goto('/cart');
    await reviewCart(page, details);
  });
  await test.step('And the available sleeve stock drops to one after the review', async () => {
    await checkout.updateProduct('sleeve-stock-after-review');
    stockAfterChange = (await checkout.snapshot()).stock;
    expect(stockAfterChange).toMatchObject({ [notebook.id]: notebook.stock, [sleeve.id]: 1 });
  });
  await test.step('When the shopper tries to place the reviewed order with a simulated success', async () => {
    await submitOrder(page, checkout.outcome('simulated-success'));
  });
  await test.step('Then the shopper is directed to correct the sleeve quantity before reviewing again', async () => {
    await expect(page.getByText(reviewAgain)).toBeVisible();
    await page.getByRole('link', { name: 'Back to cart', exact: true }).click();
    await expect(cartLine(page, sleeve).getByText(/Only 1 available\. Reduce the quantity/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue to checkout', exact: true })).toBeDisabled();
  });
  await test.step("And no order is placed and neither product's stock changes as a result of the attempt", async () => {
    expect(await checkout.snapshot()).toMatchObject({ orders: [], stock: stockAfterChange });
  });
  await test.step('When the shopper reduces the sleeve quantity to one and reviews the cart again', async () => {
    await saveQuantity(page, sleeve, 1);
    await reviewCart(page, details);
  });
  await test.step('Then the review shows one notebook and one sleeve for $840.00', async () => {
    await expectReviewedLine(page, notebook, '1 × $800.00', '$800.00');
    await expectReviewedLine(page, sleeve, '1 × $40.00', '$40.00');
    await expectTotal(page, '$840.00');
  });
});

test('A price change requires a fresh review before placement', tags, async ({ page, checkout }) => {
  const sleeve = checkout.product('juniper-sleeve');
  const details = checkout.details();

  await test.step('Given a signed-in shopper has reviewed one Juniper Notebook and two Juniper Sleeves for $880.00 with fictional delivery details', async () => {
    await checkout.seed('mixed-cart');
    await checkout.signIn(page);
    await page.goto('/cart');
    await reviewCart(page, details);
    await expectTotal(page, '$880.00');
  });
  await test.step('And the sleeve price changes to $50.00 after the review', async () => {
    await checkout.updateProduct('sleeve-price-after-review');
  });
  await test.step('When the shopper tries to place the reviewed order with a simulated success', async () => {
    await submitOrder(page, checkout.outcome('simulated-success'));
  });
  await test.step('Then no order is placed at the old price and the shopper is prompted to review again', async () => {
    await expect(page.getByText(reviewAgain)).toBeVisible();
    expect((await checkout.snapshot()).orders).toEqual([]);
  });
  await test.step('When the shopper reviews the updated cart', async () => {
    await page.getByRole('link', { name: 'Back to cart', exact: true }).click();
    await expectTotal(page, '$900.00');
    await reviewCart(page, details);
  });
  await test.step('Then the review shows two sleeves at $50.00 each and a new total of $900.00', async () => {
    await expectReviewedLine(page, sleeve, '2 × $50.00', '$100.00');
    await expectTotal(page, '$900.00');
  });
});

test('Two shoppers cannot both buy the last unit', tags, async ({ browser, page, baseURL, checkout }) => {
  test.setTimeout(60_000);
  const hub = checkout.product('juniper-travel-hub');
  const otherContext = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, locale: 'en-US' });
  try {
    const otherPage = await otherContext.newPage();
    const shoppers = [page, otherPage];
    let responses: Response[];
    let orderId: string;

    await test.step('Given only one Juniper Travel Hub is in stock', async () => {
      await checkout.seed('last-unit-first-cart', 'last-unit-second-cart');
      expect((await checkout.snapshot()).stock[hub.id]).toBe(1);
    });
    await test.step('And two signed-in shoppers have each reviewed a separate cart containing one hub with fictional delivery details', async () => {
      await checkout.signIn(page);
      await page.goto('/cart');
      await reviewCart(page, checkout.details());
      await expectReviewedLine(page, hub, '1 × $25.00', '$25.00');
      await checkout.signIn(otherPage, 'checkout-shopper-two');
      await otherPage.goto('/cart');
      await reviewCart(otherPage, checkout.details('second-shopper-delivery'));
      await expectReviewedLine(otherPage, hub, '1 × $25.00', '$25.00');
    });
    await test.step('When both shoppers attempt to place their orders with simulated success at the same time', async () => {
      responses = await Promise.all(shoppers.map((shopper) => submitOrder(shopper, checkout.outcome('simulated-success'))));
    });
    await test.step('Then one shopper receives a Placed confirmation and the other is told the hub is no longer available', async () => {
      const successful = responses.map((response, index) => ({ response, index })).filter(({ response }) => response.ok());
      expect(successful).toHaveLength(1);
      const [{ response, index }] = successful;
      orderId = (await expectPlaced(shoppers[index], response)).order_id;
      const otherIndex = 1 - index;
      expect(responses[otherIndex].status()).toBe(409);
      const loser = shoppers[otherIndex];
      await expect(loser.getByText(reviewAgain)).toBeVisible();
      await loser.getByRole('link', { name: 'Back to cart', exact: true }).click();
      await expect(cartLine(loser, hub).getByText(/out of stock|not enough stock|no longer available/i)).toBeVisible();
    });
    await test.step('And there is only one order for the hub and its stock is zero', async () => {
      expect(await checkout.snapshot()).toMatchObject({
        stock: { [hub.id]: 0 },
        orders: [{ id: orderId, status: 'Placed' }],
        lines: [{ order_id: orderId, product_id: hub.id, quantity: 1 }],
      });
    });
  } finally {
    await otherContext.close();
  }
});
