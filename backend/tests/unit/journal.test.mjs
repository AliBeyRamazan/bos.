import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { db, seedState, startApp, stopApp } from './helpers.mjs';
import { getViewerAccess } from '../../dist/security/accessControl.js';
import {
  attendanceOf,
  gradesOf,
  lessonRecordsIndex,
  list,
  record,
  remove,
  saveLesson,
  update,
} from '../../dist/services/journal.js';

const SUBJECT = 'Cinayət hüququ';
const DAY = '2026-10-13';
const LECTURE_DAY = '2026-10-14';
const FUTURE_DAY = '2027-02-01';

function fixtureState() {
  const state = seedState();
  const row = (id, kind, teacher, startTime, date = DAY) => ({
    id,
    course: 2,
    team: 1,
    date,
    startTime,
    endTime: '',
    subject: SUBJECT,
    teacher,
    topic: '',
    room: '101',
    lessonKind: kind,
  });
  state.schedule.push(
    row('sem-13', 'seminar', 'Rauf Əliyev', '09:00'),
    row('kol-13', 'kollokvium', 'Elvin Məmmədov', '10:30'),
    row('lec-14', 'lecture', 'Rauf Əliyev', '09:00', LECTURE_DAY),
    row('future', 'seminar', 'Rauf Əliyev', '09:00', FUTURE_DAY),
  );
  return state;
}

beforeEach(async () => {
  await startApp(fixtureState());
});

after(stopApp);

const actor = (id) => db().teachers[id];
const viewer = (id) => getViewerAccess(db(), id);

