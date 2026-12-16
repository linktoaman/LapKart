import { expect, type Page } from '@playwright/test';
import { cartLine, continueToCheckout, expectTotal, quantity, saveQuantity, test } from '../../support/checkout';
import { expectNoAccessPrompt } from '../../support/pilot-access';

test('An anonymous cart reopens only in the browser that saved it', {
  tag: ['@FEAT-004', '@FAC-001'],
}, async ({ page, browser, baseURL, checkout }) => {
  const notebook = checkout.product('juniper-notebook');
  const { items: [firstItem] } = checkout.cart('anonymous-two-notebook-cart');
  const { items: [secondItem] } = checkout.cart('anonymous-one-notebook-cart');
  const productPage = `/products/${notebook.id}`;
  const separateContext = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, locale: 'en-US' });

  async function addNotebook(session: Page, count: number) {
    await session.goto(productPage);
    await session.getByRole('button', { name: 'Add to cart', exact: true }).click();
    await expect(session.getByText(`${notebook.name} added to cart.`, { exact: true })).toBeVisible();
    await session.getByRole('link', { name: 'View cart', exact: true }).click();
    if (count !== 1) await saveQuantity(session, notebook, count);
  }

  try {
    const separatePage = await separateContext.newPage();

    await test.step('Given the published Juniper Notebook is available for $800.00 with five in stock', async () => {
      await checkout.seed();
      await page.goto(productPage);
      await expect(page.getByRole('heading', { name: notebook.name, exact: true })).toBeVisible();
      await expect(page.getByText('$800.00', { exact: true })).toBeVisible();
      await expect(page.getByText('In stock · 5 available', { exact: true })).toBeVisible();
    });
    await test.step("And both of the visitor's separate browser sessions start with an empty cart and no sign-in", async () => {
      for (const session of [page, separatePage]) {
        await checkout.openCart(session, 'anonymous-empty-cart');
        await expectNoAccessPrompt(session);
      }
    });
    await test.step('When the visitor saves two notebooks in the first browser and leaves the cart', async () => {
      await addNotebook(page, firstItem.quantity);
      await expectTotal(page, '$1,600.00');
      await page.goto('/catalog');
    });
    await test.step('And the visitor reopens the cart in that same browser', async () => {
      await page.goto('/cart');
    });
    await test.step('Then the cart still shows two notebooks for $1,600.00 and can continue to checkout', async () => {
      await expect(quantity(page, notebook)).toHaveValue('2');
      await expect(cartLine(page, notebook).getByText('Line total: $1,600.00', { exact: true })).toBeVisible();
      await expectTotal(page, '$1,600.00');
      await expect(continueToCheckout(page)).toBeVisible();
      await expect(continueToCheckout(page)).toHaveAttribute('href', '/checkout');
    });
    await test.step('When the visitor opens the cart in the separate browser session', async () => {
      await separatePage.goto('/cart');
    });
    await test.step('Then that cart is still empty', async () => {
      await expect(separatePage.getByText('Your cart is empty.', { exact: true })).toBeVisible();
    });
    await test.step('When the visitor saves one notebook in the separate browser session', async () => {
      await addNotebook(separatePage, secondItem.quantity);
    });
    await test.step("Then that cart shows one notebook and the first browser's cart still shows two", async () => {
      await expect(quantity(separatePage, notebook)).toHaveValue('1');
      await page.reload();
      await expect(quantity(page, notebook)).toHaveValue('2');
    });
  } finally {
    await separateContext.close();
  }
});
