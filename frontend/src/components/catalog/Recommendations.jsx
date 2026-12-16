import { useId, useRef, useState } from 'react';
import { productsPath, useCatalogRequest } from '../../api/catalog.js';
import {
  loadRecommendations, loadVerifiedPairs, useComparisonRequest,
} from '../../api/comparison.js';
import AsyncState, { Button } from '../AsyncState.jsx';
import ProductCard from './ProductCard.jsx';

export default function Recommendations({ laptop, returnTo }) {
  const headingId = useId();
  const { data, state, retry } = useComparisonRequest(loadRecommendations, laptop.id);
  const laptopContext = { id: laptop.id, name: laptop.name, returnTo };

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId}>Compatible accessories</h2>
      <AsyncState state={data?.length === 0 ? 'empty' : state} onRetry={retry}
        loadingMessage="Checking for verified accessories…"
        errorMessage="We could not load compatible accessories. Please try again."
        emptyMessage="There are no verified recommendations for this laptop."
      >
        <ul className="storefront-grid storefront-list">
          {data?.map(({ product, reason }) => (
            <li key={product.id} className="recommendation-item">
              <ProductCard product={product} laptopContext={laptopContext}
                compatibilityReason={reason}
              />
            </li>
          ))}
        </ul>
      </AsyncState>
    </section>
  );
}

function LaptopPicker({ selected, onSelect }) {
  const [page, setPage] = useState(1);
  const id = useId();
  const selectRef = useRef(null);
  const criteria = { page: String(page) };
  const { data, state, retry } = useCatalogRequest(productsPath('laptop', criteria));
  const laptops = data?.items ?? [];
  const showCurrent = selected && !laptops.some((laptop) => laptop.id === selected.id);

  function change(event) {
    const nextId = event.target.value;
    onSelect(laptops.find((laptop) => laptop.id === nextId)
      ?? (nextId === selected?.id ? selected : null));
  }

  function changePage(nextPage) {
    selectRef.current?.focus();
    setPage(nextPage);
  }

  return (
    <>
      <div className="field catalog-select">
        <label htmlFor={id}>Choose a laptop</label>
        <select id={id} ref={selectRef} value={selected?.id ?? ''} onChange={change}>
          <option value="">Select a laptop</option>
          {showCurrent && <option value={selected.id}>{selected.name}</option>}
          {laptops.map(({ id: laptopId, name }) => (
            <option key={laptopId} value={laptopId}>{name}</option>
          ))}
        </select>
      </div>
      <AsyncState state={data?.total === 0 ? 'empty' : state} onRetry={retry}
        loadingMessage="Loading laptops…"
        errorMessage="We could not load the laptop list."
        emptyMessage="There are no published laptops to choose from."
      />
      {(page > 1 || data?.total > data?.page_size) && (
        <div className="storefront-actions" role="group" aria-label="Laptop list pages">
          <Button variant="secondary" disabled={page === 1}
            onClick={() => changePage(page - 1)}
          >Previous laptops</Button>
          <span>Page {page}</span>
          <Button variant="secondary" disabled={!data || page * data.page_size >= data.total}
            onClick={() => changePage(page + 1)}
          >Next laptops</Button>
        </div>
      )}
    </>
  );
}

function CompatibilityResult({ laptopId, accessoryId }) {
  const { data, state, retry } = useComparisonRequest(loadVerifiedPairs, laptopId);
  const match = data?.find(({ id }) => id === accessoryId);

  return (
    <AsyncState state={data && !match ? 'empty' : state} onRetry={retry}
      loadingMessage="Checking this laptop and accessory…"
      errorMessage="We could not check compatibility. Please try again."
      emptyMessage="Compatibility is not verified for this pair. Check the specifications."
      successMessage={match && `Verified match: ${match.reason}`}
    />
  );
}

export function AccessoryCompatibility({ accessory, laptopContext }) {
  const [selected, setSelected] = useState(laptopContext ?? null);
  const headingId = useId();

  return (
    <section className="card accessory-compatibility" aria-labelledby={headingId}>
      <h2 id={headingId}>Check laptop compatibility</h2>
      <LaptopPicker selected={selected} onSelect={setSelected} />
      {selected && (
        <CompatibilityResult key={selected.id} laptopId={selected.id} accessoryId={accessory.id} />
      )}
    </section>
  );
}
