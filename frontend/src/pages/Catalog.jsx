import { useRef } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  catalogCriteria, priceLabel, PRODUCT_FILTERS, productsPath, useCatalogRequest,
} from '../api/catalog.js';
import AsyncState, { Button, Field } from '../components/AsyncState.jsx';
import Filters, { filterLabel } from '../components/catalog/Filters.jsx';
import ProductCard from '../components/catalog/ProductCard.jsx';

function LaptopSearch({ query, onChange }) {
  function search(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onChange({ q: fields.get('query').trim() });
  }

  return (
    <form className="catalog-search" role="search" onSubmit={search}>
      <Field label="Search by model or brand" name="query" type="search"
        placeholder="Enter a laptop model or brand" defaultValue={query} maxLength={128}
      />
      <Button type="submit">Search</Button>
    </form>
  );
}

function ActiveFilters({ criteria, currency, onChange, onClear }) {
  const entries = [...criteria].filter(([key]) => key !== 'page');
  if (!entries.length && !criteria.has('page')) {
    return null;
  }

  return (
    <div className="storefront-actions catalog-chips" role="group" aria-label="Active criteria">
      {entries.map(([key, value]) => {
        let displayValue = filterLabel(key, value);
        if (key.endsWith('_minor')) {
          displayValue = currency ? priceLabel(Number(value), currency) : `${value} minor units`;
        }
        const label = `${PRODUCT_FILTERS[key]}: ${displayValue}`;
        return (
          <Button key={key} variant="secondary" aria-label={`Remove ${label}`}
            onClick={() => onChange({ [key]: '' })}
          >
            {label} <span aria-hidden="true">×</span>
          </Button>
        );
      })}
      <Button variant="secondary" onClick={onClear}>Clear all</Button>
    </div>
  );
}

export default function Catalog({ type, renderCardActions }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { pathname, search } = useLocation();
  const resultsHeading = useRef(null);
  const accessory = type === 'accessory';
  const criteria = catalogCriteria(searchParams, type);
  const options = useCatalogRequest(productsPath(type, undefined, 1));
  const { data, state, retry } = useCatalogRequest(productsPath(type, criteria));
  const facets = options.data?.facets;
  const currencies = Object.keys(facets?.price_minor_by_currency ?? {});
  const currency = currencies.length === 1 ? currencies[0] : undefined;
  const query = criteria.get('q') ?? '';
  const total = data?.total ?? 0;
  const [singular, plural] = accessory ? ['accessory', 'accessories'] : ['laptop', 'laptops'];
  const count = `${total} ${total === 1 ? singular : plural}`;

  function updateCriteria(changes) {
    const next = new URLSearchParams(criteria);
    Object.entries(changes).forEach(([key, value]) => {
      if (value) {
        next.set(key, value);
      } else {
        next.delete(key);
      }
    });
    if (next.toString() !== criteria.toString()) {
      next.delete('page');
      setSearchParams(next);
    }
  }

  function goToPage(page) {
    const next = new URLSearchParams(criteria);
    if (page === 1) {
      next.delete('page');
    } else {
      next.set('page', String(page));
    }
    setSearchParams(next);
  }

  function clearCriteria() {
    resultsHeading.current?.focus();
    setSearchParams(new URLSearchParams());
  }

  function removeCriteria(changes) {
    resultsHeading.current?.focus();
    updateCriteria(changes);
  }

  return (
    <div className="storefront-stack catalog-page">
      <header className="catalog-heading">
        <div>
          <p className="eyebrow">Storefront</p>
          <h1 id="page-title" tabIndex={-1}>{accessory ? 'Accessories' : 'Laptops'}</h1>
          <p className="muted">
            {accessory ? 'Find gear for your setup.' : 'Find a laptop that fits your needs.'}
          </p>
        </div>
        <nav className="storefront-actions" aria-label="Storefront navigation">
          <Link to="/">Home</Link>
          {accessory ? <Link to="/catalog">Browse laptops</Link>
            : <Link to="/accessories">Browse accessories</Link>}
        </nav>
      </header>
      {!accessory && <LaptopSearch key={query} query={query} onChange={updateCriteria} />}
      <div className="catalog-layout">
        <Filters accessory={accessory} criteria={criteria} facets={facets ?? data?.facets}
          currency={currency} onChange={updateCriteria} optionsState={options}
        />
        <section className="catalog-results" aria-labelledby="results-title">
          <h2 id="results-title" ref={resultsHeading} tabIndex={-1}>Results</h2>
          <ActiveFilters criteria={criteria} currency={currency} onChange={removeCriteria}
            onClear={clearCriteria}
          />
          <AsyncState state={state} onRetry={retry} successMessage={count}
            loadingMessage={`Loading ${accessory ? 'accessories' : 'laptops'}…`}
            errorMessage="The catalog could not be loaded. Check your filters or try again."
          >
            {data?.items.length > 0 && (
              <div className="storefront-grid">
                {data.items.map((product) => (
                  <ProductCard key={product.id} product={product} returnTo={`${pathname}${search}`}>
                    {renderCardActions?.(product)}
                  </ProductCard>
                ))}
              </div>
            )}
            {data?.items.length === 0 && (
              <div className="card catalog-empty">
                <h3>{total ? 'No products on this page' : 'No matching products'}</h3>
                <p className="muted">
                  {criteria.size ? 'Change your criteria or clear all filters to see more products.'
                    : 'There are no published listings here yet. Check back later.'}
                </p>
              </div>
            )}
            {total > 0 && data && (data.page > 1 || total > data.page_size) && (
              <nav className="storefront-actions catalog-pagination" aria-label="Catalog pages">
                <Button variant="secondary" disabled={data.page <= 1}
                  onClick={() => goToPage(data.page - 1)}
                >Previous page</Button>
                <span>Page {data.page}</span>
                <Button variant="secondary" disabled={data.page * data.page_size >= total}
                  onClick={() => goToPage(data.page + 1)}
                >Next page</Button>
              </nav>
            )}
          </AsyncState>
        </section>
      </div>
    </div>
  );
}
