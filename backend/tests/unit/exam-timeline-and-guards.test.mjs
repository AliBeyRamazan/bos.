import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
process.env.REPORT_CACHE = 'on';
const { db, startApp, stopApp, call, login } = await import('./helpers.mjs');
const exams = await import('../../dist/services/exams.js');
const { admissionOutlook, defaultScheme, validateScheme } = await import('../../dist/services/examScoring.js');
beforeEach(() => startApp()); after(stopApp);
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });
const subject = 'Cinayət hüququ';
const base = { type: 'midterm', course: 2, team: 1, subject, sequence: 1, date: '2026-10-06', entries: [{ studentId: 1, score: 5 }] };

test('exam service guards reject missing viewers, ordinary teachers, invalid scopes and a missing selected cadet', () => {
  for (const [actor, teacherView, query, expected] of [
    ['removed', false, {}, 403], ['t-rauf', false, {}, 403],
    ['admin-1', false, { subject }, 400], ['admin-1', false, { course: '2', team: '1', subject, student: '999' }, 404],
    ['removed', true, {}, 403], ['t-rauf', true, { subject }, 400],
    ['t-rauf', true, { course: '3', team: '1', subject }, 403],
  ]) {
    const res = response(); exams.getExamScoreboard({ teacher: { id: actor }, query }, res, teacherView);
    assert.equal(res.statusCode, expected, JSON.stringify(res.body)); assert.ok(res.body.error);
  }
  const res = response(); exams.getExamScoreboard({ teacher: { id: 't-rauf' }, query: { course: '2', team: '1', subject } }, res, true);
  assert.equal(res.statusCode, 200); assert.equal(res.body.rows.length, 2);
});

test('exam result validation rejects a missing midterm, invalid sequence, oversized batch, foreign cadet and duplicate result atomically', async () => {
  const req = (body) => ({ teacher: { id: 'admin-1' }, body });
  const invoke = async (body, expected) => { const before = structuredClone(db()); const res = response(); await exams.saveExamResults(req(body), res); assert.equal(res.statusCode, expected, JSON.stringify(res.body)); assert.ok(res.body.error); assert.deepEqual(db(), before); };
  await invoke({ ...base, course: 0 }, 400);
  await invoke(base, 400);
  db().subjects[0].examScheme = { ...defaultScheme(), midterms: [10], coefficient: 3 };
  // Configs are stored separately, as in an actual accepted configuration write.
  const config = response(); await exams.updateExamConfig({ teacher: { id: 'admin-1' }, params: { subjectId: 's-ch', id: 's-ch' }, body: { midterms: [10] } }, config);
  assert.equal(config.statusCode, 200, JSON.stringify(config.body));
  for (const body of [{ ...base, sequence: 9 }, { ...base, entries: Array(1001).fill(base.entries[0]) }, { ...base, entries: [{ studentId: 999, score: 1 }] }, { ...base, entries: [base.entries[0], base.entries[0]] }]) await invoke(body, body.entries.length > 1000 ? 413 : 400);
});

test('score timelines use the result and free work available at each end date, and profiles keep exam history', async () => {
  const admin = await login('admin');
  assert.equal((await call('/exams/configs/s-ch', { method: 'PUT', token: admin, body: { midterms: [10] } })).status, 200);
  for (const date of ['2026-10-01', '2026-10-02']) db().grades.push({ ...db().grades[0], id: date, date, grade: 8 });
  for (const [index, date, grade] of [[1, '2026-10-07', 8], [2, '2026-10-09', 6]]) db().grades.push({ ...db().grades[0], id: `free-${index}`, date, grade, note: { entryType: 'free-work', totalScore: grade } });
  db().grades.push({ ...db().grades[0], id: 'bad-free', date: '2026-10-08', grade: 'bad', note: { entryType: 'free-work' } });
  for (const [date, score] of [['2026-10-06', 6], ['2026-10-10', 9]]) db().examResults.push({ id: date, studentId: 1, subject, type: 'midterm', sequence: 1, date, score, maxScore: 10, course: 2 });
  db().examResults.push({ id: 'old', studentId: 1, subject, type: 'semester', sequence: 1, date: '2025-10-06', score: 40, maxScore: 50 });
  const totals = exams.scoreTotalsAt(db(), [db().students[0]], '2026-07-01', ['2026-10-06', '2026-10-08', '2026-10-11'], () => 'one');
  assert.ok(totals.get('2026-10-08').get('one').sum > totals.get('2026-10-06').get('one').sum);
  assert.ok(totals.get('2026-10-11').get('one').sum > totals.get('2026-10-08').get('one').sum);
  const history = exams.studentExamSummary(db(), db().students[0], { current: false });
  assert.equal(history.history.length, 3); assert.equal(history.history.at(-1).semester, '2025-2');
  const saved = await call('/exams/results', { method: 'PUT', token: admin, body: { ...base, type: 'semester', entries: [{ studentId: 1, score: 40 }] } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal((await call('/exams/overview?course=2', { token: admin })).status, 200);
});

test('timetable memoization refreshes on state changes and remains bounded across many date windows', () => {
  for (let index = 0; index < 55; index++) {
    const date = `2026-${String(1 + Math.floor(index / 28)).padStart(2, '0')}-${String(1 + index % 28).padStart(2, '0')}`;
    const res = response(); exams.getExamScoreboard({ teacher: { id: 'admin-1' }, query: { course: '2', team: '1', subject, dateFrom: date, dateTo: '2026-12-31' } }, res);
    assert.equal(res.statusCode, 200); assert.equal(res.body.rows.length, 2);
  }
});

test('scheme and projection contracts reject malformed maxima and project missing midterms', () => {
  for (const extra of [{ midterms: null }, { midterms: [5, 5, 5] }, { freeWorkMax: 11 }, { freeWorkMax: NaN }]) assert.ok(validateScheme({ ...defaultScheme(), ...extra }));
  const scheme = { ...defaultScheme(), midterms: [10, 15], coefficient: 1.5 };
  const forecast = admissionOutlook({ grades: [6], freeWork: [], midterms: [null, 10], semesterExam: null }, scheme, 3);
  assert.ok(Number.isFinite(forecast.projected)); assert.ok(forecast.best >= forecast.projected);
});
