import { test } from '@playwright/test';
import { expectRetiredRoute } from '../../support/pilot-access';

test('Shopper link request, landing and redemption routes are retired', {
  tag: ['@FEAT-001', '@FAC-002'],
}, async ({ request }) => {
  await expectRetiredRoute(request, 'POST', '/api/v1/access/shopper/link');
  await expectRetiredRoute(request, 'GET', '/api/v1/access/shopper/link');
  await expectRetiredRoute(request, 'POST', '/api/v1/access/shopper/redeem');
});
