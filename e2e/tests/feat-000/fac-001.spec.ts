import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type APIResponse } from '@playwright/test';

test('A client checks whether the application is running', {
  tag: ['@FEAT-000', '@FAC-001'],
}, async ({ request }) => {
  let response: APIResponse;

  await test.step('Given the application is running', async () => {
    const seedPath = resolve(__dirname, '../../fixtures/feat-000-foundation.seed.json');
    const seed = JSON.parse(await readFile(seedPath, 'utf8'));
    expect(seed.scenarios['FAC-001']).toEqual([]);
  });

  await test.step('When a client sends a GET request to the health endpoint', async () => {
    response = await request.get('/api/health', { maxRedirects: 0 });
  });

  await test.step('Then the response has HTTP status 200', async () => {
    expect(response.status()).toBe(200);
  });

  await test.step('And the JSON response reports status "ok"', async () => {
    expect(await response.json()).toEqual({ status: 'ok' });
  });
});
