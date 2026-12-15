// Scans a built site for what only the demo mode brings: its IndexedDB name and the sample accounts'
// passwords. A production build must carry none of it. Run by build-production.mjs after the build;
// usable alone: node scripts/check-production-bundle.mjs [dist-directory].
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// String values survive minification (function names do not), so the markers are strings.
export const DEMO_MARKERS = [
  { text: 'electronic-journal-demo', what: 'the demo backend\'s browser database' },
  { text: 'demo1234', what: 'a sample account password' },
  { text: 'admin123', what: 'a sample account password' },
  { text: 'elektron-jurnal-session-engine', what: 'the proprietary server-only session token engine' },
  { text: 'ej-token-enc:', what: 'the proprietary server-only token key derivation' },
  { text: 'TOKEN_PEPPER', what: 'the server-only token pepper secret' },
];

export function scanBundle(directory) {
  const found = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|mjs|css|html|json|map)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8');
        for (const marker of DEMO_MARKERS) if (text.includes(marker.text)) found.push({ file: path.relative(directory, full), ...marker });
      }
    }
  };
  if (!fs.existsSync(directory)) throw new Error(`No such directory: ${directory}`);
  walk(directory);
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const directory = path.resolve(process.argv[2] || 'dist');
  const found = scanBundle(directory);
  if (found.length) {
    console.error(`The build in ${directory} carries the demo mode:`);
    for (const item of found) console.error(`  ${item.file}: ${item.what} ("${item.text}")`);
    process.exit(1);
  }
  console.log(`${directory}: no demo mode in the build`);
}
