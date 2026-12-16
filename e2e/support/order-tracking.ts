import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page } from '@playwright/test';
import {
  continueToCheckout, detailLabels, expectPrivateTrackingLink, expectTotal,
} from './checkout';
import { test as base } from './private-tracking-test';

type Details = Record<keyof typeof detailLabels, string>;
type CartLine = { product_id: string; quantity: number };
type Line = CartLine & { name: string; unit_price_minor: number };
type Order = { currency: string; final_total_minor: number; fictional_details: Details; lines: Line[] };
type Product = { id: string; name: string; stock: number; price_minor: number };
type Seed = {
  scenarios: Record<string, string[]>;
  products: Record<string, Product>;
  carts: Record<string, { currency: string; items: CartLine[] }>;
  fictional_details: Record<string, Details>;
  payment_simulations: Record<string, { simulated_outcome: 'success' | 'decline' }>;
  orders: Record<string, Order>;
  status_updates: Record<string, { expected_status: string; status: string }>;
  product_updates: Record<string, { product_id: string; price_minor: number; version: number }>;
  product_checkpoints: Record<string, Product & { version: number; published: boolean }>;
};
type Tracking = {
  seed: () => Promise<void>;
  hubOrder: () => Order;
  product: (id: string) => Product;
  cart: (id: string) => Seed['carts'][string];
  details: (id: string) => Details;
  outcome: (id: string) => Seed['payment_simulations'][string]['simulated_outcome'];
  statusUpdate: (id: string) => Seed['status_updates'][string];
  productUpdate: (id: string) => Seed['product_updates'][string];
  productCheckpoint: (id: string) => Seed['product_checkpoints'][string];
};

const root = resolve(__dirname, '..');
const backend = resolve(root, '../backend');
const run = promisify(execFile);

async function database(action: string, payload: unknown) {
  await run(resolve(root, '.tmp/backend-venv/bin/python'), [
    resolve(__dirname, 'order_tracking_seed.py'), action, JSON.stringify(payload),
  ], {
    cwd: backend,
    timeout: 20_000,
    env: {
      ...process.env,
      PYTHONPATH: backend,
      DATABASE_MODE: 'local',
      DATABASE_URL: `sqlite+aiosqlite:///${resolve(root, '.tmp/lapkart.db')}`,
      PYTHONDONTWRITEBYTECODE: '1',
    },
  }).catch((error) => {
    const detail = error.killed ? 'process timed out' : error.stderr?.trim() || `process exited with code ${error.code}`;
    throw new Error(`Order tracking database action ${action} failed: ${detail}`);
  });
}

export const test = base.extend<{ tracking: Tracking; freshPage: Page }>({
  freshPage: async ({ browser, ignoreHTTPSErrors, locale }, use) => {
    const context = await browser.newContext({ ignoreHTTPSErrors, locale });
    try {
      await use(await context.newPage());
    } finally {
      await context.close();
    }
  },
  tracking: async ({}, use, testInfo) => {
    const seed: Seed = JSON.parse(await readFile(resolve(root, 'fixtures/feat-005-order-tracking.seed.json'), 'utf8'));
    const facId = testInfo.tags.find((tag) => /^@FAC-\d+$/.test(tag))?.slice(1);
    const scenario = facId ? seed.scenarios[facId] : undefined;
    if (!scenario) throw new Error(`Missing order tracking seed map for ${facId}`);

    function record<Value>(group: Record<string, Value>, id: string) {
      if (!scenario?.includes(id) || !Object.hasOwn(group, id)) {
        throw new Error(`Missing order tracking record ${id} for ${facId}`);
      }
      return group[id];
    }

    const products = scenario.filter((id) => Object.hasOwn(seed.products, id)).map((id) => seed.products[id]);
    let seeded = false;
    try {
      await use({
        seed: async () => {
          await database('seed', products);
          seeded = true;
        },
        hubOrder: () => {
          const order = scenario.map((id) => seed.orders[id]).find((entry) => (
            entry?.lines.some((line) => line.product_id === 'alder-travel-hub')
          ));
          if (!order) throw new Error(`Missing expected hub order data for ${facId}`);
          return order;
        },
        product: (id) => record(seed.products, id),
        cart: (id) => record(seed.carts, id),
        details: (id) => record(seed.fictional_details, id),
        outcome: (id) => record(seed.payment_simulations, id).simulated_outcome,
        statusUpdate: (id) => record(seed.status_updates, id),
        productUpdate: (id) => record(seed.product_updates, id),
        productCheckpoint: (id) => record(seed.product_checkpoints, id),
      });
    } finally {
      if (seeded) await database('cleanup', products.map(({ id }) => id));
    }
  },
});

export async function openCart(page: Page, lines: CartLine[]) {
  await page.goto('/cart');
  await expect(page.getByText('Your cart is empty.', { exact: true })).toBeVisible();
  await page.evaluate(async (items) => {
    for (const { product_id: productId, quantity } of items) {
      const response = await fetch(`/api/v1/cart/items/${encodeURIComponent(productId)}`, {
        method: 'PUT', mode: 'same-origin', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quantity }),
      });
      if (!response.ok) throw new Error(`Cart fixture write failed (${response.status})`);
    }
  }, lines);
  await page.reload();
  await expect(continueToCheckout(page)).toBeVisible();
}

export function linkGuidance(page: Page) {
  return page.getByRole('region', { name: 'Private tracking link', exact: true });
}

export async function saveTrackingLink(page: Page, orderId: string) {
  const link = linkGuidance(page).getByRole('link', { name: 'Track order', exact: true });
  await expect(link).toBeVisible();
  const trackingLink = new URL((await link.getAttribute('href')) ?? '', page.url());
  expect(trackingLink.origin).toBe(new URL(page.url()).origin);
  expectPrivateTrackingLink({ order_id: orderId, status: 'Placed', tracking_link: trackingLink.pathname + trackingLink.hash });
  return trackingLink;
}

export async function openTrackingLink(page: Page, url: URL) {
  await page.goto('about:blank');
  await page.goto(url.href).catch(() => { throw new Error('Could not open the saved tracking link.'); });
}

export function money(minor: number, currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(minor / 100);
}

export async function expectReceipt(page: Page, line: Line, currency: string, total: number) {
  const items = page.getByRole('region', { name: 'Purchased items', exact: true }).getByRole('listitem');
  await expect(items).toHaveCount(1);
  await expect(items.getByText(line.name, { exact: true })).toBeVisible();
  await expect(items.getByText(`${line.quantity} × ${money(line.unit_price_minor, currency)}`, { exact: true })).toBeVisible();
  await expectTotal(page, money(total, currency));
}
