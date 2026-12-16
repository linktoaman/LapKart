const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const apiBase = 'https://lapkart.invalid';

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function sameOriginPath(path) {
  if (typeof path !== 'string' || !path.startsWith('/api/')) {
    throw new ApiError('Invalid API path.');
  }

  const url = new URL(path, apiBase);
  if (url.origin !== apiBase || !url.pathname.startsWith('/api/') || url.hash) {
    throw new ApiError('Invalid API path.');
  }

  return `${url.pathname}${url.search}`;
}

export function createApiClient({ getCsrfToken } = {}) {
  return async function request(path, { method = 'GET', headers, signal, body } = {}) {
    const requestPath = sameOriginPath(path);
    const requestMethod = method.toUpperCase();
    const requestHeaders = new Headers(headers);
    requestHeaders.set('Accept', 'application/json');

    if (!safeMethods.has(requestMethod) && getCsrfToken) {
      const token = await getCsrfToken();
      if (token) {
        requestHeaders.set('X-CSRF-Token', token);
      }
    }

    let response;
    try {
      response = await fetch(requestPath, {
        method: requestMethod,
        headers: requestHeaders,
        mode: 'same-origin',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal,
        body,
      });
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      throw new ApiError('Could not connect to LapKart.');
    }
    signal?.throwIfAborted();

    if (!response.ok) {
      const error = new ApiError('LapKart could not complete the request.', response.status);
      const details = await response.json().catch(() => null);
      signal?.throwIfAborted();
      error.code = details?.code;
      error.items = Array.isArray(details?.items) ? details.items : undefined;
      error.fields = details?.fields;
      throw error;
    }
    if (response.status === 204 || requestMethod === 'HEAD') {
      return null;
    }

    try {
      return await response.json();
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      throw new ApiError('LapKart returned an unexpected response.', response.status);
    }
  };
}

export default createApiClient();
