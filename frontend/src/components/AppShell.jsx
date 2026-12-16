import { useEffect, useEffectEvent, useRef } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { orderRoute } from '../api/orders.js';
import { CartContext, useCart, useCartState } from '../state/cart.js';
import { CompareContext, useCompare, useCompareState } from '../state/compare.js';

function CompareLink() {
  const { ids } = useCompare();
  return <NavLink to="/compare" end>Compare ({ids.length})</NavLink>;
}

function CartProvider({ children }) {
  const cart = useCartState();
  const { orderId } = cart.checkout;
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const previousPath = useRef(pathname);
  const showConfirmation = useEffectEvent((id) => {
    navigate(`${orderRoute(id)}/confirmation`, { replace: true });
  });
  const dismissConfirmation = useEffectEvent((id) => cart.dismissConfirmation(id));

  useEffect(() => {
    if (orderId) {
      showConfirmation(orderId);
    }
  }, [orderId]);

  useEffect(() => {
    const confirmationPath = orderId && `${orderRoute(orderId)}/confirmation`;
    if (confirmationPath && previousPath.current === confirmationPath && pathname !== confirmationPath) {
      dismissConfirmation(orderId);
    }
    previousPath.current = pathname;
  }, [orderId, pathname]);

  return <CartContext value={cart}>{children}</CartContext>;
}

function CartLink() {
  const { cart } = useCart();
  const quantity = cart?.lines.reduce((sum, line) => sum + line.quantity, 0);
  return <NavLink to="/cart" end>{quantity === undefined ? 'Cart' : `Cart (${quantity})`}</NavLink>;
}

function CompareNotice() {
  const { notice, noticeVersion } = useCompare();
  return (
    <p className="compare-notice" role="status" aria-atomic="true">
      {notice && <span key={noticeVersion}>{notice}</span>}
    </p>
  );
}

function Brand() {
  return (
    <Link className="brand" to="/">
      <span className="brand-mark" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          focusable="false"
        >
          <path d="M5 16V6h14v10M5 16l-2 3h18l-2-3H5" />
          <path d="M10 13l1.5-1.5L13 13l2-2" />
        </svg>
      </span>
      LapKart
    </Link>
  );
}

export default function AppShell({ children }) {
  const compare = useCompareState();
  const { pathname } = useLocation();
  const previousPath = useRef(pathname);
  const mainRef = useRef(null);

  useEffect(() => {
    if (previousPath.current !== pathname) {
      previousPath.current = pathname;
      const main = mainRef.current;
      const heading = main?.querySelector('h1[tabindex="-1"]');
      (heading ?? main)?.focus();
    }
  }, [pathname]);

  return (
    <CompareContext value={compare}>
      <CartProvider>
        <ShellLayout mainRef={mainRef}>{children}</ShellLayout>
      </CartProvider>
    </CompareContext>
  );
}

function ShellLayout({ mainRef, children }) {
  function skipToMain(event) {
    event.preventDefault();
    mainRef.current?.focus();
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content" onClick={skipToMain}>Skip to main content</a>
      <header className="topbar">
        <div className="container topbar-inner">
          <Brand />
          <nav className="primary-nav" aria-label="Primary navigation">
            <NavLink to="/" end>Home</NavLink>
            <CompareLink />
            <CartLink />
            <NavLink to="/admin">Admin Dashboard</NavLink>
          </nav>
        </div>
      </header>

      <aside className="pilot-notice" aria-label="Pilot notice">
        <div className="container notice-inner">
          <strong>Retail pilot</strong>
          <span>Orders are simulated. No payments or shipments take place.</span>
        </div>
      </aside>

      <main className="container page-content" id="main-content" ref={mainRef} tabIndex={-1}>
        {children}
        <CompareNotice />
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <span className="footer-brand">LapKart</span>
          <span>Retail pilot · No real purchases or fulfillment</span>
        </div>
      </footer>
    </div>
  );
}
