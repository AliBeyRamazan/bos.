// Node's LCOV output may repeat a file imported with different URL queries. Merge coverage,
// inventory the build independently, and charge unloaded runtime files as uncovered lines.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const blank = (name) => ({ name, lines: new Map(), functions: new Map(), branches: new Map() });
const maximum = (map, key, value) => map.set(key, Math.max(map.get(key) || 0, value));
const metric = (values) => {
  const hits = [...values];
  const covered = hits.filter((hit) => hit > 0).length;
  return { covered, total: hits.length, percent: hits.length ? covered / hits.length * 100 : null };
};
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

export function parseLcov(lcov, root) {
  const merged = new Map();
  for (const record of lcov.split('end_of_record')) {
    const rows = record.trim().split(/\r?\n/);
    const source = rows.find((line) => line.startsWith('SF:'))?.slice(3);
    if (!source) continue;
    const clean = source.startsWith('file:') ? fileURLToPath(new URL(source)) : source.split(/[?#]/)[0];
    const name = path.relative(root, path.resolve(root, clean)).split(path.sep).join('/');
    if (!name.startsWith('dist/') || !name.endsWith('.js')) continue;
    const entry = merged.get(name) || blank(name);
    const functions = new Map();
    for (const row of rows) {
      const comma = row.indexOf(',');
      if (row.startsWith('FN:')) functions.set(row.slice(comma + 1), Number(row.slice(3, comma)));
    }
    for (const row of rows) {
      const [first, second, third, fourth] = row.slice(row.indexOf(':') + 1).split(',');
      if (row.startsWith('DA:')) maximum(entry.lines, Number(first), Number(second));
      if (row.startsWith('FNDA:')) {
        const name = row.slice(row.indexOf(',') + 1);
        maximum(entry.functions, `${functions.get(name)}:${name}`, Number(first));
      }
      if (row.startsWith('BRDA:')) maximum(entry.branches, `${first},${second},${third}`, fourth === '-' ? 0 : Number(fourth));
    }
    merged.set(name, entry);
  }
  return merged;
}

function inventory(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = path.join(directory, entry.name);
    return entry.isDirectory() ? inventory(name) : entry.isFile() && name.endsWith('.js') ? [name] : [];
  });
}

