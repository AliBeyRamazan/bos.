import { defineConfig } from '@playwright/test';

// Real fetch mode with intercepted HTTP answers. No demo backend and no academy database.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
export default defineConfig({
  testDir: 'tests/browser-api', outputDir: 'test-results/api-client', workers: 1, timeout: 30_000, reporter: 'list',
  webServer: {
    command: 'npm run dev:frontend -- --host 127.0.0.1 --port 5196 --strictPort',
    url: 'http://127.0.0.1:5196/tests/fixtures/api-client.html', reuseExistingServer: false,
    env: { VITE_USE_MOCK_API: 'false', JOURNAL_VITE_CACHE_DIR: 'node_modules/.vite-api-tests' },
  },
  use: { baseURL: 'http://127.0.0.1:5196', launchOptions: executablePath ? { executablePath } : undefined },
});
