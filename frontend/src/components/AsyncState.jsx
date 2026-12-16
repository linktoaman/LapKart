import { useId, useRef } from 'react';

export function Card({ children }) {
  return <div className="card">{children}</div>;
}

export function Button({ children, variant = 'primary', type = 'button', ...props }) {
  return <button className={`button button--${variant}`} type={type} {...props}>{children}</button>;
}

export function Field({
  as: Control = 'input',
  label,
  hint,
  error,
  id: inputId,
  'aria-describedby': callerDescription,
  'aria-invalid': callerInvalid,
  ...props
}) {
  const generatedId = useId();
  const id = inputId ?? generatedId;
  const describedBy = [callerDescription, hint && `${id}-hint`, error && `${id}-error`]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <Control
        {...props}
        id={id}
        aria-invalid={error ? true : callerInvalid}
        aria-describedby={describedBy || undefined}
      />
      {hint && <p id={`${id}-hint`} className="muted">{hint}</p>}
      {error && <p id={`${id}-error`} className="field-error" role="alert">{error}</p>}
    </div>
  );
}

export function LiveStatus({ tone = 'neutral', children, ref, tabIndex }) {
  return (
    <p
      className={`status status--${tone}`}
      role="status"
      aria-atomic="true"
      ref={ref}
      tabIndex={tabIndex}
    >
      {children}
    </p>
  );
}

export default function AsyncState({
  state,
  onRetry,
  children,
  loadingMessage = 'Loading…',
  emptyMessage = 'Nothing to show yet.',
  errorMessage = 'Something went wrong. Please try again.',
  successMessage,
}) {
  const statusRef = useRef(null);
  const messages = {
    loading: loadingMessage,
    empty: emptyMessage,
    error: errorMessage,
    success: successMessage,
  };
  const tones = { error: 'error', success: 'success' };

  function handleRetry(event) {
    const { currentTarget } = event;
    if (currentTarget === currentTarget.ownerDocument.activeElement) {
      statusRef.current?.focus();
    }
    onRetry(event);
  }

  return (
    <div className="async-state">
      <LiveStatus tone={tones[state]} ref={statusRef} tabIndex={onRetry ? -1 : undefined}>
        {messages[state]}
      </LiveStatus>
      {state === 'success' && children}
      {state === 'error' && onRetry && (
        <Button variant="secondary" onClick={handleRetry}>Retry</Button>
      )}
    </div>
  );
}
