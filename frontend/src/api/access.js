import { ApiError, createApiClient } from './client.js';

const accessPath = '/api/v1/access';
const publicRequest = createApiClient();
const redeemRequest = createApiClient({ expectRedirect: true });

export const STAFF_SIGN_IN_URL = `${accessPath}/admin/sign-in`;

export async function getSession(signal) {
  const session = await publicRequest(`${accessPath}/session`, { signal });
  if (session?.role === null) {
    return null;
  }
  if (
    (session?.role === 'shopper' || session?.role === 'admin')
    && typeof session.csrf_token === 'string' && session.csrf_token.length > 0
  ) {
    return { role: session.role, csrfToken: session.csrf_token };
  }
  throw new ApiError('LapKart returned an unexpected session.');
}

export function requestShopperLink(email) {
  return publicRequest(`${accessPath}/shopper/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
}

export function redeemShopperLink(credential, signal) {
  return redeemRequest(`${accessPath}/shopper/redeem`, {
    method: 'POST',
    body: new URLSearchParams({ credential }),
    signal,
  });
}

export function signOut(csrfToken) {
  return publicRequest(`${accessPath}/sign-out`, {
    method: 'POST',
    headers: { 'X-CSRF-Token': csrfToken },
  });
}
