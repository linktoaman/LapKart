import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { JSDOM } from 'jsdom';
import { act, StrictMode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AppRoutes from '../../routes.jsx';
import ProductDetail from '../ProductDetail.jsx';

jest.mock('../../components/catalog/catalog.css', () => ({}));
jest.mock('../../styles/commerce.css', () => ({}));

const productsPath = '/api/v1/products';
const brands = ['Dell', 'HP', 'Lenovo', 'ASUS', 'Apple'];
const categories = ['Mice', 'Keyboards', 'Laptop bags', 'Headphones', 'Cooling pads', 'USB hubs'];
const laptop = {
  id: 'pilot-laptop',
  type: 'laptop',
  name: 'Pilot laptop',
  brand: 'Dell',
  price_minor: 50000,
  currency: 'USD',
  specs: { processor: 'Pilot Core' },
  stock: 0,
  published: true,
  images: [{ id: 'front', alt: 'Front of the laptop' }],
};

function catalogPage(items = []) {
  return { items, total: items.length, page: 1, page_size: 24, facets: {} };
}

function curatedLinks(names, route, filter) {
  return names.map((name) => ({ name, url: `${route}?${new URLSearchParams({ [filter]: name })}` }));
}

let dom;
let root;
let read;
let originalNavigator;

beforeEach(async () => {
  dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: dom.window.navigator,
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  read = jest.spyOn(globalThis, 'fetch');
  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.getElementById('root'));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  jest.restoreAllMocks();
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

async function open(path, routes = <AppRoutes />) {
  expect(document.cookie).toBe('');
  expect(window.localStorage.length).toBe(0);
  expect(window.sessionStorage.length).toBe(0);
  await act(async () => {
    root.render(
      <StrictMode>
        <MemoryRouter initialEntries={[path]}>
          {routes}
        </MemoryRouter>
      </StrictMode>,
    );
  });
}

function linksIn(section) {
  return Array.from(document.querySelectorAll(`section[aria-labelledby="${section}"] a`),
    (link) => [link.textContent.trim(), link.getAttribute('href')]);
}

function results() {
  return document.querySelector('section[aria-labelledby="results-title"]');
}

function buttonIn(container, label) {
  return Array.from(container.querySelectorAll('button'))
    .find((button) => button.textContent.trim() === label);
}

/** FEAT-002 TASK-003: Verify Home sections link into the right browse routes. */
/** FEAT-002 TASK-002 AC-002: Verify merchandising links work without browser state. */
test('links featured and promoted products, five brands, and six accessory categories', async () => {
  const accessory = {
    ...laptop, id: 'pilot-bag', type: 'accessory', name: 'Pilot bag', category: 'Laptop bags',
  };
  read.mockImplementation(async (path) => {
    if (path === '/api/health') {
      return Response.json({ status: 'ok' });
    }
    if (path === '/api/v1/home') {
      return Response.json({
        featured_products: [laptop],
        popular_brands: curatedLinks(brands, '/catalog', 'brand'),
        categories: curatedLinks(categories, '/accessories', 'category'),
        offers: [{ id: 'pilot-offer', title: 'Pilot offer', products: [laptop] }],
      });
    }
    const { searchParams } = new URL(path, window.location.origin);
    return Response.json(catalogPage([searchParams.get('type') === 'accessory' ? accessory : laptop]));
  });
  await open('/');

  expect(linksIn('featured-title')).toEqual([['View details', '/products/pilot-laptop']]);
  expect(linksIn('offers-title')).toEqual([['Pilot laptop', '/products/pilot-laptop']]);
  expect(linksIn('brands-title')).toEqual([
    ['Dell', '/catalog?brand=Dell'], ['HP', '/catalog?brand=HP'],
    ['Lenovo', '/catalog?brand=Lenovo'], ['ASUS', '/catalog?brand=ASUS'],
    ['Apple', '/catalog?brand=Apple'],
  ]);
  expect(linksIn('categories-title')).toEqual([
    ['Mice', '/accessories?category=Mice'], ['Keyboards', '/accessories?category=Keyboards'],
    ['Laptop bags', '/accessories?category=Laptop+bags'],
    ['Headphones', '/accessories?category=Headphones'],
    ['Cooling pads', '/accessories?category=Cooling+pads'],
    ['USB hubs', '/accessories?category=USB+hubs'],
  ]);

  await act(async () => document.querySelector('a[href="/catalog?brand=Dell"]').click());
  expect(document.querySelector('h1').textContent).toBe('Laptops');
  expect(results().querySelector('h3').textContent).toBe(laptop.name);
  expect(read).toHaveBeenCalledWith(`${productsPath}?brand=Dell&type=laptop`, expect.anything());

  await act(async () => document.querySelector('a[href="/"]').click());
  await act(async () => document.querySelector('a[href="/accessories?category=Laptop+bags"]').click());
  expect(document.querySelector('h1').textContent).toBe('Accessories');
  expect(results().querySelector('h3').textContent).toBe(accessory.name);
  expect(read).toHaveBeenCalledWith(
    `${productsPath}?category=Laptop+bags&type=accessory`, expect.anything(),
  );
});

/** FEAT-002 TASK-003 AC-004: Distinguish successful emptiness from a failed read. */
/** FEAT-002 TASK-002 AC-002: Verify filtered empty results and recovery from a fresh browser. */
test('shows retry only for failed results and lets shoppers clear a successful empty result', async () => {
  const filteredPath = `${productsPath}?brand=Dell&ram_gb=16&type=laptop`;
  let failResults = true;
  read.mockImplementation(async (path) => {
    if (path === filteredPath) {
      return failResults ? Response.json({ code: 'unavailable' }, { status: 503 })
        : Response.json(catalogPage());
    }
    return Response.json(catalogPage([laptop]));
  });
  await open('/catalog?brand=Dell&ram_gb=016');

  const failed = results();
  expect(read).toHaveBeenCalledWith(filteredPath, expect.anything());
  expect(failed.querySelector('[role="status"]').textContent)
    .toBe('The catalog could not be loaded. Check your filters or try again.');
  expect(failed.textContent).not.toContain('No matching products');
  const retry = buttonIn(failed, 'Retry');
  expect(retry).toBeDefined();

  failResults = false;
  await act(async () => retry.click());
  const empty = results();
  expect(empty.querySelector('[role="status"]').textContent).toBe('0 laptops');
  expect(empty.querySelector('h3').textContent).toBe('No matching products');
  expect(buttonIn(empty, 'Retry')).toBeUndefined();

  await act(async () => buttonIn(empty, 'Clear all').click());
  expect(results().querySelector('h3').textContent).toBe(laptop.name);
  expect(document.activeElement).toBe(document.getElementById('results-title'));
});

/** FEAT-002 TASK-003: Verify private media fallback and the zero-stock cart guard. */
/** FEAT-002 TASK-002 AC-002: Verify product details and image fallback from a fresh browser. */
test('falls back from a broken same-origin image and keeps Add to cart disabled', async () => {
  read.mockImplementation(async () => Response.json(laptop));
  const renderCart = jest.fn();
  await open('/products/pilot-laptop', (
    <Routes>
      <Route path="/products/:id" element={<ProductDetail renderCart={renderCart} />} />
    </Routes>
  ));

  expect(read).toHaveBeenCalledWith(`${productsPath}/pilot-laptop`, expect.anything());
  const gallery = document.querySelector('[aria-label="Product gallery"]');
  const image = gallery.querySelector('img');
  expect(image.getAttribute('src')).toBe(`${productsPath}/pilot-laptop/images/front`);
  expect(image.alt).toBe('Front of the laptop');
  await act(async () => image.dispatchEvent(new window.Event('error')));
  expect(gallery.querySelector('img')).toBeNull();
  expect(gallery.textContent).toContain('Image unavailable');
  expect(document.body.textContent).toContain('Out of stock');
  expect(buttonIn(document, 'Add to cart').disabled).toBe(true);
  expect(renderCart).not.toHaveBeenCalled();
});
