import { expect, test } from '@playwright/test';
import {
  expectSessionRole,
  receiveShopperLink,
  requestShopperLink,
  shopperAccountId,
  shopperFixture,
} from '../../support/pilot-access';

test('An invited shopper returns to the same account with a new link', {
  tag: ['@FEAT-001', '@FAC-001'],
}, async ({ page }) => {
  let invite: Awaited<ReturnType<typeof shopperFixture>>['invite'];
  let previousMail: string | undefined;
  let firstLink: string;
  let firstAccount: string;
  const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
  const continueButton = page.getByRole('button', { name: 'Continue', exact: true });
  const home = page.getByRole('heading', { name: 'Welcome to LapKart', exact: true });

  await test.step('Given an invited shopper is signed out', async () => {
    ({ invite } = await shopperFixture('FAC-001'));
    await page.goto('/sign-in');
    await expectSessionRole(page, null);
  });

  await test.step('When the shopper requests a personal sign-in link for their invited email address', async () => {
    previousMail = await requestShopperLink(page, invite.email);
  });

  await test.step('And opens the link from the email', async () => {
    firstLink = await receiveShopperLink(page, invite.email, previousMail);
    await page.goto(firstLink);
  });

  await test.step('Then the shopper sees a confirmation page and remains signed out', async () => {
    await expect(page.getByRole('heading', { name: 'Continue to LapKart', exact: true })).toBeVisible();
    await expect(continueButton).toBeVisible();
    await expectSessionRole(page, null);
  });

  await test.step('When the shopper chooses to continue', async () => {
    await continueButton.click();
  });

  await test.step('Then the shopper reaches Home signed in to their shopper account', async () => {
    await expect(page).toHaveURL('/');
    await expect(home).toBeVisible();
    await expectSessionRole(page, 'shopper');
    firstAccount = await shopperAccountId(page);
    expect(firstAccount).toBe(invite.shopper_id);
  });

  await test.step('When the shopper signs out', async () => {
    await signOut.click();
  });

  await test.step('Then the shopper returns to shopper sign-in', async () => {
    await expect(page).toHaveURL('/sign-in');
    await expect(page.getByRole('heading', { name: 'Invited shopper sign-in', exact: true })).toBeVisible();
    await expectSessionRole(page, null);
  });

  await test.step('When the shopper requests a new link for the same email address', async () => {
    previousMail = await requestShopperLink(page, invite.email);
  });

  await test.step('And opens the new email link and chooses to continue', async () => {
    const freshLink = await receiveShopperLink(page, invite.email, previousMail);
    expect(freshLink !== firstLink, 'The second email contains a different link').toBe(true);
    await page.goto(freshLink);
    await continueButton.click();
  });

  await test.step('Then the shopper reaches Home signed in to the same shopper account', async () => {
    await expect(page).toHaveURL('/');
    await expect(home).toBeVisible();
    await expectSessionRole(page, 'shopper');
    expect(await shopperAccountId(page)).toBe(firstAccount);
  });
});
