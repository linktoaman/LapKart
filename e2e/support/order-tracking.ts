import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, test as base, type Page } from '@playwright/test';
import { detailLabels, expectTotal } from './checkout';
import { receiveShopperLink, requestShopperLink } from './pilot-access';

type Details = Record<keyof typeof detailLabels, string>;
type Line = { product_id: string; name: string; quantity: number; unit_price_minor: number };
type Order = { id: string; shopper_id: string; currency: string; final_total_minor: number; lines: Line[] };
type Product = { id: string; name: string; stock: number; price_minor: number };
type Seed = {
  scenarios: Record<string, string[]>;
  invites: Record<string, { shopper_id: string; email: string }>;
  products: Record<string, Product>;
  carts: Record<string, { currency: string; items: { product_id: string; quantity: number }[] }>;
  fictional_details: Record<string, Details>;
  payment_simulations: Record<string, { simulated_outcome: 'success' }>;
  orders: Record<string, Order>;
  status_updates: Record<string, { status: string }>;
  product_updates: Record<string, { product_id: string; price_minor: number; version: number }>;
  product_checkpoints: Record<string, Product & { version: number; published: boolean }>;
};
type Tracking = {
  seed: () => Promise<void>;
  saveOrder: (order: Order) => Promise<void>;
  order: (shopperId: string) => Order;
  signIn: (page: Page, shopperId: string) => Promise<void>;
  product: (id: string) => Product;
  cart: (id: string) => Seed['carts'][string];
  details: (id: string) => Details;
  outcome: (id: string) => 'success';
  saveStatus: (id: string) => Promise<void>;
  reprice: (id: string) => Promise<void>;
  unlist: (id: string) => Promise<void>;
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

export const test = base.extend<{ tracking: Tracking }>({
  tracking: async ({}, use, testInfo) => {
    const seed: Seed = JSON.parse(await readFile(resolve(root, 'fixtures/feat-005-order-tracking.seed.json'), 'utf8'));
    const facId = testInfo.tags.find((tag) => /^@FAC-\d+$/.test(tag))?.slice(1);
    const scenario = facId ? seed.scenarios[facId] : undefined;
    if (!scenario) throw new Error(`Missing order tracking seed map for ${facId}`);
    const keys = new Set(scenario);

    function record<Value>(group: Record<string, Value>, id: string) {
      if (!keys.has(id) || !Object.hasOwn(group, id)) {
        throw new Error(`Missing order tracking record ${id} for ${facId}`);
      }
      return group[id];
    }

    function selected<Value>(group: Record<string, Value>) {
      return [...keys].filter((id) => Object.hasOwn(group, id)).map((id) => group[id]);
    }

    const invites = selected(seed.invites);
    const products = selected(seed.products);
    let seeded = false;
    try {
      await use({
        seed: async () => {
          await database('seed', { invites, products, carts: selected(seed.carts) });
          seeded = true;
        },
        saveOrder: (order) => database('order', record(seed.orders, order.id)),
        order: (shopperId) => {
          const order = selected(seed.orders).find((entry) => entry.shopper_id === shopperId);
          if (!order) throw new Error(`Missing order for ${shopperId} in ${facId}`);
          return order;
        },
        signIn: async (page, shopperId) => {
          const { email } = record(seed.invites, shopperId);
          if (new URL(page.url()).pathname !== '/sign-in') {
            await page.goto('/sign-in');
          }
          const previous = await requestShopperLink(page, email);
          await page.goto(await receiveShopperLink(page, email, previous));
          await page.getByRole('button', { name: 'Continue', exact: true }).click();
          await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
        },
        product: (id) => record(seed.products, id),
        cart: (id) => record(seed.carts, id),
        details: (id) => record(seed.fictional_details, id),
        outcome: (id) => record(seed.payment_simulations, id).simulated_outcome,
        saveStatus: (id) => database('status', record(seed.status_updates, id)),
        reprice: (id) => database('product', record(seed.product_updates, id)),
        unlist: (id) => {
          const entry = record(seed.product_checkpoints, id);
          return database('product', { product_id: entry.id, version: entry.version, published: entry.published });
        },
      });
    } finally {
      if (seeded) {
        await database('cleanup', {
          shoppers: invites.map(({ shopper_id }) => shopper_id),
          products: products.map(({ id }) => id),
        });
      }
    }
  },
});

export function money(minor: number, currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(minor / 100);
}

export function trackOrder(page: Page, order: Order) {
  return page.getByRole('link', { name: `Track order ${order.id}`, exact: true });
}

export async function openHistory(page: Page) {
  await page.getByRole('link', { name: 'My orders', exact: true }).click();
}

export async function reopenOrder(page: Page, order: Order) {
  await page.getByRole('link', { name: 'Back to my orders', exact: true }).click();
  await trackOrder(page, order).click();
}

export async function expectReceipt(page: Page, line: Line, currency: string, total: number) {
  const items = page.getByRole('region', { name: 'Purchased items', exact: true }).getByRole('listitem');
  await expect(items).toHaveCount(1);
  await expect(items.getByText(line.name, { exact: true })).toBeVisible();
  await expect(items.getByText(`${line.quantity} × ${money(line.unit_price_minor, currency)}`, { exact: true })).toBeVisible();
  await expectTotal(page, money(total, currency));
}
