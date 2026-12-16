import { useEffect, useRef } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useLocation } from 'react-router-dom';
import AppShell from './components/AppShell.jsx';
import { Button, Card } from './components/AsyncState.jsx';
import AppRoutes from './routes.jsx';

function RouteError({ resetErrorBoundary }) {
  const headingRef = useRef(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <Card>
      <h1 ref={headingRef} tabIndex={-1}>This page could not load</h1>
      <p>Try again, or choose another page from the navigation.</p>
      <Button onClick={resetErrorBoundary}>Try again</Button>
    </Card>
  );
}

export default function App() {
  const { pathname } = useLocation();

  return (
    <AppShell>
      <ErrorBoundary key={pathname} FallbackComponent={RouteError}>
        <AppRoutes />
      </ErrorBoundary>
    </AppShell>
  );
}
