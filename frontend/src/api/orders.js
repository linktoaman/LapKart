import { useEffect, useState } from 'react';
import request from './client.js';

export function orderRoute(id) {
  return `/orders/${encodeURIComponent(id)}`;
}

export function useOrders(id) {
  const path = id === undefined ? '/api/v1/orders' : `/api/v1${orderRoute(id)}`;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    if (id !== '.' && id !== '..') {
      request(path, { signal }).then((data) => {
        if (!signal.aborted) {
          const valid = id === undefined
            ? Array.isArray(data)
            : data?.id === id && Array.isArray(data.lines) && Boolean(data.fictional_details);
          if (!valid) {
            throw new Error('LapKart returned unexpected order information.');
          }
          setResult({ path, attempt, state: 'success', data });
        }
      }).catch((error) => {
        if (!signal.aborted) {
          const state = id !== undefined && error.status === 404 ? 'not-found' : 'error';
          setResult({ path, attempt, state });
        }
      });
    }

    return () => controller.abort();
  }, [id, path, attempt]);

  if (id === '.' || id === '..') {
    return { state: 'not-found' };
  }
  const current = result?.path === path && result.attempt === attempt ? result : null;
  return {
    data: current?.data,
    state: current?.state ?? 'loading',
    retry: () => setAttempt((previous) => previous + 1),
  };
}
