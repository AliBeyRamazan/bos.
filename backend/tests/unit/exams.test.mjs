import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

const RANGE = 'dateFrom=2026-07-01&dateTo=2026-12-31';
const CH = encodeURIComponent('Cinayət hüququ');

const addGrade = (studentId, grade, date, extra = {}) => db().grades.push({
  id: `exam-${studentId}-${date}-${grade}-${db().grades.length}`,
  studentId,
  grade,
  subject: 'Cinayət hüququ',
  date,
  courseId: '2',
  teamId: '1',
  teacher: 'raliyev',
  ...extra,
});

const subjectId = () => db().subjects.find((item) => item.name === 'Cinayət hüququ').id;

test('a subject scheme defaults to no midterms and validates the 50-point split', async () => {
  const admin = await login('admin');
  const configs = await call('/exams/configs', { token: admin });
  assert.equal(configs.status, 200, configs.text);
  const ch = configs.json.configs.find((item) => item.subject === 'Cinayət hüququ');
  assert.deepEqual(ch.scheme.midterms, []);
  assert.equal(ch.scheme.coefficient, 4);
  assert.equal(configs.json.rules.admissionMinScore, 17);

  // One 25-point midterm leaves 15 points: the coefficient defaults to 1.5.
  const one = await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [25] } });
  assert.equal(one.status, 200, one.text);
  assert.equal(one.json.scheme.coefficient, 1.5);

  const tooMuch = await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [25], coefficient: 3 } });
  assert.equal(tooMuch.status, 400, 'free work 10 + midterm 25 + 10 x 3 is more than 50');
  const overMidterms = await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [20, 10] } });
  assert.equal(overMidterms.status, 400);

  const inspector = await login('inspektor2');
  const forbidden = await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: inspector, body: { midterms: [] } });
  assert.equal(forbidden.status, 403);
});

test('the scoreboard adds free work, midterms and the weighted average, then the semester exam', async () => {
  const admin = await login('admin');
  await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [10, 15] } });
  // Tural Rzayev: g-1 (8) from the seed plus 9, 10, 9 -> average 9, x 1.5 = 13.5.
  addGrade(1, 9, '2026-09-01');
  addGrade(1, 10, '2026-09-08');
  addGrade(1, 9, '2026-09-15');
  // Free work 8 of 10 answers -> 8 of 10 points.
  addGrade(1, 8, '2026-09-20', { note: { entryType: 'free-work', answers: [1, 1, 1, 1, 1, 1, 1, 1, 0, 0], totalScore: 8 } });

  const saveMidterm = (sequence, entries) => call('/exams/results', {
    method: 'PUT',
    token: admin,
    body: { type: 'midterm', course: 2, team: 1, subject: 'Cinayət hüququ', sequence, date: '2026-10-01', entries },
  });
  assert.equal((await saveMidterm(1, [{ studentId: 1, score: 9 }])).status, 200);
  // Imports may name cadets by card number.
  const second = await saveMidterm(2, [{ studentNumber: 'AZ20001', score: 12.5 }]);
  assert.equal(second.status, 200, second.text);
  const overMax = await saveMidterm(1, [{ studentId: 2, score: 11 }]);
  assert.equal(overMax.status, 400, 'the first midterm is worth 10');

  const board = await call(`/exams/scoreboard?course=2&team=1&subject=${CH}&${RANGE}`, { token: admin });
  assert.equal(board.status, 200, board.text);
  const tural = board.json.rows.find((row) => row.studentId === 1);
  assert.equal(tural.average, 9);
  assert.equal(tural.activityScore, 13.5);
  assert.equal(tural.freeWorkScore, 8);
  assert.deepEqual(tural.midtermScores, [9, 12.5]);
  assert.equal(tural.preExamTotal, 43);
  assert.equal(tural.admitted, true);
  assert.equal(tural.status, 'awaiting-exam');

  // Murad Abbasov has no grades at all: not admitted, and his exam score is refused.
  const murad = board.json.rows.find((row) => row.studentId === 2);
  assert.equal(murad.admitted, false);
  assert.equal(murad.issues, undefined);
  assert.ok(murad.admissionIssues.length === 2, JSON.stringify(murad.admissionIssues));

  const semester = (entries) => call('/exams/results', {
    method: 'PUT',
    token: admin,
    body: { type: 'semester', course: 2, team: 1, subject: 'Cinayət hüququ', date: '2026-10-02', entries },
  });
  const refused = await semester([{ studentId: 2, score: 30 }]);
  assert.equal(refused.status, 400);
  assert.equal(refused.json.error.code, 'invalid-results');
  assert.match(refused.json.error.message, /Abbasov Murad semestr imtahanına buraxılmayıb/);
  assert.equal((await semester([{ studentId: 1, score: 40 }])).status, 200);

  const final = await call(`/exams/scoreboard?course=2&team=1&subject=${CH}&student=1&${RANGE}`, { token: admin });
  const row = final.json.rows[0];
  assert.equal(final.json.rows.length, 1);
  assert.equal(row.total, 83);
  assert.equal(row.letter, 'B');
  assert.equal(row.status, 'passed');
  assert.equal(row.results.semester.score, 40);
  assert.equal(final.json.summary.letters.B, 1);

  // Clearing a score removes the record.
  assert.equal((await semester([{ studentId: 1, score: null }])).json.cleared, 1);
});

