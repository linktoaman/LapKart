import { useActionState, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { requestShopperLink, STAFF_SIGN_IN_URL } from '../api/access.js';
import { Button, Card, Field, LiveStatus } from '../components/AsyncState.jsx';

const invalidEmail = 'Enter a valid email address.';

function ShopperRequest() {
  const [email, setEmail] = useState('');
  const [result, submit, pending] = useActionState(async (_, formData) => {
    const address = String(formData.get('email')).trim();
    if (address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      return { email: address, fieldError: invalidEmail };
    }
    try {
      await requestShopperLink(address);
      setEmail('');
      return { acknowledged: true };
    } catch (error) {
      if (error.status === 422) {
        return { email: address, fieldError: invalidEmail };
      }
      return { error: 'We could not send your request. Please try again.' };
    }
  }, {});

  return (
    <form className="access-form" action={submit} noValidate aria-busy={pending}>
      <Field
        label="Email address"
        name="email"
        type="email"
        autoComplete="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={!pending && result.email === email.trim() ? result.fieldError : undefined}
        required
        readOnly={pending}
      />
      <Button type="submit" disabled={pending}>
        {pending ? 'Requesting link…' : 'Request sign-in link'}
      </Button>
      <LiveStatus tone={result.error && !pending ? 'error' : 'neutral'}>
        {pending && 'Requesting a sign-in link…'}
        {!pending && result.error}
        {!pending && result.acknowledged && 'If eligible, you will receive a sign-in link.'}
      </LiveStatus>
    </form>
  );
}

export function StaffAccess() {
  const [params] = useSearchParams();
  const error = params.get('error');

  return (
    <section className="access-panel" aria-labelledby="page-title">
      <Card>
        <p className="eyebrow">Retailer staff</p>
        <h1 id="page-title" tabIndex={-1}>Staff sign-in</h1>
        {error === 'denied' && (
          <p className="status--error" role="alert">
            Staff access was denied. Try signing in with your approved retailer account.
          </p>
        )}
        {error === 'unavailable' && (
          <p className="status--error" role="alert">
            Retailer sign-in is unavailable right now. Please try again later.
          </p>
        )}
        <p>Use your retailer account to open the Admin Dashboard.</p>
        <div className="access-actions">
          <a className="button button--primary" href={STAFF_SIGN_IN_URL}>
            Sign in with retailer
          </a>
          <Link className="button button--secondary" to="/sign-in">Return to shopper sign-in</Link>
        </div>
      </Card>
    </section>
  );
}

export default function Access() {
  return (
    <section className="access-hero" aria-labelledby="page-title">
      <div>
        <p className="eyebrow">The LapKart pilot</p>
        <h1 id="page-title" tabIndex={-1}>Find the right fit</h1>
        <p>Find a laptop that fits how you work, learn, and create, and accessories that go with it.</p>
      </div>
      <Card>
        <h2>Invited shopper sign-in</h2>
        <p>Enter your email address to request a personal sign-in link.</p>
        <ShopperRequest />
        <Link to="/admin/sign-in">Retailer staff sign-in</Link>
      </Card>
    </section>
  );
}
