import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page } from '@playwright/test';

type Invite = { shopper_id: string; email: string };
type LinkState = 'used' | 'expired';
type Seed = {
  scenarios: Record<string, string[]>;
  invites: Record<string, Invite>;
  link_states: Record<string, { shopper_id: string; state: LinkState }>;
};

const runtimePath = resolve(__dirname, '../.tmp');
const seedPath = resolve(__dirname, '../fixtures/feat-001-pilot-access.seed.json');
const accessPath = resolve(runtimePath, 'pilot-access');

function inboxPath(email: string) {
  const key = createHash('sha256').update(email).digest('hex');
  return resolve(accessPath, 'inbox', `${key}.txt`);
}

async function readMailbox(path: string) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

export async function shopperFixture(facId: string, state?: LinkState) {
  const seed: Seed = JSON.parse(await readFile(seedPath, 'utf8'));
  const records = seed.scenarios[facId];
  const invite = records.map((record) => seed.invites[record]).find(Boolean);
  if (!invite) throw new Error(`No invited shopper for ${facId}`);

  let seededLink: string | undefined;
  if (state) {
    const record = records.find((key) => {
      const link = seed.link_states[key];
      return link?.state === state && link.shopper_id === invite.shopper_id;
    });
    if (!record) throw new Error(`No ${state} shopper link for ${facId}`);
    seededLink = await readFile(resolve(accessPath, 'seeded-links', `${record}.txt`), 'utf8');
  }

  return { invite, seededLink };
}

export async function requestShopperLink(page: Page, email: string) {
  const previous = await readMailbox(inboxPath(email));
  await page.getByLabel('Email address', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Request sign-in link', exact: true }).click();
  await expect(page.getByText('If eligible, you will receive a sign-in link.', { exact: true })).toBeVisible();
  return previous;
}

export async function receiveShopperLink(page: Page, email: string, previous?: string) {
  const path = inboxPath(email);
  let delivered: string | undefined;
  await expect.poll(async () => {
    delivered = await readMailbox(path);
    return Boolean(delivered && delivered !== previous);
  }, { message: 'A new sign-in link should arrive in the invited shopper’s mailbox', timeout: 10_000 }).toBe(true);
  const link = new URL(delivered!);
  expect(link.origin).toBe(new URL(page.url()).origin);
  return link.href;
}

export async function expectSessionRole(page: Page, role: 'shopper' | 'admin' | null) {
  const response = await page.request.get('/api/v1/access/session');
  await expect(response).toBeOK();
  expect(await response.json()).toMatchObject({ role });
}

export async function shopperAccountId(page: Page) {
  const cookies = await page.context().cookies(page.url());
  const session = cookies.find(({ name }) => name === '__Host-lapkart-session');
  if (!session) throw new Error('The browser has no LapKart session cookie');
  const verifier = createHash('sha256').update(session.value).digest('hex');
  const { stdout } = await promisify(execFile)(resolve(runtimePath, 'backend-venv/bin/python'), [
    '-c',
    [
      'import sqlite3, sys',
      'with sqlite3.connect(sys.argv[1], uri=True) as database:',
      '    row = database.execute("SELECT shopper_id FROM access_session WHERE verifier_hash = ?", (sys.argv[2],)).fetchone()',
      '    if row is not None and row[0] is not None: print(row[0])',
    ].join('\n'),
    `file:${resolve(runtimePath, 'lapkart.db')}?mode=ro`,
    verifier,
  ]);
  return stdout.trim();
}
