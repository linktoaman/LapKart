import { useEffect, useRef, useState } from 'react';
import request from './client.js';

const productsPath = '/api/v1/admin/products';
const ordersPath = '/api/v1/admin/orders';
const productPath = (id) => `${productsPath}/${encodeURIComponent(id)}`;
const orderPath = (id) => `${ordersPath}/${encodeURIComponent(id)}`;

function write(path, method, csrfToken, payload, signal) {
  return request(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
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
  return request(orderPath(id), { signal });
}

export function saveProduct(id, values, csrfToken, signal) {
  return id
    ? write(productPath(id), 'PATCH', csrfToken, values, signal)
    : write(productsPath, 'POST', csrfToken, values, signal);
}

export function unpublishProduct({ id, version }, csrfToken, signal) {
  return write(productPath(id), 'DELETE', csrfToken, { expected_version: version }, signal);
}

export function productImagePath(id, imageId) {
  return `${productPath(id)}/images/${encodeURIComponent(imageId)}`;
}

export function uploadImage(product, file, alt, csrfToken, signal) {
  const query = new URLSearchParams({ expected_version: product.version, alt });
  if (product.images.length) {
    query.set('replace_image_id', product.images[0].id);
  }
  return request(`${productPath(product.id)}/images?${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-CSRF-Token': csrfToken },
    body: file,
    signal,
  });
}

export function updateOrder(order, values, csrfToken, signal) {
  return write(`${orderPath(order.id)}/status`, 'PATCH', csrfToken, {
    expected_status: order.status,
    expected_status_version: order.status_version,
    ...values,
  }, signal);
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
