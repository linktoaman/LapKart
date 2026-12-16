import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { priceLabel, productRoute } from '../api/catalog.js';
import { loadComparison, useComparisonRequest } from '../api/comparison.js';
import AsyncState, { Button } from '../components/AsyncState.jsx';
import CartActions from '../components/CartActions.jsx';
import { ProductArt, StockLabel } from '../components/catalog/ProductCard.jsx';
import { useCompare } from '../state/compare.js';

function rowValue({ key, values, unit }, product, index) {
  const value = values[index];
  if (key === 'price_minor') {
    return priceLabel(value, product.currency);
  }
  if (value == null || value === '') {
    return 'Unavailable';
  }
  if (Array.isArray(value)) {
    return value.length ? value.join(', ') : 'None';
  }
  return unit ? `${value} ${unit}` : value;
}

function CompareProduct({ product, onRemove }) {
  const { id, name, images } = product;
  const [image] = images;
  return (
    <div className="compare-product">
      <ProductArt key={image?.id} product={product} image={image} />
      <Link to={productRoute(id)} state={{ returnTo: '/compare' }}>{name}</Link>
      <StockLabel stock={product.stock} />
      <CartActions product={product} />
      <Button variant="secondary" aria-label={`Remove ${name} from comparison`}
        onClick={() => onRemove(id)}
      >Remove</Button>
    </div>
  );
}

function ComparisonTable({ products, rows, onRemove }) {
  return (
    <div className="compare-scroll" role="region" aria-label="Laptop comparison table"
      tabIndex={0}
    >
      <table className="compare-table">
        <thead>
          <tr>
            <th scope="col">Specification</th>
            {products.map((product) => (
              <th key={product.id} scope="col">
                <CompareProduct product={product} onRemove={onRemove} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              {products.map((product, index) => (
                <td key={product.id}>{rowValue(row, product, index)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Compare() {
  const compare = useCompare();
  const ids = compare?.ids ?? [];
  const dispatch = compare?.dispatch;
  const headingRef = useRef(null);
  const query = new URLSearchParams(ids.map((id) => ['ids', id])).toString();
  const { data, state, retry } = useComparisonRequest(loadComparison, query);
  const removed = data?.removed;
  const shortlistState = removed ? 'loading' : state;

  useEffect(() => {
    if (removed) {
      dispatch?.({ type: 'reconcile', ids: removed });
    }
  }, [dispatch, removed]);

  function remove(id) {
    headingRef.current?.focus();
    dispatch?.({ type: 'remove', id });
  }

  return (
    <section className="storefront-stack" aria-labelledby="page-title">
      <header>
        <p className="eyebrow">Your shortlist</p>
        <h1 id="page-title" ref={headingRef} tabIndex={-1}>Compare laptops</h1>
        <p className="muted">{ids.length} of 3 laptops selected</p>
      </header>
      <div className="storefront-actions">
        <Link className="button button--secondary" to="/catalog">Browse laptops</Link>
      </div>
      <AsyncState state={ids.length ? shortlistState : 'empty'} onRetry={retry}
        emptyMessage="Your shortlist is empty. Browse laptops and select up to three to compare."
        loadingMessage="Loading your shortlist…"
        errorMessage="We could not load your shortlist. Your selection has been kept."
      >
        {data?.products?.length === 1 && (
          <div className="card compare-single">
            <p>Add at least one more laptop to compare specifications side by side.</p>
            <CompareProduct product={data.products[0]} onRemove={remove} />
          </div>
        )}
        {data?.rows && <ComparisonTable {...data} onRemove={remove} />}
      </AsyncState>
    </section>
  );
}
