import { expect, type APIResponse, type Request, type Response } from '@playwright/test';
import {
  chooseOutcome, expectPlaced, expectPrivateTrackingLink, expectReviewedDetails, expectReviewedLine, expectTotal,
  expectTrackingLinkShown, orderPath, placeOrderButton, reviewCart, test, waitForPlacement, type Placement,
} from '../../support/checkout';
import { expectNoAccessPrompt } from '../../support/pilot-access';

test('Retrying an interrupted confirmation returns the original order and link', {
  tag: ['@FEAT-004', '@FAC-003'],
}, async ({ page, checkout }) => {
  const notebook = checkout.product('juniper-notebook');
  const sleeve = checkout.product('juniper-sleeve');
  const { cartId, details, outcome } = checkout.submission('interrupted-successful-submission');
  const remainingStock = { [notebook.id]: 4, [sleeve.id]: 1 };
  let original: Request;
  let committedResponse: APIResponse;
  let placed: Placement;
  let replayed: Response;

  await test.step('Given a visitor has reviewed one Juniper Notebook and two Juniper Sleeves for $880.00 with fictional delivery details and no sign-in', async () => {
    await checkout.seed();
    await checkout.openCart(page, cartId);
    await reviewCart(page, details);
    await expectNoAccessPrompt(page);
    await expectReviewedLine(page, notebook, '1 × $800.00', '$800.00');
    await expectReviewedLine(page, sleeve, '2 × $40.00', '$80.00');
    await expectTotal(page, '$880.00');
    await expectReviewedDetails(page, details);
  });
  await test.step('And five notebooks and three sleeves are in stock', async () => {
    expect((await checkout.snapshot()).stock).toEqual({ [notebook.id]: 5, [sleeve.id]: 3 });
  });
  await test.step('When the visitor submits a simulated success and the confirmation is interrupted after the order is placed but before the browser receives it', async () => {
    await chooseOutcome(page, outcome);
    await page.route(`**${orderPath}`, async (route) => {
      original = route.request();
      try {
        committedResponse = await route.fetch();
      } finally {
        await route.abort();
      }
    }, { times: 1 });
    await placeOrderButton(page).click();
  });
  await test.step('Then the visitor is told that placement could not be confirmed', async () => {
    await expect(page.getByText(/We could not confirm whether the order was placed/)).toBeVisible();
  });
  await test.step('And the placed order and its private tracking link are captured before retrying', async () => {
    expect(committedResponse?.ok()).toBe(true);
    placed = await committedResponse.json();
    expect(placed.status).toBe('Placed');
    expectPrivateTrackingLink(placed);
    expect((await checkout.snapshot()).orders).toEqual([{ id: placed.order_id, status: 'Placed' }]);
  });
  await test.step('And stock is four notebooks and one sleeve', async () => {
    expect((await checkout.snapshot()).stock).toEqual(remainingStock);
  });
  await test.step('When the visitor repeats the identical submission from the original browser cart without editing or reviewing it again', async () => {
    [replayed] = await Promise.all([
      waitForPlacement(page),
      page.getByRole('button', { name: 'Check order status', exact: true }).click(),
    ]);
    const originalKey = await original.headerValue('idempotency-key');
    expect(originalKey).toBeTruthy();
    expect(await replayed.request().headerValue('idempotency-key') === originalKey, 'Retry reuses the submission key').toBe(true);
    expect(replayed.request().postData() === original.postData(), 'Retry reuses the identical order request').toBe(true);
  });
  await test.step('Then the visitor receives the same Placed order and the exact same private tracking link', async () => {
    expect(await expectPlaced(page, replayed)).toBe(placed.order_id);
    const confirmation: Placement = await replayed.json();
    expect(confirmation.tracking_link === placed.tracking_link, 'Retry returns the original private tracking link').toBe(true);
    await expectTrackingLinkShown(page, confirmation);
  });
  await test.step('And there is still only one order and stock is still four notebooks and one sleeve', async () => {
    expect(await checkout.snapshot()).toMatchObject({
      stock: remainingStock, orders: [{ id: placed.order_id, status: 'Placed' }],
    });
  });
});
