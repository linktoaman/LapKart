import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { JSDOM } from 'jsdom';
import { act, StrictMode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import request from '../../api/client.js';
import AppShell from '../../components/AppShell.jsx';
import Cart from '../Cart.jsx';
import Checkout from '../Checkout.jsx';
import CheckoutReview from '../CheckoutReview.jsx';
import Confirmation from '../Confirmation.jsx';

jest.mock('../../api/client.js', () => ({
  ...jest.requireActual('../../api/client.js'), __esModule: true, default: jest.fn(),
}));

const cartPath = '/api/v1/cart';
const quotePath = '/api/v1/checkout/quote';
const orderPath = '/api/v1/checkout/orders';
const orderId = 'placed-test-order';
const fictionalDetails = {
  customer_name: 'Avery Example',
  street: '123 Imaginary Lane',
  city: 'Sample City',
  postal_code: '00000',
};
const cart = {
  revision: 1,
  currency: 'USD',
  subtotal_minor: 5000,
  discount_minor: 0,
  total_minor: 5000,
  lines: [{
    product_id: 'mouse', name: 'Mouse', quantity: 2, unit_price_minor: 2500,
    line_total_minor: 5000, available: true,
  }],
};
const emptyCart = {
  ...cart, lines: [], currency: null, subtotal_minor: 0, total_minor: 0, revision: 2,
};
const confirmation = {
  status: 'Placed', order_id: orderId, receipt: cart, fictional_details: fictionalDetails,
  tracking_link: `/orders/${orderId}#credential=${'s'.repeat(43)}`,
};

let dom;
let root;
let restoreGlobals;
let readCart;
let issueQuote;
let placeOrder;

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
  readCart = jest.fn().mockResolvedValue(cart);
  issueQuote = jest.fn().mockResolvedValue({ ...cart, quote_reference: 'quote-1' });
  placeOrder = jest.fn().mockResolvedValue(confirmation);
  request.mockImplementation(async (path, options) => {
    switch (path) {
      case cartPath: return readCart(options);
      case quotePath: return issueQuote(options);
      case orderPath: return placeOrder(options);
      case '/api/v1/products/mouse': return { name: 'Mouse', images: [] };
      default: throw new Error(`Unexpected API request: ${path}`);
    }
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  request.mockReset();
  dom.window.close();
  restoreGlobals();
});

async function render(path = '/checkout') {
  await act(async () => {
    root.render(
      <StrictMode>
        <MemoryRouter initialEntries={[path]}>
          <AppShell>
            <Routes>
              <Route path="/cart" element={<Cart />} />
              <Route path="/checkout" element={<Checkout />} />
              <Route path="/checkout/review" element={<CheckoutReview />} />
              <Route path="/orders/:id/confirmation" element={<Confirmation />} />
            </Routes>
          </AppShell>
        </MemoryRouter>
      </StrictMode>,
    );
  });
}

function button(label) {
  const found = Array.from(document.querySelectorAll('button'))
    .find((element) => element.textContent.trim() === label);
  expect(found).toBeDefined();
  return found;
}

async function click(element) {
  await act(async () => element.click());
}

async function reviewSample() {
  await click(button('Fill with fictional sample details'));
  await click(button('Review order'));
}

function conflict(code) {
  return Object.assign(new Error(code), { status: 409, code });
}

/** FEAT-004 TASK-004: verify fictional-only validation and server review. */
test('requires fictional details and reviews only server totals', async () => {
  issueQuote.mockResolvedValueOnce({
    ...cart,
    quote_reference: 'quote-1',
    subtotal_minor: 5600,
    total_minor: 5600,
    lines: [{ ...cart.lines[0], unit_price_minor: 2800, line_total_minor: 5600 }],
  });
  await render();
  expect(document.querySelector('main').textContent).toMatch(/use invented details only/i);
  expect(Array.from(document.querySelectorAll('form input'), ({ name }) => name))
    .toEqual(Object.keys(fictionalDetails));
  await click(button('Review order'));
  expect(document.querySelectorAll('input[aria-invalid="true"]')).toHaveLength(4);
  expect(document.activeElement.name).toBe('customer_name');
  expect(issueQuote).not.toHaveBeenCalled();

  await reviewSample();
  expect(issueQuote).toHaveBeenCalledWith(expect.objectContaining({
    method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' },
  }));
  expect(document.activeElement).toBe(document.querySelector('h1'));
  expect(document.querySelector('h1').textContent).toBe('Review and payment');
  const reviewedItems = document.querySelector('[aria-label="Reviewed items"]');
  expect(reviewedItems.textContent).toMatch(/Mouse.*2 × \$28\.00.*\$56\.00/);
  expect(reviewedItems.textContent).not.toMatch(/\$(25|50)\.00/);
  const summary = document.querySelector('[aria-label="Order summary"]');
  expect(summary.textContent).toMatch(/DiscountsNone.*Total\$56\.00/);
  expect(summary.textContent).not.toContain('$50.00');
  expect(summary.textContent).toMatch(/No tax or delivery charges/);
  expect(document.querySelector('main').textContent)
    .toMatch(/no payment information is collected/i);
  expect(Array.from(summary.querySelectorAll('input'), ({ type }) => type))
    .toEqual(['radio', 'radio']);
  expect(placeOrder).not.toHaveBeenCalled();
});

/** FEAT-004 TASK-003 AC-003: Preserve the review and use a fresh key after a decline. */
test('retries a simulated decline without rebuilding the cart', async () => {
  placeOrder.mockRejectedValueOnce(conflict('simulated_decline'));
  await render();
  await reviewSample();
  await click(document.querySelector('input[value="decline"]'));
  await click(button('Place simulated order'));
  expect(document.activeElement.textContent).toMatch(/cart and fictional details were kept/i);
  expect(document.querySelector('[aria-label="Fictional details"]').textContent)
    .toContain(fictionalDetails.customer_name);
  expect(document.querySelector('nav a[href="/cart"]').textContent).toBe('Cart (2)');

  await click(document.querySelector('input[value="success"]'));
  readCart.mockResolvedValue(emptyCart);
  await click(button('Place simulated order'));
  const [declined, accepted] = placeOrder.mock.calls.map(([options]) => options);
  expect(JSON.parse(declined.body)).toEqual({
    quote_reference: 'quote-1', fictional_details: fictionalDetails, simulated_outcome: 'decline',
  });
  expect(JSON.parse(accepted.body)).toEqual({
    quote_reference: 'quote-1', fictional_details: fictionalDetails, simulated_outcome: 'success',
  });
  expect(declined.headers['Idempotency-Key']).not.toBe(accepted.headers['Idempotency-Key']);
  expect(issueQuote).toHaveBeenCalledTimes(1);
  expect(document.querySelector('h1').textContent).toBe('Simulated order placed');
  expect(document.querySelector('main').textContent).toContain(`Order ID: ${orderId}`);
  expect(document.querySelector('nav a[href="/cart"]').textContent).toBe('Cart (0)');
});

/** FEAT-004 TASK-003 AC-003: Replay the immutable submission after uncertainty. */
test('resends the exact order and key after an unconfirmed response', async () => {
  placeOrder.mockRejectedValueOnce(new Error('Response lost'))
    .mockRejectedValueOnce(conflict('cart_bootstrap_required'));
  await render();
  await reviewSample();
  const submit = button('Place simulated order');
  await act(async () => {
    submit.click();
    submit.click();
  });
  expect(placeOrder).toHaveBeenCalledTimes(1);
  expect(document.activeElement.textContent).toMatch(/could not confirm/i);
  expect(document.querySelector('fieldset').disabled).toBe(true);
  expect(document.querySelector('a[href="/checkout"]')).toBeNull();

  readCart.mockResolvedValue(emptyCart);
  const readsBeforeRetry = readCart.mock.calls.length;
  await click(button('Check order status'));
  expect(placeOrder).toHaveBeenCalledTimes(2);
  expect(readCart).toHaveBeenCalledTimes(readsBeforeRetry);
  expect(document.querySelector('[aria-label="Fictional details"]').textContent)
    .toContain(fictionalDetails.customer_name);
  await click(button('Check order status'));
  expect(placeOrder).toHaveBeenCalledTimes(3);
  const [initial, rejected, replay] = placeOrder.mock.calls.map(([options]) => options);
  expect(initial.headers['Idempotency-Key']).toEqual(expect.any(String));
  [rejected, replay].forEach((retry) => {
    expect(retry.headers).toEqual(initial.headers);
    expect(retry.body).toBe(initial.body);
  });
  expect(document.querySelector('h1').textContent).toBe('Simulated order placed');
  expect(document.querySelector('[aria-label="Purchased items"]').textContent).toContain('Mouse');
  expect(request.mock.calls.map(([path]) => path)).not.toContain(`/api/v1/orders/${orderId}`);
});

/** FEAT-004 TASK-003 AC-003: A standalone confirmation URL cannot recover the private receipt. */
test('does not look up or show a private receipt in a fresh confirmation view', async () => {
  await render(`/orders/${orderId}/confirmation`);
  expect(document.querySelector('[aria-label="Purchased items"]')).toBeNull();
  expect(request.mock.calls.every(([path]) => path === cartPath)).toBe(true);
});

/** FEAT-004 TASK-004: verify stale quotes and stock rejection require review. */
test.each(['stale_quote', 'stock_conflict'])('blocks placement again after %s', async (code) => {
  placeOrder.mockRejectedValueOnce(conflict(code));
  await render();
  await reviewSample();
  const readsBefore = readCart.mock.calls.length;
  await click(button('Place simulated order'));
  expect(readCart).toHaveBeenCalledTimes(readsBefore + 1);
  expect(document.activeElement.textContent).toMatch(/cart changed since it was reviewed/i);
  expect(document.querySelector('main a[href="/cart"]').textContent).toBe('Back to cart');
  expect(document.querySelector('[aria-label="Order summary"]')).toBeNull();
  expect(document.querySelector('main form')).toBeNull();
  expect(placeOrder).toHaveBeenCalledTimes(1);
});

/** FEAT-004 TASK-004: verify empty and unavailable carts cannot enter review. */
test.each([
  { label: 'empty', unavailableCart: emptyCart },
  {
    label: 'unavailable',
    unavailableCart: { ...cart, lines: [{ ...cart.lines[0], available: false }] },
  },
])('blocks the details step with an $label cart', async ({ unavailableCart }) => {
  readCart.mockResolvedValue(unavailableCart);
  await render();
  await click(button('Fill with fictional sample details'));
  const review = button('Review order');
  expect(review.getAttribute('aria-disabled')).toBe('true');
  await click(review);
  expect(issueQuote).not.toHaveBeenCalled();
  expect(document.querySelector('main').textContent).toContain('Return to your cart');
});
