import { useId, useState } from 'react';
import { priceFormatter, PRODUCT_FILTERS } from '../../api/catalog.js';
import { Button, Field } from '../AsyncState.jsx';

const laptopFacets = ['brand', 'category', 'processor', 'ram_gb', 'storage_gb'];

export function filterLabel(filter, value) {
  return filter.endsWith('_gb') ? `${value} GB` : value;
}

function FilterSelect({ filter, values, value, onChange }) {
  const id = useId();
  const options = values.map(String);
  const selection = options.find((option) => option.toLowerCase() === value.toLowerCase());
  if (value && !selection) {
    options.unshift(value);
  }
  return (
    <div className="field catalog-select">
      <label htmlFor={id}>{PRODUCT_FILTERS[filter]}</label>
      <select id={id} value={selection ?? value} onChange={(event) => onChange({
        [filter]: event.target.value,
      })}>
        <option value="">Any {PRODUCT_FILTERS[filter].toLowerCase()}</option>
        {options.map((option) => (
          <option key={option} value={option}>{filterLabel(filter, option)}</option>
        ))}
      </select>
    </div>
  );
}

function PriceFilters({ currency, min, max, onChange }) {
  const [error, setError] = useState('');
  const digits = currency ? priceFormatter(currency).resolvedOptions().maximumFractionDigits : 0;
  const factor = 10 ** digits;
  const unit = currency || 'minor units';

  function applyPrices(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const minimum = fields.get('minimum');
    const maximum = fields.get('maximum');
    const minMinor = minimum === '' ? '' : Math.round(Number(minimum) * factor);
    const maxMinor = maximum === '' ? '' : Math.round(Number(maximum) * factor);

    if ([minMinor, maxMinor].some((value) => value !== '' && !Number.isSafeInteger(value))) {
      setError('Enter a smaller price.');
      return;
    }
    if (minMinor !== '' && maxMinor !== '' && minMinor > maxMinor) {
      setError('Minimum price cannot exceed maximum price.');
      return;
    }
    setError('');
    onChange({ min_price_minor: String(minMinor), max_price_minor: String(maxMinor) });
  }

  return (
    <form className="catalog-filter-fields" onSubmit={applyPrices} onChange={() => setError('')}>
      <Field
        name="minimum" label={`Minimum price (${unit})`} type="number"
        min="0" step={1 / factor} defaultValue={min === null ? '' : Number(min) / factor}
      />
      <Field
        name="maximum" label={`Maximum price (${unit})`} type="number"
        min="0" step={1 / factor} defaultValue={max === null ? '' : Number(max) / factor}
      />
      {error && <p role="alert" className="field-error">{error}</p>}
      <Button type="submit" variant="secondary">Apply price</Button>
    </form>
  );
}

export default function Filters({ accessory, criteria, facets, currency, onChange, optionsState }) {
  const fields = accessory ? ['category'] : laptopFacets;
  const min = criteria.get('min_price_minor');
  const max = criteria.get('max_price_minor');

  return (
    <aside className="card catalog-filters" aria-labelledby="catalog-filters-title">
      <h2 id="catalog-filters-title">{accessory ? 'Browse by category' : 'Filters'}</h2>
      {optionsState.state === 'loading' && <p className="muted">Loading filter options…</p>}
      {optionsState.state === 'error' && (
        <div>
          <p role="status">Filter options could not be loaded.</p>
          <Button variant="secondary" onClick={optionsState.retry}>Retry filters</Button>
        </div>
      )}
      <div className="catalog-filter-fields">
        {fields.map((filter) => (
          <FilterSelect
            key={filter} filter={filter} values={facets?.[filter] ?? []}
            value={criteria.get(filter) ?? ''} onChange={onChange}
          />
        ))}
      </div>
      {!accessory && (
        <PriceFilters
          key={`${currency}:${min}:${max}`}
          currency={currency} min={min} max={max} onChange={onChange}
        />
      )}
    </aside>
  );
}
