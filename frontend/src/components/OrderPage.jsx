import { useEffect, useRef } from 'react';
import AsyncState, { LiveStatus } from './AsyncState.jsx';

export default function OrderPage({
  title, successTitle = title, request, centered = false, children,
}) {
  const { state, data, retry } = request;
  const heading = useRef(null);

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
      {state === 'invalid-link' && <LiveStatus>A valid tracking link is required.</LiveStatus>}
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
