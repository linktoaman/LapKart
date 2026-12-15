import { useEffect, useState } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import request from './api/client.js';
import AsyncState, { Card } from './components/AsyncState.jsx';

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

function PreviewHome() {
  return (
    <>
      <section className="intro" aria-labelledby="page-title">
        <p className="eyebrow">Application preview</p>
        <h1 id="page-title" tabIndex={-1}>Welcome to LapKart</h1>
        <p>A retail pilot for comparing laptops and finding compatible accessories.</p>
      </section>
      <div className="card-grid">
        <Card>
          <h2>Pilot access</h2>
          <p className="muted">This preview is signed out. Sign-in is not available here yet.</p>
        </Card>
        <ServiceStatus />
      </div>
    </>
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

export default function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<PreviewHome />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
