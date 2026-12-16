import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { priceLabel } from '../api/catalog.js';
import { Button, LiveStatus } from '../components/AsyncState.jsx';
import OrderSummary from '../components/OrderSummary.jsx';
import { detailFields, useCart } from '../state/cart.js';
import { CheckoutProgress } from './Checkout.jsx';

const notices = {
  declined: 'The simulated payment was declined. Your cart and fictional details were kept. Choose Successful and try again.',
  uncertain: 'We could not confirm whether the order was placed. Check order status to safely retry the same submission.',
  cart_changed: 'The cart changed since it was reviewed. Check stock and quantities, then review the new total before placing an order.',
  key_conflict: 'This submission key was already used for a different request. Start a fresh review before placing an order.',
  order_rejected: 'The order could not be submitted. Return to fictional details and review again.',
};

export default function CheckoutReview() {
  const { checkout, pending, selectOutcome, submitOrder } = useCart();
  const { quote, details, outcome, attempt, notice } = checkout;
  const statusRef = useRef(null);

  useEffect(() => {
    if (notice) {
      statusRef.current?.focus();
    }
  }, [notice]);

  function submit(event) {
    event.preventDefault();
    if (!pending) {
      submitOrder();
    }
  }

  const feedback = (
    <LiveStatus ref={statusRef} tabIndex={-1} tone={notice ? 'error' : 'neutral'}>
      {pending === 'order' && attempt ? 'Submitting your simulated order…' : notices[notice]}
    </LiveStatus>
  );

  return (
    <section className="storefront-stack" aria-labelledby="page-title">
      <CheckoutProgress step={2} />
      <header>
        <p className="eyebrow">Step 2 of 2</p>
        <h1 id="page-title" tabIndex={-1}>Review and payment</h1>
        <p>This is a simulation. No payment information is collected and nothing ships.</p>
      </header>
      {!quote ? (
        <div className="card commerce-stack">
          {feedback}
          {!notice && <p>Complete the fictional details to prepare a review.</p>}
          <div className="storefront-actions">
            <Link className="button button--secondary" to="/cart">Back to cart</Link>
            {notice !== 'cart_changed' && (
              <Link className="button button--primary" to="/checkout">Back to fictional details</Link>
            )}
          </div>
        </div>
      ) : (
        <div className="commerce-layout">
          <div className="commerce-stack">
            <section className="card commerce-stack" aria-label="Reviewed items">
              <h2>Reviewed items</h2>
              <ul className="commerce-lines">
                {quote.lines.map((line) => (
                  <li key={line.product_id} className="commerce-review-line">
                    <strong>{line.name}</strong>
                    <span>{line.quantity} × {priceLabel(line.unit_price_minor, quote.currency)}</span>
                    <span>{priceLabel(line.line_total_minor, quote.currency)}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section className="card commerce-stack" aria-label="Fictional details">
              <h2>Fictional details</h2>
              <dl className="commerce-details">
                {detailFields.map(({ name, label }) => (
                  <div key={name}><dt>{label}</dt><dd>{details[name]}</dd></div>
                ))}
              </dl>
              {!attempt && !pending && (
                <div className="storefront-actions">
                  <Link className="button button--secondary" to="/checkout">Edit fictional details</Link>
                  <Link className="button button--secondary" to="/cart">Back to cart</Link>
                </div>
              )}
            </section>
          </div>
          <OrderSummary breakdown={quote}>
            <form className="commerce-stack" onSubmit={submit}>
              {feedback}
              <fieldset className="commerce-simulator" disabled={Boolean(attempt || pending)}>
                <legend>Simulated payment outcome</legend>
                <label>
                  <input type="radio" name="outcome" value="success" checked={outcome === 'success'}
                    onChange={() => selectOutcome('success')}
                  /> Successful
                </label>
                <label>
                  <input type="radio" name="outcome" value="decline" checked={outcome === 'decline'}
                    onChange={() => selectOutcome('decline')}
                  /> Declined
                </label>
              </fieldset>
              <Button type="submit" aria-disabled={Boolean(pending)}>
                {attempt ? 'Check order status' : 'Place simulated order'}
              </Button>
            </form>
          </OrderSummary>
        </div>
      )}
    </section>
  );
}

export function OrderAcknowledgement() {
  const { id } = useParams();
  const { checkout } = useCart();
  const placed = checkout.orderId !== null && checkout.orderId === id;

  return (
    <section className="card commerce-stack" aria-labelledby="page-title">
      <h1 id="page-title" tabIndex={-1}>
        {placed ? 'Simulated order placed' : 'Order confirmation unavailable'}
      </h1>
      {placed ? <LiveStatus tone="success">Order ID: {id}</LiveStatus>
        : <p>This view can only confirm an order just placed in this shopping session.</p>}
      <div><Link className="button button--secondary" to="/catalog">Continue shopping</Link></div>
    </section>
  );
}
