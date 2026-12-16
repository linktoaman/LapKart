import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { JSDOM } from 'jsdom';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import App from './App.jsx';

jest.mock('./components/catalog/catalog.css', () => ({}));
jest.mock('./styles/commerce.css', () => ({}));

const sessionPath = '/api/v1/access/session';
const emptyHome = { featured_products: [], popular_brands: [], categories: [], offers: [] };

let dom;
let root;
let fetchHealth;
let fetchAccess;
let fetchCatalog;
let fetchCommerce;
let fetchAdmin;
let session;
let originalNavigator;
const originalFormData = globalThis.FormData;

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
  globalThis.FormData = dom.window.FormData;
  session = { role: 'shopper', csrf_token: 'shopper-forgery-token' };
  fetchHealth = jest.fn(async () => Response.json({ status: 'ok' }));
  fetchCatalog = jest.fn(async () => Response.json(emptyHome));
  fetchCommerce = jest.fn(async () => Response.json({ lines: [] }));
  fetchAdmin = jest.fn(async () => Response.json([]));
  fetchAccess = jest.fn(async (path) => {
    if (path === sessionPath) {
      return Response.json(session);
    }
    throw new Error(`Unexpected access request: ${path}`);
  });
  jest.spyOn(globalThis, 'fetch').mockImplementation((path, options) => {
    if (path === '/api/health') {
      return fetchHealth(path, options);
    }
    if (path === '/api/v1/home' || path.startsWith('/api/v1/products')
      || path.startsWith('/api/v1/compare?')) {
      return fetchCatalog(path, options);
    }
    if (path.startsWith('/api/v1/cart') || path.startsWith('/api/v1/checkout/')
      || path === '/api/v1/orders' || path.startsWith('/api/v1/orders/')) {
      return fetchCommerce(path, options);
    }
    if (path.startsWith('/api/v1/admin/')) {
      return fetchAdmin(path, options);
    }
    return fetchAccess(path, options);
  });
  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.getElementById('root'));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  jest.restoreAllMocks();
  dom.window.close();
  globalThis.FormData = originalFormData;
  if (originalNavigator) {
    Object.defineProperty(globalThis, 'navigator', originalNavigator);
  } else {
    delete globalThis.navigator;
  }
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  delete globalThis.document;
  delete globalThis.window;
});

async function openPreview(path = '/', key = path) {
  await act(async () => {
    root.render(
      <MemoryRouter key={key} initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    );
  });
}

function status() {
  return document.querySelector('[aria-labelledby="service-status-title"] [role="status"]')
    ?? document.querySelector('[role="status"]');
}

test('announces loading, offers a focus-safe retry, and recovers when health returns ok', async () => {
  let rejectHealth;
  const pendingHealth = new Promise((resolve, reject) => {
    rejectHealth = reject;
  });
  fetchHealth.mockReturnValueOnce(pendingHealth)
    .mockResolvedValueOnce(Response.json({ status: 'ok' }));

  await openPreview();
  expect(status().textContent).toBe('Checking the connection to LapKart…');

  await act(async () => rejectHealth(new Error('Service unreachable')));
  expect(status().textContent).toBe('Could not reach the LapKart service.');

  const retry = document.querySelector('main button');
  expect(retry.textContent).toBe('Retry');
  retry.focus();
  await act(async () => retry.click());

  expect(document.activeElement).toBe(status());
  expect(status().textContent).toBe('LapKart service is online');
  expect(document.querySelector('main button')).toBeNull();
  expect(fetchHealth).toHaveBeenCalledTimes(2);
  expect(fetchHealth).toHaveBeenLastCalledWith('/api/health', expect.objectContaining({
    method: 'GET',
  }));
});

test('checks health only after navigating to the preview and rejects a non-ok payload', async () => {
  fetchHealth.mockResolvedValueOnce(Response.json({ status: 'unknown' }));
  await openPreview('/unavailable');
  expect(fetchHealth).not.toHaveBeenCalled();

  await act(async () => document.querySelector('main a').click());

  expect(document.activeElement.textContent).toBe('Welcome to LapKart');
  expect(status().textContent).toBe('Could not reach the LapKart service.');
});

test('aborts the health request when the preview unmounts', async () => {
  let completeHealth;
  fetchHealth.mockReturnValueOnce(new Promise((resolve) => {
    completeHealth = resolve;
  }));
  await openPreview();
  const { signal } = fetchHealth.mock.calls[0][1];
  expect(signal.aborted).toBe(false);

  await act(async () => root.unmount());
  root = null;
  expect(signal.aborted).toBe(true);
  await act(async () => completeHealth(Response.json({ status: 'ok' })));
  expect(status()).toBeNull();
});

const laptop = {
  id: 'field-note', name: 'Field Note', type: 'laptop', brand: 'North & Co',
  category: 'Work', model: 'Field Note', price_minor: 89900, currency: 'USD', stock: 2,
  specs: { ram_gb: 16 }, images: [], published: true,
};
const accessory = {
  id: 'pocket-hub', name: 'Pocket Hub', type: 'accessory', brand: 'Desk & Co',
  category: 'USB hubs', price_minor: 4200, currency: 'USD', stock: 0,
  specs: {}, images: [], published: true,
};
const unlisted = { ...laptop, id: 'retired-model', name: 'Retired model', published: false };

