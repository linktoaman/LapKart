import { priceLabel } from '../api/catalog.js';

export default function OrderSummary({ breakdown, children }) {
  const { currency, subtotal_minor: subtotal, discount_minor: discount, total_minor: total } = breakdown;
  return (
    <section className="card commerce-summary" aria-label="Order summary">
      <h2>Order summary</h2>
      <dl>
        <div><dt>Subtotal</dt><dd>{priceLabel(subtotal, currency)}</dd></div>
        <div><dt>Discounts</dt><dd>{discount ? `−${priceLabel(discount, currency)}` : 'None'}</dd></div>
        <div className="commerce-total"><dt>Total</dt><dd>{priceLabel(total, currency)}</dd></div>
      </dl>
      <p className="muted">No tax or delivery charges are added in this pilot.</p>
      {children}
    </section>
  );
}
