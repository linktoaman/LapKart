import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, test as base, type Page } from '@playwright/test';
import { cartLine, quantity } from './checkout';

type Product = { id: string; name: string; stock: number; price_minor: number; published: boolean };
type Seed = {
  scenarios: Record<string, string[]>;
  products: Record<string, Product>;
};
type WishlistFixture = {
  seed: () => Promise<void>;
  applyAvailability: () => Promise<void>;
  product: (id: string) => Product;
};

const root = resolve(__dirname, '..');
const backend = resolve(root, '../backend');
const run = promisify(execFile);
const productPath = (product: Product) => `/products/${encodeURIComponent(product.id)}`;

export const wishlistSelected = process.env.LAPKART_E2E_WISHLIST === '1';
export const cartItemPath = (product: Product) => `/api/v1/cart/items/${encodeURIComponent(product.id)}`;

export const test = base.extend<{ wishlist: WishlistFixture }>({
  wishlist: async ({}, use, testInfo) => {
    const seed: Seed = JSON.parse(await readFile(resolve(root, 'fixtures/feat-007-wishlist.seed.json'), 'utf8'));
    const facId = testInfo.tags.find((tag) => /^@FAC-\d+$/.test(tag))?.slice(1);
    if (!facId || !seed.scenarios[facId]) throw new Error('Missing wishlist scenario records');
    const keys = seed.scenarios[facId];

    function product(id: string) {
      if (!keys.includes(id) || !seed.products[id]) throw new Error(`Missing wishlist product ${id} for ${facId}`);
      return seed.products[id];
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
        product,
      });
    } finally {
      if (seeded) await database('cleanup');
    }
  },
});

export async function seedBrowserCart(page: Page, lines: [Product, number][]) {
  await expect(page.getByRole('navigation', { name: 'Primary navigation' })
    .getByRole('link', { name: 'Cart (0)', exact: true })).toBeVisible();
  const { origin } = new URL(page.url());
  const headers = { Origin: origin };
  for (const [product, units] of lines) {
    const response = await page.request.put(cartItemPath(product), {
      headers, data: { quantity: units },
    });
    await expect(response).toBeOK();
  }
}

export async function expectCatalogProduct(page: Page, product: Product) {
  const response = await page.request.get(`/api/v1${productPath(product)}`);
  if (product.published) {
    await expect(response).toBeOK();
    expect(await response.json()).toMatchObject({ name: product.name, stock: product.stock });
  } else {
    expect(response.status()).toBe(404);
  }
}

export async function openWishlist(page: Page) {
  await page.goto('/wishlist');
  await expect(page.getByRole('heading', { name: /^(?:your )?wish\s?list$/i })).toBeVisible();
}

function savedLabel(page: Page, product: Product) {
  return page.getByText(product.name, { exact: true }).or(page.getByText(product.id, { exact: true }));
}

function savedEntry(page: Page, product: Product) {
  return page.getByRole('main').getByRole('listitem').or(page.getByRole('main').getByRole('article'))
    .or(page.getByRole('main').getByRole('row')).filter({ has: savedLabel(page, product) });
}

export function savedName(page: Page, product: Product) {
  return savedEntry(page, product).locator(savedLabel(page, product));
}

export async function saveProduct(page: Page, product: Product) {
  await page.goto(productPath(product));
  await expect(page.getByRole('heading', { name: product.name, exact: true })).toBeVisible();
  await page.getByRole('button', { name: /\bsave\b.*\bwish\s?list\b|^save$/i }).click();
}

export function removeSaved(page: Page, product: Product) {
  return savedEntry(page, product).getByRole('button', { name: /^remove\b/i }).click();
}

function moveButton(page: Page, product: Product) {
  return savedEntry(page, product).getByRole('button', { name: /\bmove\b.*\bcart\b/i });
}

export function moveSaved(page: Page, product: Product) {
  return moveButton(page, product).click();
}

export async function expectBlockedMove(page: Page, product: Product, reason: RegExp) {
  const button = moveButton(page, product);
  if (await button.isVisible() && await button.isEnabled()) {
    await button.click();
  }
  await expect(savedName(page, product)).toBeVisible();
  await expect(savedEntry(page, product).getByText(reason)
    .or(page.getByRole('alert').getByText(reason)).first()).toBeVisible();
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
