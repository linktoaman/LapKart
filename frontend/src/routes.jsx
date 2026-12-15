import { useEffect, useState } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import request from './api/client.js';
import AsyncState, { Card } from './components/AsyncState.jsx';
import Access, { StaffAccess } from './pages/Access.jsx';
import LinkLanding from './pages/LinkLanding.jsx';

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
    <Card>
      <h2>Service status</h2>
      <AsyncState
        state={state}
        onRetry={retry}
        loadingMessage="Checking the connection to LapKart…"
        errorMessage="Could not reach the LapKart service."
        successMessage="LapKart service is online"
      />
    </Card>
  );
}

function Home() {
  return (
    <>
      <section className="intro" aria-labelledby="page-title">
        <p className="eyebrow">Shopper home</p>
        <h1 id="page-title" tabIndex={-1}>Welcome to LapKart</h1>
        <p>A retail pilot for comparing laptops and finding compatible accessories.</p>
      </section>
      <div className="card-grid">
        <ServiceStatus />
      </div>
    </>
  );
}

function AdminHome() {
  return (
    <section className="intro" aria-labelledby="page-title">
      <p className="eyebrow">Retailer staff</p>
      <h1 id="page-title" tabIndex={-1}>Admin Dashboard</h1>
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
  return <Outlet key={session.csrfToken} />;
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
        <Route path="/" element={<Home />} />
      </Route>
      <Route element={<RequireRole role="admin" access={access} onRetry={onRetrySession} />}>
        <Route path="/admin" element={<AdminHome />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
