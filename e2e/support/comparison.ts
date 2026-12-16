import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { expectFreshVisitor, openStorefront } from './storefront';

type SpecValue = string | number | string[] | null;

export type Product = {
  id: string;
  name: string;
  brand: string;
  category: string | null;
  images: { id: string; alt: string }[];
  price_minor: number;
  currency: string;
  specs: Record<string, SpecValue>;
};

type Rule = { reason: string };
type Seed = {
  scenarios: Record<string, string[]>;
  products: Record<string, Product>;
  compatibility_rules: Record<string, Rule>;
  product_updates: Record<string, unknown>;
};

type Comparison = {
  product: (id: string) => Product;
  rule: (id: string) => Rule;
  publish: (id: string) => Promise<void>;
};

const root = resolve(__dirname, '..');
const run = promisify(execFile);

async function changeCatalog(action: string, facId: string, ...args: string[]) {
  const result = await run(resolve(root, '.tmp/backend-venv/bin/python'), [
    resolve(__dirname, 'comparison_seed.py'), action, facId, ...args,
  ], {
    cwd: resolve(root, '../backend'),
    env: {
      ...process.env,
      DATABASE_MODE: 'local',
      DATABASE_URL: `sqlite+aiosqlite:///${resolve(root, '.tmp/lapkart.db')}`,
      PYTHONDONTWRITEBYTECODE: '1',
    },
  });
  return result.stdout.trim();
}

export const test = base.extend<{ comparison: Comparison }>({
  comparison: async ({}, use, testInfo) => {
    const facId = testInfo.tags.find((tag) => /^@FAC-\d+$/.test(tag))?.slice(1);
    const seed: Seed = JSON.parse(await readFile(
      resolve(root, 'fixtures/feat-003-comparison-recommendations.seed.json'), 'utf8',
    ));
    if (!facId || !seed.scenarios[facId]) throw new Error('Missing comparison scenario records');
    const records = seed.scenarios[facId];

    function record<T>(group: Record<string, T>, id: string): T {
      if (!records.includes(id) || !Object.hasOwn(group, id)) {
        throw new Error(`Missing comparison record ${id} for ${facId}`);
      }
      return group[id];
    }

    const previouslyPublished = await changeCatalog('seed', facId);
    try {
      await use({
        product: (id) => record(seed.products, id),
        rule: (id) => record(seed.compatibility_rules, id),
        publish: async (id) => {
          record(seed.product_updates, id);
          await changeCatalog('publish', facId, id);
        },
      });
    } finally {
      await changeCatalog('restore', facId, previouslyPublished);
    }
  },
});

export function shortlist(page: Page, count: number) {
  return page.getByRole('navigation', { name: 'Primary navigation' })
    .getByRole('link', { name: `Compare (${count})`, exact: true });
}

export async function openAnonymousLaptopCatalog(page: Page) {
  await expectFreshVisitor(page);
  await openStorefront(page);
  await page.getByRole('link', { name: 'Browse laptops', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Laptops', level: 1, exact: true })).toBeVisible();
  await expect(shortlist(page, 0)).toBeVisible();
}

export async function expectNoSignInPrompt(page: Page, publicPath: string) {
  const signIn = /\b(?:sign[\s-]*in|log[\s-]*in)\b/i;
  await expect(page).toHaveURL(publicPath);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('main').getByText(signIn)).toHaveCount(0);
}

export function compareButton(page: Page, product: Product) {
  return page.getByRole('button', { name: `Compare ${product.name}`, exact: true });
}

export function comparisonTable(page: Page) {
  return page.getByRole('region', { name: 'Laptop comparison table' }).getByRole('table');
}

export function rowCells(table: Locator, label: string) {
  return table.getByRole('row').filter({
    has: table.page().getByRole('rowheader', { name: label, exact: true }),
  }).getByRole('cell');
}

export async function expectColumns(table: Locator, products: Product[]) {
  await expect(table).toBeVisible();
  const columns = table.getByRole('columnheader');
  await expect(columns).toHaveCount(products.length + 1);
  for (const product of products) {
    await expect(columns.getByRole('link', { name: product.name, exact: true })).toBeVisible();
  }
}

export async function expectRowValues(table: Locator, label: string, products: Product[], values: string[]) {
  const columns = table.getByRole('columnheader');
  const productLinks = products.map(({ name }) => columns.getByRole('link', { name, exact: true }))
    .reduce((links, link) => links.or(link));
  await expect(productLinks).toHaveCount(products.length);
  const names = await productLinks.allTextContents();
  const byName = new Map(products.map((product, index) => [product.name, values[index]]));
  const expected = names.map((name) => {
    const value = byName.get(name.trim());
    if (value === undefined) throw new Error(`Unexpected comparison column ${name}`);
    return value;
  });
  await expect(rowCells(table, label)).toHaveText(expected);
}

export async function expectAlignedRows(table: Locator, products: Product[]) {
  const formatSpec = (value: SpecValue, unit?: string) => {
    if (value === null) return 'Unavailable';
    if (Array.isArray(value)) return value.join(', ');
    return unit ? `${value} ${unit}` : String(value);
  };
  await expectRowValues(table, 'Price', products, products.map(({ currency, price_minor }) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(price_minor / 100),
  ));
  const fields = [
    ['Processor', 'processor'], ['RAM', 'ram_gb', 'GB'], ['Storage', 'storage_gb', 'GB'],
    ['Screen size', 'screen_inches', 'in'], ['Width', 'width_mm', 'mm'],
    ['Depth', 'depth_mm', 'mm'], ['Thickness', 'thickness_mm', 'mm'],
    ['Ports and capabilities', 'capabilities'],
  ];
  for (const [label, field, unit] of fields) {
    await expectRowValues(table, label, products, products.map(({ specs }) => formatSpec(specs[field], unit)));
  }
}
