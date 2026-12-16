import request, { ApiError } from './client.js';

const cartPath = '/api/v1/cart';
const checkoutPath = '/api/v1/checkout';

function write(path, method, csrfToken, signal, payload, key) {
  const headers = { 'X-CSRF-Token': csrfToken };
  if (payload) {
    headers['Content-Type'] = 'application/json';
  }
  if (key) {
    headers['Idempotency-Key'] = key;
  }
  return request(path, { method, headers, signal, body: JSON.stringify(payload) });
}

export async function readCart(signal) {
  const cart = await request(cartPath, { signal });
  if (!Array.isArray(cart?.lines)) {
    throw new ApiError('LapKart returned an unexpected cart.');
  }
  return cart;
}

export function writeCartItem(productId, quantity, csrfToken, signal) {
  const path = `${cartPath}/items/${encodeURIComponent(productId)}`;
  return quantity === null
    ? write(path, 'DELETE', csrfToken, signal)
    : write(path, 'PUT', csrfToken, signal, { quantity });
}

export function quoteCart(csrfToken, signal) {
  return write(`${checkoutPath}/quote`, 'POST', csrfToken, signal, {});
}

export async function placeOrder({ key, payload }, csrfToken, signal) {
  const order = await write(`${checkoutPath}/orders`, 'POST', csrfToken, signal, payload, key);
  if (order?.status !== 'Placed' || typeof order.order_id !== 'string' || !order.order_id) {
    throw new ApiError('LapKart returned an unexpected order acknowledgement.');
  }
  return order.order_id;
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