test('locking rules: lesson grades and attendance lock on save, repeat-save is idempotent, edits/deletes are 423, free-work stays open', async () => {
  const rauf = viewer('t-rauf');
  const raufActor = actor('t-rauf');
  const elvin = viewer('t-elvin');
  const elvinActor = actor('t-elvin');
  const inspector = viewer('insp-2');
  const inspectorActor = actor('insp-2');

  // Managers are read-only.
  const deniedMgr = await record(db(), inspector, inspectorActor, {
    kind: 'grade', studentId: 1, subject: SUBJECT, date: DAY, grade: 8, note: { lessonType: 'Seminar' },
  });
  assert.equal(deniedMgr.ok, false);
  assert.equal(deniedMgr.status, 403);

  // Creating a lesson grade locks it immediately and strips teacher login IDs from returned records.
  const created = await record(db(), rauf, raufActor, {
    kind: 'grade', studentId: 1, subject: '  cinayət   hüququ  ', date: DAY, grade: 7, note: { lessonType: 'Seminar' },
  });
  assert.equal(created.ok, true);
  assert.equal(created.status, 201);
  assert.equal(created.record.subject, SUBJECT);
  assert.ok(created.record.lockedAt && created.record.submittedAt);
  assert.equal('teacher' in created.record, false, 'teacher login ID is redacted');
  assert.equal('createdByUsername' in created.record, false);

  // Repeat-saving the exact same value succeeds idempotently (200, same ID).
  const repeat = await record(db(), rauf, raufActor, {
    kind: 'grade', studentId: 1, subject: SUBJECT, date: DAY, grade: 7, note: { lessonType: 'Seminar' },
  });
  assert.equal(repeat.ok, true);
  assert.equal(repeat.status, 200);
  assert.equal(repeat.record.id, created.record.id);

  // Changing a locked lesson grade via record, update, remove, or saveLesson returns 423.
  const changed = await record(db(), rauf, raufActor, {
    kind: 'grade', studentId: 1, subject: SUBJECT, date: DAY, grade: 9, note: { lessonType: 'Seminar' },
  });
  assert.equal(changed.ok, false);
  assert.equal(changed.status, 423);

  const updated = await update(db(), rauf, raufActor, { kind: 'grade', id: created.record.id, grade: 9 });
  assert.equal(updated.ok, false);
  assert.equal(updated.status, 423);

  const deleted = await remove(db(), rauf, raufActor, { kind: 'grade', id: created.record.id });
  assert.equal(deleted.ok, false);
  assert.equal(deleted.status, 423);

  const batchLocked = await saveLesson(db(), rauf, raufActor, {
    subject: SUBJECT,
    date: DAY,
    lessonKind: 'seminar',
    entries: [{ studentId: 1, status: 'iştirak edir', grade: 9 }],
  });
  assert.equal(batchLocked.ok, false);
  assert.equal(batchLocked.status, 423);
  assert.equal(batchLocked.error.code, 'locked');

  // Colleague cannot overwrite Rauf's seminar cell even with the same value.
  const colleague = await record(db(), elvin, elvinActor, {
    kind: 'grade', studentId: 1, subject: SUBJECT, date: DAY, grade: 7, note: { lessonType: 'Seminar' },
  });
  assert.equal(colleague.ok, false);
  assert.equal(colleague.status, 403);

  // Free work stays unlocked: author can create, update with valid answers, and delete it.
  const answers = [1, 1, 1, 1, 1, 1, 1, 0, 0, 0];
  const fw = await record(db(), rauf, raufActor, {
    kind: 'grade', studentId: 1, subject: SUBJECT, date: DAY, grade: 7, note: { entryType: 'free-work', answers },
  });
  assert.equal(fw.ok, true);
  assert.equal(fw.status, 201);
  assert.equal(fw.record.lockedAt, undefined);
  assert.equal(fw.record.note.totalScore, 7);

  // Mismatched free-work answer sum is rejected.
  const badFw = await update(db(), rauf, raufActor, {
    kind: 'grade', id: fw.record.id, grade: 8, note: { entryType: 'free-work', answers },
  });
  assert.equal(badFw.ok, false);
  assert.equal(badFw.status, 400);

  // Valid free-work update works (and passes strict touchRecord tracking) and can be deleted.
  const fwUpdated = await update(db(), rauf, raufActor, {
    kind: 'grade', id: fw.record.id, grade: 8, note: { entryType: 'free-work', answers: [1, 1, 1, 1, 1, 1, 1, 1, 0, 0] },
  });
  assert.equal(fwUpdated.ok, true);
  assert.equal(fwUpdated.record.grade, 8);
  assert.equal(fwUpdated.record.lockedAt, undefined);

  const fwRemoved = await remove(db(), rauf, raufActor, { kind: 'grade', id: fw.record.id });
  assert.equal(fwRemoved.ok, true);
});