test('an inspector enters results only for the courses assigned to them', async () => {
  const inspector3 = await login('inspektor3');
  const response = await call('/exams/results', {
    method: 'PUT',
    token: inspector3,
    body: { type: 'semester', course: 2, team: 1, subject: 'Cinayət hüququ', entries: [{ studentId: 1, score: 10 }] },
  });
  assert.equal(response.status, 403);
  const board = await call(`/exams/scoreboard?course=2&team=1&subject=${CH}`, { token: inspector3 });
  assert.equal(board.status, 403);
});

test('admission alerts name cadets below 17 points or with fewer than 3 grades', async () => {
  const admin = await login('admin');
  const alerts = await call(`/exams/admission-alerts?course=2&team=1&${RANGE}`, { token: admin });
  assert.equal(alerts.status, 200, alerts.text);
  const tural = alerts.json.alerts.find((item) => item.studentId === 1 && item.subject === 'Cinayət hüququ');
  // One grade (8): 8 x 4 = 32 points, but only one grade.
  assert.ok(tural, JSON.stringify(alerts.json.alerts));
  assert.equal(tural.missingGrades, 2);
  assert.equal(tural.missingPoints, 0);
  assert.ok(alerts.json.alerts.every((item) => item.course === 2 && item.team === 1));

  addGrade(1, 8, '2026-09-01');
  addGrade(1, 8, '2026-09-02');
  const after = await call(`/exams/admission-alerts?course=2&team=1&subject=${CH}&${RANGE}`, { token: admin });
  assert.equal(after.json.alerts.some((item) => item.studentId === 1), false, 'three grades and 32 points: admitted');
});

test('removing a midterm from the scheme asks before dropping its entered results', async () => {
  const admin = await login('admin');
  await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [10, 15] } });
  await call('/exams/results', {
    method: 'PUT',
    token: admin,
    body: { type: 'midterm', course: 2, team: 1, subject: 'Cinayət hüququ', sequence: 2, date: '2026-10-01', entries: [{ studentId: 1, score: 10 }] },
  });
  const conflict = await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [25] } });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.error.code, 'orphaned-results');
  assert.match(conflict.json.error.message, /1 daxil edilmiş/);
  const confirmed = await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [25], dropOrphanedResults: true } });
  assert.equal(confirmed.status, 200, confirmed.text);
  assert.equal(confirmed.json.removedResults, 1);
  assert.equal(db().examResults.length, 0);
});

