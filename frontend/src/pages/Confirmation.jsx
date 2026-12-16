import { Link, useParams } from 'react-router-dom';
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
  const { receipt, status, fictional_details } = confirmation;
  const order = { ...receipt, id, status, fictional_details, final_total_minor: receipt.total_minor };

  return (
    <OrderPage title="Order confirmation" successTitle="Simulated order placed"
      request={{ state: 'success', data: order }} centered
    >
      {(order) => (
        <>
          <div className="order-confirmation-header commerce-stack">
            <p className="order-id">Order ID: {order.id}</p>
            <LiveStatus>Current status: {order.status}</LiveStatus>
          </div>
          <p className="order-simulation">Simulation only. No payment was taken and nothing ships.</p>
          <OrderReceipt order={order} />
          <div className="storefront-actions order-confirmation-actions">
            <Link className="button button--secondary" to="/catalog">Back to catalog</Link>
          </div>
        </>
      )}
    </OrderPage>
  );
}
