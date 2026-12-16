import { Link } from 'react-router-dom';
import { curatedRoute, productRoute, useCatalogRequest } from '../api/catalog.js';
import AsyncState from '../components/AsyncState.jsx';
import ProductCard, { LaptopArt } from '../components/catalog/ProductCard.jsx';

function CuratedLinks({ entries, filter, emptyMessage }) {
  const links = entries.map(({ name, url }) => ({ name, to: curatedRoute(url, filter) }))
    .filter(({ to }) => to);

  if (!links.length) {
    return <p className="muted">{emptyMessage}</p>;
  }

  return (
    <ul className="storefront-actions storefront-list">
      {links.map(({ name, to }) => (
        <li key={to}>
          <Link className="button button--secondary" to={to}>{name}</Link>
        </li>
      ))}
    </ul>
  );
}

function HomeSections({ data }) {
  const { featured_products: featured, popular_brands: brands, categories, offers } = data;
  const featuredProducts = featured.filter(({ published }) => published);
  const promotions = offers.map((offer) => ({
    ...offer,
    listings: offer.products.filter(({ published }) => published),
  })).filter(({ listings, products, details }) => listings.length || (!products.length && details));

  return (
    <div className="storefront-stack">
      <section aria-labelledby="featured-title">
        <h2 id="featured-title">Featured products</h2>
        {featuredProducts.length ? (
          <div className="storefront-grid">
            {featuredProducts.map((product) => (
              <ProductCard key={product.id} product={product} returnTo="/" />
            ))}
          </div>
        ) : <p className="muted">No featured products are available right now.</p>}
      </section>
      <section aria-labelledby="brands-title">
        <h2 id="brands-title">Popular brands</h2>
        <CuratedLinks entries={brands} filter="brand" emptyMessage="No popular brands to browse yet." />
      </section>
      <section aria-labelledby="offers-title">
        <h2 id="offers-title">Promotional offers</h2>
        {promotions.length ? (
          <div className="storefront-grid">
            {promotions.map(({ id, title, details, listings }) => (
              <article className="card storefront-promotion" key={id}>
                <h3>{title}</h3>
                {details && (
                  <details>
                    <summary>Offer details</summary>
                    <p>{details}</p>
                  </details>
                )}
                {listings.length > 0 && (
                  <ul className="storefront-actions storefront-list">
                    {listings.map((product) => (
                      <li key={product.id}>
                        <Link
                          className="button button--secondary"
                          to={productRoute(product.id)}
                          state={{ returnTo: '/' }}
                        >
                          {product.name}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </div>
        ) : <p className="muted">No promotional offers are available right now.</p>}
      </section>
      <section aria-labelledby="categories-title">
        <h2 id="categories-title">Shop by category</h2>
        <CuratedLinks entries={categories} filter="category" emptyMessage="No categories to browse yet." />
      </section>
    </div>
  );
}

export default function Home({ children }) {
  const { state, data, retry } = useCatalogRequest('/api/v1/home');

  return (
    <div className="storefront-stack">
      <section className="storefront-hero" aria-labelledby="page-title">
        <div>
          <p className="eyebrow">Shopper home</p>
          <h1 id="page-title" tabIndex={-1}>Welcome to LapKart</h1>
          <p>Find a laptop for work, study, or everyday life and explore accessories to go with it.</p>
          <div className="storefront-actions">
            <Link className="button button--secondary" to="/catalog">Browse laptops</Link>
            <Link className="button storefront-hero-link" to="/accessories">Browse accessories</Link>
          </div>
        </div>
        <div className="storefront-hero-art"><LaptopArt /></div>
      </section>
      <AsyncState
        state={state}
        onRetry={retry}
        loadingMessage="Loading the storefront…"
        errorMessage="The storefront could not be loaded."
      >
        {data && <HomeSections data={data} />}
      </AsyncState>
      {children}
    </div>
  );
}
