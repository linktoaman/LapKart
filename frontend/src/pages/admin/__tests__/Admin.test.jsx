import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { JSDOM } from 'jsdom';
import { act, StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import App from '../../../App.jsx';

jest.mock('../../../components/catalog/catalog.css', () => ({}));
jest.mock('../../../styles/commerce.css', () => ({}));

const productId = 'sleeve';
const orderId = 'saved-order';
const adminProducts = '/api/v1/admin/products';
const adminProduct = `${adminProducts}/${productId}`;
const adminOrder = `/api/v1/admin/orders/${orderId}`;
const statusPath = `${adminOrder}/status`;
const orderPath = `/orders/${orderId}`;
const reason = 'Corrected a simulated scan';
const initialListing = {
  id: productId, name: 'Original Sleeve', type: 'accessory', published: true,
  currency: 'USD', price_minor: 2500, stock: 4, version: 1,
  specs: { max_screen_inches: 13 },
  images: [{ id: 'sleeve-image', alt: 'Sleeve photo' }],
};
const initialReceipt = {
  id: orderId, status: 'Placed', currency: 'USD', subtotal_minor: 5000,
  discount_minor: 0, final_total_minor: 5000, placed_at: '2026-01-01T00:00:00Z',
  lines: [{ product_id: productId, name: 'Original Sleeve', quantity: 2, unit_price_minor: 2500 }],
  fictional_details: {
    customer_name: 'Avery Example', street: '42 Imaginary Lane',
    city: 'Sample City', postal_code: '00000',
  },
};

let dom;
let root;
let restoreGlobals;
let listing;
let receipt;
let revision;
let role;
let writes;
let corrections;

function mockFetch(path, { method, body, headers }) {
  if (path === '/api/v1/access/session') {
    return Response.json({ role, csrf_token: `${role}-session` });
  }
  if (path === adminProducts && method === 'GET') return Response.json([listing]);
  if (path === '/api/v1/admin/product-spec-fields') {
    return Response.json({
      laptop: [], accessory: [{ name: 'max_screen_inches', kind: 'measurement', min: 0 }],
    });
  }
  if (path === adminOrder) {
    return Response.json({ ...receipt, status_version: revision, correction_history: corrections });
  }
  if (method === 'PATCH' && (path === adminProduct || path === statusPath)) {
    const values = JSON.parse(body);
    writes.push({ path, values, csrf: headers.get('X-CSRF-Token') });
    if (path === adminProduct) {
      const { expected_version: version, ...changes } = values;
      if (version !== listing.version) return Response.json({}, { status: 409 });
      listing = { ...listing, ...changes, version: version + 1 };
      return Response.json(listing);
    }
    if (values.expected_status !== receipt.status || values.expected_status_version !== revision) {
      return Response.json({ code: 'stale_order_status' }, { status: 409 });
    }
    if (values.mode === 'correction') {
      corrections = [...corrections, {
        id: 'fix', actor: 'fixture-staff', occurred_at: '2026-01-01T01:00:00Z',
        reason: values.reason, old_status: receipt.status, new_status: values.target_status,
      }];
    }
    receipt = { ...receipt, status: values.target_status };
    revision += 1;
    return Response.json({ ...receipt, status_version: revision, correction_history: corrections });
  }
  if (path === `/api/v1/products/${productId}`) return Response.json(listing);
  if (path === `/api/v1${orderPath}`) return Response.json(receipt);
  return Response.json({ code: 'not_found' }, { status: 404 });
}

beforeEach(async () => {
  dom = new JSDOM('<div id="root"></div>', { url: 'https://lapkart.test' });
  const browser = {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  Object.entries(browser).forEach(([name, value]) => {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  });
  restoreGlobals = () => Object.keys(browser).forEach((name) => {
    if (saved[name]) {
      Object.defineProperty(globalThis, name, saved[name]);
    } else {
      delete globalThis[name];
    }
  });
  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.getElementById('root'));
  listing = initialListing;
  receipt = initialReceipt;
  revision = 1;
  writes = [];
  corrections = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (...args) => mockFetch(...args));
});

afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  dom.window.close();
  restoreGlobals();
});

async function open(path, nextRole) {
  role = nextRole;
  await act(async () => {
    root.render(
      <StrictMode>
        <MemoryRouter key={`${role}:${path}`} initialEntries={[path]}>
          <App />
        </MemoryRouter>
      </StrictMode>,
    );
  });
}

function button(label) {
  return Array.from(document.querySelectorAll('main button'))
    .find((element) => element.textContent.trim() === label);
}

