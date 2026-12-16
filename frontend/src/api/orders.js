import { useEffect, useState } from 'react';
import request from './client.js';

const credentialPattern = /^[A-Za-z0-9_-]{43}$/;

export function orderRoute(id) {
  return `/orders/${encodeURIComponent(id)}`;
}

export function trackingCredential(hash) {
  const prefix = '#credential=';
  if (!hash.startsWith(prefix)) return null;
  const credential = hash.slice(prefix.length);
  return credential.length === 43 && credentialPattern.test(credential) ? credential : null;
}

export function useTracking(id, credential) {
  const path = `/api/v1${orderRoute(id)}/tracking`;
  const usable = Boolean(credential) && id !== '.' && id !== '..';
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!usable) return undefined;

    const controller = new AbortController();
    const { signal } = controller;
    request(path, { signal, headers: { 'X-Tracking-Credential': credential } }).then((data) => {
      if (!signal.aborted) {
        if (data?.id !== id || !Array.isArray(data.lines) || !data.fictional_details) {
          throw new Error('LapKart returned unexpected tracking information.');
        }
        setResult({ attempt, state: 'success', data });
      }
    }).catch((error) => {
      if (!signal.aborted) {
        const state = error.status === 404 ? 'invalid-link' : 'error';
        setResult({ attempt, state });
      }
    });

    return () => controller.abort();
  }, [id, path, attempt, credential, usable]);

  if (!usable) return { state: 'invalid-link' };
  const current = result?.attempt === attempt ? result : null;
  return {
    data: current?.data,
    state: current?.state ?? 'loading',
    retry: () => setAttempt((previous) => previous + 1),
  };
}
