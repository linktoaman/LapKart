import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import AsyncState, { LiveStatus } from './AsyncState.jsx';

export default function OrderPage({
  title, successTitle = title, request, backToOrders = false, centered = false, children,
}) {
  const { state, data, retry } = request;
  const heading = useRef(null);
  const showReturn = backToOrders || state === 'not-found';

  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <section
      className={centered ? 'card commerce-stack order-confirmation' : 'commerce-stack'}
      aria-labelledby="page-title"
    >
      <header className={centered ? 'order-confirmation-header' : undefined}>
        {centered && state === 'success' && (
          <span className="order-success-mark" aria-hidden="true">✓</span>
        )}
        <h1 id="page-title" tabIndex={-1} ref={heading}>
          {state === 'success' ? successTitle : title}
        </h1>
      </header>
      {showReturn && <div><Link to="/orders">Back to my orders</Link></div>}
      {state === 'not-found' && <LiveStatus>Order not found.</LiveStatus>}
      {(state === 'loading' || state === 'error') && (
        <AsyncState
          state={state}
          onRetry={retry}
          loadingMessage="Loading order information…"
          errorMessage="We could not load order information. Please try again."
        />
      )}
      {state === 'success' && children(data)}
    </section>
  );
}
