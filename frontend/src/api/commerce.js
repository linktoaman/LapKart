import request, { ApiError } from './client.js';

const cartPath = '/api/v1/cart';
const checkoutPath = '/api/v1/checkout';
const bootstrapLock = 'lapkart:cart-bootstrap';

function write(path, method, signal, payload, key) {
  const headers = {};
  if (payload) {
    headers['Content-Type'] = 'application/json';
  }
  if (key) {
    headers['Idempotency-Key'] = key;
  }
  return request(path, { method, headers, signal, body: JSON.stringify(payload) });
}

async function loadCart(signal) {
  try {
    return await request(cartPath, { signal });
  } catch (error) {
    if (error.code !== 'cart_bootstrap_required') {
      throw error;
    }
  }

  const locks = globalThis.navigator?.locks;
  if (!locks) {
    throw new ApiError('This browser cannot safely start a cart. Use a secure storefront.');
  }
  return locks.request(bootstrapLock, { signal }, async () => {
    try {
      return await request(cartPath, { signal });
    } catch (error) {
      if (error.code !== 'cart_bootstrap_required') {
        throw error;
      }
    }
    signal?.throwIfAborted();
    await write(`${cartPath}/bootstrap`, 'POST');
    return request(cartPath, { signal });
  });
}

export async function readCart(signal) {
  const cart = await loadCart(signal);
  if (!Array.isArray(cart?.lines)) {
    throw new ApiError('LapKart returned an unexpected cart.');
  }
  return cart;
}

export function writeCartItem(productId, quantity, signal) {
  const path = `${cartPath}/items/${encodeURIComponent(productId)}`;
  return quantity === null
    ? write(path, 'DELETE', signal)
    : write(path, 'PUT', signal, { quantity });
}

export function quoteCart(signal) {
  return write(`${checkoutPath}/quote`, 'POST', signal, {});
}

export async function placeOrder({ key, payload }, signal) {
  const order = await write(`${checkoutPath}/orders`, 'POST', signal, payload, key);
  const prefix = `/orders/${order?.order_id}#credential=`;
  const link = order?.tracking_link;
  if (order?.status !== 'Placed' || typeof order.order_id !== 'string'
      || !/^[A-Za-z0-9_-]+$/.test(order.order_id) || !Array.isArray(order.receipt?.lines)
      || !order.fictional_details || typeof link !== 'string' || !link.startsWith(prefix)
      || link.length !== prefix.length + 43 || !/^[A-Za-z0-9_-]{43}$/.test(link.slice(prefix.length))) {
    throw new ApiError('LapKart returned an unexpected order acknowledgement.');
  }
  return order;
}

export function itemMessage(issue, allowedQuantity) {
  switch (issue) {
    case 'product_unavailable': return 'This listing is unavailable. Remove it to continue.';
    case 'insufficient_stock': return Number(allowedQuantity) > 0
      ? `Only ${allowedQuantity} available. Reduce the quantity to continue.`
      : 'Not enough stock. Reduce the quantity or remove this item.';
    case 'currency_mismatch': return 'This item uses another currency. Remove it to continue.';
    default: return 'The cart could not be updated. Please try again.';
  }
}