/** FEAT-003 TASK-002 AC-002: Refusing a fourth laptop retains selection and focus. */
test('keeps the first three laptop toggles and focus on the refused fourth', async () => {
  const models = [laptop, ...['Studio', 'Road', 'Flex'].map((name) => ({
    ...laptop, id: name.toLowerCase(), name,
  }))];
  fetchCatalog.mockImplementation(async (path) => {
    const { pathname, searchParams } = new URL(path, 'http://localhost');
    if (pathname === '/api/v1/compare') {
      expect(searchParams.getAll('ids')).toEqual(models.slice(0, 3).map(({ id }) => id));
      return Response.json({
        products: models.slice(0, 3),
        rows: [{ key: 'ram_gb', label: 'RAM', unit: 'GB', values: [16, 32, null] }],
      });
    }
    const items = searchParams.has('page_size') ? models.slice(0, 1) : models;
    return Response.json({ items, total: models.length, facets: {}, page: 1, page_size: 24 });
  });
  await openPreview('/catalog');

  const toggles = Array.from(document.querySelectorAll('.product-card button[aria-pressed]'));
  expect(toggles).toHaveLength(4);
  await act(async () => toggles.slice(0, 3).forEach((toggle) => toggle.click()));
  const refused = toggles[3];
  refused.focus();
  await act(async () => refused.click());

  expect(document.activeElement).toBe(refused);
  expect(toggles.map((toggle) => toggle.getAttribute('aria-pressed')))
    .toEqual(['true', 'true', 'true', 'false']);
  const notice = document.querySelector('.compare-notice[role="status"]');
  const firstAnnouncement = notice.firstElementChild;
  expect(notice.textContent).toContain('up to three laptops');

  await act(async () => refused.click());
  expect(document.activeElement).toBe(refused);
  expect(document.querySelector('.compare-notice[role="status"]')).toBe(notice);
  expect(notice.firstElementChild).not.toBe(firstAnnouncement);
  expect(notice.textContent).toBe(firstAnnouncement.textContent);
  const compareLink = document.querySelector('nav a[href="/compare"]');
  expect(compareLink.textContent).toBe('Compare (3)');

  await act(async () => compareLink.click());
  const region = document.querySelector('[aria-label="Laptop comparison table"]');
  expect(region.tabIndex).toBe(0);
  expect(Array.from(region.querySelectorAll('tbody th, tbody td'), (cell) => cell.textContent))
    .toEqual(['RAM', '16 GB', '32 GB', 'Unavailable']);
});

