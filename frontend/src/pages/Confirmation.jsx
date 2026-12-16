import { Link, useParams } from 'react-router-dom';
import { orderRoute, useOrders } from '../api/orders.js';
import { LiveStatus } from '../components/AsyncState.jsx';
import OrderPage from '../components/OrderPage.jsx';
import OrderReceipt from '../components/OrderReceipt.jsx';

export default function Confirmation() {
  const { id } = useParams();
  const request = useOrders(id);

  return (
    <OrderPage title="Order confirmation" successTitle="Simulated order placed" request={request} centered>
      {(order) => (
        <>
          <div className="order-confirmation-header commerce-stack">
            <p className="order-id">Order ID: {order.id}</p>
            <LiveStatus>Current status: {order.status}</LiveStatus>
          </div>
          <p className="order-simulation">Simulation only. No payment was taken and nothing ships.</p>
          <OrderReceipt order={order} />
          <div className="storefront-actions order-confirmation-actions">
            <Link className="button button--primary" to={orderRoute(order.id)}>Track order</Link>
            <Link className="button button--secondary" to="/catalog">Back to catalog</Link>
          </div>
        </>
      )}
    </OrderPage>
  );
}
