import { expect, test } from '@jest/globals';
import { renderToStaticMarkup } from 'react-dom/server';
import AsyncState, { Field } from './AsyncState.jsx';

test('keeps caller-provided validation attributes when there is no local error', () => {
  const markup = renderToStaticMarkup(
    <Field
      label="Email"
      id="email"
      hint="Use your work email"
      aria-describedby="policy"
      aria-invalid="grammar"
    />,
  );

  expect(markup).toContain('aria-describedby="policy email-hint"');
  expect(markup).toContain('aria-invalid="grammar"');
});

test('adds the local error description and marks the field invalid', () => {
  const markup = renderToStaticMarkup(
    <Field
      label="Email"
      id="email"
      error="Enter an email address"
      aria-describedby="policy"
      aria-invalid={false}
    />,
  );

  expect(markup).toContain('aria-describedby="policy email-error"');
  expect(markup).toContain('aria-invalid="true"');
});

test('announces an empty state without exposing success-only results', () => {
  const markup = renderToStaticMarkup(
    <AsyncState state="empty"><span>Search results</span></AsyncState>,
  );

  expect(markup).toContain('role="status"');
  expect(markup).toContain('Nothing to show yet.');
  expect(markup).not.toContain('Search results');
});
