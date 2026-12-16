import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

type Delivery = Record<'customer_name' | 'street' | 'city' | 'postal_code', string>;
type Criterion = 'FAC-001' | 'FAC-002' | 'FAC-003';
type PilotSeed = {
  products: Record<string, { id: string; name: string; published: boolean; stock: number }>;
  fictional_details: Record<string, Delivery>;
  payment_simulations: Record<string, { simulated_outcome: string }>;
  orders: Record<string, { id: string; status: string; lines: { product_id: string }[] }>;
  navigation_surfaces: Record<string, { path: string }>;
  retired_destinations: Record<string, { path: string }>;
  scenarios: Record<Criterion, string[]>;
};

export function pilotRecords(criterion: Criterion) {
  const seed: PilotSeed = JSON.parse(readFileSync(
    resolve(__dirname, '../fixtures/feat-001-pilot-access.seed.json'), 'utf8',
  ));
  const { scenarios, ...groups } = seed;
  return function records<Group extends keyof typeof groups>(group: Group) {
    const entries = groups[group] as Record<string, (typeof groups)[Group][string]>;
    return scenarios[criterion].filter((key) => Object.hasOwn(entries, key)).map((key) => entries[key]);
  };
}

const accessControls = /\b(?:sign[ -]?(?:in|up|out)|log[ -]?(?:in|out)|register|registration|create (?:an? )?account|request (?:an? )?(?:access |sign[ -]?in )?link)\b/i;

export async function expectNoAccessControls(surface: Page | Locator) {
  await expect(surface.getByRole('link', { name: accessControls }).or(
    surface.getByRole('button', { name: accessControls }),
  )).toHaveCount(0);
}

export async function expectNoAccessPrompt(page: Page) {
  await expectNoAccessControls(page);
  await expect(page.getByRole('heading', { name: /sign[ -]?in|log[ -]?in|access email|role required|request access|access denied|not authorized|permission required/i }).or(
    page.getByRole('textbox', { name: /e[ -]?mail/i }),
  )).toHaveCount(0);
}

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
