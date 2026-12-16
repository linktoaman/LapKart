import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import request, { createApiClient } from './client.js';

let fetchApi;

beforeEach(() => {
  fetchApi = jest.spyOn(globalThis, 'fetch');
});

afterEach(() => {
  jest.restoreAllMocks();
});

test('reads the health JSON with a same-origin request and no redirects', async () => {
  fetchApi.mockResolvedValueOnce(Response.json({ status: 'ok' }));
  const getCsrfToken = jest.fn();
  const client = createApiClient({ getCsrfToken });

  await expect(client('/api/health')).resolves.toEqual({ status: 'ok' });

  expect(fetchApi).toHaveBeenCalledWith('/api/health', expect.objectContaining({
    method: 'GET',
    credentials: 'same-origin',
    redirect: 'error',
  }));
  expect(fetchApi.mock.calls[0][1].headers.get('Accept')).toBe('application/json');
  expect(getCsrfToken).not.toHaveBeenCalled();
});

test.each(['https://example.invalid/api/health', '/api/../health', '/api/health#status'])(
  'rejects invalid health request path %s before fetching',
  async (path) => {
    await expect(request(path)).rejects.toThrow('Invalid API path.');
    expect(fetchApi).not.toHaveBeenCalled();
  },
);

/** 10aa8e38882e44a8a867a695a6861207 TASK-001 AC-001: A 401 is an ordinary API error, not a sign-in prompt. */
test('reports a 401 through the standard error path', async () => {
  fetchApi.mockResolvedValueOnce(Response.json({ code: 'unauthorized' }, { status: 401 }));

  await expect(request('/api/v1/cart')).rejects.toMatchObject({
    name: 'ApiError',
    status: 401,
    code: 'unauthorized',
    message: 'LapKart could not complete the request.',
  });
});

test('reports a failed health response without surfacing its body', async () => {
  fetchApi.mockResolvedValueOnce(new Response('Internal error details', { status: 503 }));
  await expect(request('/api/health')).rejects.toMatchObject({
    message: 'LapKart could not complete the request.',
    status: 503,
  });
});

test('distinguishes an empty health response from invalid JSON', async () => {
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response('<html>Offline</html>'));

  await expect(request('/api/health')).resolves.toBeNull();
  await expect(request('/api/health')).rejects.toThrow('LapKart returned an unexpected response.');
});

test('preserves cancellation of a health request instead of reporting a network failure', async () => {
  const controller = new AbortController();
  controller.abort();
  fetchApi.mockRejectedValueOnce(controller.signal.reason);

  await expect(request('/api/health', { signal: controller.signal }))
    .rejects.toBe(controller.signal.reason);
});

test('supports attaching a cart forgery token on a same-origin mutation', async () => {
  const getCsrfToken = jest.fn().mockResolvedValue('cart-token');
  const client = createApiClient({ getCsrfToken });
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));

  await expect(client('/api/v1/cart/items/laptop', { method: 'put' })).resolves.toBeNull();

  const [path, options] = fetchApi.mock.calls[0];
  expect(path).toBe('/api/v1/cart/items/laptop');
  expect(options.method).toBe('PUT');
  expect(options.headers.get('X-CSRF-Token')).toBe('cart-token');
});