export function makeReport(lcov, root) {
  const merged = parseLcov(lcov, root);
  const files = [];
  const excluded = [];
  for (const absolute of inventory(path.join(root, 'dist')).sort()) {
    const name = path.relative(root, absolute).split(path.sep).join('/');
    const code = fs.readFileSync(absolute, 'utf8').replace(/\n?\/\/# sourceMappingURL=.*\s*$/, '');
    if (/^\s*export\s*\{\s*\};?\s*$/.test(code) || !code.trim()) {
      excluded.push({ name, reason: 'Type-only/empty compiled module; no runtime code' });
      continue;
    }
    const sourceLines = code.trimEnd().split(/\r?\n/);
    const entry = merged.get(name) || blank(name);
    // Node versions differ on counting the final source-map directive/empty line.
    for (const line of entry.lines.keys()) if (line > sourceLines.length) entry.lines.delete(line);
    const loaded = [...entry.lines.values()].some((hit) => hit > 0);
    // No importing entrypoints just to improve a number. Functions and branches of unloaded
    // files are unknown; physical lines give a conservative zero in the line metric.
    if (!loaded) sourceLines.forEach((_line, index) => entry.lines.set(index + 1, 0));
    files.push({ name, loaded, lines: metric(entry.lines.values()), functions: metric(entry.functions.values()), branches: metric(entry.branches.values()), uncoveredLines: [...entry.lines].filter(([, hit]) => !hit).map(([line]) => line), code: sourceLines, entry });
  }
  const totals = {};
  for (const key of ['lines', 'functions', 'branches']) {
    const covered = files.reduce((sum, file) => sum + file[key].covered, 0);
    const total = files.reduce((sum, file) => sum + file[key].total, 0);
    totals[key] = { covered, total, percent: total ? covered / total * 100 : null };
  }
  return { files, excluded, totals };
}

export function checkBudgets(report, budgets) {
  const errors = [];
  for (const [name, minimums] of Object.entries(budgets)) {
    const actual = name === 'overall' ? report.totals : report.files.find((file) => file.name === name);
    if (!actual) { errors.push(`Missing coverage file: ${name}`); continue; }
    for (const [key, minimum] of Object.entries(minimums)) {
      const percent = actual[key]?.percent;
      if (percent == null || percent < minimum) errors.push(`${name}: ${key} ${percent == null ? 'unmeasured' : percent.toFixed(2) + '%'} < ${minimum}%`);
    }
  }
  return errors;
}

export function serializable(report) {
  return { formatVersion: 1, generatedAt: new Date().toISOString(), scope: 'Backend compiled JavaScript; source maps are not applied. Native V8 line/function/branch metrics.', unloadedPolicy: 'Unloaded runtime files count as zero for every physical line; their function/branch totals are unknown. Empty/type-only modules are listed separately.', totals: report.totals, excluded: report.excluded, files: report.files.map(({ code: _code, entry: _entry, ...file }) => file) };
}

export function mergedLcov(report) {
  return report.files.map(({ name, entry, lines, functions, branches }) => [
    'TN:', `SF:${name}`,
    ...[...entry.functions].map(([key]) => `FN:${key.slice(0, key.indexOf(':'))},${key.slice(key.indexOf(':') + 1)}`),
    ...[...entry.functions].map(([key, hit]) => `FNDA:${hit},${key.slice(key.indexOf(':') + 1)}`),
    `FNF:${functions.total}`, `FNH:${functions.covered}`,
    ...[...entry.branches].map(([key, hit]) => `BRDA:${key},${hit}`), `BRF:${branches.total}`, `BRH:${branches.covered}`,
    ...[...entry.lines].sort(([a], [b]) => a - b).map(([line, hit]) => `DA:${line},${hit}`),
    `LF:${lines.total}`, `LH:${lines.covered}`, 'end_of_record', '',
  ].join('\n')).join('');
}

export function reportHtml(report, failures) {
  const percent = (value) => value.percent == null ? '—' : `${value.percent.toFixed(2)}% (${value.covered}/${value.total})`;
  const rows = report.files.map((file, index) => `<tr><td><a href="#file-${index}">${escape(file.name)}</a></td><td>${file.loaded ? 'Measured' : 'Unloaded: zero lines'}</td>${['lines', 'functions', 'branches'].map((key) => `<td>${percent(file[key])}</td>`).join('')}</tr>`).join('');
  const sources = report.files.map((file, index) => `<details id="file-${index}"><summary>${escape(file.name)} — ${file.uncoveredLines.length} uncovered lines</summary><pre>${file.code.map((line, lineIndex) => `<span class="${file.entry.lines.get(lineIndex + 1) === 0 ? 'miss' : ''}">${String(lineIndex + 1).padStart(5)} ${escape(line.slice(0, 500))}${line.length > 500 ? ' [line clipped]' : ''}</span>`).join('\n')}</pre></details>`).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Journal backend coverage</title><style>body{font:15px system-ui;margin:2rem;max-width:1400px}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:.5rem;border-bottom:1px solid #bbb}pre{overflow:auto;background:#f6f6f6;padding:1rem}.miss{background:#ffd8d8}details{margin:1rem 0}summary{cursor:pointer}</style><h1>Journal backend coverage</h1><p>Compiled backend JavaScript, native V8 coverage. This is not frontend coverage or a guarantee of correctness. Source maps are not applied.</p><p>Unloaded runtime files count as zero for all physical lines; their function and branch counts are unknown. Duplicate URL imports are merged by file, taking maximum hit counts. Type-only modules are listed below. Long source lines are clipped for display only.</p><p>${Object.entries(report.totals).map(([key, value]) => `${escape(key)}: <strong>${percent(value)}</strong>`).join(' · ')}</p><p>Budgets: ${failures.length ? escape(failures.join('; ')) : 'passed'}</p><table><thead><tr><th>File</th><th>State</th><th>Lines</th><th>Functions</th><th>Branches</th></tr></thead><tbody>${rows}</tbody></table><h2>Uncovered code</h2>${sources}<h2>Excluded empty modules</h2><ul>${report.excluded.map((file) => `<li>${escape(file.name)}: ${escape(file.reason)}</li>`).join('')}</ul></html>`;
}
