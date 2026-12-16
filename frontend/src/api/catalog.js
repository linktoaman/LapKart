import { useEffect, useState } from 'react';
import request from './client.js';

export const PRODUCT_FILTERS = {
  q: 'Search',
  brand: 'Brand',
  category: 'Category',
  processor: 'Processor',
  ram_gb: 'RAM',
  storage_gb: 'Storage',
  min_price_minor: 'Minimum price',
  max_price_minor: 'Maximum price',
};

export function catalogRoute(type) {
  return type === 'accessory' ? '/accessories' : '/catalog';
}

export function productRoute(id) {
  return `/products/${encodeURIComponent(id)}`;
}

export function imagePath(productId, imageId) {
  return `/api/v1${productRoute(productId)}/images/${encodeURIComponent(imageId)}`;
}

export function curatedRoute(url, filter) {
  if (typeof url !== 'string' || !/^\/(?:catalog|accessories)\?/.test(url)) {
    return null;
  }

  const { pathname, searchParams } = new URL(url, 'https://lapkart.invalid');
  const selected = searchParams.get(filter)?.trim();
  if (!selected || selected.length > 128 || (filter === 'brand' && pathname !== '/catalog')) {
    return null;
  }
  return `${pathname}?${new URLSearchParams({ [filter]: selected })}`;
}

function criteriaValue(key, value) {
  const term = value?.trim();
  if (!term || term.length > 128) {
    return '';
  }
  if (key.endsWith('_minor') || key.endsWith('_gb') || key === 'page') {
    const number = Number(term);
    const minimum = key.endsWith('_minor') ? 0 : 1;
    const maximum = key.endsWith('_gb') ? 2147483647 : Number.MAX_SAFE_INTEGER;
    if (!/^\d+$/.test(term) || number < minimum || number > maximum) {
      return '';
    }
    return String(number);
  }
  return term;
}

export function catalogCriteria(searchParams, type) {
  const criteria = new URLSearchParams();
  const filters = type === 'accessory' ? ['category'] : Object.keys(PRODUCT_FILTERS);

  [...filters, 'page'].forEach((key) => {
    const value = criteriaValue(key, searchParams.get(key));
    if (value && !(key === 'page' && value === '1')) {
      criteria.set(key, value);
    }
  });
  return criteria;
}

export function productsPath(type, criteria, pageSize) {
  const query = new URLSearchParams(criteria);
  query.set('type', type);
  if (pageSize) {
    query.set('page_size', String(pageSize));
  }
  return `/api/v1/products?${query}`;
}

export function priceFormatter(currency) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency });
}

export function priceLabel(amount, currency) {
  if (amount == null || !currency) {
    return 'Unavailable';
  }
  const format = priceFormatter(currency);
  const { maximumFractionDigits } = format.resolvedOptions();
  return format.format(amount / 10 ** maximumFractionDigits);
}

export function useCatalogRequest(path) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    request(path, { signal }).then((data) => {
      if (!signal.aborted) {
        setResult({ path, attempt, state: 'success', data });
      }
    }).catch((error) => {
      if (!signal.aborted) {
        setResult({ path, attempt, state: 'error', error });
      }
    });

    return () => controller.abort();
  }, [path, attempt]);

  const current = result?.path === path && result.attempt === attempt ? result : null;
  return {
    ...current,
    state: current?.state ?? 'loading',
    retry: () => setAttempt((previous) => previous + 1),
  };
}
