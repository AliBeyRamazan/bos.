import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => { await startApp(); });
after(stopApp);
const generate = (token, extra = {}) => call('/ai/student-report', { method: 'POST', token, body: { course: 2, team: 1, studentId: 1, dateFrom: '2026-10-01', dateTo: '2026-10-10', ...extra } });

test('AI starts without a snapshot and does not invent a Gemini package', async () => {
  const token = await login('admin');
  const pipeline = await call('/ai/pipeline', { token });
  assert.equal(pipeline.status, 200);
  assert.equal(pipeline.json.latestSnapshot, null);
  assert.equal(pipeline.json.geminiPackage, null);
  assert.equal((await call('/ai/gemini-package', { token })).status, 404);
});

test('AI student options and report access follow the inspector course boundaries', async () => {
  const inspector = await login('inspektor2');
  const options = await call('/ai/student-options', { token: inspector });
  assert.deepEqual(options.json.courses, [2]);
  assert.deepEqual(options.json.students.map((student) => student.id).sort(), [1, 2, 3]);
  const denied = await generate(inspector, { course: 3, team: 1, studentId: 4 });
  assert.equal(denied.status, 400, denied.text);
  assert.equal(db().aiReports.length, 0);
  for (const path of ['/ai/student-options', '/ai/pipeline', '/ai/gemini-package']) {
    assert.equal((await call(path, { token: await login('raliyev') })).status, 403, path);
  }
});

test('AI averages include zero, exclude dates outside the request and persist the correct author', async () => {
  db().grades.push(
    { id: 'zero', studentId: 1, grade: 0, subject: 'Cinayət hüququ', date: '2026-10-06', courseId: '2', teamId: '1' },
    { id: 'outside-range', studentId: 1, grade: 10, subject: 'Cinayət hüququ', date: '2026-10-20', courseId: '2', teamId: '1' },
  );
  db().attendance.push(
    { id: 'present', studentId: 1, subject: 'Cinayət hüququ', date: '2026-10-05', status: 'iştirak edir' },
    { id: 'ill', studentId: 1, subject: 'Cinayət hüququ', date: '2026-10-06', status: 'xəstə' },
  );
  const reply = await generate(await login('inspektor2'));
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.json.summary.overallAverage, 4);
  assert.equal(reply.json.summary.overallAttendanceRate, 50);
  assert.equal(reply.json.summary.gradeRecords, 2);
  assert.equal(db().aiReports[0].createdById, 'insp-2');
  assert.equal(db().aiReports[0].id, reply.json.snapshotId);
  assert.ok(!reply.text.includes('Kərimov'), 'another course must not enter the analysis');
});

test('a cadet with no records has no fabricated average or attendance percentage', async () => {
  const reply = await generate(await login('admin'), { studentId: 2 });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.json.summary.overallAverage, null);
  assert.equal(reply.json.summary.overallAttendanceRate, null);
  assert.equal(reply.json.summary.gradeRecords, 0);
});

test('invalid AI filters do not create snapshots', async () => {
  const token = await login('admin');
  for (const extra of [{ course: 0 }, { studentId: 999999 }, { team: 2 }, { dateFrom: 'yesterday' }, { dateFrom: '2026-10-11', dateTo: '2026-10-01' }]) {
    const reply = await generate(token, extra);
    assert.equal(reply.status, 400, reply.text);
    assert.equal(db().aiReports.length, 0);
  }
});

test('AI ingest rejects malformed shapes, unapproved fields and oversized payloads', async () => {
  const token = await login('admin');
  for (const report of [undefined, [], {}, { summary: null, reportText: 'x' }, { summary: {}, reportText: 3 }, { summary: {}, reportText: 'x', teachers: {} }, { summary: {}, reportText: 'x'.repeat(500001) }]) {
    const reply = await call('/ai/ingest', { method: 'POST', token, body: { report } });
    assert.equal(reply.status, 400, reply.text.slice(0, 200));
    assert.equal(db().aiReports.length, 0);
  }
});

test('ingested reports preserve zero values and the history is bounded and newest first', async () => {
  const token = await login('admin');
  for (let index = 0; index < 23; index++) {
    const reply = await call('/ai/ingest', { method: 'POST', token, body: { report: {
      summary: { overallAverage: 0, overallAttendanceRate: 0 }, reportText: `Sınaq ${index}`,
    } } });
    assert.equal(reply.status, 201, reply.text);
  }
  assert.equal(db().aiReports.length, 10);
  assert.equal(db().aiReports[0].report.generatedReport.reportText, 'Sınaq 22');
  assert.equal(db().aiReports.at(-1).report.generatedReport.reportText, 'Sınaq 13');
  const latest = await call('/ai/pipeline', { token });
  assert.equal(latest.json.normalizedReport.summary.selectedCourseAverage, 0);
  assert.equal(latest.json.normalizedReport.summary.selectedCourseAttendance, 0);
  assert.equal((await call('/ai/gemini-package', { token })).json.context.summary.selectedCourseAverage, 0);
});
