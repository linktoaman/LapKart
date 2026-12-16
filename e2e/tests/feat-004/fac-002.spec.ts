import { expect, type Response } from '@playwright/test';
import {
  expectPlaced, expectPrivateTrackingLink, expectReviewedDetails, expectReviewedLine, expectTotal,
  expectTrackingLinkShown, reviewCart, submitOrder, test, type Placement,
} from '../../support/checkout';
import { expectNoAccessPrompt } from '../../support/pilot-access';

test('An anonymous visitor retries a simulated decline and receives a private tracking link', {
  tag: ['@FEAT-004', '@FAC-002'],
}, async ({ page, checkout }) => {
  const notebook = checkout.product('juniper-notebook');
  const sleeve = checkout.product('juniper-sleeve');
  const details = checkout.details();
  const initialStock = { [notebook.id]: 5, [sleeve.id]: 3 };
  let confirmation: Response;
  let orderId: string;

  async function expectReview() {
    await expectReviewedLine(page, notebook, '1 × $800.00', '$800.00');
    await expectReviewedLine(page, sleeve, '2 × $40.00', '$80.00');
    await expectTotal(page, '$880.00');
    await expectReviewedDetails(page, details);
  }

  await test.step('Given a visitor has not signed in and five Juniper Notebooks and three Juniper Sleeves are in stock', async () => {
    await checkout.seed();
    expect((await checkout.snapshot()).stock).toEqual(initialStock);
    await checkout.openCart(page, 'anonymous-mixed-cart');
    await expectNoAccessPrompt(page);
  });
  await test.step('And the visitor has reviewed one notebook and two sleeves for $880.00 using fictional delivery details', async () => {
    await reviewCart(page, details);
    await expectReview();
  });
  await test.step('When the visitor submits the order with a simulated decline', async () => {
    await submitOrder(page, checkout.outcome('simulated-decline'));
  });
  await test.step('Then the visitor sees the decline and the same reviewed items, total, and fictional details', async () => {
    await expect(page.getByText(/The simulated payment was declined/)).toBeVisible();
    await expectReview();
  });
  await test.step('And no order is placed and stock remains at five notebooks and three sleeves', async () => {
    expect(await checkout.snapshot()).toMatchObject({ stock: initialStock, orders: [] });
  });
  await test.step('When the visitor retries with a simulated success without signing in or rebuilding the cart', async () => {
    confirmation = await submitOrder(page, checkout.outcome('simulated-success'));
  });
  await test.step('Then the visitor receives a Placed confirmation for $880.00 with a private tracking link for that order', async () => {
    orderId = await expectPlaced(page, confirmation);
    await expectTotal(page, '$880.00');
    const placement: Placement = await confirmation.json();
    expectPrivateTrackingLink(placement);
    await expectTrackingLinkShown(page, placement);
  });
  await test.step('And exactly one order is placed and stock is four notebooks and one sleeve', async () => {
    expect(await checkout.snapshot()).toMatchObject({
      stock: { [notebook.id]: 4, [sleeve.id]: 1 }, orders: [{ id: orderId, status: 'Placed' }],
    });
  });
});
