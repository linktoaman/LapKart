import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, type Response } from '@playwright/test';
import { test as base } from './private-tracking-test';

type Product = { id: string; name: string; stock: number; price_minor: number };
type Cart = { items: { product_id: string; quantity: number }[] };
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
  products: Record<string, Product>;
  carts: Record<string, Cart>;
  fictional_details: Record<string, Details>;
  payment_simulations: Record<string, { simulated_outcome: Outcome }>;
  quotes: Record<string, { cart_id: string }>;
  submissions: Record<string, { quote_id: string; fictional_details_id: string; payment_simulation_id: string }>;
};
type Checkout = {
  seed: () => Promise<void>;
  cart: (id: string) => Cart;
  openCart: (page: Page, id: string) => Promise<void>;
  product: (id: string) => Product;
  details: (id?: string) => Details;
  outcome: (id: string) => Outcome;
  submission: (id: string) => { cartId: string; details: Details; outcome: Outcome };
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
        seed: async () => {
          await database('seed');
          seeded = true;
        },
        cart: (id) => record(seed.carts, id),
        openCart: async (page, id) => {
          const { items } = record(seed.carts, id);
          await page.goto('/cart');
          await expect(page.getByText('Your cart is empty.', { exact: true })).toBeVisible();
          if (!items.length) return;

          await page.evaluate(async (lines) => {
            for (const { product_id: productId, quantity } of lines) {
              const response = await fetch(`/api/v1/cart/items/${encodeURIComponent(productId)}`, {
                method: 'PUT', mode: 'same-origin', credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quantity }),
              });
              if (!response.ok) throw new Error(`Cart fixture write failed (${response.status})`);
            }
          }, items);
          await page.reload();
          await expect(continueToCheckout(page)).toBeVisible();
        },
        product: (id) => record(seed.products, id),
        details: (id = 'first-shopper-delivery') => record(seed.fictional_details, id),
        outcome: (id) => record(seed.payment_simulations, id).simulated_outcome,
        submission: (id) => {
          const entry = record(seed.submissions, id);
          return {
            cartId: record(seed.quotes, entry.quote_id).cart_id,
            details: record(seed.fictional_details, entry.fictional_details_id),
            outcome: record(seed.payment_simulations, entry.payment_simulation_id).simulated_outcome,
          };
        },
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

export function chooseOutcome(page: Page, outcome: Outcome) {
  return page.getByRole('radio', { name: outcome === 'success' ? 'Successful' : 'Declined', exact: true }).check();
}

export function placeOrderButton(page: Page) {
  return page.getByRole('button', { name: 'Place simulated order', exact: true });
}

export function waitForPlacement(page: Page) {
  return page.waitForResponse((entry) => new URL(entry.url()).pathname === orderPath && entry.request().method() === 'POST');
}

export async function submitOrder(page: Page, outcome: Outcome): Promise<Response> {
  await chooseOutcome(page, outcome);
  const [response] = await Promise.all([
    waitForPlacement(page),
    placeOrderButton(page).click(),
  ]);
  return response;
}

export async function expectPlaced(page: Page, response: Response) {
  expect(response.ok()).toBe(true);
  const { status, order_id: orderId } = await response.json();
  expect(status).toBe('Placed');
  expect(typeof orderId).toBe('string');
  await expect(page.getByRole('heading', { name: 'Simulated order placed', exact: true })).toBeVisible();
  await expect(page.getByText(`Order ID: ${orderId}`, { exact: true })).toBeVisible();
  await expect(page.getByText('Current status: Placed', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(`/orders/${orderId}/confirmation`);
  return orderId as string;
}

export type Placement = { order_id: string; status: string; tracking_link: string };

export function expectPrivateTrackingLink(placement: Placement) {
  const prefix = `/orders/${placement.order_id}#credential=`;
  const link = placement.tracking_link;
  expect(typeof link === 'string' && link.startsWith(prefix)
    && /^[A-Za-z0-9_-]{43}$/.test(link.slice(prefix.length)),
  'Placement returns a private tracking URL for this order').toBe(true);
}

export async function expectTrackingLinkShown(page: Page, placement: Placement) {
  const link = page.getByRole('region', { name: 'Private tracking link', exact: true })
    .getByRole('link', { name: 'Track order', exact: true });
  await expect.soft(link, 'Confirmation offers a private tracking link').toBeVisible();
  if (await link.count() === 1) {
    const href = await link.getAttribute('href');
    expect.soft(href !== null && new URL(href, page.url()).href === new URL(placement.tracking_link, page.url()).href,
      'Confirmation shows the private URL returned for this order').toBe(true);
  }
}