async function click(label) {
  const element = button(label);
  expect(element).toBeDefined();
  await act(async () => element.click());
}

function field(name) {
  return document.querySelector(`main [name="${name}"]`);
}

async function change(name, value) {
  const element = field(name);
  const { set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value');
  await act(async () => {
    set.call(element, value);
    const event = element.tagName === 'SELECT' ? 'change' : 'input';
    element.dispatchEvent(new dom.window.Event(event, { bubbles: true }));
  });
}

function purchase() {
  return ['Purchased items', 'Order summary'].map((label) => (
    document.querySelector(`main [aria-label="${label}"]`).textContent
  ));
}

/** FEAT-006/TASK-003/AC-003: staff edits reach the storefront, not the saved receipt. */
test('shows new spec, price and stock while keeping the shopper purchase total', async () => {
  await open(orderPath, 'shopper');
  const savedPurchase = purchase();
  expect(savedPurchase[0]).toContain('2 × $25.00');
  expect(savedPurchase[1]).toContain('Total$50.00');

  await open(`/admin/products/${productId}`, 'admin');
  await change('price_minor', '-1');
  await change('stock', '-2');
  await click('Save changes');
  expect(field('price_minor').getAttribute('aria-invalid')).toBe('true');
  expect(field('stock').getAttribute('aria-invalid')).toBe('true');
  expect(writes).toEqual([]);

  await change('name', 'Updated Sleeve');
  await change('price_minor', '4200');
  await change('stock', '7');
  await change('max_screen_inches', '15.6');
  await click('Save changes');
  expect(writes).toEqual([{
    path: adminProduct, csrf: 'admin-session', values: {
      expected_version: 1, name: 'Updated Sleeve', price_minor: 4200, stock: 7,
      specs: { max_screen_inches: 15.6 },
    },
  }]);

  await open(`/products/${productId}`, 'shopper');
  expect(document.querySelector('main h1').textContent).toBe('Updated Sleeve');
  const specifications = document.querySelector('[aria-labelledby="specifications-title"]');
  expect(specifications.textContent).toContain('$42.00');
  expect(specifications.textContent).toContain('7 available');
  expect(specifications.textContent).toContain('Maximum screen size15.6 in');
  await open(orderPath, 'shopper');
  expect(purchase()).toEqual(savedPurchase);
});

/** FEAT-006/TASK-003/AC-003: review stale status and reopen tracking with frozen totals. */
test('keeps a stale correction draft and shows the committed status to the shopper', async () => {
  await open(orderPath, 'shopper');
  const savedPurchase = purchase();
  expect(document.querySelector('[aria-current="step"] strong').textContent).toBe('Placed');

  await open(`/admin/orders/${orderId}`, 'admin');
  await click('Mark as Packed');
  expect(document.querySelector('#current-status-title').textContent)
    .toBe('Current status: Packed');
  await change('target', 'Delivered');
  await click('Record correction');
  expect(field('reason').getAttribute('aria-invalid')).toBe('true');
  expect(writes).toHaveLength(1);

  await change('reason', reason);
  receipt = { ...receipt, status: 'Shipped' };
  revision = 3;
  await click('Record correction');
  expect(button('Record correction').disabled).toBe(true);
  expect(field('target').value).toBe('Delivered');
  expect(field('reason').value).toBe(reason);
  await click('Refresh order');
  await click('I have reviewed the latest status');
  await click('Record correction');
  expect(writes).toEqual([
    { path: statusPath, csrf: 'admin-session', values: {
      expected_status: 'Placed', expected_status_version: 1,
      target_status: 'Packed', mode: 'advance',
    } },
    { path: statusPath, csrf: 'admin-session', values: {
      expected_status: 'Packed', expected_status_version: 2,
      target_status: 'Delivered', mode: 'correction', reason,
    } },
    { path: statusPath, csrf: 'admin-session', values: {
      expected_status: 'Shipped', expected_status_version: 3,
      target_status: 'Delivered', mode: 'correction', reason,
    } },
  ]);
  expect(button('Mark as Delivered')).toBeUndefined();
  expect(document.querySelector('main').textContent).toContain('No further forward steps');
  expect(document.querySelector('main').textContent).toContain(reason);

  await open(orderPath, 'shopper');
  expect(document.querySelector('[aria-current="step"] strong').textContent).toBe('Delivered');
  expect(document.querySelector('main').textContent).not.toContain(reason);
  expect(purchase()).toEqual(savedPurchase);
});
