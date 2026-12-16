import { expect, type APIRequestContext, type Page } from '@playwright/test';

export async function expectRetiredRoute(
  request: APIRequestContext,
  method: 'GET' | 'POST',
  path: string,
) {
  const response = await request.fetch(path, { method, maxRedirects: 0 });
  expect(response.status()).toBe(404);
  expect(response.headers()['set-cookie']).toBeUndefined();
  expect(response.headers().location).toBeUndefined();
}

/** Unmigrated scenarios must not fall back to synthetic sign-in. */
async function retiredIdentityFixture(..._arguments: unknown[]): Promise<never> {
  throw new Error('Pilot identity fixtures are retired. Migrate this scenario to anonymous entry.');
}

export const requestShopperLink = retiredIdentityFixture;
export const receiveShopperLink = retiredIdentityFixture;
export const shopperAccountId = retiredIdentityFixture;

export async function expectSessionRole(page: Page, role: 'shopper' | 'admin' | null) {
  if (role !== null) {
    await retiredIdentityFixture();
  }
  await expectRetiredRoute(page.request, 'GET', '/api/v1/access/session');
}
