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

test('reports a session expiry if the health endpoint requires sign-in', async () => {
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 401 }));
  const onSessionExpired = jest.fn();
  const client = createApiClient({ onSessionExpired });

  await expect(client('/api/health')).rejects.toMatchObject({ name: 'ApiError', status: 401 });
  expect(onSessionExpired).toHaveBeenCalledTimes(1);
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

test('uses the session forgery token on a same-origin mutation', async () => {
  const getCsrfToken = jest.fn().mockResolvedValue('session-bound-token');
  const client = createApiClient({ getCsrfToken });
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));

  await expect(client('/api/v1/access/sign-out', { method: 'post' })).resolves.toBeNull();

  const [path, options] = fetchApi.mock.calls[0];
  expect(path).toBe('/api/v1/access/sign-out');
  expect(options.method).toBe('POST');
  expect(options.headers.get('X-CSRF-Token')).toBe('session-bound-token');
});
