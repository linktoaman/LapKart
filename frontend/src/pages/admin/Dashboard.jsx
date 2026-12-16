import { Link } from 'react-router-dom';
import { listOrders, listProducts, useAdminRead } from '../../api/admin.js';
import { priceLabel } from '../../api/catalog.js';
import AsyncState from '../../components/AsyncState.jsx';

function Listings({ products, emptyMessage }) {
  if (!products.length) {
    return <p className="muted" role="status">{emptyMessage}</p>;
  }
  return (
    <ul className="admin-list" role="list">
      {products.map(({ id, name, type, price_minor: price, currency, stock }) => (
        <li key={id}>
          <div>
            <strong>{name}</strong>
            <p className="muted">{type} · {priceLabel(price, currency)} · {stock} in stock</p>
          </div>
          <Link className="button button--secondary" aria-label={`Edit ${name}`}
            to={`/admin/products/${encodeURIComponent(id)}`}
          >
            Edit
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function Dashboard() {
  const products = useAdminRead(listProducts);
  const orders = useAdminRead(listOrders);
  const active = products.data?.filter(({ published }) => published) ?? [];
  const inactive = products.data?.filter(({ published }) => !published) ?? [];
  const orderList = orders.data ?? [];
  return (
    <div className="admin-stack">
      <section className="intro" aria-labelledby="page-title">
        <p className="eyebrow">Public retailer tools</p>
        <h1 id="page-title" tabIndex={-1}>Admin Dashboard</h1>
      </section>
      <div className="admin-dashboard">
        <section className="card admin-stack" aria-labelledby="admin-catalog-title">
          <h2 id="admin-catalog-title">Pilot catalog and stock</h2>
          <div className="admin-actions">
            <Link className="button button--primary" to="/admin/products/new?type=laptop">Add laptop</Link>
            <Link className="button button--secondary" to="/admin/products/new?type=accessory">
              Add accessory
            </Link>
          </div>
          {products.state === 'success' ? (
            <>
              <Listings products={active} emptyMessage="No active listings yet." />
              {inactive.length > 0 && (
                <div className="admin-stack">
                  <h3>Unpublished listings</h3>
                  <Listings products={inactive} />
                </div>
              )}
            </>
          ) : (
            <AsyncState state={products.state} onRetry={products.retry}
              loadingMessage="Loading pilot listings…" errorMessage="Could not load pilot listings."
              emptyMessage="Pilot listings are unavailable."
            />
          )}
        </section>
        <section className="card admin-stack" aria-labelledby="admin-orders-title">
          <h2 id="admin-orders-title">Simulated orders</h2>
          <p className="muted">No payments or shipments take place.</p>
          {orders.state !== 'success' && (
            <AsyncState state={orders.state} onRetry={orders.retry}
              loadingMessage="Loading simulated orders…" errorMessage="Could not load simulated orders."
            />
          )}
          {orders.state === 'success' && !orderList.length && (
            <p className="muted" role="status">No simulated orders yet.</p>
          )}
          {orderList.length > 0 && (
            <ul className="admin-list" role="list">
              {orderList.map(({ id, status, currency, final_total_minor: total }) => (
                <li key={id}>
                  <div>
                    <strong>{id}</strong>
                    <p className="muted">{status} · {priceLabel(total, currency)}</p>
                  </div>
                  <Link className="button button--secondary" aria-label={`View order ${id}`}
                    to={`/admin/orders/${encodeURIComponent(id)}`}
                  >
                    View order
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
