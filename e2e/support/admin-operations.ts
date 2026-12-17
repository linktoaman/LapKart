import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, test as base, type Page } from '@playwright/test';
import { money } from './order-tracking';

type Product = {
  id: string; name: string; stock: number; price_minor: number; currency: string;
  brand: string; model: string; category: string; description: string; published: boolean;
  specs: { ram_gb?: number; max_screen_inches?: number };
};
type Details = Record<'customer_name' | 'street' | 'city' | 'postal_code', string>;
type Image = { alt: string; content_type: string; filename: string; bytes_base64: string };
type Order = {
  id: string; currency: string; status: string; final_total_minor: number;
  fictional_details: Details;
  lines: { name: string; quantity: number; unit_price_minor: number }[];
};
type Seed = {
  scenarios: Record<string, string[]>;
  products: Record<string, Product>;
  product_creates: Record<string, Product>;
  product_updates: Record<string, { patch: Partial<Pick<Product, 'price_minor' | 'stock' | 'specs'>> }>;
  image_assets: Record<string, Image>;
  orders: Record<string, Order>;
  checkout_cases: Record<string, {
    cart_id: string; fictional_details_id: string; payment_simulation_id: string; order_snapshot_id: string;
  }>;
  carts: Record<string, { items: { product_id: string; quantity: number }[] }>;
  fictional_details: Record<string, Details>;
  payment_simulations: Record<string, { simulated_outcome: 'success' | 'decline' }>;
  status_cases: Record<string, {
    patch: { expected_status: string; expected_status_version: number; target_status: string; mode: string; reason?: string };
    expected_status: string;
  }>;
  analytics_policies: Record<string, { enabled_by_default: boolean }>;
};
type Records<Group extends Exclude<keyof Seed, 'scenarios'>> = Seed[Group][string];
type AdminFixture = {
  record: <Group extends Exclude<keyof Seed, 'scenarios'>>(group: Group, key: string) => Records<Group>;
  trackingLink: (order: Order) => string;
  trackCreatedOrder: (orderId: string) => void;
};

const root = resolve(__dirname, '..');
const backend = resolve(root, '../backend');
const run = promisify(execFile);

async function database(action: string, facId: string, orderIds: string[] = []) {
  const { stdout } = await run(resolve(root, '.tmp/backend-venv/bin/python'), [
    resolve(__dirname, 'admin_operations_seed.py'), action, facId, ...orderIds,
  ], {
    cwd: backend,
    timeout: 20_000,
    env: {
      ...process.env,
      PYTHONPATH: backend,
      DATABASE_MODE: 'local',
      DATABASE_URL: `sqlite+aiosqlite:///${resolve(root, '.tmp/lapkart.db')}`,
      MEDIA_LOCAL_ROOT: resolve(root, '.tmp/storefront-media'),
      PYTHONDONTWRITEBYTECODE: '1',
    },
  });
  return stdout;
}

export const test = base.extend<{ admin: AdminFixture; retailerPage: Page }>({
  admin: async ({}, use, testInfo) => {
    const seed: Seed = JSON.parse(await readFile(resolve(root, 'fixtures/feat-006-admin-operations.seed.json'), 'utf8'));
    const facId = testInfo.tags.find((tag) => tag.startsWith('@FAC-'))?.slice(1);
    if (!facId || !seed.scenarios[facId]) throw new Error(`No admin fixture for ${facId}`);
    const keys = new Set(seed.scenarios[facId]);
    function record<Group extends Exclude<keyof Seed, 'scenarios'>>(group: Group, key: string): Records<Group> {
      if (!keys.has(key) || !Object.hasOwn(seed[group], key)) {
        throw new Error(`No ${group} record ${key} in ${facId}`);
      }
      return seed[group][key];
    }
    const output = await database('seed', facId);
    const createdOrderIds: string[] = [];
    try {
      const links: Record<string, string> = JSON.parse(output);
      await use({
        record,
        trackCreatedOrder: (orderId) => createdOrderIds.push(orderId),
        trackingLink: (order) => {
          if (!Object.hasOwn(links, order.id)) throw new Error('No tracking link for this fixture order');
          return links[order.id];
        },
      });
    } finally {
      await database('cleanup', facId, createdOrderIds);
    }
  },
  retailerPage: async ({ browser, page, baseURL, ignoreHTTPSErrors, locale }, use, testInfo) => {
    const recordVideo = Boolean(page.video());
    const context = await browser.newContext({
      baseURL, ignoreHTTPSErrors, locale,
      ...(recordVideo ? { recordVideo: { dir: testInfo.outputPath('retailer-video') } } : {}),
    });
    const retailer = await context.newPage();
    try {
      await use(retailer);
    } finally {
      await context.close();
      const video = retailer.video();
      if (video) {
        const path = testInfo.outputPath('retailer.webm');
        await video.saveAs(path);
        await testInfo.attach('Retailer browser video', { path, contentType: 'video/webm' });
      }
    }
  },
});

export async function openRetailerDashboard(page: Page) {
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Admin Dashboard', exact: true })).toBeVisible();
}

export function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

export async function openRetailerOrder(page: Page, orderId: string) {
  await openRetailerDashboard(page);
  await page.getByRole('link', { name: `View order ${orderId}`, exact: true }).click();
}

export async function openShopperOrder(page: Page, link: string) {
  await page.goto(link);
}

export async function expectReceipt(page: Page, order: Order) {
  const lines = page.getByRole('region', { name: 'Purchased items', exact: true }).getByRole('listitem');
  await expect(lines).toHaveCount(order.lines.length);
  for (const line of order.lines) {
    const item = lines.filter({ has: page.getByText(line.name, { exact: true }) });
    await expect(item.getByText(`${line.quantity} × ${money(line.unit_price_minor, order.currency)}`, { exact: true })).toBeVisible();
  }
  const summary = page.getByRole('region', { name: 'Order summary', exact: true });
  await expect(summary.getByRole('definition').last()).toHaveText(money(order.final_total_minor, order.currency));
}

export async function uploadImage(page: Page, asset: Image, action: string) {
  await page.getByLabel('Image file', { exact: true }).setInputFiles({
    name: asset.filename, mimeType: asset.content_type, buffer: Buffer.from(asset.bytes_base64, 'base64'),
  });
  await page.getByLabel('Image alternative text', { exact: true }).fill(asset.alt);
  await button(page, action).click();
  await expect(page.getByText('Listing image saved.', { exact: true })).toBeVisible();
}

export async function expectImage(page: Page, asset: Image) {
  const gallery = page.getByRole('region', { name: 'Product gallery', exact: true });
  const image = gallery.getByRole('img', { name: asset.alt, exact: true });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(async (element, bytes) => {
    const actual = element as HTMLImageElement;
    if (!actual.complete || !actual.naturalWidth) return false;
    const expected = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    if (actual.naturalWidth !== expected.width || actual.naturalHeight !== expected.height) return false;
    const canvas = document.createElement('canvas');
    canvas.width = expected.width;
    canvas.height = expected.height;
    const drawing = canvas.getContext('2d')!;
    drawing.drawImage(actual, 0, 0);
    const pixels = drawing.getImageData(0, 0, canvas.width, canvas.height).data;
    drawing.clearRect(0, 0, canvas.width, canvas.height);
    drawing.drawImage(expected, 0, 0);
    expected.close();
    return drawing.getImageData(0, 0, canvas.width, canvas.height).data.every((value, index) => value === pixels[index]);
  }, [...Buffer.from(asset.bytes_base64, 'base64')]), { message: `Gallery displays the pixels for ${asset.alt}` }).toBe(true);
}