test('a 20-point midterm leaves 20 points: the coefficient becomes 2; off-list values are refused', async () => {
  const admin = await login('admin');
  const twenty = await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [20] } });
  assert.equal(twenty.status, 200, twenty.text);
  assert.equal(twenty.json.scheme.coefficient, 2, '10 + 20 + 10 x 2 = 50');

  const ten = await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [10] } });
  assert.equal(ten.json.scheme.coefficient, 3, '10 + 10 + 10 x 3 = 50');

  const offListCoefficient = await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [20], coefficient: 1.7 } });
  assert.equal(offListCoefficient.status, 400);
  const offListMidterm = await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [12] } });
  assert.equal(offListMidterm.status, 400);
  // A smaller coefficient than suggested is allowed (the pre-exam maximum is then below 50).
  const smaller = await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [20], coefficient: 1.5 } });
  assert.equal(smaller.status, 200, smaller.text);
});

test('scores have one decimal and every part of the score is rounded to one decimal', async () => {
  const admin = await login('admin');
  await call(`/exams/configs/${subjectId()}`, { method: 'PUT', token: admin, body: { midterms: [25] } });
  // g-1 (8) + 7 + 6 + 6 + 7 + 7 = average 6.833... -> 6.8; x 1.5 = 10.2.
  [7, 6, 6, 7, 7].forEach((grade, index) => addGrade(1, grade, `2026-09-0${index + 1}`));

  const save = (score) => call('/exams/results', {
    method: 'PUT',
    token: admin,
    body: { type: 'midterm', course: 2, team: 1, subject: 'Cinayət hüququ', sequence: 1, date: '2026-10-01', entries: [{ studentId: 1, score }] },
  });
  const twoDecimals = await save(16.32);
  assert.equal(twoDecimals.status, 400);
  assert.match(twoDecimals.json.error.message, /bir onluq/);
  assert.equal((await save(16.3)).status, 200);

  const board = await call(`/exams/scoreboard?course=2&team=1&subject=${CH}&student=1&${RANGE}`, { token: admin });
  const row = board.json.rows[0];
  assert.equal(row.average, 6.8);
  assert.equal(row.activityScore, 10.2);
  assert.deepEqual(row.midtermScores, [16.3]);
  assert.equal(row.preExamTotal, 26.5);
  for (const value of [row.average, row.activityScore, row.freeWorkScore, row.preExamTotal]) {
    assert.equal(Math.round(value * 10) / 10, value, `${value} has one decimal`);
  }
});

test('the semester of the filters runs from the first to the last lesson of the uploaded schedule', async () => {
  const admin = await login('admin');
  const now = new Date();
  const year = now.getFullYear();
  const [from, to] = now.getMonth() <= 5 ? [`${year}-02-09`, `${year}-05-29`] : [`${year}-09-15`, `${year}-12-26`];
  const lesson = (id, date) => ({ id, date, course: '2', team: '1', subject: 'Cinayət hüququ', teacher: 'Rəşad Əliyev', kafedra: 'Cinayət hüququ' });
  // Last year's lesson is another semester.
  db().schedule = [lesson('s1', to), lesson('s2', from), lesson('s3', `${year - 1}-10-01`)];
  const options = await call('/exams/options', { token: admin });
  assert.equal(options.status, 200, options.text);
  assert.deepEqual(options.json.semesterByCourse['2'], { startDate: from, endDate: to, fromSchedule: true });

  // Without a schedule: the calendar half-year.
  db().schedule = [];
  const empty = await call('/exams/options', { token: admin });
  assert.equal(empty.json.semester.fromSchedule, false);
  assert.equal(empty.json.semester.startDate, now.getMonth() <= 5 ? `${year}-01-01` : `${year}-07-01`);
});