/** FEAT-003 TASK-002 AC-003: Only a server-verified pair displays a match reason. */
test('shows verified accessory reasons, preserves laptop context, and handles an unverified pair', async () => {
  const other = { ...laptop, id: 'other-laptop', name: 'Other laptop' };
  const reason = 'Uses a supported USB connection.';
  let loadFails = true;
  let pendingVerification;
  fetchCatalog.mockImplementation(async (path) => {
    const { pathname } = new URL(path, 'http://localhost');
    if (pathname === `/api/v1/products/${laptop.id}/compatible-accessories`) {
      if (pendingVerification) {
        return pendingVerification;
      }
      return loadFails ? new Response(null, { status: 503 })
        : Response.json([{ id: accessory.id, reason, rule_version: 'pilot-1' }]);
    }
    if (pathname === `/api/v1/products/${other.id}/compatible-accessories`) {
      return Response.json([]);
    }
    if (pathname === '/api/v1/products') {
      return Response.json({ items: [laptop, other], total: 2, page: 1, page_size: 24 });
    }
    return Response.json(pathname.endsWith(`/${accessory.id}`) ? accessory : laptop);
  });
  await openPreview(`/products/${laptop.id}`);
  expect(document.querySelector('main').textContent).toContain('could not load compatible accessories');
  expect(document.querySelector('main').textContent).not.toContain('no verified recommendations');
  const retry = Array.from(document.querySelectorAll('main button'))
    .find((button) => button.textContent === 'Retry');
  loadFails = false;
  await act(async () => retry.click());
  const card = document.querySelector('.recommendation-item article');
  expect(card.textContent).toContain(reason);
  expect(card.textContent).toContain('Out of stock');

  await clickMainLink(`View details for ${accessory.name}`);
  expect(document.querySelector('main').textContent).toContain(`Back to ${laptop.name}`);
  const picker = document.querySelector('main select');
  expect(picker.value).toBe(laptop.id);
  expect(document.querySelector('main').textContent).toContain(`Verified match: ${reason}`);

  await act(async () => {
    picker.value = other.id;
    picker.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  expect(document.querySelector('main').textContent).toContain('Compatibility is not verified');
  expect(document.querySelector('main').textContent).not.toContain(reason);

  await act(async () => {
    picker.value = laptop.id;
    picker.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  expect(document.querySelector('main').textContent).toContain(`Verified match: ${reason}`);

  picker.focus();
  await act(async () => {
    picker.value = '';
    picker.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  let finishVerification;
  pendingVerification = new Promise((resolve) => { finishVerification = resolve; });
  await act(async () => {
    picker.value = laptop.id;
    picker.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  expect(document.activeElement).toBe(picker);
  expect(document.querySelector('main').textContent).toContain('Checking this laptop and accessory');
  expect(document.querySelector('main').textContent).not.toContain(reason);

  await act(async () => finishVerification(Response.json([])));
  expect(document.querySelector('main').textContent).toContain('Compatibility is not verified');
  expect(document.querySelector('main').textContent).not.toContain(reason);
});

function mockStorefront({ removedId } = {}) {
  const products = [laptop, accessory];
  fetchCatalog.mockImplementation(async (path) => {
    const { pathname, searchParams } = new URL(path, 'http://localhost');
    if (pathname === '/api/v1/home') {
      return Response.json({
        featured_products: [laptop, unlisted],
        popular_brands: [{ name: laptop.brand, url: '/catalog?brand=North+%26+Co&q=stale' }],
        categories: [
          { name: laptop.category, url: '/catalog?category=Work' },
          { name: accessory.category, url: '/accessories?category=USB+hubs' },
        ],
        offers: [
          { id: 'desk', title: 'Desk essentials', products: [accessory, unlisted], details: null },
          { id: 'old', title: 'Retired offer', products: [unlisted], details: null },
        ],
      });
    }
    if (pathname === '/api/v1/products') {
      const query = searchParams.get('q')?.toLowerCase();
      const items = products.filter((product) => (
        product.type === searchParams.get('type')
        && (!query || `${product.name} ${product.brand}`.toLowerCase().includes(query))
        && ['brand', 'category'].every((key) => (
          !searchParams.has(key) || product[key] === searchParams.get(key)
        ))
      ));
      return Response.json({ items, total: items.length, facets: {}, page: 1, page_size: 24 });
    }
    const item = products.find(({ id }) => pathname === `/api/v1/products/${id}`);
    return item && item.id !== removedId
      ? Response.json(item) : new Response(null, { status: 404 });
  });
}

async function clickMainLink(label) {
  const link = Array.from(document.querySelectorAll('main a')).find((node) => (
    (node.getAttribute('aria-label') ?? node.textContent.trim()) === label
  ));
  expect(link).toBeDefined();
  await act(async () => link.click());
}

/** 69e3309f9046496ba23ce33f84535b99 TASK-002 AC-002: Curated links select published listings. */
test('follows featured, brand, promotion, and category links to the intended selections', async () => {
  mockStorefront();
  await openPreview('/catalog?q=stale');
  await clickMainLink('Home');
  expect(document.querySelector('main').textContent).not.toMatch(/Retired model|Retired offer/);

  await clickMainLink(laptop.brand);
  expect(document.querySelector('h1').textContent).toBe('Laptops');
  expect(document.querySelector('main input[type="search"]').value).toBe('');
  expect(document.querySelector('[aria-label="Active criteria"]').textContent).toContain(laptop.brand);
  expect(document.querySelector('.product-card h3').textContent).toBe(laptop.name);

  await clickMainLink('Home');
  await clickMainLink(laptop.category);
  expect(document.querySelector('h1').textContent).toBe('Laptops');
  expect(document.querySelector('[aria-label="Active criteria"]').textContent).toContain('Category: Work');

  await clickMainLink('Home');
  await clickMainLink(accessory.category);
  expect(document.querySelector('h1').textContent).toBe('Accessories');
  expect(document.querySelector('main select').value).toBe(accessory.category);
  expect(document.querySelector('.catalog-results [role="status"]').textContent).toBe('1 accessory');

  await clickMainLink('Home');
  await clickMainLink(accessory.name);
  expect(document.querySelector('h1').textContent).toBe(accessory.name);
  expect(document.querySelector('main button').disabled).toBe(true);

  await clickMainLink('Back to home');
  await clickMainLink(`View details for ${laptop.name}`);
  expect(document.querySelector('h1').textContent).toBe(laptop.name);
});

/** 69e3309f9046496ba23ce33f84535b99 TASK-002 AC-003: Clear all recovers an empty catalog. */
test('clears a no-match search and reloads the unfiltered catalog in place', async () => {
  mockStorefront();
  await openPreview('/catalog?q=not-found');
  expect(document.querySelector('.catalog-empty h3').textContent).toBe('No matching products');
  expect(document.querySelector('.catalog-results [role="status"]').textContent).toBe('0 laptops');
  const clear = Array.from(document.querySelectorAll('main button')).find((button) => (
    button.textContent === 'Clear all'
  ));
  await act(async () => clear.click());
  expect(document.querySelector('main input[type="search"]').value).toBe('');
  expect(document.querySelector('[aria-label="Active criteria"]')).toBeNull();
  expect(document.querySelector('.product-card h3').textContent).toBe(laptop.name);
});

/** 69e3309f9046496ba23ce33f84535b99 TASK-002 AC-003: Removed detail returns to the saved search. */
test('recovers from a removed listing while preserving the originating catalog criteria', async () => {
  mockStorefront({ removedId: laptop.id });
  await openPreview('/catalog?q=Field+Note&brand=North+%26+Co');
  await clickMainLink(`View details for ${laptop.name}`);
  expect(document.querySelector('h1').textContent).toBe('Product unavailable');
  expect(document.querySelector('main a').getAttribute('href'))
    .toBe('/catalog?q=Field+Note&brand=North+%26+Co');

  await clickMainLink('Back to laptops');
  expect(document.querySelector('main input[type="search"]').value).toBe('Field Note');
  expect(document.querySelector('[aria-label="Active criteria"]').textContent).toContain(laptop.brand);
});

/** fde170a01c1c40b1b40bfb368adfda85 TASK-002 AC-003: Continue opens shopper Home. */
test('scrubs the link fragment and redeems only when the shopper selects Continue', async () => {
  session = { role: null, csrf_token: null };
  const credential = 'a'.repeat(43);
  const landing = `/sign-in/link#${credential}`;
  const redeemPath = '/api/v1/access/shopper/redeem';
  window.history.replaceState(null, '', landing);
  fetchAccess.mockImplementation(async (path) => {
    if (path === redeemPath) {
      session = { role: 'shopper', csrf_token: 'shopper-forgery-token' };
      return { type: 'opaqueredirect' };
    }
    return Response.json(session);
  });

  await openPreview(landing);
  expect(window.location.hash).toBe('');
  expect(fetchAccess).toHaveBeenCalledTimes(1);
  const continueButton = document.querySelector('main button');
  expect(continueButton.textContent).toBe('Continue');
  await act(async () => continueButton.click());

  expect(fetchAccess).toHaveBeenCalledWith(redeemPath, expect.objectContaining({
    method: 'POST',
    redirect: 'manual',
    credentials: 'same-origin',
    body: new URLSearchParams({ credential }),
  }));
  expect(document.querySelector('h1').textContent).toBe('Welcome to LapKart');
  expect(Array.from(document.querySelectorAll('nav a'), (link) => link.textContent))
    .toEqual(['Home', 'Compare (0)', 'Cart (0)', 'My orders']);
  expect(document.querySelector('nav button').textContent).toBe('Sign out');
});

/** fde170a01c1c40b1b40bfb368adfda85 TASK-002 AC-003: An already-used link returns to the request form. */
test('offers a fresh link after a consumed link, even with an existing shopper session', async () => {
  fetchAccess.mockResolvedValueOnce(Response.json(session))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  await openPreview(`/sign-in/link#${'a'.repeat(43)}`);
  await act(async () => document.querySelector('main button').click());

  expect(status().textContent).toMatch(/expired, or already used/);
  expect(document.querySelector('main button')).toBeNull();
  expect(document.querySelector('nav button').textContent).toBe('Sign out');
  await act(async () => document.querySelector('main a').click());

  expect(document.querySelector('h1').textContent).toBe('Find the right fit');
  const email = document.querySelector('main input[type="email"]');
  expect(email.labels[0].textContent).toBe('Email address');
  expect(document.querySelector('main button').textContent).toBe('Request sign-in link');
});

/** fde170a01c1c40b1b40bfb368adfda85 TASK-002 AC-004: Staff uses the provider entry and returns with a server-verified role. */
test('uses browser navigation for staff federation and gates the Dashboard on an admin session', async () => {
  session = { role: null, csrf_token: null };
  await openPreview('/admin');

  expect(document.querySelector('h1').textContent).toBe('Staff sign-in');
  const provider = document.querySelector('main a[href^="/api/"]');
  expect(provider.textContent.trim()).toBe('Sign in with retailer');
  expect(provider.getAttribute('href')).toBe('/api/v1/access/admin/sign-in');
  expect(document.querySelector('nav button')).toBeNull();

  session = { role: 'admin', csrf_token: 'staff-forgery-token' };
  await openPreview('/admin', 'provider-return');

  expect(document.querySelector('h1').textContent).toBe('Admin Dashboard');
  expect(document.querySelector('nav').textContent).toBe('Admin DashboardSign out');
  expect(fetchHealth).not.toHaveBeenCalled();
});

/** fde170a01c1c40b1b40bfb368adfda85 TASK-002 AC-004: A staff denial has a shopper return action. */
test('shows a staff denial without exposing provider details, and returns to shopper entry', async () => {
  session = { role: null, csrf_token: null };
  await openPreview('/admin/sign-in?error=denied');

  expect(document.querySelector('main [role="alert"]').textContent).toContain('access was denied');
  await act(async () => document.querySelector('main a[href="/sign-in"]').click());
  expect(document.querySelector('h1').textContent).toBe('Find the right fit');
});

/** fde170a01c1c40b1b40bfb368adfda85 TASK-002 AC-004: Staff sign-out drops admin content and nav. */
test('sends the session forgery token and returns staff to sign-in after logout', async () => {
  session = { role: 'admin', csrf_token: 'staff-forgery-token' };
  fetchAccess.mockResolvedValueOnce(Response.json(session))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await openPreview('/admin');
  await act(async () => document.querySelector('nav button').click());

  const [path, options] = fetchAccess.mock.lastCall;
  expect(path).toBe('/api/v1/access/sign-out');
  expect(options.method).toBe('POST');
  expect(options.headers.get('X-CSRF-Token')).toBe('staff-forgery-token');
  expect(document.querySelector('h1').textContent).toBe('Staff sign-in');
  expect(document.querySelector('nav button')).toBeNull();
});

/** fde170a01c1c40b1b40bfb368adfda85 TASK-002 AC-003: The request form validates and acknowledges without revealing eligibility. */
test('validates the address, announces pending, and displays only the generic acknowledgement', async () => {
  session = { role: null, csrf_token: null };
  await openPreview('/sign-in');
  const email = document.querySelector('main input');
  const submit = document.querySelector('main button');
  const setEmailValue = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype, 'value',
  ).set;

  await act(async () => submit.click());
  expect(document.querySelector('main [role="alert"]').textContent).toBe('Enter a valid email address.');
  expect(fetchAccess).toHaveBeenCalledTimes(1);

  let reply;
  fetchAccess.mockReturnValueOnce(new Promise((resolve) => { reply = resolve; }));
  await act(async () => {
    setEmailValue.call(email, 'shopper@example.com');
    email.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  await act(async () => submit.click());
  expect(submit.disabled).toBe(true);
  expect(status().textContent).toBe('Requesting a sign-in link…');
  expect(fetchAccess).toHaveBeenLastCalledWith(
    '/api/v1/access/shopper/link',
    expect.objectContaining({ method: 'POST', body: '{"email":"shopper@example.com"}' }),
  );

  await act(async () => reply(Response.json({ message: 'Ignored server copy' }, { status: 202 })));
  expect(status().textContent).toBe('If eligible, you will receive a sign-in link.');
});

/** fde170a01c1c40b1b40bfb368adfda85 TASK-002 AC-004: An expired staff session loses Dashboard access. */
test('drops admin content and nav after session expiry is confirmed', async () => {
  session = { role: 'admin', csrf_token: 'staff-forgery-token' };
  await openPreview('/admin');
  expect(document.querySelector('h1').textContent).toBe('Admin Dashboard');

  session = { role: null, csrf_token: null };
  await act(async () => window.dispatchEvent(new window.Event('focus')));
  expect(document.querySelector('h1').textContent).toBe('Staff sign-in');
  expect(document.querySelector('nav button')).toBeNull();
});

test('clears the shopper email draft when a session expires on the sign-in page', async () => {
  await openPreview('/sign-in');
  const email = document.querySelector('main input');
  const setEmailValue = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype, 'value',
  ).set;

  await act(async () => {
    setEmailValue.call(email, 'shopper@example.com');
    email.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  session = { role: null, csrf_token: null };
  await act(async () => window.dispatchEvent(new window.Event('focus')));

  expect(document.querySelector('h1').textContent).toBe('Find the right fit');
  expect(document.querySelector('main input').value).toBe('');
  expect(document.querySelector('nav button')).toBeNull();
});

/** fde170a01c1c40b1b40bfb368adfda85 TASK-002 AC-003: Recover Home without reusing a consumed link. */
test('retries only the session check after the credential is redeemed', async () => {
  session = { role: null, csrf_token: null };
  await openPreview(`/sign-in/link#${'a'.repeat(43)}`);
  fetchAccess.mockResolvedValueOnce({ type: 'opaqueredirect' })
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ role: 'shopper', csrf_token: 'shopper-forgery-token' }));

  await act(async () => document.querySelector('main button').click());
  const retry = document.querySelector('main button');
  expect(retry.textContent).toBe('Retry session check');
  expect(document.querySelector('main a[href="/sign-in"]').textContent).toBe('Request a fresh link');
  await act(async () => retry.click());

  expect(fetchAccess.mock.calls.map(([path]) => path)).toEqual([
    sessionPath, '/api/v1/access/shopper/redeem', sessionPath, sessionPath,
  ]);
  expect(document.querySelector('h1').textContent).toBe('Welcome to LapKart');
});

function mockCheckout(outcomes) {
  const cart = {
    revision: 1,
    currency: 'USD',
    subtotal_minor: 100000,
    discount_minor: 0,
    total_minor: 100000,
    lines: [{
      product_id: 'atlas', name: 'Atlas', quantity: 1, available: true,
      unit_price_minor: 100000, line_total_minor: 100000,
    }],
  };
  let placed = false;
  let outcomeIndex = 0;
  const submissions = [];
  fetchCommerce.mockImplementation(async (path, options) => {
    if (path === '/api/v1/cart') {
      return Response.json(placed ? { ...cart, lines: [] } : cart);
    }
    if (path === '/api/v1/checkout/quote') {
      return Response.json({ ...cart, quote_reference: 'reviewed_quote' });
    }
    if (path === '/api/v1/orders/order-atlas' && placed) {
      return Response.json({
        ...cart, id: 'order-atlas', status: 'Placed', final_total_minor: cart.total_minor,
        fictional_details: submissions.at(-1).payload.fictional_details,
      });
    }
    if (path === '/api/v1/checkout/orders') {
      submissions.push({
        key: options.headers.get('Idempotency-Key'),
        csrfToken: options.headers.get('X-CSRF-Token'),
        payload: JSON.parse(options.body),
      });
      const outcome = outcomes[outcomeIndex];
      outcomeIndex += 1;
      const result = await outcome;
      if (result === 'network_error') {
        throw new Error('Connection lost');
      }
      if (result !== 'success') {
        return Response.json({ code: result }, { status: 409 });
      }
      placed = true;
      return Response.json({ status: 'Placed', order_id: 'order-atlas' });
    }
    throw new Error(`Unexpected commerce request: ${path}`);
  });
  return submissions;
}

function checkoutButton(label) {
  const button = Array.from(document.querySelectorAll('main button'))
    .find((node) => node.textContent.trim() === label);
  expect(button).toBeDefined();
  return button;
}

async function submitCheckout(label) {
  const button = checkoutButton(label);
  await act(async () => {
    button.focus();
    button.form.requestSubmit(button);
  });
}

/** 1d7e1f98dd3c4c73a15df62a99b34028 TASK-003 AC-003: Focus a required field and retry a decline with the same cart and details. */
test('focuses the required field and retries a declined simulated order without rebuilding the cart', async () => {
  const submissions = mockCheckout(['simulated_decline', 'success']);
  await openPreview('/cart');
  await clickMainLink('Continue to checkout');
  await act(async () => checkoutButton('Fill with fictional sample details').click());

  const name = document.querySelector('[name="customer_name"]');
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  async function enterName(value) {
    await act(async () => {
      setValue.call(name, value);
      name.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  }

  await enterName('');
  await submitCheckout('Review order');
  expect(document.activeElement).toBe(name);
  expect(document.getElementById(name.getAttribute('aria-describedby')).textContent)
    .toBe('This field is required.');
  expect(submissions).toHaveLength(0);

  await enterName('Fictional Shopper');
  await submitCheckout('Review order');
  await act(async () => document.querySelector('[value="decline"]').click());
  await submitCheckout('Place simulated order');
  expect(document.activeElement.textContent).toMatch(/declined.*cart and fictional details were kept/i);
  expect(document.querySelector('main').textContent).toContain('Fictional Shopper');
  expect(document.querySelector('nav a[href="/cart"]').textContent).toBe('Cart (1)');

  await act(async () => document.querySelector('[value="success"]').click());
  await submitCheckout('Place simulated order');
  expect(submissions).toHaveLength(2);
  expect(submissions[0].key).toBeTruthy();
  expect(submissions[1].key).not.toBe(submissions[0].key);
  expect(submissions[1].csrfToken).toBe(session.csrf_token);
  expect(submissions[1].payload).toEqual({ ...submissions[0].payload, simulated_outcome: 'success' });
  expect(document.querySelector('h1').textContent).toBe('Simulated order placed');
  expect(document.querySelector('main').textContent).toContain('Order ID: order-atlas');
  expect(document.querySelector('nav a[href="/cart"]').textContent).toBe('Cart (0)');
  expect(window.localStorage.length).toBe(0);
});

test('replays the original placement after a temporary session-check failure', async () => {
  const submissions = mockCheckout(['network_error', 'success']);
  await openPreview('/checkout');
  await act(async () => checkoutButton('Fill with fictional sample details').click());
  await submitCheckout('Review order');
  await submitCheckout('Place simulated order');
  expect(document.querySelector('fieldset').disabled).toBe(true);
  expect(document.querySelector('main').textContent).toMatch(/could not confirm/);

  fetchAccess.mockRejectedValueOnce(new Error('Session check unavailable'));
  await act(async () => window.dispatchEvent(new window.Event('focus')));
  expect(document.querySelector('main').textContent).toMatch(/could not check your session/);
  expect(document.querySelector('nav a[href="/cart"]')).toBeNull();

  await act(async () => checkoutButton('Retry').click());
  await submitCheckout('Check order status');
  expect(submissions).toHaveLength(2);
  expect(submissions[1]).toEqual(submissions[0]);
  expect(document.querySelector('h1').textContent).toBe('Simulated order placed');
});

test('acknowledges a pending placement after leaving the review page', async () => {
  let resolveOrder;
  const pendingOrder = new Promise((resolve) => {
    resolveOrder = resolve;
  });
  const submissions = mockCheckout([pendingOrder]);
  await openPreview('/checkout');
  await act(async () => checkoutButton('Fill with fictional sample details').click());
  await submitCheckout('Review order');
  await submitCheckout('Place simulated order');
  expect(submissions).toHaveLength(1);

  await act(async () => document.querySelector('nav a[href="/cart"]').click());
  expect(document.querySelector('h1').textContent).toBe('Your cart');
  await act(async () => resolveOrder('success'));

  expect(document.querySelector('h1').textContent).toBe('Simulated order placed');
  expect(document.querySelector('main').textContent).toContain('Order ID: order-atlas');
});

test('requires a fresh review after an idempotency key conflict', async () => {
  const submissions = mockCheckout(['idempotency_key_conflict', 'success']);
  await openPreview('/checkout');
  await act(async () => checkoutButton('Fill with fictional sample details').click());
  await submitCheckout('Review order');
  await submitCheckout('Place simulated order');

  expect(document.querySelector('main').textContent).toMatch(/start a fresh review/i);
  expect(document.querySelector('main button[type="submit"]')).toBeNull();
  expect(document.querySelector('nav a[href="/cart"]').textContent).toBe('Cart (1)');
  await clickMainLink('Back to fictional details');
  expect(document.querySelector('[name="customer_name"]').value).toBe('Avery Example');
  await submitCheckout('Review order');
  await submitCheckout('Place simulated order');

  expect(submissions).toHaveLength(2);
  expect(submissions[1].key).not.toBe(submissions[0].key);
  expect(submissions[1].payload).toEqual(submissions[0].payload);
  expect(document.querySelector('h1').textContent).toBe('Simulated order placed');
});

/** 71d309987d9f42329786da195a357acd TASK-002 AC-002: Verify fresh status and saved snapshots. */
test('reloads the saved tracking status and uses purchase snapshots in confirmation', async () => {
  const order = {
    id: 'order-snapshots', status: 'Packed', currency: 'USD',
    subtotal_minor: 150000, discount_minor: 5000, final_total_minor: 145000,
    lines: [{ product_id: 'atlas', name: 'Atlas at purchase', quantity: 2, unit_price_minor: 75000 }],
    fictional_details: {
      customer_name: 'Avery Example', street: '123 Imaginary Lane', city: 'Sample City',
      postal_code: '00000',
    },
  };
  const detailPath = `/api/v1/orders/${order.id}`;
  const trackingPath = `/orders/${order.id}`;
  fetchCommerce.mockImplementation(async (path) => {
    if (path === detailPath) {
      return Response.json(order);
    }
    return Response.json({ lines: [] });
  });

  const currentStep = () => document.querySelector('[aria-current="step"] strong')?.textContent;
  await openPreview(trackingPath);
  expect(currentStep()).toBe('Packed');
  expect(document.activeElement).toBe(document.querySelector('h1'));
  expect(Array.from(document.querySelectorAll('ol li strong'), (node) => node.textContent))
    .toEqual(['Placed', 'Packed', 'Shipped', 'Delivered']);

  order.status = 'Shipped';
  await openPreview(trackingPath, 'reload');
  expect(currentStep()).toBe('Shipped');
  expect(document.querySelector('#order-progress-title + [role="status"]').textContent)
    .toBe('Current status: Shipped');

  await openPreview(`${trackingPath}/confirmation`);
  expect(document.querySelector('h1').textContent).toBe('Simulated order placed');
  expect(document.querySelector('main [role="status"]').textContent)
    .toBe('Current status: Shipped');
  expect(document.querySelector('[aria-label="Purchased items"]').textContent)
    .toMatch(/Atlas at purchase.*2 × \$750\.00.*\$1,500\.00/);
  expect(document.querySelector('[aria-label="Order summary"]').textContent)
    .toMatch(/Subtotal\$1,500\.00Discounts−\$50\.00Total\$1,450\.00/);
  expect(document.querySelector('[aria-label="Fictional delivery address"]').textContent)
    .toMatch(/Avery Example.*123 Imaginary Lane.*Sample City.*00000/);
  expect(fetchCatalog).not.toHaveBeenCalled();

  order.status = 'Delivered';
  await clickMainLink('Track order');
  expect(currentStep()).toBe('Delivered');
  const detailReads = fetchCommerce.mock.calls.filter(([path]) => path === detailPath);
  expect(detailReads).toHaveLength(4);
  expect(detailReads.at(-1)[1]).toEqual(expect.objectContaining({
    method: 'GET', credentials: 'same-origin', cache: 'no-store',
  }));
});

test('shows shopper orders, retries detail reads, and presents a neutral not-found state', async () => {
  const orderId = 'not-available';
  const detailPath = `/api/v1/orders/${orderId}`;
  const getOrder = jest.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  fetchCommerce.mockImplementation(async (path) => {
    if (path === '/api/v1/orders') {
      return Response.json([
        { id: orderId, status: 'Packed', currency: 'USD', final_total_minor: 2500 },
      ]);
    }
    if (path === detailPath) {
      return getOrder();
    }
    return Response.json({ lines: [] });
  });

  await openPreview('/orders');
  expect(document.querySelector('h1').textContent).toBe('My orders');
  expect(document.querySelector('main li').textContent).toMatch(/not-available.*Packed.*\$25\.00/);
  await clickMainLink(`Track order ${orderId}`);
  expect(document.querySelector('main [role="status"]').textContent)
    .toBe('We could not load order information. Please try again.');
  await act(async () => checkoutButton('Retry').click());
  expect(document.querySelector('main [role="status"]').textContent).toBe('Order not found.');
  expect(document.querySelector('[aria-label="Purchased items"]')).toBeNull();
  await clickMainLink('Back to my orders');
  expect(document.querySelector('h1').textContent).toBe('My orders');
});

const adminSpecFieldsPath = '/api/v1/admin/product-spec-fields';
const adminProductsPath = '/api/v1/admin/products';
const adminProduct = {
  id: 'pilot-laptop', type: 'laptop', name: 'Pilot Laptop', stock: 4,
  price_minor: 49900, currency: 'USD', version: 3, published: true, specs: {}, images: [],
};
const adminSpecFields = {
  laptop: [
    { name: 'processor', kind: 'text', limit: 12 },
    { name: 'ram_gb', kind: 'integer', min: 2, max: 32 },
    { name: 'width_mm', kind: 'measurement', min: 0 },
    { name: 'capabilities', kind: 'tokens', max_items: 2, limit: 40 },
  ],
  accessory: [{ name: 'max_width_mm', kind: 'measurement', min: 0 }],
};

async function enterListingValue(control, value) {
  const nativeSet = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value').set;
  await act(async () => {
    nativeSet.call(control, value);
    control.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

/** dea542aea3fa4e83a13d1caf717ad578 TASK-002 AC-002: Stock validation and versioned saving. */
test('focuses invalid stock and saves only the changed quantity with the staff token', async () => {
  session = { role: 'admin', csrf_token: 'staff-forgery-token' };
  const product = adminProduct;
  fetchAdmin.mockImplementation(async (path, { method }) => {
    if (path === adminSpecFieldsPath) return Response.json(adminSpecFields);
    if (path === adminProductsPath) return Response.json([product]);
    if (path === `${adminProductsPath}/${product.id}` && method === 'PATCH') {
      return Response.json({ ...product, stock: 8, version: 4 });
    }
    return Response.json([]);
  });

  await openPreview('/admin');
  expect(document.querySelector('#admin-catalog-title').parentElement.textContent).toContain('4 in stock');
  await clickMainLink('Edit Pilot Laptop');
  const stock = document.querySelector('input[name="stock"]');
  await enterListingValue(stock, '-1');
  await act(async () => checkoutButton('Save changes').click());
  expect(stock.getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(stock);
  expect(fetchAdmin.mock.calls.some(([, options]) => options.method === 'PATCH')).toBe(false);

  await enterListingValue(stock, '8');
  await act(async () => checkoutButton('Save changes').click());
  const [path, options] = fetchAdmin.mock.lastCall;
  expect(path).toBe(`${adminProductsPath}/${product.id}`);
  expect(options.headers.get('X-CSRF-Token')).toBe('staff-forgery-token');
  expect(JSON.parse(options.body)).toEqual({ expected_version: 3, stock: 8 });
  expect(document.querySelector('main').textContent).toContain('Listing saved.');
});

/** dea542aea3fa4e83a13d1caf717ad578 TASK-002 AC-002: Registry limits and exact labels on save. */
test('uses the returned spec constraints and preserves commas inside capability labels', async () => {
  session = { role: 'admin', csrf_token: 'staff-forgery-token' };
  const exactLabel = 'displayport, alt mode';
  const product = { ...adminProduct, specs: { capabilities: [exactLabel] } };
  fetchAdmin.mockImplementation(async (path, { method, body }) => {
    if (path === adminSpecFieldsPath) return Response.json(adminSpecFields);
    if (method === 'PATCH') return Response.json({ ...product, specs: JSON.parse(body).specs });
    return Response.json([product]);
  });

  await openPreview(`/admin/products/${product.id}`);
  const ram = document.querySelector('[name="ram_gb"]');
  const ports = document.querySelector('textarea[name="capabilities"]');
  const width = document.querySelector('[name="width_mm"]');
  const processor = document.querySelector('[name="processor"]');
  expect(document.querySelector('[name="max_width_mm"]')).toBeNull();
  expect(ports.value).toBe(exactLabel);
  await act(async () => checkoutButton('Save changes').click());
  expect(document.querySelector('main').textContent).toContain('No changes to save.');

  await enterListingValue(processor, '1'.repeat(13));
  await enterListingValue(ram, '33');
  await enterListingValue(width, '0');
  await enterListingValue(ports, `${exactLabel}\nusb-c\nhdmi`);
  await act(async () => checkoutButton('Save changes').click());
  [processor, ram, width, ports].forEach((control) => {
    expect(control.getAttribute('aria-invalid')).toBe('true');
  });
  expect(document.activeElement).toBe(processor);

  await enterListingValue(processor, '');
  await enterListingValue(ram, '32');
  await enterListingValue(width, '0.25');
  await enterListingValue(ports, `${exactLabel}\nusb-c`);
  await act(async () => checkoutButton('Save changes').click());
  expect(JSON.parse(fetchAdmin.mock.lastCall[1].body)).toEqual({
    expected_version: product.version,
    specs: { ram_gb: 32, width_mm: 0.25, capabilities: [exactLabel, 'usb-c'] },
  });
});

/** dea542aea3fa4e83a13d1caf717ad578 TASK-002 AC-002: Server errors identify controls or fall back to the form. */
test('maps safe validation codes, keeps drafts, and focuses the first rejected field', async () => {
  session = { role: 'admin', csrf_token: 'staff-forgery-token' };
  const save = jest.fn()
    .mockResolvedValueOnce(Response.json({ fields: {
      'specs.ram_gb': 'out_of_range', stock: 'out_of_range', unexpected: 'do not display',
    } }, { status: 422 }))
    .mockResolvedValueOnce(Response.json({ fields: { unexpected: 'do not display' } }, { status: 422 }));
  fetchAdmin.mockImplementation(async (path, { method }) => {
    if (path === adminSpecFieldsPath) return Response.json(adminSpecFields);
    if (method === 'PATCH') return save();
    return Response.json([adminProduct]);
  });

  await openPreview(`/admin/products/${adminProduct.id}`);
  const stock = document.querySelector('[name="stock"]');
  const ram = document.querySelector('[name="ram_gb"]');
  await enterListingValue(stock, '8');
  await enterListingValue(ram, '16');
  await act(async () => checkoutButton('Save changes').click());
  expect(document.activeElement).toBe(ram);
  const ramError = document.getElementById(ram.getAttribute('aria-describedby'));
  expect(ramError.textContent).toBe('Enter a whole number from 2 to 32.');
  expect(stock.value).toBe('8');
  expect(ram.value).toBe('16');

  await act(async () => checkoutButton('Save changes').click());
  expect(document.activeElement.textContent).toContain('Could not save the listing.');
  expect(document.querySelector('main').textContent).not.toContain('do not display');
});

/** dea542aea3fa4e83a13d1caf717ad578 TASK-002 AC-002: Stock edits survive an unpublish conflict. */
test('returns focus on cancel and moves it to pending, error, or conflict UI on confirmation', async () => {
  session = { role: 'admin', csrf_token: 'staff-forgery-token' };
  let finishUnpublish;
  let product = adminProduct;
  fetchAdmin.mockImplementation(async (path, { method }) => {
    if (path === adminSpecFieldsPath) return Response.json(adminSpecFields);
    if (method === 'DELETE') return new Promise((resolve) => { finishUnpublish = resolve; });
    return Response.json([product]);
  });

  await openPreview(`/admin/products/${product.id}`);
  const dialog = document.querySelector('dialog');
  dialog.showModal = () => dialog.setAttribute('open', '');
  dialog.close = () => dialog.removeAttribute('open');
  const trigger = checkoutButton('Unpublish');
  const stock = document.querySelector('[name="stock"]');
  await enterListingValue(stock, '8');
  await act(async () => trigger.click());
  await act(async () => checkoutButton('Cancel').click());
  expect(document.activeElement).toBe(trigger);

  async function confirm() {
    await act(async () => trigger.click());
    await act(async () => checkoutButton('Confirm unpublish').click());
    expect(document.activeElement).toBe(stock.form);
    expect(trigger.disabled).toBe(true);
  }

  await confirm();
  await act(async () => finishUnpublish(Response.json({}, { status: 503 })));
  expect(document.activeElement.textContent).toContain('Could not unpublish');

  await confirm();
  await act(async () => finishUnpublish(Response.json({}, { status: 409 })));
  expect(document.activeElement).toBe(document.getElementById('listing-conflict'));
  product = { ...product, version: 4, stock: 6 };
  await act(async () => checkoutButton('Refresh listing').click());
  await act(async () => checkoutButton('Use latest version and keep my edits').click());
  expect(stock.value).toBe('8');
  expect(document.activeElement).toBe(stock.form);
});

/** dea542aea3fa4e83a13d1caf717ad578 TASK-002 AC-002: Reason validation, stale review, and history. */
test('requires an operational reason and keeps the correction draft through stale status review', async () => {
  session = { role: 'admin', csrf_token: 'staff-forgery-token' };
  const orderPath = '/api/v1/admin/orders/pilot-order';
  const order = {
    id: 'pilot-order', status: 'Placed', status_version: 1, currency: 'USD',
    final_total_minor: 49900, subtotal_minor: 49900, discount_minor: 0,
    fictional_details: {}, lines: [], correction_history: [],
  };
  const reason = 'Corrected a simulated scan';
  let current = order;
  fetchAdmin.mockImplementation(async (path, { method, body }) => {
    if (path === orderPath) return Response.json(current);
    if (path === `${orderPath}/status` && method === 'PATCH') {
      const values = JSON.parse(body);
      if (values.expected_status_version !== 2) {
        current = { ...order, status: 'Packed', status_version: 2 };
        return Response.json({ code: 'stale_order_status' }, { status: 409 });
      }
      return Response.json({ ...current, status: 'Delivered', status_version: 3, correction_history: [{
        id: 'event', old_status: 'Packed', new_status: 'Delivered', reason,
        actor: 'staff', occurred_at: '2026-01-01T00:00:00Z',
      }] });
    }
    return Response.json([], { status: 404 });
  });

  await openPreview('/admin/orders/pilot-order');
  const target = document.querySelector('select[name="target"]');
  const reasonField = document.querySelector('select[name="reason"]');

  async function choose(select, value) {
    await act(async () => {
      select.value = value;
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
  }

  expect(checkoutButton('Mark as Packed')).toBeDefined();
  await choose(target, 'Delivered');
  await act(async () => checkoutButton('Record correction').click());
  expect(document.activeElement).toBe(reasonField);
  expect(reasonField.getAttribute('aria-invalid')).toBe('true');
  expect(fetchAdmin.mock.calls.some(([, options]) => options.method === 'PATCH')).toBe(false);

  await choose(reasonField, reason);
  await act(async () => checkoutButton('Record correction').click());
  expect(checkoutButton('Record correction').disabled).toBe(true);
  await act(async () => checkoutButton('Refresh order').click());
  expect(checkoutButton('Record correction').disabled).toBe(true);
  await act(async () => checkoutButton('I have reviewed the latest status').click());
  expect(reasonField.value).toBe(reason);
  expect(target.value).toBe('Delivered');
  await act(async () => checkoutButton('Record correction').click());

  expect(JSON.parse(fetchAdmin.mock.lastCall[1].body)).toEqual({
    expected_status: 'Packed', expected_status_version: 2,
    target_status: 'Delivered', mode: 'correction', reason,
  });
  expect(document.querySelector('#current-status-title').textContent).toContain('Delivered');
  expect(document.querySelector('[aria-labelledby="correction-history-title"]').textContent)
    .toContain(reason);
});
