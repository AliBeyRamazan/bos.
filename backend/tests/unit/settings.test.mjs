// The academy's settings (İdarəetmə → Tənzimləmələr): read by everyone, changed by admins only,
// checked before they are stored, logged with what changed, and in force at once (the admission
// rule, the semester's dates).
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

const { currentSemesterRange } = await import('../../dist/services/exams.js');
const { applyAcademySettings } = await import('../../dist/services/academySettings.js');
// The module itself, not a copy of its value: the rule is a live binding.
const scoring = await import('../../dist/services/examScoring.js');

beforeEach(() => startApp());
after(stopApp);

const valid = (extra = {}) => ({
  lessonTimes: [{ start: '08:30', end: '09:50' }, { start: '10:00', end: '11:20' }, { start: '11:30', end: '12:50' }],
  semesters: [{ name: 'Payız semestri', start: '2026-09-15', end: '2026-12-29' }],
  rules: { admissionMinScore: 20, admissionMinGrades: 4, attendanceWarnBelow: 92, attendanceAlarmBelow: 80, platoonLimit: 30 },
  subjectNames: [{ short: 'ADİAK', full: 'Azərbaycan dilində işgüzar və akademik kommunikasiya' }],
  texts: { academyName: 'Polis Akademiyası', reportSigner: 'Tədris şöbəsinin rəisi, polis polkovniki A. Əliyev' },
  ...extra,
});

test('everyone reads the settings, before signing in too; the defaults stand until an admin changes them', async () => {
  const response = await call('/settings');
  assert.equal(response.status, 200);
  assert.equal(response.json.settings.rules.admissionMinScore, 17);
  assert.equal(response.json.settings.lessonTimes.length, 4);
  assert.deepEqual(response.json.lifecycle, { promotionMonth: 8, promotionDay: 30, maxCourse: 4 });
});

test('only an admin changes them; nonsense is refused with the reason and nothing is stored', async () => {
  const teacher = await login('raliyev');
  assert.equal((await call('/admin/settings', { method: 'PUT', token: teacher, body: { settings: valid() } })).status, 403);
  const admin = await login('admin');
  const overlapping = await call('/admin/settings', { method: 'PUT', token: admin, body: { settings: valid({ lessonTimes: [{ start: '09:00', end: '10:20' }, { start: '10:00', end: '11:00' }] }) } });
  assert.equal(overlapping.status, 400);
  assert.match(overlapping.json.error.message, /Dərs saatları/);
  const alarm = await call('/admin/settings', { method: 'PUT', token: admin, body: { settings: valid({ rules: { ...valid().rules, attendanceAlarmBelow: 95 } }) } });
  assert.equal(alarm.status, 400);
  const across = await call('/admin/settings', { method: 'PUT', token: admin, body: { settings: valid({ semesters: [{ name: 'Qış', start: '2026-12-01', end: '2027-01-31' }] }) } });
  assert.equal(across.status, 400, 'a semester stays within one half-year');
  const fewer = await call('/admin/settings', { method: 'PUT', token: admin, body: { lifecycle: { maxCourse: 2 } } });
  assert.equal(fewer.status, 400, 'the 3rd course has cadets');
  assert.deepEqual(db().settings, {});
});

test('a change is stored, in force at once and in the audit log with what it was before', async () => {
  const admin = await login('admin');
  const saved = await call('/admin/settings', { method: 'PUT', token: admin, body: { settings: valid(), lifecycle: { promotionMonth: 9, promotionDay: 1 } } });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.settings.rules.admissionMinScore, 20);
  assert.deepEqual(saved.json.lifecycle, { promotionMonth: 9, promotionDay: 1, maxCourse: 4 });
  assert.equal((await call('/settings')).json.settings.texts.reportSigner, 'Tədris şöbəsinin rəisi, polis polkovniki A. Əliyev');
  // The admission rule of every report is the new one.
  assert.equal(scoring.ADMISSION_MIN_SCORE, 20);
  const alerts = await call('/exams/admission-alerts?records=0', { token: admin });
  assert.equal(alerts.json.rules.admissionMinScore, 20);
  assert.equal(alerts.json.rules.admissionMinGrades, 4);
  // The stored semester is the semester.
  assert.deepEqual(currentSemesterRange(new Date('2026-10-05T12:00:00')), { startDate: '2026-09-15', endDate: '2026-12-29' });
  assert.deepEqual(currentSemesterRange(new Date('2026-08-05T12:00:00')), { startDate: '2026-07-01', endDate: '2026-12-31' }, 'outside it, the half-year');

  const entry = db().auditLog.find((item) => item.action === 'Tənzimləmələr dəyişdirildi');
  assert.ok(entry, 'the change is logged');
  const admission = entry.changes.find((change) => change.field === 'İmtahana buraxılma');
  assert.deepEqual([admission.before, admission.after], ['17 bal, 3 qiymət', '20 bal, 4 qiymət']);
  assert.ok(entry.changes.some((change) => change.field === 'Kursların keçirilməsi günü' && change.after === '01.09'));

  // A restored state brings its own settings into force.
  applyAcademySettings({});
  await startApp();
  await call('/settings');
  assert.equal(scoring.ADMISSION_MIN_SCORE, 17);
});

test('the technical panel reads the server\'s own settings, never a secret', async () => {
  const admin = await login('admin');
  const info = await call('/system/server-info', { token: admin });
  assert.equal(info.status, 200, info.text);
  assert.deepEqual(Object.keys(info.json).sort(), ['ai', 'backups', 'sessions']);
  assert.ok(!info.text.includes(process.env.JWT_SECRET));
  const inspector = await login('inspektor2');
  assert.equal((await call('/system/server-info', { token: inspector })).status, 403);
});
