import { Link, useParams } from 'react-router-dom';
import { orderRoute, trackingCredential } from '../api/orders.js';
import { LiveStatus } from '../components/AsyncState.jsx';
import OrderPage from '../components/OrderPage.jsx';
import OrderReceipt from '../components/OrderReceipt.jsx';
import { useCart } from '../state/cart.js';

export default function Confirmation() {
  const { id } = useParams();
  const { checkout: { confirmation } } = useCart();
  if (confirmation?.order_id !== id) {
    return (
      <section className="card commerce-stack order-confirmation" aria-labelledby="page-title">
        <h1 id="page-title" tabIndex={-1}>Order confirmation</h1>
        <LiveStatus>Confirmation is only available immediately after placing an order.</LiveStatus>
        <Link to="/catalog">Back to catalog</Link>
      </section>
    );
  }
  const { receipt, status, fictional_details, tracking_link: trackingLink } = confirmation;
  const path = orderRoute(id);
  const hasTrackingLink = typeof trackingLink === 'string' && trackingLink.startsWith(path)
    && trackingCredential(trackingLink.slice(path.length));
  const order = { ...receipt, id, status, fictional_details, final_total_minor: receipt.total_minor };

  return (
    <OrderPage title="Order confirmation" successTitle="Simulated order placed"
      request={{ state: 'success', data: order }} centered
    >
      {(purchase) => (
        <>
          <div className="order-confirmation-header commerce-stack">
            <p className="order-id">Order ID: {purchase.id}</p>
            <LiveStatus>Current status: {purchase.status}</LiveStatus>
          </div>
          <p className="order-simulation">Simulation only. No payment was taken and nothing ships.</p>
          {hasTrackingLink ? (
            <section className="card commerce-stack" aria-labelledby="private-link-title">
              <h2 id="private-link-title">Private tracking link</h2>
              <p>
                Save or bookmark this link now. Anyone with it can view your receipt and status,
                so keep it private. Lost links cannot be replaced.
              </p>
              <div><Link className="button button--primary" to={trackingLink}>Track order</Link></div>
            </section>
          ) : <LiveStatus>A private tracking link is not available.</LiveStatus>}
          <OrderReceipt order={purchase} />
          <div className="storefront-actions order-confirmation-actions">
            <Link className="button button--secondary" to="/catalog">Back to catalog</Link>
          </div>
        </>
      )}
    </OrderPage>
  );
}
