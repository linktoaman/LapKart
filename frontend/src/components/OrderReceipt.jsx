import { priceLabel } from '../api/catalog.js';
import { detailFields } from '../state/cart.js';
import OrderSummary from './OrderSummary.jsx';

export default function OrderReceipt({ order }) {
  const {
    currency, lines, fictional_details: delivery, final_total_minor: total,
    subtotal_minor: subtotal, discount_minor: discount,
  } = order;
  return (
    <div className="commerce-stack order-receipt">
      <section className="card commerce-stack" aria-label="Purchased items">
        <h2>Purchased items</h2>
        <ul className="commerce-lines" role="list">
          {lines.map(({ product_id: productId, name, quantity, unit_price_minor: unitPrice }) => (
            <li className="commerce-review-line" key={productId}>
              <strong>{name}</strong>
              <span>{quantity} × {priceLabel(unitPrice, currency)}</span>
              <span>{priceLabel(quantity * unitPrice, currency)}</span>
            </li>
          ))}
        </ul>
      </section>
      <OrderSummary breakdown={{
        currency, subtotal_minor: subtotal, discount_minor: discount, total_minor: total,
      }} />
      <section className="card commerce-stack" aria-label="Fictional delivery address">
        <h2>Fictional delivery address</h2>
        <dl className="commerce-details">
          {detailFields.map(({ name, label }) => (
            <div key={name}><dt>{label}</dt><dd>{delivery[name]}</dd></div>
          ))}
        </dl>
      </section>
    </div>
  );
}
