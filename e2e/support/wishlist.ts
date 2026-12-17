import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, test as base, type Page } from '@playwright/test';
import { cartLine, quantity } from './checkout';

type Product = { id: string; name: string; stock: number; price_minor: number; published: boolean };
type BrowserState = { saved_product_ids: string[] };
type Cart = { revision: number; currency: string; items: { product_id: string; quantity: number }[] };
type CartWrite = { cart_fixture: string; product_id: string; body: { quantity: number } };
type Seed = {
  scenarios: Record<string, string[]>;
  products: Record<string, Product>;
  browser_states: Record<string, BrowserState>;
  carts: Record<string, Cart>;
  cart_writes: Record<string, CartWrite>;
};
type WishlistFixture = {
  seed: () => Promise<void>;
  applyAvailability: () => Promise<void>;
  product: (id: string) => Product;
  browserState: (id: string) => BrowserState;
  cart: (id: string) => Cart;
  cartWrite: (id: string) => CartWrite;
};

const root = resolve(__dirname, '..');
const backend = resolve(root, '../backend');
const run = promisify(execFile);
const productPath = (product: Product) => `/products/${encodeURIComponent(product.id)}`;

export const cartItemPath = (product: Product) => `/api/v1/cart/items/${encodeURIComponent(product.id)}`;

export const test = base.extend<{ wishlist: WishlistFixture }>({
  wishlist: async ({}, use, testInfo) => {
    const seed: Seed = JSON.parse(await readFile(resolve(root, 'fixtures/feat-007-wishlist.seed.json'), 'utf8'));
    const facId = testInfo.tags.find((tag) => /^@FAC-\d+$/.test(tag))?.slice(1);
    if (!facId || !seed.scenarios[facId]) throw new Error('Missing wishlist scenario records');
    const keys = seed.scenarios[facId];

    function record<Value>(records: Record<string, Value>, id: string): Value {
      if (!keys.includes(id) || !records[id]) throw new Error(`Missing wishlist seed record ${id} for ${facId}`);
      return records[id];
    }

    async function database(action: 'seed' | 'availability' | 'cleanup') {
      await run(resolve(root, '.tmp/backend-venv/bin/python'), [resolve(__dirname, 'wishlist_seed.py'), action, facId!], {
        cwd: backend,
        timeout: 20_000,
        env: {
          ...process.env,
          PYTHONPATH: backend,
          DATABASE_MODE: 'local',
          DATABASE_URL: `sqlite+aiosqlite:///${resolve(root, '.tmp/lapkart.db')}`,
          PYTHONDONTWRITEBYTECODE: '1',
        },
      });
    }

    let seeded = false;
    try {
      await use({
        seed: async () => {
          await database('seed');
          seeded = true;
        },
        applyAvailability: () => database('availability'),
        product: (id) => record(seed.products, id),
        browserState: (id) => record(seed.browser_states, id),
        cart: (id) => record(seed.carts, id),
        cartWrite: (id) => record(seed.cart_writes, id),
      });
    } finally {
      if (seeded) await database('cleanup');
    }
  },
});

export async function seedBrowserCart(page: Page, cart: Cart, product: WishlistFixture['product']) {
  const { origin } = new URL(page.url());
  const headers = { Origin: origin };
  await expect(await page.request.post('/api/v1/cart/bootstrap', { headers })).toBeOK();
  for (const item of cart.items) {
    const response = await page.request.put(cartItemPath(product(item.product_id)), {
      headers, data: { quantity: item.quantity },
    });
    await expect(response).toBeOK();
  }
  const response = await page.request.get('/api/v1/cart');
  await expect(response).toBeOK();
  expect(await response.json()).toMatchObject({ revision: cart.revision, currency: cart.currency });
}

export async function expectCatalogProduct(page: Page, product: Product, initial = false) {
  const response = await page.request.get(`/api/v1${productPath(product)}`);
  if (initial || product.published) {
    await expect(response).toBeOK();
    expect(await response.json()).toMatchObject({
      name: product.name, stock: initial ? Math.max(1, product.stock) : product.stock,
    });
  } else {
    expect(response.status()).toBe(404);
  }
}

export async function openWishlist(page: Page) {
  await page.goto('/wishlist');
  await expect(page.getByRole('heading', { name: /^(?:(?:your|my) )?wish\s?list$/i }),
    'The approved scenario requires an enabled wishlist at /wishlist.').toBeVisible();
}

function savedLabel(page: Page, product: Product) {
  return page.getByText(product.name, { exact: true }).or(page.getByText(product.id, { exact: true }));
}

function savedEntry(page: Page, product: Product) {
  return page.getByRole('main').getByRole('listitem').or(page.getByRole('main').getByRole('article'))
    .or(page.getByRole('main').getByRole('row')).filter({ has: savedLabel(page, product) });
}

export function savedName(page: Page, product: Product) {
  return page.getByRole('main').locator(savedLabel(page, product));
}

export async function saveProduct(page: Page, product: Product) {
  await page.goto(productPath(product));
  await expect(page.getByRole('heading', { name: product.name, exact: true })).toBeVisible();
  await page.getByRole('button', { name: /\b(?:save|add)\b.*\bwish\s?list\b|^save$/i }).click();
}

export function removeButtons(page: Page) {
  return page.getByRole('main').getByRole('button', { name: /^remove\b/i });
}

export function removeSaved(page: Page, product: Product) {
  return savedEntry(page, product).getByRole('button', { name: /^remove\b/i }).click();
}

export function moveButton(page: Page, product: Product) {
  return savedEntry(page, product).getByRole('button', { name: /\bmove\b.*\bcart\b/i });
}

export function moveSaved(page: Page, product: Product) {
  return moveButton(page, product).click();
}

export function moveFeedback(page: Page, product: Product, reason: RegExp) {
  return savedEntry(page, product).getByText(reason)
    .or(page.getByRole('alert').getByText(reason))
    .or(page.getByRole('status').getByText(reason)).filter({ visible: true }).first();
}

export async function tryBlockedMove(page: Page, product: Product, reason: RegExp) {
  const button = moveButton(page, product);
  const feedback = moveFeedback(page, product, reason);
  await expect(button.or(feedback).filter({ visible: true }).first()).toBeVisible();
  if (await button.isVisible() && await button.isEnabled()) {
    await button.click();
  } else {
    await expect(feedback).toBeVisible();
  }
}

export async function expectCart(page: Page, present: [Product, number][], absent: Product[] = []) {
  const cartPage = await page.context().newPage();
  try {
    await cartPage.goto('/cart');
    for (const [product, units] of present) {
      await expect(quantity(cartPage, product)).toHaveValue(String(units));
    }
    for (const product of absent) {
      await expect(cartLine(cartPage, product)).toHaveCount(0);
    }
    const response = await cartPage.request.get('/api/v1/cart');
    await expect(response).toBeOK();
    const cart = await response.json() as { lines: { product_id: string; quantity: number }[] };
    expect(cart.lines).toHaveLength(present.length);
    expect(cart.lines).toEqual(expect.arrayContaining(present.map(([product, units]) => (
      expect.objectContaining({ product_id: product.id, quantity: units })
    ))));
  } finally {
    await cartPage.close();
  }
}
