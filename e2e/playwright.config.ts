import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const frontendUrl = 'https://127.0.0.1:5173';
const backendUrl = 'http://127.0.0.1:8000';
const databasePath = resolve(__dirname, '.tmp/lapkart.db');
const backendVenv = '../e2e/.tmp/backend-venv';
const backendPython = `${backendVenv}/bin/python`;

export default defineConfig({
  testDir: './tests',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: frontendUrl,
    headless: true,
    locale: 'en-US',
    ignoreHTTPSErrors: true,
    trace: 'on',
    screenshot: 'on',
    video: 'on',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      name: 'LapKart API',
      command: [
        'mkdir -p ../e2e/.tmp',
        `([ -x ${backendPython} ] && grep -qx 'include-system-site-packages = true' ${backendVenv}/pyvenv.cfg || python3 -m venv --system-site-packages --without-pip ${backendVenv})`,
        `${backendPython} ../e2e/support/install_backend_dependencies.py`,
        'rm -f ../e2e/.tmp/lapkart.db ../e2e/.tmp/lapkart.db-journal ../e2e/.tmp/lapkart.db-shm ../e2e/.tmp/lapkart.db-wal',
        `${backendPython} -m alembic upgrade head`,
        `exec ${backendPython} -m uvicorn --app-dir ../e2e/support pilot_access_backend:app --host 127.0.0.1 --port 8000`,
      ].join(' && '),
      cwd: '../backend',
      env: {
        API_DOCS_ENABLED: 'true',
        DATABASE_MODE: 'local',
        DATABASE_URL: `sqlite+aiosqlite:///${databasePath}`,
        MEDIA_LOCAL_ROOT: resolve(__dirname, '.tmp/storefront-media'),
        ACCESS_PUBLIC_ORIGIN: frontendUrl,
        PYTHONDONTWRITEBYTECODE: '1',
      },
      url: `${backendUrl}/api/openapi.json`,
      reuseExistingServer: false,
      timeout: 180000,
    },
    {
      name: 'LapKart frontend',
      command: [
        '([ -x node_modules/.bin/vite ] || npm ci)',
        'mkdir -p ../e2e/.tmp',
        'openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=127.0.0.1 -addext subjectAltName=IP:127.0.0.1 -keyout ../e2e/.tmp/localhost.key -out ../e2e/.tmp/localhost.crt',
        'exec npm run dev -- --host 127.0.0.1 --port 5173 --strictPort --config ../e2e/support/vite.https.mjs',
      ].join(' && '),
      cwd: '../frontend',
      env: { LAPKART_API_ORIGIN: backendUrl },
      url: frontendUrl,
      ignoreHTTPSErrors: true,
      reuseExistingServer: false,
      timeout: 180000,
    },
  ],
});
