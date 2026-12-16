import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { priceLabel, productRoute, useCatalogRequest } from '../api/catalog.js';
import { itemMessage } from '../api/commerce.js';
import AsyncState, { Button, Field, LiveStatus } from '../components/AsyncState.jsx';
import OrderSummary from '../components/OrderSummary.jsx';
import { ProductArt } from '../components/catalog/ProductCard.jsx';
import { useCart } from '../state/cart.js';

function parseQuantity(value) {
  const quantity = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(quantity) && quantity > 0 ? quantity : null;
}

function CartLine({ line, currency, draft, onDraft, onRemove, disabled }) {
  const { product_id: id, name, quantity, issue, available } = line;
  const route = productRoute(id);
  const { data: product } = useCatalogRequest(`/api/v1${route}`);
  const label = name ?? `Unavailable item (${id})`;
  const value = draft ?? String(quantity);
  const parsed = parseQuantity(value);
  const [feedback, setFeedback] = useState(null);
  const { changeItem } = useCart();

  async function update(event) {
    event.preventDefault();
    if (disabled || parsed === null) {
      return;
    }
    if (parsed === quantity) {
      onDraft(id, undefined);
      return;
    }
    const result = await changeItem(id, parsed);
    if (result) {
      setFeedback(result.ok ? { message: 'Quantity saved.' } : { error: result.message });
      if (result.ok) {
        onDraft(id, undefined);
      }
    }
  }

  async function remove() {
    const result = await changeItem(id, null);
    if (result?.ok) {
      onRemove(id, label);
    } else if (result) {
      setFeedback({ error: result.message });
    }
  }

  return (
    <li className="card commerce-line">
      <ProductArt product={product ?? { name: label }} image={product?.images?.[0]} />
      <div className="commerce-stack">
        <h2>{product?.published ? <Link to={route}>{label}</Link> : label}</h2>
        <p>{priceLabel(line.unit_price_minor, currency)} each</p>
        <p><strong>Line total:</strong> {priceLabel(line.line_total_minor, currency)}</p>
        <p className={available ? 'stock stock--available' : 'status--error'}>
          {available ? 'In stock' : itemMessage(issue, product?.stock)}
        </p>
        <form className="commerce-quantity" onSubmit={update} noValidate>
          <Field label={`Quantity for ${label}`} inputMode="numeric" value={value} disabled={disabled}
            error={parsed === null ? 'Enter a whole number greater than zero.' : feedback?.error}
            onChange={(event) => {
              const next = event.target.value;
              setFeedback(null);
              onDraft(id, next === String(quantity) ? undefined : next);
            }}
          />
          <div className="storefront-actions">
            <Button type="submit" variant="secondary"
              disabled={disabled || parsed === null || value === String(quantity)}
            >Save quantity</Button>
            <Button variant="secondary" disabled={disabled} aria-label={`Remove ${label} from cart`}
              onClick={remove}
            >Remove</Button>
          </div>
        </form>
        <LiveStatus tone="success">{feedback?.message}</LiveStatus>
      </div>
    </li>
  );
}

export function CartRecoveryLink() {
  return <Link to="/checkout/review">Return to review to check your order status</Link>;
}

export default function Cart() {
  const { cart, cartError, pending, checkout, refreshCart } = useCart();
  const [drafts, setDrafts] = useState({});
  const [notice, setNotice] = useState(null);
  const heading = useRef(null);
  const lines = cart?.lines ?? [];
  const unsaved = lines.some(({ product_id: id, quantity }) => (
    drafts[id] !== undefined && drafts[id] !== String(quantity)
  ));
  const conflicts = lines.some((line) => !line.available);
  const locked = Boolean(pending || checkout.attempt);
  const canContinue = !locked && !cartError && lines.length > 0 && !unsaved && !conflicts;
  let state = 'success';
  if (cartError) {
    state = 'error';
  } else if (!cart) {
    state = 'loading';
  }

  function setDraft(id, value) {
    setDrafts((previous) => ({ ...previous, [id]: value }));
  }

  function removed(id, name) {
    setDraft(id, undefined);
    setNotice(`${name} removed from cart.`);
    heading.current?.focus();
  }

  return (
    <section className="storefront-stack" aria-labelledby="page-title">
      <header>
        <p className="eyebrow">Your selections</p>
        <h1 id="page-title" ref={heading} tabIndex={-1}>Your cart</h1>
      </header>
      <LiveStatus>{notice}</LiveStatus>
      {checkout.notice === 'cart_changed' && (
        <LiveStatus tone="error">The cart changed. Check the items and review the new total.</LiveStatus>
      )}
      {checkout.attempt && <CartRecoveryLink />}
      <AsyncState state={state} onRetry={refreshCart} loadingMessage="Loading your cart…"
        errorMessage="We could not load your cart. Try again to check the current items."
      >
        {lines.length === 0 ? (
          <div className="card commerce-stack">
            <p>Your cart is empty.</p>
            <div className="storefront-actions">
              <Link className="button button--secondary" to="/catalog">Browse laptops</Link>
              <Link className="button button--secondary" to="/accessories">Browse accessories</Link>
            </div>
          </div>
        ) : (
          <div className="commerce-layout">
            <ul className="commerce-lines" aria-label="Cart items">
              {lines.map((line) => (
                <CartLine key={line.product_id} line={line} currency={cart.currency}
                  draft={drafts[line.product_id]} onDraft={setDraft} onRemove={removed} disabled={locked}
                />
              ))}
            </ul>
            <OrderSummary breakdown={cart}>
              {unsaved && <p>Fix or save quantity changes before continuing.</p>}
              {conflicts && <p>Resolve unavailable items before continuing.</p>}
              {canContinue ? <Link className="button button--primary" to="/checkout">Continue to checkout</Link>
                : <Button disabled>Continue to checkout</Button>}
            </OrderSummary>
          </div>
        )}
      </AsyncState>
    </section>
  );
}
