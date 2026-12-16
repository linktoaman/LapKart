import { useLocation, useParams } from 'react-router-dom';
import { trackingCredential, useTracking } from '../api/orders.js';
import { LiveStatus } from '../components/AsyncState.jsx';
import OrderPage from '../components/OrderPage.jsx';
import OrderReceipt from '../components/OrderReceipt.jsx';

const stages = ['Placed', 'Packed', 'Shipped', 'Delivered'];

function OrderProgress({ status }) {
  const currentIndex = stages.indexOf(status);
  return (
    <section className="card commerce-stack" aria-labelledby="order-progress-title">
      <h2 id="order-progress-title">Simulated progress</h2>
      <LiveStatus>Current status: {status}</LiveStatus>
      <ol className="commerce-progress order-progress" role="list">
        {stages.map((stage, index) => {
          const isCurrent = index === currentIndex;
          let description = 'Upcoming';
          if (isCurrent) {
            description = 'Current step';
          } else if (index < currentIndex) {
            description = 'Completed';
          } else if (currentIndex === -1) {
            description = 'Not shown';
          }
          return (
            <li key={stage} aria-current={isCurrent ? 'step' : undefined}>
              <strong>{stage}</strong>
              <span>{description}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export default function Tracking() {
  const { id } = useParams();
  const { hash } = useLocation();
  const request = useTracking(id, trackingCredential(hash));

  return (
    <OrderPage title="Track order" request={request}>
      {(order) => (
        <>
          <p className="order-id">Order ID: {order.id}</p>
          <p className="order-simulation">Tracking is simulated. No items will be shipped.</p>
          <OrderProgress status={order.status} />
          <OrderReceipt order={order} />
        </>
      )}
    </OrderPage>
  );
}
