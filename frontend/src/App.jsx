import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useLocation, useNavigate } from 'react-router-dom';
import { getSession, signOut } from './api/access.js';
import { SESSION_EXPIRED_EVENT } from './api/client.js';
import AppShell from './components/AppShell.jsx';
import { Button, Card, LiveStatus } from './components/AsyncState.jsx';
import AppRoutes from './routes.jsx';

const navigation = {
  guest: [
    { to: '/sign-in', label: 'Shopper sign-in' },
    { to: '/admin/sign-in', label: 'Staff sign-in' },
  ],
  shopper: [{ to: '/', label: 'Home' }],
  admin: [{ to: '/admin', label: 'Admin Dashboard' }],
};

function useSession() {
  const [access, setAccess] = useState({ status: 'loading', session: null });
  const [attempt, setAttempt] = useState(0);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const [signOutStatus, setSignOutStatus] = useState('idle');
  const checkRef = useRef(null);
  const sessionRef = useRef(null);
  const signingOutRef = useRef(false);
  const navigate = useNavigate();

  function updateSession(session) {
    checkRef.current?.abort();
    sessionRef.current = session;
    setAccess({ status: 'ready', session });
    setSignOutStatus('idle');
  }

  function endSession() {
    const role = sessionRef.current?.role;
    if (!role) {
      return;
    }
    updateSession(null);
    setSessionEpoch((previous) => previous + 1);
    navigate(role === 'admin' ? '/admin/sign-in' : '/sign-in', { replace: true });
  }

  const expireSession = useEffectEvent(endSession);
  const applySessionCheck = useEffectEvent((session) => {
    if (!session && sessionRef.current) {
      endSession();
    } else {
      updateSession(session);
    }
  });

  useEffect(() => {
    function expire() {
      expireSession();
    }

    async function checkSession() {
      if (signingOutRef.current) {
        return;
      }
      checkRef.current?.abort();
      const controller = new AbortController();
      checkRef.current = controller;
      try {
        const session = await getSession(controller.signal);
        if (!controller.signal.aborted) {
          applySessionCheck(session);
        }
      } catch {
        if (!controller.signal.aborted) {
          setAccess((previous) => ({ ...previous, status: 'error' }));
        }
      }
    }

    function checkWhenVisible() {
      if (document.visibilityState !== 'hidden') {
        checkSession();
      }
    }

    checkSession();
    const timer = window.setInterval(checkWhenVisible, 60_000);
    document.addEventListener('visibilitychange', checkWhenVisible);
    window.addEventListener('focus', checkSession);
    window.addEventListener(SESSION_EXPIRED_EVENT, expire);
    return () => {
      checkRef.current?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkWhenVisible);
      window.removeEventListener('focus', checkSession);
      window.removeEventListener(SESSION_EXPIRED_EVENT, expire);
    };
  }, [attempt]);

  async function handleSignOut() {
    if (!access.session || signingOutRef.current) {
      return;
    }
    const { csrfToken } = access.session;
    signingOutRef.current = true;
    checkRef.current?.abort();
    setSignOutStatus('pending');
    try {
      await signOut(csrfToken);
      endSession();
    } catch {
      setSignOutStatus('error');
    } finally {
      signingOutRef.current = false;
    }
  }

  function retrySession() {
    setAccess((previous) => ({ ...previous, status: 'loading' }));
    setAttempt((previous) => previous + 1);
  }

  return { access, updateSession, sessionEpoch, signOutStatus, handleSignOut, retrySession };
}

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
  const {
    access, updateSession, sessionEpoch, signOutStatus, handleSignOut, retrySession,
  } = useSession();
  const activeSession = access.status === 'ready' ? access.session : null;
  const shopperCsrfToken = access.session?.role === 'shopper'
    ? access.session.csrfToken : undefined;

  return (
    <AppShell
      sessionEpoch={sessionEpoch}
      shopperCsrfToken={shopperCsrfToken}
      role={activeSession?.role ?? 'guest'}
      navigationByRole={navigation}
      onSignOut={activeSession ? handleSignOut : undefined}
      signingOut={signOutStatus === 'pending'}
    >
      {signOutStatus === 'error' && activeSession && (
        <LiveStatus tone="error">Could not sign out. Please try again.</LiveStatus>
      )}
      <ErrorBoundary key={`${pathname}:${sessionEpoch}`} FallbackComponent={RouteError}>
        <AppRoutes
          access={access}
          onShopperSignIn={updateSession}
          onRetrySession={retrySession}
        />
      </ErrorBoundary>
    </AppShell>
  );
}
