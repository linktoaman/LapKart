import { test } from '@playwright/test';
import { expectRetiredRoute } from '../../support/pilot-access';

test('Staff, session and test-only identity routes are retired', {
  tag: ['@FEAT-001', '@FAC-003'],
}, async ({ request }) => {
  await expectRetiredRoute(request, 'GET', '/api/v1/access/admin/sign-in');
  await expectRetiredRoute(request, 'GET', '/api/v1/access/admin/callback');
  await expectRetiredRoute(request, 'GET', '/api/v1/access/session');
  await expectRetiredRoute(request, 'POST', '/api/v1/access/sign-out');
  await expectRetiredRoute(request, 'GET', '/api/__e2e__/retailer/verify');
  await expectRetiredRoute(request, 'POST', '/api/__e2e__/retailer/verify');
});
