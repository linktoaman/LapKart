import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, test as base, type Page } from '@playwright/test';
import { openHistory, money } from './order-tracking';
import { receiveShopperLink, requestShopperLink } from './pilot-access';

type Product = { id: string; name: string; stock: number; price_minor: number; currency: string };
type Image = { alt: string; content_type: string; filename: string; bytes_base64: string };
type Correction = { old_status: string; new_status: string; reason: string; actor: string; occurred_at: string };
type Order = {
  id: string; currency: string; status: string; final_total_minor: number;
  fictional_details: Record<string, string>;
  lines: { name: string; quantity: number; unit_price_minor: number }[];
  correction_history: Correction[];
};
type Seed = {
  scenarios: Record<string, string[]>;
  invites: Record<string, { email: string }>;
  products: Record<string, Product>;
  image_assets: Record<string, Image>;
  orders: Record<string, Order>;
  correction_cases: Record<string, { order_id: string; patch: { target_status: string; reason: string } }>;
  analytics_policies: Record<string, { enabled_by_default: boolean }>;
};
type Records<Group extends Exclude<keyof Seed, 'scenarios'>> = Seed[Group][string];
type AdminFixture = {
  record: <Group extends Exclude<keyof Seed, 'scenarios'>>(group: Group, key: string) => Records<Group>;
  signInShopper: (page: Page) => Promise<void>;
};

const root = resolve(__dirname, '..');
const backend = resolve(root, '../backend');
const run = promisify(execFile);

async function database(action: string, facId: string) {
  await run(resolve(root, '.tmp/backend-venv/bin/python'), [
    resolve(__dirname, 'admin_operations_seed.py'), action, facId,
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
}

export const test = base.extend<{ admin: AdminFixture; staffPage: Page }>({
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
    await database('seed', facId);
    try {
      await use({
        record,
        signInShopper: async (page) => {
          const { email } = record('invites', 'admin-operations-shopper');
          await page.goto('/sign-in');
          const previous = await requestShopperLink(page, email);
          await page.goto(await receiveShopperLink(page, email, previous));
          await page.getByRole('button', { name: 'Continue', exact: true }).click();
          await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
        },
      });
    } finally {
      await database('cleanup', facId);
    }
  },
  staffPage: async ({ browser, page, baseURL, ignoreHTTPSErrors, locale }, use, testInfo) => {
    const recordVideo = Boolean(page.video());
    const context = await browser.newContext({
      baseURL, ignoreHTTPSErrors, locale,
      ...(recordVideo ? { recordVideo: { dir: testInfo.outputPath('staff-video') } } : {}),
    });
    const staff = await context.newPage();
    try {
      await use(staff);
    } finally {
      await context.close();
      const video = staff.video();
      if (video) {
        const path = testInfo.outputPath('staff.webm');
        await video.saveAs(path);
        await testInfo.attach('Staff browser video', { path, contentType: 'video/webm' });
      }
    }
  },
});

export async function signInStaff(page: Page) {
  await page.goto('/admin/sign-in');
  await page.getByRole('link', { name: 'Sign in with retailer', exact: true }).click();
  await page.getByRole('button', { name: 'Verify operations staff identity', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Admin Dashboard', exact: true })).toBeVisible();
}

export function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

export async function openStaffOrder(page: Page, order: Order) {
  await page.goto('/admin');
  await page.getByRole('link', { name: `View order ${order.id}`, exact: true }).click();
  await expect(page.getByRole('heading', { name: `Simulated order ${order.id}`, exact: true })).toBeVisible();
}

export async function openShopperOrder(page: Page, order: Order) {
  await openHistory(page);
  await page.getByRole('link', { name: `Track order ${order.id}`, exact: true }).click();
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
