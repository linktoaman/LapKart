import { useState } from 'react';
import { Link } from 'react-router-dom';
import { imagePath, priceLabel, productRoute } from '../../api/catalog.js';
import { useCompare } from '../../state/compare.js';
import { Button } from '../AsyncState.jsx';

export function LaptopArt({ accessory = false }) {
  return (
    <svg viewBox="0 0 320 188" fill="none" aria-hidden="true" focusable="false">
      <ellipse cx="160" cy="158" rx="110" ry="10" fill="currentColor" opacity="0.16" />
      {accessory ? (
        <g stroke="currentColor" strokeWidth="4">
          <rect x="70" y="73" width="128" height="65" rx="9" />
          <path d="M84 90h100m-100 15h100m-79 15h58" strokeLinecap="round" />
          <rect x="217" y="79" width="37" height="59" rx="18.5" />
          <path d="M235.5 91v13" strokeLinecap="round" />
        </g>
      ) : (
        <g stroke="currentColor" strokeWidth="4" strokeLinejoin="round">
          <rect x="61" y="22" width="198" height="116" rx="10" />
          <rect x="73" y="35" width="174" height="90" rx="4" fill="currentColor" opacity="0.2" />
          <path d="m82 114 48-45 31 28 40-46 36 24M61 138l-24 17h246l-24-17m-119 7h40" />
        </g>
      )}
    </svg>
  );
}

export function ProductArt({ product, image, eager = false }) {
  const [failed, setFailed] = useState(false);
  if (image && !failed) {
    return (
      <div className="product-art">
        <img
          src={imagePath(product.id, image.id)}
          alt={image.alt || product.name}
          loading={eager ? 'eager' : 'lazy'}
          onError={() => setFailed(true)}
        />
      </div>
    );
  }

  return (
    <div className="product-art product-art--fallback">
      <LaptopArt accessory={product.type === 'accessory'} />
      <span>Image unavailable</span>
    </div>
  );
}

export function StockLabel({ stock }) {
  return stock > 0
    ? <span className="stock stock--available">In stock · {stock} available</span>
    : <span className="stock">Out of stock</span>;
}

export function CompareToggle({ product }) {
  const compare = useCompare();
  if (!compare || product.type !== 'laptop') {
    return null;
  }
  const { id, name } = product;
  return (
    <Button variant="secondary" className="button button--secondary compare-toggle"
      aria-label={`Compare ${name}`} aria-pressed={compare.ids.includes(id)}
      onClick={() => compare.dispatch({ type: 'toggle', id, name })}
    >Compare</Button>
  );
}

export default function ProductCard({ product, returnTo, laptopContext, compatibilityReason, children }) {
  const { id, name, type, brand, category, specs, currency, price_minor: price, stock } = product;
  const [image] = product.images;
  const highlights = [
    specs.processor,
    specs.ram_gb && `${specs.ram_gb} GB RAM`,
    specs.storage_gb && `${specs.storage_gb} GB storage`,
    specs.max_screen_inches && `Fits up to ${specs.max_screen_inches} in`,
    ...((type === 'accessory' && specs.capabilities) || []).slice(0, 2),
  ].filter(Boolean);

  return (
    <article className="card product-card">
      <ProductArt key={`${id}/${image?.id ?? ''}`} product={product} image={image} />
      <div>
        <p className="eyebrow">{brand || category || type}</p>
        <h3>{name}</h3>
      </div>
      <p className="muted">{highlights.join(' · ') || category || 'Specifications unavailable'}</p>
      <div className="product-card__purchase">
        <strong>{priceLabel(price, currency)}</strong>
        <StockLabel stock={stock} />
      </div>
      {compatibilityReason && <p><strong>Why it matches:</strong> {compatibilityReason}</p>}
      <div className="storefront-actions">
        <Link
          className="button button--secondary"
          to={productRoute(id)}
          state={{ returnTo, laptopContext }}
          aria-label={`View details for ${name}`}
        >
          View details
        </Link>
        <CompareToggle product={product} />
        {children}
      </div>
    </article>
  );
}
