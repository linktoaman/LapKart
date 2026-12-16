import { useEffect, useState } from 'react';
import { productRoute } from './catalog.js';
import request from './client.js';

const productPath = (id) => `/api/v1${productRoute(id)}`;

async function getPublishedProduct(id, type, signal) {
  try {
    const product = await request(productPath(id), { signal });
    return product?.published && product.id === id && product.type === type ? product : null;
  } catch (error) {
    if (error.status === 404) {
      return null;
    }
    throw error;
  }
}

export async function loadComparison(selection, signal) {
  const query = new URLSearchParams(selection);
  const ids = query.getAll('ids');
  if (ids.length > 1) {
    try {
      return await request(`/api/v1/compare?${query}`, { signal });
    } catch (error) {
      if (error.status !== 404) {
        throw error;
      }
      const products = await Promise.all(ids.map((id) => getPublishedProduct(id, 'laptop', signal)));
      const removed = ids.filter((id, index) => !products[index]);
      if (!removed.length) {
        throw error;
      }
      return { removed };
    }
  }
  const [id] = ids;
  const product = await getPublishedProduct(id, 'laptop', signal);
  return product ? { products: [product] } : { removed: [id] };
}

export async function loadVerifiedPairs(laptopId, signal) {
  const matches = await request(`${productPath(laptopId)}/compatible-accessories`, { signal });
  if (!Array.isArray(matches) || !matches.every((match) => (
    typeof match?.id === 'string' && /^[\w-]{1,64}$/.test(match.id)
    && typeof match.reason === 'string' && match.reason.trim()
    && typeof match.rule_version === 'string' && match.rule_version.trim()
  ))) {
    throw new Error('Unexpected compatibility response.');
  }
  return matches;
}

export async function loadRecommendations(laptopId, signal) {
  const matches = await loadVerifiedPairs(laptopId, signal);
  const cards = await Promise.all(matches.map(async ({ id, reason }) => ({
    product: await getPublishedProduct(id, 'accessory', signal), reason,
  })));
  return cards.filter(({ product }) => product);
}

export function useComparisonRequest(load, key) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!key) {
      return undefined;
    }
    const controller = new AbortController();
    const { signal } = controller;
    load(key, signal).then((data) => {
      if (!signal.aborted) {
        setResult({ key, attempt, state: 'success', data });
      }
    }).catch(() => {
      if (!signal.aborted) {
        setResult({ key, attempt, state: 'error' });
      }
    });
    return () => controller.abort();
  }, [load, key, attempt]);

  const current = result && result.key === key && result.attempt === attempt ? result : null;
  return {
    ...current,
    state: current?.state ?? 'loading',
    retry: () => setAttempt((previous) => previous + 1),
  };
}
