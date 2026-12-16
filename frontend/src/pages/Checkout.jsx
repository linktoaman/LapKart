import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Field, LiveStatus } from '../components/AsyncState.jsx';
import { detailFields, useCart } from '../state/cart.js';
import { CartRecoveryLink } from './Cart.jsx';

export function CheckoutProgress({ step }) {
  return (
    <ol className="commerce-progress" aria-label="Checkout progress">
      <li aria-current={step === 1 ? 'step' : undefined}>Fictional details</li>
      <li aria-current={step === 2 ? 'step' : undefined}>Review and payment</li>
    </ol>
  );
}

function fieldError(value, maxLength) {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) {
    return 'This field is required.';
  }
  if (/[\p{C}\p{Z}]/u.test(trimmed.replaceAll(' ', '')) || trimmed.length > maxLength) {
    return `Use up to ${maxLength} printable characters.`;
  }
  return null;
}

export default function Checkout() {
  const { cart, cartError, pending, checkout, updateDetails, requestReview } = useCart();
  const { details, attempt, notice } = checkout;
  const navigate = useNavigate();
  const prefix = useId();
  const form = useRef(null);
  const [validation, setValidation] = useState(null);
  const blocked = cartError || !cart?.lines.length || cart.lines.some((line) => !line.available);

  useEffect(() => {
    if (validation) {
      form.current?.elements.namedItem(validation.firstInvalid)?.focus();
    }
  }, [validation]);

  function submit(event) {
    event.preventDefault();
    if (pending || blocked || attempt) {
      return;
    }
    const firstInvalid = detailFields.find(({ name, maxLength }) => fieldError(details[name], maxLength));
    if (firstInvalid) {
      setValidation({ firstInvalid: firstInvalid.name });
      return;
    }
    const trimmed = Object.fromEntries(detailFields.map(({ name }) => [name, details[name].trim()]));
    requestReview(trimmed, () => {
      if (form.current) {
        navigate('/checkout/review');
      }
    });
  }

  function fillSample() {
    updateDetails(Object.fromEntries(detailFields.map(({ name, sample }) => [name, sample])));
  }

  return (
    <section className="storefront-stack commerce-checkout" aria-labelledby="page-title">
      <CheckoutProgress step={1} />
      <header>
        <p className="eyebrow">Step 1 of 2</p>
        <h1 id="page-title" tabIndex={-1}>Fictional details</h1>
        <p>Use invented details only. All fields are required; nothing will be delivered.</p>
      </header>
      {attempt ? <CartRecoveryLink /> : (
        <form className="card commerce-stack" ref={form} onSubmit={submit} noValidate autoComplete="off">
          <div>
            <Button variant="secondary" disabled={Boolean(pending)} onClick={fillSample}>
              Fill with fictional sample details
            </Button>
          </div>
          {detailFields.map(({ name, label, maxLength }) => (
            <Field key={name} id={`${prefix}-${name}`} name={name} label={label} required
              maxLength={maxLength} value={details[name] ?? ''} disabled={Boolean(pending)}
              error={validation ? fieldError(details[name], maxLength) : undefined}
              onChange={(event) => updateDetails({ ...details, [name]: event.target.value })}
            />
          ))}
          <LiveStatus tone={notice === 'quote_error' || blocked ? 'error' : 'neutral'}>
            {pending === 'quote' && 'Preparing your review…'}
            {!pending && !cart && !cartError && 'Loading your cart…'}
            {!pending && blocked && (cart || cartError) && 'Return to your cart to check the items before continuing.'}
            {!pending && notice === 'cart_changed' && !blocked && 'The cart changed. Review the current items and total again.'}
            {!pending && notice === 'quote_error' && 'We could not prepare the review. Please try again.'}
          </LiveStatus>
          <div className="storefront-actions">
            {!pending && <Link className="button button--secondary" to="/cart">Back to cart</Link>}
            <Button type="submit" aria-disabled={Boolean(pending || blocked)}>Review order</Button>
          </div>
        </form>
      )}
    </section>
  );
}