test('cell rules: presence/grade exclusion, lesson-kind separation, lecture constraints, and future-day guard', async () => {
  const rauf = viewer('t-rauf');
  const raufActor = actor('t-rauf');
  const elvin = viewer('t-elvin');
  const elvinActor = actor('t-elvin');

  // Future dates are rejected for teachers.
  assert.equal((await record(db(), rauf, raufActor, {
    kind: 'grade', studentId: 1, subject: SUBJECT, date: FUTURE_DAY, grade: 8,
  })).status, 400);
  assert.equal((await record(db(), rauf, raufActor, {
    kind: 'attendance', studentId: 1, subject: SUBJECT, date: FUTURE_DAY, status: 'qayıb', lessonType: 'Seminar',
  })).status, 400);

  // Lecture accepts lecture attendance only, never grades.
  assert.equal((await record(db(), rauf, raufActor, {
    kind: 'grade', studentId: 1, subject: SUBJECT, date: LECTURE_DAY, grade: 8,
  })).status, 403);
  assert.equal((await record(db(), rauf, raufActor, {
    kind: 'attendance', studentId: 1, subject: SUBJECT, date: LECTURE_DAY, status: 'qayıb', lessonType: 'Mühazirə',
  })).status, 201);

  // Absence blocks grading in the same cell; grade blocks marking absent in the same cell.
  assert.equal((await record(db(), rauf, raufActor, {
    kind: 'attendance', studentId: 1, subject: SUBJECT, date: DAY, status: 'qayıb', lessonType: 'Seminar',
  })).status, 201);
  assert.equal((await record(db(), rauf, raufActor, {
    kind: 'grade', studentId: 1, subject: SUBJECT, date: DAY, grade: 8, note: { lessonType: 'Seminar' },
  })).status, 409);

  // Different lesson kind on the same day (Elvin's kollokvium) is an independent cell.
  assert.equal((await record(db(), elvin, elvinActor, {
    kind: 'grade', studentId: 1, subject: SUBJECT, date: DAY, grade: 9, note: { lessonType: 'Kollokvium' },
  })).status, 201);
  assert.equal((await record(db(), elvin, elvinActor, {
    kind: 'attendance', studentId: 1, subject: SUBJECT, date: DAY, status: 'xəstə', lessonType: 'Kollokvium',
  })).status, 409);
  assert.equal((await record(db(), elvin, elvinActor, {
    kind: 'attendance', studentId: 1, subject: SUBJECT, date: DAY, status: 'iştirak edir', lessonType: 'Kollokvium',
  })).status, 201);

  // Atomic saveLesson rejects grading an absent cadet without mutating any row.
  const beforeGrades = db().grades.length;
  const beforeMarks = db().attendance.length;
  const invalidBatch = await saveLesson(db(), rauf, raufActor, {
    subject: SUBJECT,
    date: DAY,
    lessonKind: 'seminar',
    entries: [
      { studentId: 2, status: 'qayıb', grade: 7 },
    ],
  });
  assert.equal(invalidBatch.ok, false);
  assert.equal(invalidBatch.status, 400);
  assert.equal(db().grades.length, beforeGrades);
  assert.equal(db().attendance.length, beforeMarks);
});

test('single-pass list filtering applies all filters cleanly without duplicate passes or legacy course mismatch', () => {
  const admin = viewer('admin-1');
  const inspector2 = viewer('insp-2');
  const rauf = viewer('t-rauf');

  // Add a legacy grade lacking courseId/teamId (belongs to student 1 in course 2, team 1).
  db().grades.push({
    id: 'legacy-no-course',
    studentId: 1,
    date: '2026-10-08',
    grade: 9,
    subject: SUBJECT,
    createdById: 't-rauf',
    createdByUsername: 'raliyev',
    teacher: 'raliyev',
  });

  const combined = list(db(), admin, 'grades', {
    studentId: '1',
    course: '2',
    team: '1',
    subject: '  cinayət   hüququ ',
    date: '2026-10-08',
  });
  assert.deepEqual(combined.map((item) => item.id), ['legacy-no-course']);

  // Platoon lookup (course + team without studentId) also finds the legacy grade consistently.
  const byPlatoon = list(db(), inspector2, 'grades', { course: '2', team: '1', date: '2026-10-08' });
  assert.deepEqual(byPlatoon.map((item) => item.id), ['legacy-no-course']);

  // Teacher listing redacts login fields.
  const teacherRows = list(db(), rauf, 'grades', { studentId: '1', date: '2026-10-08' });
  assert.equal(teacherRows.length, 1);
  assert.equal('teacher' in teacherRows[0], false);
  assert.equal('createdByUsername' in teacherRows[0], false);
});

