import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { JSDOM } from 'jsdom';
import { act, StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import App from '../../App.jsx';

jest.mock('../../components/catalog/catalog.css', () => ({}));
jest.mock('../../styles/commerce.css', () => ({}));

const orderId = 'saved-order';
const ordersPath = '/api/v1/orders';
const detailPath = `${ordersPath}/${orderId}`;
const summary = {
  id: orderId, status: 'Placed', currency: 'USD',
  final_total_minor: 5000, placed_at: '2026-01-01T00:00:00Z',
};
const newerOrder = {
  ...summary, id: 'newer-order', final_total_minor: 7100, placed_at: '2026-01-02T00:00:00Z',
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
let session;
let placed;
let status;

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
  session = { role: 'shopper', csrf_token: 'original-session' };
  placed = false;
  status = 'Placed';

  jest.spyOn(globalThis, 'fetch').mockImplementation(async (path, { method }) => {
    switch (`${method} ${path}`) {
      case 'GET /api/v1/access/session': return Response.json(session);
      case 'POST /api/v1/access/sign-out':
        session = { role: null };
        return new Response(null, { status: 204 });
      case 'GET /api/v1/cart': return Response.json(placed ? { lines: [] } : cart);
      case 'POST /api/v1/checkout/quote':
        return Response.json({ ...cart, quote_reference: 'reviewed-quote' });
      case 'POST /api/v1/checkout/orders':
        placed = true;
        return Response.json({ status: 'Placed', order_id: orderId }, { status: 201 });
      case `GET ${ordersPath}`: return Response.json([newerOrder, { ...summary, status }]);
      case `GET ${detailPath}`:
        if (placed) {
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
    return Response.json({ code: 'not_found' }, { status: 404 });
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

/** FEAT-005/TASK-003/AC-003: confirm the receipt and reopen it with fresh status. */
test('keeps purchase details while tracking advances and is corrected', async () => {
  await open('/checkout');
  await click('main button', 'Fill with fictional sample details');
  await click('main button', 'Review order');
  await click('main button', 'Place simulated order');
  expect(document.querySelector('main h1').textContent).toBe('Simulated order placed');
  expect(document.querySelector('main').textContent).toContain('Current status: Placed');
  expect(document.querySelector('main a[href="/orders/saved-order"]')).not.toBeNull();
  const purchase = receiptSections();
  expect(purchase[0]).toContain('Original Mouse');
  expect(purchase[0]).toContain('2 × $25.00');
  expect(purchase[1]).toContain('Total$50.00');
  expect(purchase[2]).toContain(delivery.street);

  await click('nav button', 'Sign out');
  expect(document.querySelector('nav a[href="/orders"]')).toBeNull();
  session = { role: 'shopper', csrf_token: 'returning-session' };
  status = 'Packed';
  await open('/orders');
  expect(Array.from(document.querySelectorAll('main li a'), (link) => link.getAttribute('href')))
    .toEqual(['/orders/newer-order', `/orders/${orderId}`]);
  expect(document.querySelector('main li:last-child').textContent).toContain('Packed');
  await click('main a', `Track order ${orderId}`);
  expectProgress('Packed');
  expect(receiptSections()).toEqual(purchase);

  status = 'Placed';
  await click('main a', 'Back to my orders');
  expect(document.querySelector('main li:last-child').textContent).toContain('Placed');
  await click('main a', `Track order ${orderId}`);
  expectProgress('Placed');
  expect(receiptSections()).toEqual(purchase);
  expect(document.querySelector('main').textContent).not.toContain(auditReason);
});

/** FEAT-005/TASK-003/AC-003: denied receipts expose neither snapshots nor status. */
test.each(['', '/confirmation'])(
  'shows the same unavailable order state on /orders/:id%s',
  async (suffix) => {
    await open(`/orders/${orderId}${suffix}`);
    const unavailable = document.querySelector('main section').textContent;
    expect(unavailable).toContain('Order not found.');
    expect(document.querySelector('main a[href="/orders"]').textContent).toBe('Back to my orders');
    expect(document.querySelector('main [aria-label="Purchased items"]')).toBeNull();
    expect(unavailable).not.toContain('Current status:');

    await open(`/orders/unknown-order${suffix}`);
    expect(document.querySelector('main section').textContent).toBe(unavailable);
  },
);
