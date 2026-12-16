import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { itemMessage, placeOrder, quoteCart, readCart, writeCartItem } from '../api/commerce.js';

export const CartContext = createContext(null);

export const detailFields = [
  { name: 'customer_name', label: 'Fictional name', maxLength: 128, sample: 'Avery Example' },
  { name: 'street', label: 'Fictional street', maxLength: 128, sample: '123 Imaginary Lane' },
  { name: 'city', label: 'Fictional city', maxLength: 128, sample: 'Sample City' },
  { name: 'postal_code', label: 'Fictional postal code', maxLength: 24, sample: '00000' },
];

const emptyCheckout = {
  details: {}, quote: null, outcome: 'success', attempt: null, notice: null, orderId: null,
};

export function useCart() {
  return useContext(CartContext);
}

export function useCartSession(csrfToken) {
  const [cart, setCart] = useState(null);
  const [cartError, setCartError] = useState(false);
  const [pending, setPending] = useState(null);
  const [checkout, setCheckout] = useState(emptyCheckout);
  const sessionSignal = useRef(null);
  const operation = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    sessionSignal.current = signal;
    readCart(signal).then((data) => {
      if (!signal.aborted) {
        setCart(data);
      }
    }).catch(() => {
      if (!signal.aborted) {
        setCartError(true);
      }
    });
    return () => controller.abort();
  }, []);

  async function perform(kind, action) {
    const signal = sessionSignal.current;
    if (!signal || signal.aborted || operation.current) {
      return null;
    }
    operation.current = kind;
    setPending(kind);
    try {
      return await action(signal);
    } finally {
      operation.current = null;
      if (!signal.aborted) {
        setPending(null);
      }
    }
  }

  async function refresh(signal) {
    try {
      const data = await readCart(signal);
      if (!signal.aborted) {
        setCart(data);
        setCartError(false);
      }
    } catch {
      if (!signal.aborted) {
        setCartError(true);
      }
    }
  }

  function changeItem(productId, quantity) {
    if (!cart || cartError || checkout.attempt) {
      return null;
    }
    return perform('cart', async (signal) => {
      try {
        const data = await writeCartItem(productId, quantity, csrfToken, signal);
        signal.throwIfAborted();
        setCart(data);
        setCheckout((previous) => ({ ...previous, quote: null, notice: null }));
        return { ok: true };
      } catch (error) {
        if (signal.aborted) {
          return null;
        }
        const issue = error.items?.find((item) => item.product_id === productId);
        if (error.status === 409) {
          await refresh(signal);
        }
        return { ok: false, message: itemMessage(issue?.issue, issue?.allowed_quantity) };
      }
    });
  }

  function updateDetails(details) {
    if (!checkout.attempt && !operation.current) {
      setCheckout((previous) => ({ ...previous, details, quote: null, orderId: null }));
    }
  }

  function requestReview(details, onReady) {
    if (checkout.attempt || !cart?.lines.length || cartError || cart.lines.some((line) => !line.available)) {
      return null;
    }
    return perform('quote', async (signal) => {
      try {
        const quote = await quoteCart(csrfToken, signal);
        signal.throwIfAborted();
        if (!quote?.quote_reference || !Array.isArray(quote.lines)) {
          throw new Error('Invalid quote response.');
        }
        setCheckout({ ...emptyCheckout, details, quote });
        onReady(quote);
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        const conflict = error.status === 409;
        setCheckout({
          ...emptyCheckout,
          details,
          notice: conflict ? 'cart_changed' : 'quote_error',
        });
        if (conflict) {
          await refresh(signal);
        }
      }
    });
  }

  function selectOutcome(outcome) {
    if (!checkout.attempt && !operation.current) {
      setCheckout((previous) => ({ ...previous, outcome }));
    }
  }

  function submitOrder() {
    if (!checkout.quote) {
      return null;
    }
    return perform('order', async (signal) => {
      const attempt = checkout.attempt ?? {
        key: crypto.randomUUID(),
        payload: {
          quote_reference: checkout.quote.quote_reference,
          fictional_details: checkout.details,
          simulated_outcome: checkout.outcome,
        },
      };
      setCheckout((previous) => ({ ...previous, attempt, notice: null }));
      try {
        const orderId = await placeOrder(attempt, csrfToken, signal);
        signal.throwIfAborted();
        setCart((previous) => previous && { ...previous, lines: [] });
        setCheckout({ ...emptyCheckout, orderId });
        await refresh(signal);
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        if (error.code === 'simulated_decline') {
          setCheckout((previous) => ({ ...previous, attempt: null, notice: 'declined' }));
        } else if (error.code === 'idempotency_key_conflict') {
          setCheckout((previous) => ({
            ...previous, quote: null, attempt: null, notice: 'key_conflict',
          }));
          await refresh(signal);
        } else if (['stale_quote', 'stock_conflict'].includes(error.code)) {
          setCheckout((previous) => ({
            ...previous, quote: null, attempt: null, notice: 'cart_changed',
          }));
          await refresh(signal);
        } else if ([400, 401, 403, 422].includes(error.status)) {
          setCheckout((previous) => ({
            ...previous, quote: null, attempt: null, notice: 'order_rejected',
          }));
        } else {
          setCheckout((previous) => ({ ...previous, notice: 'uncertain' }));
        }
      }
    });
  }

  return {
    cart, cartError, pending, checkout, changeItem, updateDetails, requestReview, selectOutcome,
    submitOrder, refreshCart: () => perform('refresh', refresh),
  };
}
