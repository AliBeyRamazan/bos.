import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatDate, formatDateTime, formatLongDate, academyDay, academyTime, dayTitle, weekTitle } from '../../dist/services/dates.js';
import { ordinal, ordinalSuffix } from '../../dist/services/ordinals.js';
import { getMetricsSnapshot, recordRequestMetric } from '../../dist/utils/metrics.js';
import { getSuspiciousSnapshot, recordSuspicious } from '../../dist/utils/suspicious.js';
import { isOriginAllowed } from '../../dist/config/cors.js';

test('date display handles timestamps, calendar days, invalid values and Baku midnight', () => {
  const date = new Date(2026, 6, 30, 14, 24);
  assert.equal(formatDate(date), '30.07.2026');
  assert.equal(formatDate(date.getTime()), '30.07.2026');
  assert.equal(formatDate('2026-07-30'), '30.07.2026');
  assert.equal(formatDateTime(date), '30.07.2026 14:24');
  assert.equal(formatLongDate(date), '30 iyul 2026');
  for (const value of [null, undefined, {}, '', 'garbage', new Date(NaN)]) {
    assert.equal(formatDate(value, 'boş'), 'boş');
    assert.equal(formatDateTime(value, 'boş'), 'boş');
    assert.equal(formatLongDate(value, 'boş'), 'boş');
  }
  assert.equal(academyDay('2026-12-31T20:01:00Z'), '2027-01-01');
  assert.equal(academyTime('2026-12-31T20:01:00Z'), '00:01');
  assert.equal(academyDay('invalid'), '');
  assert.equal(academyTime('invalid'), '');
  assert.equal(dayTitle('2026-10-02'), '2 oktyabr 2026-cı il');
  assert.equal(weekTitle('2026-10-05', '2026-10-09'), '5 – 9 oktyabr 2026-cı il');
  assert.equal(weekTitle('2026-09-26', '2026-10-02'), '26 sentyabr – 2 oktyabr 2026-cı il');
  assert.equal(weekTitle('2026-12-28', '2027-01-03'), '28 dekabr 2026-cı il – 3 yanvar 2027-ci il');
});

test('ordinal suffix follows the final spoken word including hundreds, thousands and invalid numbers', () => {
  for (const [value, expected] of [[1, 'ci'], [3, 'cü'], [6, 'cı'], [9, 'cu'], [10, 'cu'], [20, 'ci'], [100, 'cü'], [1000, 'ci'], [120, 'ci'], [0, 'cı'], [-3, 'cü'], [Infinity, 'cı'], [NaN, 'cı']]) assert.equal(ordinalSuffix(value), expected);
  assert.equal(ordinal(30), '30-cu');
});

test('request metrics count 5xx, durations and methods and return detached counters', () => {
  const before = getMetricsSnapshot();
  recordRequestMetric('get', 200, 10);
  recordRequestMetric('POST', 503, 30);
  const after = getMetricsSnapshot();
  assert.equal(after.totalRequests, before.totalRequests + 2);
  assert.equal(after.totalErrors, before.totalErrors + 1);
  assert.equal(after.methodCounts.GET, (before.methodCounts.GET || 0) + 1);
  assert.equal(after.statusCounts['503'], (before.statusCounts['503'] || 0) + 1);
  assert.ok(after.maxResponseMs >= 30);
  assert.ok(after.uptimeMs >= before.uptimeMs);
  assert.ok(after.lastRequestAt);
  after.statusCounts['503'] = 99999;
  assert.notEqual(getMetricsSnapshot().statusCounts['503'], 99999);
});

test('suspicion totals and returned type counters cannot mutate internal monitoring state', (context) => {
  context.mock.method(console, 'warn', () => {});
  const before = getSuspiciousSnapshot();
  recordSuspicious('edge-probe', { path: '/safe' });
  const after = getSuspiciousSnapshot();
  assert.equal(after.total, before.total + 1);
  assert.equal(after.byType['edge-probe'], (before.byType['edge-probe'] || 0) + 1);
  after.byType['edge-probe'] = 99999;
  assert.notEqual(getSuspiciousSnapshot().byType['edge-probe'], 99999);
});

test('CORS rejects malformed and foreign origins while allowing direct and proxy host matches', () => {
  const req = { headers: { host: 'journal.test', 'x-forwarded-host': 'academy.test, proxy.test' } };
  assert.equal(isOriginAllowed(req, undefined), true);
  assert.equal(isOriginAllowed(req, 'https://journal.test'), true);
  assert.equal(isOriginAllowed(req, 'https://academy.test'), true);
  assert.equal(isOriginAllowed(req, 'http://localhost:5174/'), true);
  assert.equal(isOriginAllowed(req, 'https://foreign.test'), false);
  assert.equal(isOriginAllowed(req, 'not a URL'), false);
});
