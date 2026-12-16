import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';

type Product = {
  id: string;
  name: string;
  brand: string;
  category: string | null;
  images: { id: string; alt: string }[];
};

type Seed = {
  scenarios: Record<string, string[]>;
  products: Record<string, Product>;
  home: { offers: { id: string; title: string }[] };
};

const seedPath = resolve(__dirname, '../fixtures/feat-002-storefront-discovery.seed.json');

export async function storefrontFixture(facId: string) {
  const seed: Seed = JSON.parse(await readFile(seedPath, 'utf8'));
  const records = seed.scenarios[facId];
  if (!records) throw new Error(`Missing storefront scenario records for ${facId}`);

  return {
    product(id: string) {
      const product = seed.products[id];
      if (!records.includes(id) || !product) throw new Error(`Missing product ${id} for ${facId}`);
      return product;
    },
    imageAlt(product: Product) {
      const image = product.images.find(({ id }) => records.includes(id));
      if (!image) throw new Error(`Missing image for ${product.id} in ${facId}`);
      return image.alt;
    },
    offerTitle(id: string) {
      const offer = seed.home.offers.find((entry) => entry.id === id);
      if (!records.includes(id) || !offer) throw new Error(`Missing offer ${id} for ${facId}`);
      return offer.title;
    },
  };
}

export async function openStorefront(page: Page) {
  await page.goto('/');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Welcome to LapKart', level: 1 })).toBeVisible();
}

export async function expectFreshVisitor(page: Page) {
  expect(await page.context().storageState()).toEqual({ cookies: [], origins: [] });
}

export function openHome(page: Page) {
  return page.getByRole('navigation', { name: 'Primary navigation' })
    .getByRole('link', { name: 'Home', exact: true }).click();
}

export function results(page: Page) {
  return page.getByRole('region', { name: 'Results', exact: true });
}

export function detailsLink(scope: Page | Locator, product: Product) {
  return scope.getByRole('link', { name: `View details for ${product.name}`, exact: true });
}

export async function expectProductDetail(page: Page, product: Product) {
  await expect(page).toHaveURL(`/products/${product.id}`);
  await expect(page.getByRole('heading', { name: product.name, level: 1, exact: true })).toBeVisible();
  await expect(productSpecifications(page)).toBeVisible();
}

export function productSpecifications(page: Page) {
  return page.getByRole('region', { name: 'Specifications', exact: true });
}

export function specificationValue(page: Page, label: string) {
  const specifications = productSpecifications(page);
  return specifications.getByText(label, { exact: true })
    .and(specifications.getByRole('term')).locator('..').getByRole('definition');
}

export async function expectLoadedImage(page: Page, alt: string) {
  const image = page.getByRole('region', { name: 'Product gallery' })
    .getByRole('img', { name: alt, exact: true });
  await expect(image).toBeVisible();
  await expect(image).toHaveJSProperty('complete', true);
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
}

export async function expectLaptopResults(page: Page, products: Product[]) {
  const listings = results(page);
  const count = products.length;
  await expect(listings.getByRole('status')).toHaveText(`${count} ${count === 1 ? 'laptop' : 'laptops'}`);
  await expect(listings.getByRole('article')).toHaveCount(count);
  for (const product of products) {
    await expect(listings.getByRole('heading', { name: product.name, exact: true })).toBeVisible();
  }
}

export function laptopSearch(page: Page) {
  return page.getByRole('searchbox', { name: 'Search by model or brand', exact: true });
}

export async function searchLaptops(page: Page, query: string) {
  await laptopSearch(page).fill(query);
  await page.getByRole('search').getByRole('button', { name: 'Search', exact: true }).click();
}

export function activeCriterion(page: Page, label: string) {
  return page.getByRole('group', { name: 'Active criteria', exact: true })
    .getByRole('button', { name: `Remove ${label}`, exact: true });
}
