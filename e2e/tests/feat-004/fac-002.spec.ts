import { expect } from '@playwright/test';
import { continueToCheckout, detailLabels, expectReviewedDetails, expectReviewedLine, expectTotal, reviewOrder, test } from '../../support/checkout';

test('Required fictional details lead to a complete review without payment credentials', {
  tag: ['@FEAT-004', '@FAC-002'],
}, async ({ page, checkout }) => {
  const details = checkout.details();
  const credentialLabel = /cardholder|card number|card security|expiration|expiry|cvv|cvc|bank account|payment credentials/i;
  const labels = Object.entries(detailLabels) as [keyof typeof detailLabels, string][];

  await test.step('Given a signed-in shopper has one Juniper Notebook and two Juniper Sleeves in the cart', async () => {
    await checkout.seed('mixed-cart');
    await checkout.signIn(page);
    await page.goto('/cart');
  });
  await test.step('When the shopper submits the delivery form without a name, street, city, or postal code', async () => {
    await continueToCheckout(page).click();
    const blank = checkout.details('blank-delivery');
    for (const [key, label] of labels) await expect(page.getByLabel(label, { exact: true })).toHaveValue(blank[key]);
    await reviewOrder(page).click();
  });
  await test.step('Then each missing detail is flagged and the shopper stays on the delivery form', async () => {
    await expect(page).toHaveURL('/checkout');
    await expect(page.getByRole('heading', { name: 'Fictional details', exact: true })).toBeVisible();
    for (const [, label] of labels) {
      const field = page.getByLabel(label, { exact: true });
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(field).toHaveAccessibleDescription('This field is required.');
    }
  });
  await test.step('When the shopper supplies a fictional name, street, city, and postal code and continues', async () => {
    for (const [key, label] of labels) await page.getByLabel(label, { exact: true }).fill(details[key]);
    await reviewOrder(page).click();
  });
  await test.step('Then the review shows the fictional delivery details', async () => {
    await expect(page).toHaveURL('/checkout/review');
    await expectReviewedDetails(page, details);
  });
  await test.step('And it shows one notebook at $800.00 and two sleeves at $40.00 each, with line totals of $800.00 and $80.00 and an order total of $880.00', async () => {
    await expectReviewedLine(page, checkout.product('juniper-notebook'), '1 × $800.00', '$800.00');
    await expectReviewedLine(page, checkout.product('juniper-sleeve'), '2 × $40.00', '$80.00');
    await expectTotal(page, '$880.00');
  });
  await test.step('And it explains that no tax or delivery fees are calculated', async () => {
    await expect(page.getByText('No tax or delivery charges are added in this pilot.', { exact: true })).toBeVisible();
  });
  await test.step('And neither the delivery form nor the simulated payment review asks for payment credentials', async () => {
    await expect(page.getByText(/No payment information is collected/)).toBeVisible();
    await expect(page.getByRole('group', { name: 'Simulated payment outcome' }).getByRole('radio')).toHaveCount(2);
    await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(0);
    await expect(page.getByLabel(credentialLabel)).toHaveCount(0);
    await page.getByRole('link', { name: 'Edit fictional details', exact: true }).click();
    await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(labels.length);
    await expect(page.getByLabel(credentialLabel)).toHaveCount(0);
  });
});
