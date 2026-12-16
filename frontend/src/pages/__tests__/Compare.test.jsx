import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { JSDOM } from 'jsdom';
import { act, StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import request from '../../api/client.js';
import { CompareToggle } from '../../components/catalog/ProductCard.jsx';
import { CompareContext, useCompareState } from '../../state/compare.js';
import Compare from '../Compare.jsx';

jest.mock('../../api/client.js', () => ({ __esModule: true, default: jest.fn() }));

const laptops = ['Atlas', 'Birch', 'Cedar', 'Dune'].map((name) => ({
  id: name.toLowerCase(), name, type: 'laptop', published: true, images: [], currency: 'USD',
}));
const [atlas, birch, cedar, dune] = laptops;
const accessory = { id: 'sleeve', name: 'Sleeve', type: 'accessory' };
const specs = {
  atlas: { price: 50000, ram: null },
  birch: { price: null, ram: 16 },
  cedar: { price: 90000, ram: 32 },
};
const apiPrefix = '/api/v1';
const usd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });

function comparePath(products) {
  const query = new URLSearchParams(products.map(({ id }) => ['ids', id]));
  return `${apiPrefix}/compare?${query}`;
}

function comparison(products) {
  return {
    products,
    rows: [
      { key: 'price_minor', label: 'Price', values: products.map(({ id }) => specs[id].price) },
      { key: 'ram_gb', label: 'RAM', unit: 'GB', values: products.map(({ id }) => specs[id].ram) },
    ],
  };
}

function ComparePilot() {
  const state = useCompareState();
  return (
    <CompareContext.Provider value={state}>
      <div aria-label="Catalog selection">
        {[...laptops, accessory].map((product) => (
          <CompareToggle key={product.id} product={product} />
        ))}
      </div>
      <Compare />
    </CompareContext.Provider>
  );
}

let dom;
let root;
let originalNavigator;

beforeEach(async () => {
  dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/compare' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: dom.window.navigator,
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.getElementById('root'));
  await act(async () => {
    root.render(
      <StrictMode>
        <MemoryRouter initialEntries={['/compare']}>
          <ComparePilot />
        </MemoryRouter>
      </StrictMode>,
    );
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  request.mockReset();
  dom.window.close();
  if (originalNavigator) {
    Object.defineProperty(globalThis, 'navigator', originalNavigator);
  } else {
    delete globalThis.navigator;
  }
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  delete globalThis.document;
  delete globalThis.window;
});

function toggle({ name }) {
  return document.querySelector(`button[aria-label="Compare ${name}"]`);
}

async function select(...products) {
  await act(async () => {
    products.forEach((product) => toggle(product).click());
  });
}

function compareRegion() {
  return document.querySelector('[role="region"][aria-label="Laptop comparison table"]');
}

function compareRows() {
  return Array.from(compareRegion().querySelectorAll('tbody tr'), (row) => (
    Array.from(row.cells, (cell) => cell.textContent)
  ));
}

test('shows browse guidance without requesting a comparison for an empty shortlist', () => {
  expect(document.querySelector('[role="status"]').textContent).toMatch(/shortlist is empty/i);
  expect(document.querySelector('a[href="/catalog"]').textContent).toBe('Browse laptops');
  expect(compareRegion()).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

test('shows a single laptop without a table and gives keyboard focus a place after removal',
  async () => {
    request.mockResolvedValue(atlas);
    await select(atlas);

    expect(request).toHaveBeenCalledWith(`${apiPrefix}/products/atlas`, expect.anything());
    expect(document.body.textContent).toContain('Add at least one more laptop');
    expect(document.querySelector('a[href="/products/atlas"]').textContent).toBe(atlas.name);
    expect(compareRegion()).toBeNull();

    const remove = document.querySelector('button[aria-label="Remove Atlas from comparison"]');
    remove.focus();
    expect(document.activeElement).toBe(remove);
    await act(async () => remove.click());
    expect(document.activeElement).toBe(document.querySelector('h1'));
    expect(document.querySelector('[role="status"]').textContent).toMatch(/shortlist is empty/i);
  });

test.each([
  {
    products: [birch, atlas],
    prices: ['Unavailable', usd.format(500)],
    ram: ['16 GB', 'Unavailable'],
  },
  {
    products: [cedar, atlas, birch],
    prices: [usd.format(900), usd.format(500), 'Unavailable'],
    ram: ['32 GB', 'Unavailable', '16 GB'],
  },
])('keeps each price and spec under its own laptop column', async ({ products, prices, ram }) => {
  request.mockResolvedValue(comparison(products));
  await select(...products);

  expect(request).toHaveBeenCalledWith(comparePath(products), expect.anything());
  const headers = compareRegion().querySelectorAll('thead th[scope="col"] a[href^="/products/"]');
  expect(Array.from(headers, (link) => link.textContent)).toEqual(products.map(({ name }) => name));
  expect(compareRows()).toEqual([['Price', ...prices], ['RAM', ...ram]]);
  expect(compareRegion().querySelectorAll('tbody th[scope="row"]')).toHaveLength(2);
});

test('uses a focusable horizontal scroll region with sticky labels for narrow layouts', async () => {
  const style = document.createElement('style');
  style.textContent = readFileSync('src/components/catalog/compare.css', 'utf8');
  document.head.append(style);
  request.mockResolvedValue(comparison([atlas, birch, cedar]));
  await select(atlas, birch, cedar);

  const region = compareRegion();
  expect(region.tabIndex).toBe(0);
  region.focus();
  expect(document.activeElement).toBe(region);
  expect(window.getComputedStyle(region).overflowX).toBe('auto');
  const rowLabel = region.querySelector('th[scope="row"]');
  expect(window.getComputedStyle(rowLabel).position).toBe('sticky');
});

test('does not add duplicate or fourth columns and offers no accessory toggle', async () => {
  request.mockResolvedValueOnce(atlas);
  request.mockResolvedValue(comparison([atlas, birch, cedar]));
  await select(atlas);
  expect(toggle(atlas).getAttribute('aria-pressed')).toBe('true');
  await select(atlas);
  expect(toggle(atlas).getAttribute('aria-pressed')).toBe('false');
  await select(atlas, birch, cedar, dune);

  expect(toggle(accessory)).toBeNull();
  expect(toggle(dune).getAttribute('aria-pressed')).toBe('false');
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenCalledWith(comparePath([atlas, birch, cedar]), expect.anything());
  expect(compareRegion().querySelectorAll('thead th[scope="col"] a[href^="/products/"]')).toHaveLength(3);
});

test('reconciles a removed catalog selection and reloads the remaining laptop', async () => {
  const atlasPath = `${apiPrefix}/products/atlas`;
  const birchPath = `${apiPrefix}/products/birch`;
  const missing = Object.assign(new Error('Not found'), { status: 404 });
  request.mockImplementation(async (path) => {
    if (path === atlasPath) return atlas;
    if ([birchPath, comparePath([atlas, birch])].includes(path)) throw missing;
    throw new Error(`Unexpected path: ${path}`);
  });
  await select(atlas, birch);

  expect(request.mock.calls.map(([path]) => path)).toEqual([
    comparePath([atlas, birch]), atlasPath, birchPath, atlasPath,
  ]);
  expect(toggle(birch).getAttribute('aria-pressed')).toBe('false');
  expect(document.body.textContent).toContain('1 of 3 laptops selected');
  expect(document.querySelector('a[href="/products/atlas"]')).not.toBeNull();
  expect(compareRegion()).toBeNull();
});
