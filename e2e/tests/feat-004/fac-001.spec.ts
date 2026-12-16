import { expect } from '@playwright/test';
import { cartLine, continueToCheckout, expectTotal, quantity, saveQuantity, test } from '../../support/checkout';

test('The cart recalculates quantities and blocks checkout with unresolved stock or no items', {
  tag: ['@FEAT-004', '@FAC-001'],
}, async ({ page, checkout }) => {
  const notebook = checkout.product('juniper-notebook');
  const sleeve = checkout.product('juniper-sleeve');
  const blocked = page.getByRole('button', { name: 'Continue to checkout', exact: true });

  await test.step('Given a signed-in shopper has an empty cart', async () => {
    await checkout.seed('empty-cart');
    await checkout.signIn(page);
    await page.goto('/cart');
    await expect(page.getByText('Your cart is empty.', { exact: true })).toBeVisible();
  });
  await test.step('And the catalog has a Juniper Notebook for $800.00 and three Juniper Sleeves for $40.00 each', async () => {
    for (const product of [notebook, sleeve]) {
      const response = await page.request.get(`/api/v1/products/${product.id}`);
      expect(response.ok()).toBe(true);
      expect(await response.json()).toMatchObject({
        name: product.name, price_minor: product.price_minor, stock: product.stock,
      });
    }
  });
  await test.step('When the shopper adds one notebook and one sleeve', async () => {
    for (const product of [notebook, sleeve]) {
      await page.goto(`/products/${product.id}`);
      await page.getByRole('button', { name: 'Add to cart', exact: true }).click();
      await expect(page.getByText(`${product.name} added to cart.`, { exact: true })).toBeVisible();
    }
    await page.getByRole('link', { name: 'View cart', exact: true }).click();
  });
  await test.step('Then the line totals are $800.00 and $40.00 and the cart total is $840.00', async () => {
    await expect(quantity(page, notebook)).toHaveValue('1');
    await expect(quantity(page, sleeve)).toHaveValue('1');
    await expect(cartLine(page, notebook).getByText(/^Line total: \$800\.00$/)).toBeVisible();
    await expect(cartLine(page, sleeve).getByText(/^Line total: \$40\.00$/)).toBeVisible();
    await expectTotal(page, '$840.00');
  });
  await test.step('When the shopper saves a quantity of two sleeves', async () => {
    await saveQuantity(page, sleeve, 2);
  });
  await test.step('Then the sleeve line total is $80.00 and the cart total is $880.00', async () => {
    await expect(cartLine(page, sleeve).getByText(/^Line total: \$80\.00$/)).toBeVisible();
    await expectTotal(page, '$880.00');
  });
  await test.step('When the shopper tries to increase the quantity to four sleeves', async () => {
    await saveQuantity(page, sleeve, 4);
  });
  await test.step('Then the shopper is told that only three sleeves are available', async () => {
    await expect(cartLine(page, sleeve).getByRole('alert')).toContainText('Only 3 available');
  });
  await test.step('And the saved sleeve quantity remains two and checkout is blocked until the quantity is corrected', async () => {
    const response = await page.request.get('/api/v1/cart');
    expect(response.ok()).toBe(true);
    expect((await response.json()).lines).toContainEqual(expect.objectContaining({ product_id: sleeve.id, quantity: 2 }));
    await expect(continueToCheckout(page)).toHaveCount(0);
    await expect(blocked).toBeDisabled();
  });
  await test.step('When the shopper corrects the sleeve quantity to three', async () => {
    await saveQuantity(page, sleeve, 3);
  });
  await test.step('Then the sleeve line total is $120.00 and the cart total is $920.00', async () => {
    await expect(cartLine(page, sleeve).getByText(/^Line total: \$120\.00$/)).toBeVisible();
    await expectTotal(page, '$920.00');
  });
  await test.step('And the shopper can continue to checkout', async () => {
    await expect(continueToCheckout(page)).toHaveAttribute('href', '/checkout');
    await expect(continueToCheckout(page)).toBeEnabled();
  });
  await test.step('When the shopper removes the sleeve line', async () => {
    await cartLine(page, sleeve).getByRole('button', { name: `Remove ${sleeve.name} from cart` }).click();
  });
  await test.step('Then only the notebook remains and the cart total is $800.00', async () => {
    await expect(page.getByRole('list', { name: 'Cart items' }).getByRole('listitem')).toHaveCount(1);
    await expect(cartLine(page, notebook)).toBeVisible();
    await expectTotal(page, '$800.00');
  });
  await test.step('When the shopper removes the notebook', async () => {
    await cartLine(page, notebook).getByRole('button', { name: `Remove ${notebook.name} from cart` }).click();
  });
  await test.step('Then the cart is empty and the shopper cannot continue to checkout', async () => {
    await expect(page.getByText('Your cart is empty.', { exact: true })).toBeVisible();
    await expect(continueToCheckout(page)).toHaveCount(0);
    await expect(blocked).toHaveCount(0);
  });
});
