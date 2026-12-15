import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { checkBudgets, makeReport, mergedLcov, reportHtml, serializable } from './coverage-report.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.resolve(root, '../coverage/backend');
fs.mkdirSync(output, { recursive: true });
// Do not leave an old success report in place when tests or report generation fail.
for (const name of ['raw.lcov', 'lcov.info', 'summary.json', 'index.html']) fs.rmSync(path.join(output, name), { force: true });
const tests = fs.readdirSync(path.join(root, 'tests/unit')).filter((name) => name.endsWith('.test.mjs')).sort().map((name) => `tests/unit/${name}`);
const child = spawn(process.execPath, [
  '--experimental-test-coverage', '--test-coverage-include=dist/**/*.js',
  '--test-reporter=spec', '--test-reporter-destination=stdout',
  '--test-reporter=lcov', `--test-reporter-destination=${path.join(output, 'raw.lcov')}`,
  '--import', './tests/unit/register-memory-db.mjs', '--test', ...tests,
], { cwd: root, stdio: 'inherit', env: { ...process.env, TEST_ARTIFACT_DIR: output } });
const exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code) => resolve(code ?? 1)); });
const report = makeReport(fs.readFileSync(path.join(output, 'raw.lcov'), 'utf8'), root);
const budgets = JSON.parse(fs.readFileSync(path.join(root, 'tests/coverage-budgets.json'), 'utf8'));
const failures = checkBudgets(report, budgets);
fs.writeFileSync(path.join(output, 'lcov.info'), mergedLcov(report));
fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify({ ...serializable(report), testsPassed: exitCode === 0, budgetFailures: failures }, null, 2) + '\n');
fs.writeFileSync(path.join(output, 'index.html'), reportHtml(report, failures));
console.log(`Coverage: ${report.totals.lines.percent.toFixed(2)}% lines; ${report.files.filter((file) => !file.loaded).length} unloaded runtime files. Report: ${path.join(output, 'index.html')}`);
for (const failure of failures) console.error(failure);
process.exitCode = exitCode || (failures.length ? 1 : 0);
