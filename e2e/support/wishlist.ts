import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, test as base, type Page } from '@playwright/test';
import { cartLine, quantity } from './checkout';
import { expectSessionRole, receiveShopperLink, requestShopperLink, shopperAccountId } from './pilot-access';

type Product = { id: string; name: string; stock: number; price_minor: number; published: boolean };
type Seed = {
  scenarios: Record<string, string[]>;
  invites: Record<string, { email: string; shopper_id: string }>;
  products: Record<string, Product>;
  wishlists: Record<string, { shopper_id: string; items: { product_id: string }[] }>;
};
type WishlistFixture = {
  seed: () => Promise<void>;
  seedCart: () => Promise<void>;
  applyAvailability: () => Promise<void>;
  signIn: (page: Page) => Promise<void>;
  seedSavedItems: (page: Page) => Promise<void>;
  product: (id: string) => Product;
};

const root = resolve(__dirname, '..');
const backend = resolve(root, '../backend');
const run = promisify(execFile);
const wishlistPath = '/api/v1/wishlist';
const wishlistItemPath = (product: Product) => `${wishlistPath}/items/${encodeURIComponent(product.id)}`;
const productPath = (product: Product) => `/products/${encodeURIComponent(product.id)}`;

export const test = base.extend<{ wishlist: WishlistFixture }>({
  wishlist: async ({}, use, testInfo) => {
    const seed: Seed = JSON.parse(await readFile(resolve(root, 'fixtures/feat-007-wishlist.seed.json'), 'utf8'));
    const facId = testInfo.tags.find((tag) => /^@FAC-\d+$/.test(tag))?.slice(1);
    if (!facId || !seed.scenarios[facId]) throw new Error('Missing wishlist scenario records');
    const keys = seed.scenarios[facId];
    const invite = keys.map((key) => seed.invites[key]).find(Boolean);
    const saved = keys.map((key) => seed.wishlists[key]).find(Boolean);
    if (!invite || !saved || invite.shopper_id !== saved.shopper_id) {
      throw new Error(`Missing wishlist owner or saved records for ${facId}`);
    }

    function product(id: string) {
      if (!keys.includes(id) || !seed.products[id]) throw new Error(`Missing wishlist product ${id} for ${facId}`);
      return seed.products[id];
    }

    async function database(action: 'seed' | 'cart' | 'availability' | 'cleanup') {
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
        seedCart: () => database('cart'),
        applyAvailability: () => database('availability'),
        signIn: async (page) => {
          await page.goto('/sign-in');
          const previous = await requestShopperLink(page, invite.email);
          await page.goto(await receiveShopperLink(page, invite.email, previous));
          await page.getByRole('button', { name: 'Continue', exact: true }).click();
          await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
          await expectSessionRole(page, 'shopper');
          expect(await shopperAccountId(page)).toBe(invite.shopper_id);
        },
        seedSavedItems: async (page) => {
          const session = await page.request.get('/api/v1/access/session');
          await expect(session).toBeOK();
          const { csrf_token: csrfToken } = await session.json();
          expect(csrfToken).toEqual(expect.any(String));
          for (const line of saved.items) {
            const response = await page.request.put(wishlistItemPath(product(line.product_id)), {
              headers: { 'X-CSRF-Token': csrfToken }, data: {},
            });
            await expect(response, `Could not seed saved product ${line.product_id} through the Wishlist API`).toBeOK();
          }
        },
        product,
      });
    } finally {
      if (seeded) await database('cleanup');
    }
  },
});

export async function expectWishlistEnabled(page: Page) {
  const response = await page.request.get('/api/openapi.json');
  await expect(response).toBeOK();
  const schema = await response.json();
  expect(schema.paths?.[wishlistPath]?.get, 'The enabled pilot must expose GET /api/v1/wishlist').toBeDefined();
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

export function savedName(page: Page, product: Product) {
  return page.getByRole('main').getByText(product.name, { exact: true });
}

function savedEntry(page: Page, product: Product) {
  return page.getByRole('listitem').or(page.getByRole('article')).or(page.getByRole('row')).filter({
    has: page.getByText(product.name, { exact: true }),
  });
}

export async function saveProduct(page: Page, product: Product) {
  await page.goto(productPath(product));
  await expect(page.getByRole('heading', { name: product.name, exact: true })).toBeVisible();
  const [response] = await Promise.all([
    page.waitForResponse((entry) => new URL(entry.url()).pathname === wishlistItemPath(product)
      && entry.request().method() === 'PUT'),
    page.getByRole('button', { name: /\bsave\b.*\bwish\s?list\b|^save$/i }).click(),
  ]);
  expect(response.ok(), `Saving ${product.name} must succeed`).toBe(true);
}

export function removeSaved(page: Page, product: Product) {
  return savedEntry(page, product).getByRole('button', { name: /^remove\b/i }).click();
}

export async function moveSaved(page: Page, product: Product) {
  const button = savedEntry(page, product).getByRole('button', { name: /\bmove\b.*\bcart\b/i });
  await expect(button).toBeVisible();
  await button.click();
}

export function moveExplanation(page: Page, product: Product, reason: RegExp) {
  return savedEntry(page, product).getByText(reason).or(page.getByRole('alert').getByText(reason)).first();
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
    if (absent.length) {
      const response = await cartPage.request.get('/api/v1/cart');
      await expect(response).toBeOK();
      const cart = await response.json() as { lines: { product_id: string }[] };
      const ids = cart.lines.map((line) => line.product_id);
      for (const product of absent) {
        expect(ids).not.toContain(product.id);
      }
    }
  } finally {
    await cartPage.close();
  }
}
