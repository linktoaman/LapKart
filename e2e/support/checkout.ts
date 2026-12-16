import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, test as base, type Page, type Response } from '@playwright/test';
import { receiveShopperLink, requestShopperLink } from './pilot-access';

type Product = { id: string; name: string; stock: number; price_minor: number };
type Outcome = 'success' | 'decline';
export const detailLabels = {
  customer_name: 'Fictional name', street: 'Fictional street', city: 'Fictional city', postal_code: 'Fictional postal code',
} as const;
type Details = Record<keyof typeof detailLabels, string>;
type Snapshot = {
  stock: Record<string, number>;
  orders: { id: string; status: string }[];
  lines: { order_id: string; product_id: string; quantity: number }[];
};
type Seed = {
  scenarios: Record<string, string[]>;
  invites: Record<string, { email: string }>;
  products: Record<string, Product>;
  carts: Record<string, { shopper_id: string }>;
  fictional_details: Record<string, Details>;
  payment_simulations: Record<string, { simulated_outcome: Outcome }>;
};
type Checkout = {
  seed: (...carts: string[]) => Promise<void>;
  signIn: (page: Page, shopper?: string) => Promise<void>;
  product: (id: string) => Product;
  details: (id?: string) => Details;
  outcome: (id: string) => Outcome;
  updateProduct: (id: string) => Promise<void>;
  snapshot: () => Promise<Snapshot>;
};

const root = resolve(__dirname, '..');
const run = promisify(execFile);
export const orderPath = '/api/v1/checkout/orders';

export const test = base.extend<{ checkout: Checkout }>({
  checkout: async ({}, use, testInfo) => {
    const seed: Seed = JSON.parse(await readFile(resolve(root, 'fixtures/feat-004-cart-checkout.seed.json'), 'utf8'));
    const facId = testInfo.tags.find((tag) => /^@FAC-\d+$/.test(tag))?.slice(1);
    if (!facId || !seed.scenarios[facId]) throw new Error('Missing checkout scenario records');
    const records = seed.scenarios[facId];
    let seeded = false;

    function record<T>(group: Record<string, T>, id: string): T {
      if (!records.includes(id) || !Object.hasOwn(group, id)) throw new Error(`Missing checkout record ${id} for ${facId}`);
      return group[id];
    }

    async function database(action: string, ...args: string[]) {
      const { stdout } = await run(resolve(root, '.tmp/backend-venv/bin/python'), [
        resolve(__dirname, 'checkout_seed.py'), action, facId!, ...args,
      ], {
        cwd: resolve(root, '../backend'),
        env: {
          ...process.env,
          PYTHONPATH: resolve(root, '../backend'),
          DATABASE_MODE: 'local',
          DATABASE_URL: `sqlite+aiosqlite:///${resolve(root, '.tmp/lapkart.db')}`,
          PYTHONDONTWRITEBYTECODE: '1',
        },
      });
      return stdout;
    }

    try {
      await use({
        seed: async (...carts) => {
          for (const cart of carts) record(seed.carts, cart);
          await database('seed', ...carts);
          seeded = true;
        },
        signIn: async (page, shopper = 'checkout-shopper-one') => {
          const { email } = record(seed.invites, shopper);
          await page.goto('/sign-in');
          const previous = await requestShopperLink(page, email);
          await page.goto(await receiveShopperLink(page, email, previous));
          await page.getByRole('button', { name: 'Continue', exact: true }).click();
          await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
        },
        product: (id) => record(seed.products, id),
        details: (id = 'first-shopper-delivery') => record(seed.fictional_details, id),
        outcome: (id) => record(seed.payment_simulations, id).simulated_outcome,
        updateProduct: async (id) => { await database('update', id); },
        snapshot: async () => JSON.parse(await database('snapshot')),
      });
    } finally {
      if (seeded) await database('cleanup');
    }
  },
});

export function cartLine(page: Page, product: Product) {
  return page.getByRole('list', { name: 'Cart items' }).getByRole('listitem').filter({
    has: page.getByRole('heading', { name: product.name, exact: true }),
  });
}

export function quantity(page: Page, product: Product) {
  return cartLine(page, product).getByRole('textbox', { name: `Quantity for ${product.name}` });
}

export async function saveQuantity(page: Page, product: Product, value: number) {
  await quantity(page, product).fill(String(value));
  await cartLine(page, product).getByRole('button', { name: 'Save quantity', exact: true }).click();
}

export function summary(page: Page) {
  return page.getByRole('region', { name: 'Order summary', exact: true });
}

export async function expectTotal(page: Page, amount: string) {
  await expect(summary(page).getByRole('definition').last()).toHaveText(amount);
}

export async function expectReviewedLine(page: Page, product: Product, unit: string, total: string) {
  const line = page.getByRole('region', { name: 'Reviewed items', exact: true }).getByRole('listitem')
    .filter({ has: page.getByText(product.name, { exact: true }) });
  await expect(line.getByText(unit, { exact: true })).toBeVisible();
  await expect(line.getByText(total, { exact: true })).toBeVisible();
}

export async function expectReviewedDetails(page: Page, details: Details) {
  const region = page.getByRole('region', { name: 'Fictional details', exact: true });
  await expect(region.getByRole('definition')).toHaveText(Object.values(details));
}

export const continueToCheckout = (page: Page) => page.getByRole('link', { name: 'Continue to checkout', exact: true });
export const reviewOrder = (page: Page) => page.getByRole('button', { name: 'Review order', exact: true });

export async function reviewCart(page: Page, details: Details) {
  await continueToCheckout(page).click();
  for (const [key, label] of Object.entries(detailLabels)) {
    await page.getByLabel(label, { exact: true }).fill(details[key as keyof Details]);
  }
  await reviewOrder(page).click();
  await expect(page.getByRole('heading', { name: 'Review and payment', exact: true })).toBeVisible();
}

export async function submitOrder(page: Page, outcome: Outcome): Promise<Response> {
  await page.getByRole('radio', { name: outcome === 'success' ? 'Successful' : 'Declined', exact: true }).check();
  const [response] = await Promise.all([
    page.waitForResponse((entry) => new URL(entry.url()).pathname === orderPath && entry.request().method() === 'POST'),
    page.getByRole('button', { name: 'Place simulated order', exact: true }).click(),
  ]);
  return response;
}

export async function expectPlaced(page: Page, response: Response) {
  expect(response.ok()).toBe(true);
  const receipt = await response.json();
  expect(receipt).toMatchObject({ status: 'Placed', order_id: expect.any(String) });
  await expect(page.getByRole('heading', { name: 'Simulated order placed', exact: true })).toBeVisible();
  await expect(page.getByText(`Order ID: ${receipt.order_id}`, { exact: true })).toBeVisible();
  return receipt as { status: 'Placed'; order_id: string };
}
