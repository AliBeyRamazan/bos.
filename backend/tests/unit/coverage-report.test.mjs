import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkBudgets, makeReport, mergedLcov, parseLcov, reportHtml } from '../../scripts/coverage-report.mjs';

test('coverage merges URL variants, does not double-count totals and unions covered paths', () => {
  const lcov = 'SF:dist/a.js\nFN:1,work\nFNDA:0,work\nDA:1,0\nDA:2,1\nBRDA:1,0,0,-\nend_of_record\nSF:dist/a.js?postgres\nFN:1,work\nFNDA:2,work\nDA:1,2\nDA:2,0\nBRDA:1,0,0,2\nend_of_record';
  const files = parseLcov(lcov, '/example');
  assert.equal(files.size, 1);
  assert.deepEqual([...files.get('dist/a.js').lines], [[1, 2], [2, 1]]);
  assert.deepEqual([...files.get('dist/a.js').functions], [['1:work', 2]]);
  assert.deepEqual([...files.get('dist/a.js').branches], [['1,0,0', 2]]);
});

test('coverage counts never-loaded files as zero, lists type-only files and rejects missing budgets', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-coverage-'));
  try {
    fs.mkdirSync(path.join(root, 'dist'));
    fs.writeFileSync(path.join(root, 'dist/a.js'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(root, 'dist/unloaded.js'), 'export function missing() {\n  return "<script>";\n}\n');
    fs.writeFileSync(path.join(root, 'dist/types.js'), 'export {};\n//# sourceMappingURL=types.js.map\n');
    const report = makeReport('SF:dist/a.js\nDA:1,1\nend_of_record', root);
    assert.equal(report.files.length, 2);
    assert.deepEqual(report.totals.lines, { covered: 1, total: 4, percent: 25 });
    assert.equal(report.files.find((file) => file.name.includes('unloaded')).loaded, false);
    assert.equal(report.excluded[0].name, 'dist/types.js');
    assert.equal(checkBudgets(report, { overall: { lines: 25 } }).length, 0);
    assert.equal(checkBudgets(report, { overall: { lines: 26 }, 'dist/deleted.js': { lines: 1 } }).length, 2);
    const roundtrip = parseLcov(mergedLcov(report), root);
    assert.equal(roundtrip.get('dist/unloaded.js').lines.size, 3);
    const html = reportHtml(report, []);
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
