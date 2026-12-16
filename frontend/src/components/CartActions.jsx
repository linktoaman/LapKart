import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useCart } from '../state/cart.js';
import { Button, LiveStatus } from './AsyncState.jsx';

export default function CartActions({ product }) {
  const session = useCart();
  const [feedback, setFeedback] = useState(null);
  const { id, name, stock } = product;
  const quantity = session?.cart?.lines.find((line) => line.product_id === id)?.quantity ?? 0;
  const atLimit = stock > 0 && quantity >= stock;
  const disabled = !session?.cart || session.cartError || session.pending
    || session.checkout.attempt || !(stock > 0) || atLimit;

  async function add() {
    const result = await session.changeItem(id, quantity + 1);
    if (result) {
      setFeedback(result.ok ? { tone: 'success', message: `${name} added to cart.` }
        : { tone: 'error', message: result.message });
    }
  }

  return (
    <div className="commerce-cta">
      <div className="storefront-actions">
        <Button disabled={Boolean(disabled)} onClick={add}>
          Add to cart
        </Button>
        <Link className="button button--secondary" to="/cart">View cart</Link>
      </div>
      {atLimit && <p className="muted">All available units are already in your cart.</p>}
      <LiveStatus tone={feedback?.tone}>{feedback?.message}</LiveStatus>
    </div>
  );
}