test('the grade extract without a platoon covers the whole course', async () => {
  const admin = await login('admin');
  const courseTwo = db().students.filter((student) => Number(student.course) === 2);
  const platoons = new Set(courseTwo.map((student) => Number(student.team)));
  addGrade(courseTwo[0].id, 7, '2026-09-15', { teamId: String(courseTwo[0].team) });
  const extract = await call(`/statistics/grade-extract?course=2&${RANGE}`, { token: admin });
  assert.equal(extract.status, 200, extract.text);
  assert.equal(extract.json.overview.studentCount, courseTwo.length);
  assert.equal(extract.json.filters.team, undefined);
  assert.ok(platoons.size >= 1);

  const attendance = await call(`/statistics/attendance-extract?course=2&records=0&${RANGE}`, { token: admin });
  assert.equal(attendance.status, 200, attendance.text);
  assert.deepEqual(attendance.json.records, []);
  assert.ok(Array.isArray(attendance.json.teamSummary));
});

test('the exams\' overview counts each platoon\'s admitted cadets, results and the cadets not admitted', async () => {
  const admin = await login('admin');
  const overview = async () => {
    const response = await call(`/exams/overview?course=2&${RANGE}`, { token: admin });
    assert.equal(response.status, 200, response.text);
    return response.json;
  };
  const cell = (data, team, subject) => data.cells.find((row) => row[0] === team && data.subjects[row[1]] === subject);
  // [platoon, subject, cadets, admitted, pre-exam sum, midterms entered, midterms in the scheme, exams entered, total sum, passed, failed]
  const before = await overview();
  assert.deepEqual(cell(before, 1, 'Cinayət hüququ').slice(2, 4), [2, 0]);
  assert.ok(before.notAdmitted.some((row) => row.studentId === 1 && row.subject === 'Cinayət hüququ' && row.issues.length > 0));

  addGrade(1, 8, '2026-09-01');
  addGrade(1, 8, '2026-09-02');
  const after = await overview();
  assert.deepEqual(cell(after, 1, 'Cinayət hüququ').slice(2, 4), [2, 1]);
  assert.equal(after.notAdmitted.some((row) => row.studentId === 1 && row.subject === 'Cinayət hüququ'), false);
  assert.equal(after.notAdmittedCount, after.notAdmitted.length);
  // Those with no graded lessons left to catch up are counted apart (no lessons ahead in this test).
  assert.equal(after.unreachableCount, after.notAdmittedCount);
  assert.ok(after.semester && after.semester.startDate && after.semester.endDate);

  assert.equal((await call('/exams/overview', { token: admin })).status, 400);
  assert.equal((await call(`/exams/overview?course=2&${RANGE}`, { token: await login('raliyev') })).status, 403);
});

test('the admission outlook: out of reach even at best, short at the cadet\'s pace, or on track', async () => {
  const { admissionOutlook, defaultScheme } = await import('../../dist/services/examScoring.js');
  // No midterms: free work (10) + average x 4.
  const scheme = defaultScheme();
  const input = (grades, freeWork = []) => ({ grades, freeWork, midterms: [], semesterExam: null });
  assert.equal(admissionOutlook(input([6]), scheme, 0).outlook, 'unreachable', 'one grade and no lessons left');
  assert.equal(admissionOutlook(input([1, 1, 1], [0]), scheme, 0).outlook, 'unreachable', 'free work done, no lessons left, 4 points');
  assert.equal(admissionOutlook(input([2, 2, 2]), scheme, 2).outlook, 'at-risk', 'two 10s could lift it, the pace does not');
  assert.equal(admissionOutlook(input([6, 7]), scheme, 3).outlook, 'on-track');
  assert.equal(admissionOutlook(input([8, 9, 9]), scheme, 0).outlook, 'admitted');
  assert.equal(admissionOutlook(input([]), scheme, 5).outlook, 'on-track', 'no grades yet: no pace to judge');
  const risky = admissionOutlook(input([2, 2, 2]), scheme, 2);
  assert.ok(risky.projected < 17 && risky.best >= 17, JSON.stringify(risky));
});
