import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const frontendUrl = 'http://127.0.0.1:5173';
const backendUrl = 'http://127.0.0.1:8000';
const databasePath = resolve(__dirname, '.tmp/lapkart.db');
const backendPython = '../e2e/.tmp/backend-venv/bin/python';

export default defineConfig({
  testDir: './tests',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: frontendUrl,
    headless: true,
    trace: 'on',
    screenshot: 'on',
    video: 'on',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: [
        'mkdir -p ../e2e/.tmp',
        `([ -x ${backendPython} ] || python3 -m venv ../e2e/.tmp/backend-venv)`,
        `(${backendPython} -m pip show lapkart-api >/dev/null 2>&1 || ${backendPython} -m pip install -r requirements.txt)`,
        `exec ${backendPython} -m uvicorn api.main:app --host 127.0.0.1 --port 8000`,
      ].join(' && '),
      cwd: '../backend',
      env: {
        API_DOCS_ENABLED: 'true',
        DATABASE_MODE: 'local',
        DATABASE_URL: `sqlite+aiosqlite:///${databasePath}`,
      },
      url: `${backendUrl}/api/openapi.json`,
      reuseExistingServer: false,
      timeout: 180000,
    },
    {
      command: '([ -x node_modules/.bin/vite ] || npm ci) && exec npm run dev -- --host 127.0.0.1 --port 5173 --strictPort',
      cwd: '../frontend',
      env: { LAPKART_API_ORIGIN: backendUrl },
      url: frontendUrl,
      reuseExistingServer: false,
      timeout: 180000,
    },
  ],
});
