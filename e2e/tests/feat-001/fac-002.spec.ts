import { expect, test } from '@playwright/test';
import {
  expectSessionRole,
  receiveShopperLink,
  requestShopperLink,
  shopperFixture,
} from '../../support/pilot-access';

const cases = [
  {
    title: 'An already used link offers a fresh link instead of signing in',
    given: 'Given a signed-out invited shopper has a personal link that has already been used',
    state: 'used',
  },
  {
    title: 'An expired link offers a fresh link instead of signing in',
    given: 'Given a signed-out invited shopper has a personal link that expired before it was used',
    state: 'expired',
  },
] as const;

for (const scenario of cases) {
  test(scenario.title, { tag: ['@FEAT-001', '@FAC-002'] }, async ({ page }) => {
    let fixture: Awaited<ReturnType<typeof shopperFixture>>;

    await test.step(scenario.given, async () => {
      fixture = await shopperFixture('FAC-002', scenario.state);
      await page.goto('/sign-in');
      await expectSessionRole(page, null);
    });

    await test.step('When the shopper opens the link and chooses to continue', async () => {
      await page.goto(fixture.seededLink!);
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
    });

    await test.step('Then the shopper is told the link cannot be used and remains signed out', async () => {
      await expect(page.getByText('This sign-in link is invalid, expired, or already used.', { exact: true })).toBeVisible();
      await expectSessionRole(page, null);
    });

    await test.step('When the shopper chooses to request a fresh link', async () => {
      await page.getByRole('link', { name: 'Request a fresh link', exact: true }).click();
    });

    await test.step('Then the shopper returns to shopper sign-in and can request a new link', async () => {
      await expect(page).toHaveURL('/sign-in');
      await expect(page.getByRole('heading', { name: 'Invited shopper sign-in', exact: true })).toBeVisible();
      const previous = await requestShopperLink(page, fixture.invite.email);
      const freshLink = await receiveShopperLink(page, fixture.invite.email, previous);
      expect(freshLink !== fixture.seededLink, 'The replacement is not the unusable link').toBe(true);
    });
  });
}
