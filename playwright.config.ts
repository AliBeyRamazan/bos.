import { defineConfig } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

for (const envFile of ['.env.test', '.env.local', '.env']) {
  const envPath = path.resolve(process.cwd(), envFile);
  if (!fs.existsSync(envPath)) continue;

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    process.env[key] = rawValue.replace(/^['"]|['"]$/g, '');
  }
}

const externalBaseURL = process.env.UI_BASE_URL;
const baseURL = externalBaseURL || 'http://127.0.0.1:5194';
const chromiumExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: 'tests/ui',
  outputDir: 'test-results/ui',
  reporter: 'list',
  // A full workflow can sign in several roles and load the complete synthetic academy.
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // The demo and OCR are CPU/memory heavy. Serial execution keeps the full suite reproducible
  // on the same laptops the teachers use; parallelism remains available with --workers.
  workers: 1,
  // Own a separate server for a normal run. Reusing the developer's server let another run's
  // predev script kill it mid-test, and could silently test real API mode instead of the demo.
  webServer: externalBaseURL ? undefined : {
    command: 'npm run dev:frontend -- --host 127.0.0.1 --port 5194',
    url: baseURL,
    reuseExistingServer: false,
    env: { VITE_USE_MOCK_API: 'true', JOURNAL_VITE_CACHE_DIR: 'node_modules/.vite-ui-tests' },
  },
  use: {
    baseURL,
    trace: 'on-first-retry',
    launchOptions: chromiumExecutable ? { executablePath: chromiumExecutable } : undefined,
  },
});
