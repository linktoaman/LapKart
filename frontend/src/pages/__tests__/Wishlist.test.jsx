import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { JSDOM } from 'jsdom';
import { act, StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import App from '../../App.jsx';

jest.mock('../../components/catalog/catalog.css', () => ({}));
jest.mock('../../styles/commerce.css', () => ({}));

const laptop = {
  id: 'pilot-laptop',
  type: 'laptop',
  name: 'Pilot laptop',
  brand: 'Pilot',
  price_minor: 50000,
  currency: 'USD',
  specs: {},
  images: [],
  stock: 4,
  published: true,
};
const mouse = { ...laptop, id: 'pilot-mouse', type: 'accessory', name: 'Pilot mouse' };

let dom;
let root;
let fetchRequest;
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
  fetchRequest = jest.spyOn(globalThis, 'fetch').mockImplementation(async (path) => {
    if (path === '/api/v1/access/session') {
      return Response.json({ role: 'shopper', csrf_token: 'pilot-csrf-token' });
    }
    if (path === '/api/health') {
      return Response.json({ status: 'ok' });
    }
    if (path === '/api/v1/cart') {
      return Response.json({ lines: [] });
    }
    if (path === '/api/v1/home') {
      return Response.json({
        featured_products: [laptop], popular_brands: [], categories: [], offers: [],
      });
    }
    if (path === `/api/v1/products/${laptop.id}`) {
      return Response.json(laptop);
    }
    if (path.startsWith('/api/v1/products?')) {
      const { searchParams } = new URL(path, 'http://localhost');
      const product = searchParams.get('type') === 'accessory' ? mouse : laptop;
      return Response.json({ items: [product], total: 1, page: 1, page_size: 24, facets: {} });
    }
    throw new Error(`Unexpected request: ${path}`);
  });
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

async function open(path) {
  await act(async () => {
    root.render(
      <StrictMode>
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>
      </StrictMode>,
    );
  });
}

function expectNoWishlistRequests() {
  const wishlistCalls = fetchRequest.mock.calls.filter(([path]) => /^\/api\/v1\/wishlist\b/.test(path));
  expect(wishlistCalls).toEqual([]);
}

/** FEAT-007 TASK-003: The disabled route falls through to the shopper's not-found page. */
test('does not mount a wishlist page for a signed-in shopper', async () => {
  await open('/wishlist');

  expect(document.querySelector('main h1')?.textContent).toBe('This page is not available');
  expect(document.querySelector('nav[aria-label="Primary navigation"] a[href="/cart"]'))
    .not.toBeNull();
  expectNoWishlistRequests();
});

/** FEAT-007 TASK-003: The disabled feature contributes no storefront navigation or actions. */
test.each([
  ['/', laptop.name],
  ['/catalog', laptop.name],
  ['/accessories', mouse.name],
  [`/products/${laptop.id}`, laptop.name],
])('renders products on %s without wishlist links or save controls', async (path, productName) => {
  await open(path);

  const navigation = document.querySelector('nav[aria-label="Primary navigation"]');
  const main = document.querySelector('main');
  expect(navigation.querySelector('a[href="/cart"]')).not.toBeNull();
  expect(main.textContent).toContain(productName);

  const controls = document.querySelectorAll('a, button, [role="button"], [role="link"]');
  const wishlistControls = Array.from(controls).filter((control) => {
    const label = control.getAttribute('aria-label') ?? control.textContent.trim();
    return /^\/wishlist\b/.test(control.getAttribute('href') ?? '')
      || /wish\s*list|^save\b/i.test(label);
  });
  expect(wishlistControls).toEqual([]);
  expectNoWishlistRequests();
});
