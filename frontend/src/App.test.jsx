import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { JSDOM } from 'jsdom';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import App from './App.jsx';

jest.mock('./components/catalog/catalog.css', () => ({}));

const sessionPath = '/api/v1/access/session';
const emptyHome = { featured_products: [], popular_brands: [], categories: [], offers: [] };

let dom;
let root;
let fetchHealth;
let fetchAccess;
let fetchCatalog;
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
    if (path === '/api/v1/home' || path.startsWith('/api/v1/products')) {
      return fetchCatalog(path, options);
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
  expect(document.querySelector('nav').textContent).toBe('HomeSign out');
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
