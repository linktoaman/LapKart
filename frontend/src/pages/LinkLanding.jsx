import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getSession, redeemShopperLink } from '../api/access.js';
import { Button, Card, LiveStatus } from '../components/AsyncState.jsx';

const unusableLink = 'This sign-in link is invalid, expired, or already used.';

export default function LinkLanding({ onShopperSignIn }) {
  const { hash, pathname, search } = useLocation();
  const navigate = useNavigate();
  const [credential, setCredential] = useState(() => /^[\w-]{43}$/.test(hash.slice(1))
    ? hash.slice(1) : null);
  const [redeemed, setRedeemed] = useState(false);
  const [state, setState] = useState('idle');
  const requestRef = useRef(null);
  const canContinue = Boolean(credential) || (redeemed && state !== 'unavailable');

  useLayoutEffect(() => {
    if (hash && window.location.hash === hash) {
      window.history.replaceState(window.history.state, '', `${pathname}${search}`);
    }
  }, [hash, pathname, search]);

  useEffect(() => () => requestRef.current?.abort(), []);

  async function continueSignIn() {
    if (!canContinue || requestRef.current) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    requestRef.current = controller;
    setState('pending');
    try {
      if (credential) {
        try {
          await redeemShopperLink(credential, signal);
        } catch (error) {
          if (!signal.aborted) {
            if ([401, 403, 422].includes(error.status)) {
              setCredential(null);
              setState('invalid');
            } else {
              setState('error');
            }
          }
          return;
        }
        setCredential(null);
        setRedeemed(true);
      }
      const session = await getSession(signal);
      if (!signal.aborted) {
        if (session?.role === 'shopper') {
          onShopperSignIn(session);
          navigate('/', { replace: true });
        } else {
          setState('unavailable');
        }
      }
    } catch {
      if (!signal.aborted) {
        setState('error');
      }
    } finally {
      requestRef.current = null;
    }
  }

  const pending = state === 'pending';
  const failed = state === 'error' || !canContinue;
  const continueLabel = redeemed ? 'Retry session check' : 'Continue';
  let message = 'Select Continue to sign in with your invitation.';
  if (pending) {
    message = 'Signing in…';
  } else if (state === 'error') {
    message = 'We could not complete sign-in. Try again or request a fresh link.';
  } else if (state === 'unavailable') {
    message = 'We could not recover your shopper session. Request a fresh link to sign in.';
  } else if (!canContinue) {
    message = unusableLink;
  }

  return (
    <section className="access-panel" aria-labelledby="page-title">
      <Card>
        <p className="eyebrow">Invited shopper sign-in</p>
        <h1 id="page-title" tabIndex={-1}>Continue to LapKart</h1>
        <LiveStatus tone={failed ? 'error' : 'neutral'}>
          {message}
        </LiveStatus>
        <div className="access-actions">
          {canContinue && (
            <Button disabled={pending} onClick={continueSignIn}>
              {pending ? 'Signing in…' : continueLabel}
            </Button>
          )}
          <Link className="button button--secondary" to="/sign-in" replace>
            Request a fresh link
          </Link>
        </div>
      </Card>
    </section>
  );
}
