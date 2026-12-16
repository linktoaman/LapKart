import { useEffect, useEffectEvent, useRef } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { orderRoute } from '../api/orders.js';
import { CartContext, useCart, useCartSession } from '../state/cart.js';
import { CompareContext, useCompare, useCompareState } from '../state/compare.js';
import { Button } from './AsyncState.jsx';

const homeLinks = [{ to: '/', label: 'Home' }];

function CompareSession({ children }) {
  const compare = useCompareState();
  return <CompareContext value={compare}>{children}</CompareContext>;
}

function CompareLink() {
  const { ids } = useCompare();
  return <NavLink to="/compare" end>Compare ({ids.length})</NavLink>;
}

function CartSession({ csrfToken, children }) {
  const cart = useCartSession(csrfToken);
  const { orderId } = cart.checkout;
  const navigate = useNavigate();
  const showConfirmation = useEffectEvent((id) => {
    navigate(`${orderRoute(id)}/confirmation`, { replace: true });
  });

  useEffect(() => {
    if (orderId) {
      showConfirmation(orderId);
    }
  }, [orderId]);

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

function Brand({ to }) {
  return (
    <Link className="brand" to={to}>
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

export default function AppShell({
  children, role, navigationByRole, onSignOut, signingOut, sessionEpoch, shopperCsrfToken,
}) {
  const { pathname } = useLocation();
  const previousPath = useRef(pathname);
  const mainRef = useRef(null);
  const links = role && Object.hasOwn(navigationByRole ?? {}, role)
    ? navigationByRole[role]
    : homeLinks;

  useEffect(() => {
    if (previousPath.current !== pathname) {
      previousPath.current = pathname;
      const main = mainRef.current;
      const heading = main?.querySelector('h1[tabindex="-1"]');
      (heading ?? main)?.focus();
    }
  }, [pathname]);

  const layout = (
    <ShellLayout links={links} role={role} onSignOut={onSignOut} signingOut={signingOut}
      mainRef={mainRef}
    >
      {children}
    </ShellLayout>
  );

  return (
    <CompareSession key={sessionEpoch}>
      {shopperCsrfToken ? (
        <CartSession key={shopperCsrfToken} csrfToken={shopperCsrfToken}>{layout}</CartSession>
      ) : layout}
    </CompareSession>
  );
}

function ShellLayout({ links, role, onSignOut, signingOut, mainRef, children }) {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className="topbar">
        <div className="container topbar-inner">
          <Brand to={links[0]?.to ?? '/'} />
          <nav className="primary-nav" aria-label="Primary navigation">
            {links.map(({ to, label }) => (
              <NavLink key={to} to={to} end={role !== 'admin'}>{label}</NavLink>
            ))}
            {role === 'shopper' && <CompareLink />}
            {role === 'shopper' && <CartLink />}
            {role === 'shopper' && <NavLink to="/orders">My orders</NavLink>}
            {onSignOut && (
              <Button variant="secondary" onClick={onSignOut} disabled={signingOut}>
                {signingOut ? 'Signing out…' : 'Sign out'}
              </Button>
            )}
          </nav>
        </div>
      </header>

      <aside className="pilot-notice" aria-label="Pilot notice">
        <div className="container notice-inner">
          <strong>Invite-only pilot</strong>
          <span>Orders are simulated. No payments or shipments take place.</span>
        </div>
      </aside>

      <main className="container page-content" id="main-content" ref={mainRef} tabIndex={-1}>
        {children}
        {role === 'shopper' && <CompareNotice />}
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
