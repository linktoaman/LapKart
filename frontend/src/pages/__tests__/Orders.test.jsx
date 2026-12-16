import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { JSDOM } from 'jsdom';
import { act, StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import App from '../../App.jsx';

jest.mock('../../components/catalog/catalog.css', () => ({}));
jest.mock('../../styles/commerce.css', () => ({}));

const orderId = 'saved-order';
const orderRoute = `/orders/${orderId}`;
const trackingPath = `/api/v1${orderRoute}/tracking`;
const credential = 's'.repeat(43);
const trackingLink = `${orderRoute}#credential=${credential}`;
const summary = {
  id: orderId, status: 'Placed', currency: 'USD',
  final_total_minor: 5000, placed_at: '2026-01-01T00:00:00Z',
};
const delivery = {
  customer_name: 'Avery Example', street: '123 Imaginary Lane',
  city: 'Sample City', postal_code: '00000',
};
const savedLine = {
  product_id: 'mouse', name: 'Original Mouse', quantity: 2, unit_price_minor: 2500,
};
const cart = {
  revision: 1, currency: 'USD', subtotal_minor: 5000, discount_minor: 0, total_minor: 5000,
  lines: [{ ...savedLine, available: true, line_total_minor: 5000 }],
};
const auditReason = 'Internal test correction reason';

let dom;
let root;
let restoreGlobals;
let placed;
let status;
let unavailable;

beforeEach(async () => {
  dom = new JSDOM('<div id="root"></div>', { url: 'https://lapkart.test' });
  const browser = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    crypto: webcrypto,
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
  placed = false;
  status = 'Placed';
  unavailable = false;

  jest.spyOn(globalThis, 'fetch').mockImplementation(async (path, { method, headers }) => {
    switch (`${method} ${path}`) {
      case 'GET /api/v1/cart': return Response.json(placed ? { lines: [] } : cart);
      case 'POST /api/v1/checkout/quote':
        return Response.json({ ...cart, quote_reference: 'reviewed-quote' });
      case 'POST /api/v1/checkout/orders':
        placed = true;
        return Response.json({
          status: 'Placed', order_id: orderId, receipt: cart, fictional_details: delivery,
          tracking_link: trackingLink,
        }, { status: 201 });
      case `GET ${trackingPath}`:
        if (unavailable) return Response.json({}, { status: 503 });
        if (headers.get('X-Tracking-Credential') === credential) {
          return Response.json({
            ...summary, status, subtotal_minor: 5000, discount_minor: 0,
            lines: [savedLine], fictional_details: delivery,
            audit: [{ reason: auditReason }],
          });
        }
        break;
      default:
        break;
    }
    return Response.json({ code: 'tracking_unavailable' }, { status: 404 });
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  jest.restoreAllMocks();
  dom.window.close();
  restoreGlobals();
});

async function open(path) {
  await act(async () => {
    root.render(
      <StrictMode>
        <MemoryRouter key={path} initialEntries={[path]}>
          <App />
        </MemoryRouter>
      </StrictMode>,
    );
  });
}

async function click(selector, label) {
  const targets = Array.from(document.querySelectorAll(selector));
  const target = targets.find((element) => (
    (element.getAttribute('aria-label') ?? element.textContent.trim()) === label
  ));
  expect(target).toBeDefined();
  await act(async () => target.click());
}

function receiptSections() {
  return ['Purchased items', 'Order summary', 'Fictional delivery address']
    .map((label) => document.querySelector(`[aria-label="${label}"]`).textContent);
}

function expectProgress(expectedStatus) {
  const progress = document.querySelector('[aria-labelledby="order-progress-title"]');
  expect(progress.querySelector('[role="status"]').textContent)
    .toBe(`Current status: ${expectedStatus}`);
  expect(progress.querySelector('[aria-current="step"] strong').textContent).toBe(expectedStatus);
}

/** FEAT-005/TASK-002/AC-002: confirmation offers a private link that works without checkout state. */
test('opens the confirmation link in a fresh app without account state', async () => {
  await open('/checkout');
  await click('main button', 'Fill with fictional sample details');
  await click('main button', 'Review order');
  await click('main button', 'Place simulated order');
  expect(document.querySelector('main h1').textContent).toBe('Simulated order placed');
  expect(document.querySelector('main').textContent).toContain('Current status: Placed');
  expect(document.querySelector('main').textContent).toContain('keep it private');
  expect(fetch).not.toHaveBeenCalledWith(trackingPath, expect.anything());
  const purchase = receiptSections();
  expect(purchase[0]).toContain('Original Mouse');
  expect(purchase[0]).toContain('2 × $25.00');
  expect(purchase[1]).toContain('Total$50.00');
  expect(purchase[2]).toContain(delivery.street);
  const link = document.querySelector('main #private-link-title').parentElement.querySelector('a');
  const savedLink = link.getAttribute('href');
  expect(savedLink).toBe(trackingLink);

  await open(`${orderRoute}/confirmation`);
  expect(document.querySelector('main').textContent).toContain('Confirmation is only available');
  expect(document.querySelector('main [aria-label="Purchased items"]')).toBeNull();

  status = 'Packed';
  await open(savedLink);
  expectProgress('Packed');
  expect(receiptSections()).toEqual(purchase);
  expect(fetch).toHaveBeenCalledWith(trackingPath, expect.objectContaining({
    method: 'GET', mode: 'same-origin', cache: 'no-store', redirect: 'error',
  }));
  const credentialRequests = fetch.mock.calls.filter(([, options]) => (
    options.headers.get('X-Tracking-Credential') !== null
  ));
  expect(credentialRequests.length).toBeGreaterThan(0);
  expect(credentialRequests.every(([path, options]) => (
    path === trackingPath && options.headers.get('X-Tracking-Credential') === credential
  ))).toBe(true);
  expect(window.localStorage.length).toBe(0);
  expect(window.sessionStorage.length).toBe(0);
  expect(document.querySelector('main').textContent).not.toContain(auditReason);
});

/** FEAT-005/TASK-002/AC-002: unusable links reveal no receipt or status. */
test.each([
  ['/orders', false],
  [orderRoute, false],
  [`${orderRoute}?credential=${credential}`, false],
  [`${orderRoute}#credential=short`, false],
  [`${trackingLink}&credential=${credential}`, false],
  [`${orderRoute}#credential=${'x'.repeat(43)}`, true],
  [`/orders/unknown-order#credential=${credential}`, true],
])('shows the valid-link requirement for an unusable URL (%#)', async (path, contactsApi) => {
  await open(path);
  expect(document.querySelector('main [role="status"]').textContent)
    .toBe('A valid tracking link is required.');
  expect(document.querySelector('main [aria-label="Purchased items"]')).toBeNull();
  expect(document.querySelector('[aria-current="step"]')).toBeNull();
  expect(fetch.mock.calls.some(([url]) => url.startsWith('/api/v1/orders/'))).toBe(contactsApi);
});

/** FEAT-005/TASK-002/AC-002: the private link can retry after a temporary outage. */
test('retries a temporary tracking failure without changing the link', async () => {
  unavailable = true;
  await open(trackingLink);
  expect(document.querySelector('main [role="status"]').textContent).toContain('could not load');
  unavailable = false;
  await click('main button', 'Retry');
  expectProgress('Placed');
});
