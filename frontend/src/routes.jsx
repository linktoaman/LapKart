import { useEffect, useState } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import request from './api/client.js';
import AsyncState, { Card } from './components/AsyncState.jsx';
import Access, { StaffAccess } from './pages/Access.jsx';
import Cart from './pages/Cart.jsx';
import Catalog from './pages/Catalog.jsx';
import Checkout from './pages/Checkout.jsx';
import CheckoutReview from './pages/CheckoutReview.jsx';
import Compare from './pages/Compare.jsx';
import Confirmation from './pages/Confirmation.jsx';
import Home from './pages/Home.jsx';
import LinkLanding from './pages/LinkLanding.jsx';
import Orders from './pages/Orders.jsx';
import ProductDetail from './pages/ProductDetail.jsx';
import Tracking from './pages/Tracking.jsx';
import Dashboard from './pages/admin/Dashboard.jsx';
import OrderDetail from './pages/admin/OrderDetail.jsx';
import ProductEditor from './pages/admin/ProductEditor.jsx';
import './components/catalog/catalog.css';
import './styles/commerce.css';

function ServiceStatus() {
  const [state, setState] = useState('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    request('/api/health', { signal: controller.signal }).then((health) => {
      if (!controller.signal.aborted) {
        setState(health?.status === 'ok' ? 'success' : 'error');
      }
    }).catch(() => {
      if (!controller.signal.aborted) {
        setState('error');
      }
    });

    return () => controller.abort();
  }, [attempt]);

  function retry() {
    setState('loading');
    setAttempt((previous) => previous + 1);
  }

  return (
    <section className="card" aria-labelledby="service-status-title">
      <h2 id="service-status-title">Service status</h2>
      <AsyncState
        state={state}
        onRetry={retry}
        loadingMessage="Checking the connection to LapKart…"
        errorMessage="Could not reach the LapKart service."
        successMessage="LapKart service is online"
      />
    </section>
  );
}

function NotFound() {
  return (
    <section className="intro" aria-labelledby="page-title">
      <p className="eyebrow">Page not found</p>
      <h1 id="page-title" tabIndex={-1}>This page is not available</h1>
      <Link className="button button--secondary" to="/">Back to home</Link>
    </section>
  );
}

function RequireRole({ role, access, onRetry }) {
  const { status, session } = access;
  if (status !== 'ready') {
    return (
      <Card>
        <h1 tabIndex={-1}>LapKart access</h1>
        <AsyncState
          state={status}
          loadingMessage="Checking your session…"
          errorMessage="We could not check your session. Please try again."
          onRetry={onRetry}
        />
      </Card>
    );
  }
  if (!session) {
    return <Navigate replace to={role === 'admin' ? '/admin/sign-in' : '/sign-in'} />;
  }
  if (session.role !== role) {
    return <Navigate replace to={session.role === 'admin' ? '/admin' : '/'} />;
  }
  return <Outlet key={session.csrfToken} context={session} />;
}

export default function AppRoutes({ access, onShopperSignIn, onRetrySession }) {
  const { key } = useLocation();
  return (
    <Routes>
      <Route path="/sign-in" element={<Access />} />
      <Route
        path="/sign-in/link"
        element={<LinkLanding key={key} onShopperSignIn={onShopperSignIn} />}
      />
      <Route path="/admin/sign-in" element={<StaffAccess />} />
      <Route element={<RequireRole role="shopper" access={access} onRetry={onRetrySession} />}>
        <Route path="/" element={<Home><ServiceStatus /></Home>} />
        <Route path="/catalog" element={<Catalog type="laptop" />} />
        <Route path="/accessories" element={<Catalog type="accessory" />} />
        <Route path="/compare" element={<Compare />} />
        <Route path="/products/:id" element={<ProductDetail />} />
        <Route path="/cart" element={<Cart />} />
        <Route path="/checkout" element={<Checkout />} />
        <Route path="/checkout/review" element={<CheckoutReview />} />
        <Route path="/orders" element={<Orders key={key} />} />
        <Route path="/orders/:id" element={<Tracking key={key} />} />
        <Route path="/orders/:id/confirmation" element={<Confirmation key={key} />} />
      </Route>
      <Route element={<RequireRole role="admin" access={access} onRetry={onRetrySession} />}>
        <Route path="/admin" element={<Dashboard />} />
        <Route path="/admin/products/new" element={<ProductEditor key="new" />} />
        <Route path="/admin/products/:id" element={<ProductEditor key="edit" />} />
        <Route path="/admin/orders/:id" element={<OrderDetail />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
