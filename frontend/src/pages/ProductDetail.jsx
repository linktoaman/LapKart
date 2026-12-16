import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { catalogRoute, priceLabel, productRoute, useCatalogRequest } from '../api/catalog.js';
import AsyncState, { Button } from '../components/AsyncState.jsx';
import { CompareToggle, ProductArt, StockLabel } from '../components/catalog/ProductCard.jsx';
import Recommendations, { AccessoryCompatibility } from '../components/catalog/Recommendations.jsx';
import { useCompare } from '../state/compare.js';

const laptopSpecs = [
  ['processor', 'Processor'], ['ram_gb', 'RAM', 'GB'], ['storage_gb', 'Storage', 'GB'],
  ['screen_inches', 'Screen size', 'in'], ['width_mm', 'Width', 'mm'],
  ['depth_mm', 'Depth', 'mm'], ['thickness_mm', 'Thickness', 'mm'],
];
const accessorySpecs = [
  ['max_screen_inches', 'Maximum screen size', 'in'], ['max_width_mm', 'Maximum width', 'mm'],
  ['max_depth_mm', 'Maximum depth', 'mm'], ['max_thickness_mm', 'Maximum thickness', 'mm'],
  ['required_capabilities', 'Required capabilities'],
];

function specValue(value, unit) {
  if (value == null || value === '') {
    return 'Unavailable';
  }
  if (Array.isArray(value)) {
    return value.length ? value.join(', ') : 'None';
  }
  return unit ? `${value} ${unit}` : value;
}

function Gallery({ product }) {
  const [selectedId, setSelectedId] = useState(null);
  const { images } = product;
  const image = images.find(({ id }) => id === selectedId) ?? images[0];

  return (
    <section className="card product-gallery" aria-label="Product gallery">
      <ProductArt key={image?.id ?? ''} product={product} image={image} eager />
      {images.length > 1 && (
        <div className="storefront-actions" role="group" aria-label="Select a product image">
          {images.map(({ id, alt }, index) => (
            <Button key={id} variant="secondary" aria-pressed={id === image.id}
              aria-label={`Image ${index + 1}: ${alt || product.name}`}
              onClick={() => setSelectedId(id)}
            >Image {index + 1}</Button>
          ))}
        </div>
      )}
    </section>
  );
}

function ProductInfo({
  product, renderCompare, renderCart, renderRecommendations, laptopContext, returnTo,
}) {
  const {
    brand, model, category, description, specs, stock, currency, price_minor: price, type,
  } = product;
  const rows = [
    ['Brand', brand], ['Model', model], ['Category', category],
    ...(type === 'accessory' ? accessorySpecs : laptopSpecs).map(([key, label, unit]) => [
      label, specs[key], unit,
    ]),
    ['Capabilities', specs.capabilities],
  ];

  return (
    <>
      <div className="product-detail-layout">
        <Gallery product={product} />
        <section className="card product-detail-panel" aria-labelledby="specifications-title">
          <div className="product-card__purchase">
            <strong>{priceLabel(price, currency)}</strong>
            <StockLabel stock={stock} />
          </div>
          <p>{description || 'Description unavailable.'}</p>
          <div className="storefront-actions">
            {(stock > 0 && renderCart?.(product)) || (
              <Button disabled>Add to cart</Button>
            )}
            {renderCompare ? renderCompare(product) : <CompareToggle product={product} />}
          </div>
          {stock > 0 && !renderCart && <p className="muted">Cart is not available yet.</p>}
          <h2 id="specifications-title">Specifications</h2>
          <dl>
            {rows.map(([label, value, unit]) => (
              <div key={label}><dt>{label}</dt><dd>{specValue(value, unit)}</dd></div>
            ))}
          </dl>
        </section>
      </div>
      {renderRecommendations ? renderRecommendations(product) : (
        type === 'laptop'
          ? <Recommendations laptop={product} returnTo={returnTo} />
          : <AccessoryCompatibility accessory={product} laptopContext={laptopContext} />
      )}
    </>
  );
}

function returnPath(savedPath, type) {
  if (savedPath === '/' || savedPath === '/compare' || (typeof savedPath === 'string'
    && /^\/(catalog|accessories)(?:\?|$)/.test(savedPath))) {
    return savedPath;
  }
  return catalogRoute(type);
}

export default function ProductDetail({ renderCompare, renderCart, renderRecommendations }) {
  const { id } = useParams();
  const { state: navigationState } = useLocation();
  const dispatch = useCompare()?.dispatch;
  const { data, error, state, retry } = useCatalogRequest(`/api/v1${productRoute(id)}`);
  const product = data?.published ? data : null;
  const removed = error?.status === 404 || error?.status === 422 || (state === 'success' && !product);
  const context = navigationState?.laptopContext;
  const laptopContext = typeof context?.id === 'string' && /^[\w-]{1,64}$/.test(context.id)
    && typeof context.name === 'string' ? context : null;
  const to = laptopContext ? productRoute(laptopContext.id)
    : returnPath(navigationState?.returnTo, product?.type);
  let backLabel = 'Back to laptops';
  if (laptopContext) {
    backLabel = `Back to ${laptopContext.name}`;
  } else if (to === '/') {
    backLabel = 'Back to home';
  } else if (to === '/compare') {
    backLabel = 'Back to comparison';
  } else if (to.startsWith('/accessories')) {
    backLabel = 'Back to accessories';
  }
  const heading = removed ? 'Product unavailable' : (product?.name ?? 'Product details');

  useEffect(() => {
    if (removed) {
      dispatch?.({ type: 'reconcile', ids: [id] });
    }
  }, [dispatch, id, removed]);

  return (
    <div className="storefront-stack product-detail">
      <nav className="storefront-actions" aria-label="Return navigation">
        <Link className="button button--secondary" to={to} replace
          state={laptopContext ? { returnTo: laptopContext.returnTo } : undefined}
        >{backLabel}</Link>
        {removed && !navigationState?.returnTo && !laptopContext && (
          <Link to="/accessories">Browse accessories</Link>
        )}
      </nav>
      <header>
        <p className="eyebrow">{product?.brand || product?.category || 'Storefront'}</p>
        <h1 id="page-title" tabIndex={-1}>{heading}</h1>
      </header>
      <AsyncState state={removed ? 'empty' : state} onRetry={removed ? undefined : retry}
        loadingMessage="Loading product details…"
        errorMessage="The product details could not be loaded."
        emptyMessage="This listing is no longer available. Return to browsing to find other products."
      >
        {product && (
          <ProductInfo key={product.id} product={product} renderCompare={renderCompare}
            renderCart={renderCart} renderRecommendations={renderRecommendations}
            laptopContext={laptopContext} returnTo={to}
          />
        )}
      </AsyncState>
    </div>
  );
}
