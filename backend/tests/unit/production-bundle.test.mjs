import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DEMO_MARKERS, scanBundle } from '../../../scripts/check-production-bundle.mjs';

// A built site is scanned for what only the demo mode brings (see scripts/build-production.mjs).
function site(files) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-'));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
    fs.writeFileSync(path.join(directory, name), text);
  }
  return directory;
}

test('a production bundle without the demo mode passes', () => {
  const directory = site({ 'index.html': '<html></html>', 'assets/index-abc.js': 'console.log("Elektron Jurnal")', 'assets/app.css': 'body{}' });
  assert.deepEqual(scanBundle(directory), []);
});

test('each demo marker is found, in a script in a subfolder, with its file', () => {
  for (const marker of DEMO_MARKERS) {
    const directory = site({ 'assets/deep/chunk.js': `var x="${marker.text}";` });
    const found = scanBundle(directory);
    assert.equal(found.length, 1, marker.text);
    assert.equal(found[0].file, path.join('assets', 'deep', 'chunk.js'));
  }
});

test('a missing directory is an error, not a pass', () => {
  assert.throws(() => scanBundle(path.join(os.tmpdir(), 'no-such-build-directory')), /No such directory/);
});
