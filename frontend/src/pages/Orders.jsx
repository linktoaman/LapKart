import { Link } from 'react-router-dom';
import { priceLabel } from '../api/catalog.js';
import { orderRoute, useOrders } from '../api/orders.js';
import { LiveStatus } from '../components/AsyncState.jsx';
import OrderPage from '../components/OrderPage.jsx';

function OrderList({ orders }) {
  if (orders.length === 0) {
    return (
      <div className="card commerce-stack">
        <LiveStatus>You have no orders yet.</LiveStatus>
        <div><Link className="button button--secondary" to="/catalog">Back to catalog</Link></div>
      </div>
    );
  }

  return (
    <ul className="commerce-lines" role="list">
      {orders.map(({ id, status, currency, final_total_minor: total }) => (
        <li className="card order-list-row" key={id}>
          <h2 className="order-id">Order ID: {id}</h2>
          <dl className="commerce-details">
            <div><dt>Status</dt><dd>{status}</dd></div>
            <div><dt>Total</dt><dd>{priceLabel(total, currency)}</dd></div>
          </dl>
          <Link className="button button--secondary" to={orderRoute(id)}
            aria-label={`Track order ${id}`}
          >
            Track order
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function Orders() {
  const request = useOrders();

  return (
    <OrderPage title="My orders" request={request}>
      {(orders) => <OrderList orders={orders} />}
    </OrderPage>
  );
}
