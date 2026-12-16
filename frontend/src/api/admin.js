import { useEffect, useRef, useState } from 'react';
import request, { ApiError } from './client.js';

const productsPath = '/api/v1/admin/products';
const ordersPath = '/api/v1/admin/orders';
const productPath = (id) => `${productsPath}/${encodeURIComponent(id)}`;
const orderPath = (id) => `${ordersPath}/${encodeURIComponent(id)}`;

async function requestVersionedOrder(path, { signal, values } = {}) {
  const { data, headers } = await request(path, {
    credentials: 'omit',
    includeResponseHeaders: true,
    signal,
    ...(values && {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values),
    }),
  });
  const statusVersion = Number(headers.get('X-Order-Status-Version'));
  if (!Number.isSafeInteger(statusVersion) || statusVersion < 1) {
    throw new ApiError('LapKart returned an unexpected order response.');
  }
  const { id, lines, status, currency, final_total_minor: total } = data;
  return { id, lines, status, currency, total, statusVersion };
}

function write(path, method, payload, signal) {
  return request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
}

export const listProducts = ({ signal } = {}) => request(productsPath, { signal });
export const listOrders = ({ signal } = {}) => request(ordersPath, { signal });

export async function getProduct(id, { signal } = {}) {
  const products = await listProducts({ signal });
  return products.find((product) => product.id === id) ?? null;
}

export async function getProductEditor(id, { signal } = {}) {
  const [specFields, listing] = await Promise.all([
    request('/api/v1/admin/product-spec-fields', { signal }),
    id === null ? null : getProduct(id, { signal }),
  ]);
  return id !== null && listing === null ? null : { specFields, listing };
}

export function getOrder(id, { signal } = {}) {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) {
    return Promise.resolve(null);
  }
  return requestVersionedOrder(orderPath(id), { signal });
}

export function saveProduct(id, values, signal) {
  return id
    ? write(productPath(id), 'PATCH', values, signal)
    : write(productsPath, 'POST', values, signal);
}

export function unpublishProduct({ id, version }, signal) {
  return write(productPath(id), 'DELETE', { expected_version: version }, signal);
}

export function productImagePath(id, imageId) {
  return `${productPath(id)}/images/${encodeURIComponent(imageId)}`;
}

export function uploadImage(product, file, alt, signal) {
  const query = new URLSearchParams({ expected_version: product.version, alt });
  if (product.images.length) {
    query.set('replace_image_id', product.images[0].id);
  }
  return request(`${productPath(product.id)}/images?${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
    signal,
  });
}

export function updateOrder({ id, status, statusVersion }, values, signal) {
  return requestVersionedOrder(`${orderPath(id)}/status`, {
    signal,
    values: { ...values, expected_status: status, expected_status_version: statusVersion },
  });
}

export function useAdminRead(load, id) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const options = { signal };
    const pending = id === undefined ? load(options) : load(id, options);
    pending.then((data) => {
      if (!signal.aborted) {
        setResult({ attempt, state: data === null ? 'missing' : 'success', data });
      }
    }).catch((error) => {
      if (!signal.aborted) {
        setResult({ attempt, state: error.status === 404 ? 'missing' : 'error' });
      }
    });
    return () => controller.abort();
  }, [attempt, id, load]);

  const current = result?.attempt === attempt ? result : null;
  return {
    state: current?.state ?? 'loading',
    data: current?.data,
    retry: () => setAttempt((previous) => previous + 1),
  };
}

export function useAdminAction() {
  const active = useRef(null);
  const [pending, setPending] = useState(false);
  useEffect(() => () => active.current?.abort(), []);

  async function run(action, onSuccess, onError) {
    if (active.current) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setPending(true);
    try {
      const data = await action(signal);
      if (!signal.aborted) {
        onSuccess(data);
      }
    } catch (error) {
      if (!signal.aborted) {
        onError(error);
      }
    } finally {
      active.current = null;
      if (!signal.aborted) {
        setPending(false);
      }
    }
  }

  return { pending, run };
}
