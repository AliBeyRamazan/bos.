import assert from 'node:assert/strict';
import { after, test } from 'node:test';
// Dynamic imports matter for test 1: accessControl's teacher lesson index reads REPORT_CACHE at load time.
// Journal indexes self-validate and stay active regardless of REPORT_CACHE.
process.env.REPORT_CACHE = 'on';
const { db, startApp, stopApp } = await import('./helpers.mjs');
const { getViewerAccess } = await import('../../dist/security/accessControl.js');
const { attendanceOf, gradesOf, lessonRecordsIndex, record, remove, saveLesson } = await import('../../dist/services/journal.js');
const { bumpDataRevision } = await import('../../dist/database/revision.js');
after(stopApp);

test('lesson permission indexes are reused until structure changes and evict old identities within their bound', async () => {
  await startApp(); const state = db();
  const first = getViewerAccess(state, 't-rauf');
  assert.equal(getViewerAccess(state, 't-rauf').ownLessons, first.ownLessons);
  bumpDataRevision({ recordsOnly: true });
  assert.equal(getViewerAccess(state, 't-rauf').ownLessons, first.ownLessons);
  state.schedule.push({ course: 2, team: 9, subject: 'Cinayət hüququ', date: '2026-10-08', teacherIds: ['t-rauf'], teacher: 'Rauf Əliyev' });
  bumpDataRevision();
  assert.ok(getViewerAccess(state, 't-rauf').coversTeam(2, 9));
  const rebuilt = getViewerAccess(state, 't-rauf').ownLessons;
  for (let index = 0; index < 2003; index++) {
    const id = `cache-teacher-${index}`; state.teachers[id] = { id, name: 'Sınaq', surname: String(index) };
    getViewerAccess(state, id);
  }
  assert.notEqual(getViewerAccess(state, 't-rauf').ownLessons, rebuilt, 'eviction rebuilds the old cached identity');
});

test('journal indexes update incrementally on writes, preserve unrelated ranges, and rebuild after destructive changes', async () => {
  await startApp(); const state = db();
  const lesson = { id: 'l-index', course: 2, team: 1, subject: 'Cinayət hüququ', date: '2026-10-09', startTime: '09:00', teacher: 'Rauf Əliyev', lessonKind: 'seminar' };
  state.schedule.push(lesson);
  bumpDataRevision();

  const viewer = getViewerAccess(state, 't-rauf');
  const actor = state.teachers['t-rauf'];
  const range = { from: '2026-10-01', to: '2026-10-31', lockedOnly: true };
  const shorterRange = { ...range, to: '2026-10-30' };
  const index = lessonRecordsIndex(state, range);
  const old = lessonRecordsIndex(state, shorterRange);

  assert.equal(index.hasRecords(lesson), false);
  assert.equal(lessonRecordsIndex(state, range), index);
  assert.deepEqual([...gradesOf(state, 2)], []);

  // Journal writes update both student and lesson indexes in place.
  const saved = await saveLesson(state, viewer, actor, {
    subject: lesson.subject,
    date: lesson.date,
    lessonKind: 'seminar',
    entries: [{ studentId: 2, status: 'iştirak edir', grade: 7 }],
  });
  assert.equal(saved.ok, true);
  assert.equal(lessonRecordsIndex(state, range), index, 'range index is updated in place without rebuilding');
  assert.equal(index.hasRecords(lesson), true);
  assert.equal(lessonRecordsIndex(state, shorterRange), old, 'other cached ranges also stay current');
  assert.equal([...gradesOf(state, 2)].length, 1);
  assert.equal([...attendanceOf(state, 2)].length, 1);

  // Destructive change (removing an unlocked grade) invalidates and rebuilds indexes cleanly.
  const freeWork = await record(state, viewer, actor, {
    kind: 'grade',
    studentId: 2,
    subject: lesson.subject,
    date: lesson.date,
    grade: 6,
    note: { entryType: 'free-work' },
  });
  assert.equal(freeWork.ok, true);
  assert.equal(lessonRecordsIndex(state, range), index);
  assert.equal([...gradesOf(state, 2)].length, 2);

  const removed = await remove(state, viewer, actor, { kind: 'grade', id: freeWork.record.id });
  assert.equal(removed.ok, true);
  const rebuilt = lessonRecordsIndex(state, range);
  assert.notEqual(rebuilt, index, 'destructive delete rebuilds the lesson index');
  assert.equal(rebuilt.hasRecords(lesson), true);
  assert.equal([...gradesOf(state, 2)].length, 1);

  // Bounded range cache evicts old entries once the limit is exceeded.
  for (let day = 1; day <= 23; day++) {
    lessonRecordsIndex(state, { from: `2026-10-${String(day).padStart(2, '0')}`, to: '2026-10-31' });
  }
  assert.notEqual(lessonRecordsIndex(state, range), rebuilt, 'the range cache is bounded');
});
