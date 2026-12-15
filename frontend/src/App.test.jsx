import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { JSDOM } from 'jsdom';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import App from './App.jsx';

let dom;
let root;
let fetchHealth;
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
  fetchHealth = jest.spyOn(globalThis, 'fetch');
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

async function openPreview(path = '/') {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
  });
}

function status() {
  return document.querySelector('[role="status"]');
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

  const retry = document.querySelector('button');
  expect(retry.textContent).toBe('Retry');
  retry.focus();
  await act(async () => retry.click());

  expect(document.activeElement).toBe(status());
  expect(status().textContent).toBe('LapKart service is online');
  expect(document.querySelector('button')).toBeNull();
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
