// The production build: the demo mode (an in-browser backend with unsigned tokens and sample
// accounts) must not get into it. Refuses when the demo is switched on in the environment or an
// .env file (ALLOW_DEMO_BUILD=1 is for a public demo site), builds with it forced off, then scans
// the result. Usage: npm run build:prod
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanBundle } from './check-production-bundle.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const allowDemo = process.env.ALLOW_DEMO_BUILD === '1';

// The value Vite would read: the environment first, then the .env files in its order of priority.
function configuredMockApi() {
  if (process.env.VITE_USE_MOCK_API !== undefined) return process.env.VITE_USE_MOCK_API;
  for (const name of ['.env.production.local', '.env.local', '.env.production', '.env']) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    const line = fs.readFileSync(file, 'utf8').split(/\r?\n/).find((item) => /^\s*VITE_USE_MOCK_API\s*=/.test(item));
    if (line) return line.split('=')[1].trim().replace(/^['"]|['"]$/g, '');
  }
  return undefined;
}

if (!allowDemo && configuredMockApi() === 'true') {
  console.error('VITE_USE_MOCK_API=true: the demo mode would go into a production build. Remove it (or set ALLOW_DEMO_BUILD=1 for a public demo site).');
  process.exit(1);
}

const outDir = process.env.BUILD_OUT_DIR ? path.resolve(process.env.BUILD_OUT_DIR) : path.join(root, 'dist');
const env = { ...process.env, VITE_USE_MOCK_API: allowDemo ? 'true' : 'false' };
const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const built = spawnSync(process.execPath, [vite, 'build', ...(process.env.BUILD_OUT_DIR ? ['--outDir', outDir, '--emptyOutDir'] : [])], { cwd: root, env, stdio: 'inherit' });
if (built.status !== 0) process.exit(built.status ?? 1);

if (!allowDemo) {
  const found = scanBundle(outDir);
  if (found.length) {
    console.error('The production build carries the demo mode:');
    for (const item of found) console.error(`  ${item.file}: ${item.what}`);
    process.exit(1);
  }
  console.log('Production build checked: no demo mode in it.');
}