test('student and lesson indexes stay synchronized on writes and self-invalidate on deletes/mutations without REPORT_CACHE hacks', async () => {
  // Explicitly confirm this test runs under the default test environment (REPORT_CACHE=off).
  assert.equal(process.env.REPORT_CACHE, 'off');

  const rauf = viewer('t-rauf');
  const raufActor = actor('t-rauf');
  const semLesson = db().schedule.find((item) => item.id === 'sem-13');
  const range = { from: '2026-10-01', to: '2026-10-31', lockedOnly: true };

  // Warm both lesson-records and student/platoon indexes.
  const index = lessonRecordsIndex(db(), range);
  assert.equal(index.hasRecords(semLesson), false);
  assert.equal(lessonRecordsIndex(db(), range), index, 'cached even with REPORT_CACHE=off');
  assert.deepEqual([...gradesOf(db(), 2)], []);
  assert.deepEqual([...attendanceOf(db(), 2)], []);

  // Single-record grade write updates both indexes in place (no full rebuild).
  const createdGrade = await record(db(), rauf, raufActor, {
    kind: 'grade', studentId: 2, subject: SUBJECT, date: DAY, grade: 8, note: { lessonType: 'Seminar' },
  });
  assert.equal(createdGrade.ok, true);
  assert.equal(lessonRecordsIndex(db(), range), index, 'lesson index updated incrementally on record(grade)');
  assert.equal(index.hasRecords(semLesson), true);
  assert.deepEqual([...gradesOf(db(), 2)].map((row) => row.id), [createdGrade.record.id]);

  // Single-record attendance write updates both indexes in place too.
  const createdMark = await record(db(), rauf, raufActor, {
    kind: 'attendance', studentId: 2, subject: SUBJECT, date: DAY, status: 'iştirak edir', lessonType: 'Seminar',
  });
  assert.equal(createdMark.ok, true);
  assert.equal(lessonRecordsIndex(db(), range), index, 'lesson index updated incrementally on record(attendance)');
  assert.deepEqual([...attendanceOf(db(), 2)].map((row) => row.id), [createdMark.record.id]);

  // Out-of-band test array mutation is detected automatically without REPORT_CACHE=off disabling the cache.
  db().grades = db().grades.filter((item) => item.id !== createdGrade.record.id);
  db().attendance = db().attendance.filter((item) => item.id !== createdMark.record.id);
  const afterMutation = lessonRecordsIndex(db(), range);
  assert.notEqual(afterMutation, index, 'out-of-band array replacement invalidates the lesson index');
  assert.equal(afterMutation.hasRecords(semLesson), false);
  assert.deepEqual([...gradesOf(db(), 2)], []);
  assert.deepEqual([...attendanceOf(db(), 2)], []);

  // Whole-lesson save updates both indexes in place again.
  const batch = await saveLesson(db(), rauf, raufActor, {
    subject: SUBJECT,
    date: DAY,
    lessonKind: 'seminar',
    entries: [{ studentId: 2, status: 'iştirak edir', grade: 9 }],
  });
  assert.equal(batch.ok, true);
  assert.equal(lessonRecordsIndex(db(), range), afterMutation, 'lesson index updated incrementally on saveLesson');
  assert.equal(afterMutation.hasRecords(semLesson), true);
  assert.equal([...gradesOf(db(), 2)].length, 1);
  assert.equal([...attendanceOf(db(), 2)].length, 1);

  // Moving an unlocked record to another lesson kind rebuilds the lesson index so the old kind does not linger.
  const unlockedId = 'aaaaaaaa-0000-4000-8000-000000000077';
  const lecLesson = db().schedule.find((item) => item.id === 'lec-14');
  db().attendance.push({
    id: unlockedId,
    studentId: 1,
    status: 'iştirak edir',
    lessonType: 'Seminar',
    subject: SUBJECT,
    date: LECTURE_DAY,
    courseId: '2',
    teamId: '1',
    createdById: 't-rauf',
    createdByUsername: 'raliyev',
  });
  const unlRange = { from: '2026-10-01', to: '2026-10-31', lockedOnly: false };
  const beforeMove = lessonRecordsIndex(db(), unlRange);
  assert.equal(beforeMove.hasRecords(lecLesson), false);
  const moved = await update(db(), rauf, raufActor, {
    kind: 'attendance', id: unlockedId, status: 'iştirak edir', lessonType: 'Mühazirə',
  });
  assert.equal(moved.ok, true);
  const afterMove = lessonRecordsIndex(db(), unlRange);
  assert.notEqual(afterMove, beforeMove, 'moving lesson kind triggers clean index rebuild');
  assert.equal(afterMove.hasRecords(lecLesson), true);
});
