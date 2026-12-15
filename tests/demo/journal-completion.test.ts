import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDemoState, completeDemoTeacherJournals } from '../../src/demo-backend/seed';

const teacher = { id: 'teacher-demo', username: 'AZ00006', name: 'Elnur', surname: 'Bağırlı' };
const lesson = (date: string, lessonKind = 'seminar') => ({ id: `${date}-${lessonKind}`, date, lessonKind, course: 1, team: 1, subject: 'Hüquq nəzəriyyəsi', teacher: 'Elnur Bağırlı', teacherIds: [teacher.id] });

test('legacy completion fills lessons through today, preserves partial work and leaves future lessons untouched', () => {
  const preserved = { id: 'existing', studentId: 1, subject: 'Hüquq nəzəriyyəsi', date: '2026-11-09', courseId: '1', teamId: '1', grade: 3.5, note: { lessonType: 'Seminar', comment: 'Manual edit' } };
  const state = { teachers: { [teacher.id]: teacher }, students: [{ id: 1, course: 1, team: 1 }, { id: 2, course: 1, team: 1 }], schedule: [lesson('2026-11-01', 'lecture'), lesson('2026-11-09'), lesson('2026-11-10'), lesson('2026-11-10', 'kollokvium'), lesson('2026-11-12'), lesson('2026-11-13'), { ...lesson('2026-11-08'), teacherIds: ['someone-else'] }], grades: [preserved], attendance: [] as Array<Record<string, unknown>>, studentNotes: [{ note: 'Keep this note' }] };
  assert.equal(completeDemoTeacherJournals(state, '2026-11-12'), 4);
  assert.equal(state.attendance.length, 8);
  assert.equal(state.grades[0], preserved);
  assert.equal(preserved.grade, 3.5);
  assert.equal(preserved.note.comment, 'Manual edit');
  assert.deepEqual(state.studentNotes, [{ note: 'Keep this note' }]);
  assert.equal(state.attendance.some((row) => String(row.date) > '2026-11-12' || row.date === '2026-11-08' || row.date === '2026-11-09'), false);
  assert.equal(state.attendance.filter((row) => row.date === '2026-11-12').every((row) => !row.lockedAt && !row.submittedAt), true);
  assert.equal(state.grades.some((row) => row.date === '2026-11-01'), false, 'lectures receive attendance only');
  assert.equal(state.attendance.filter((row) => row.date === '2026-11-01').every((row) => Boolean(row.lockedAt)), true);
  assert.equal(new Set(state.attendance.filter((row) => row.date === '2026-11-10').map((row) => row.lessonType)).size, 2);
  const rows = [...state.attendance, ...state.grades];
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  const before = structuredClone(state);
  assert.equal(completeDemoTeacherJournals(state, '2026-11-12'), 0);
  assert.deepEqual(state, before);
});

test('a saved demo gains a filled and editable current seminar without duplicate lessons or marks', () => {
  const state = { teachers: { [teacher.id]: teacher }, students: [{ id: 1, course: 1, team: 1 }], schedule: [], grades: [], attendance: [] };
  assert.equal(completeDemoTeacherJournals(state, '2026-11-12'), 2);
  assert.equal(state.schedule.length, 1);
  assert.equal(state.attendance.length, 1);
  assert.equal(completeDemoTeacherJournals(state, '2026-11-12'), 0);
});

test('all teachers are completed, including shared lectures and renamed accounts linked by ID', () => {
  const colleague = { id: 'teacher-colleague', username: 'AZ00007', name: 'Murad', surname: 'Sadıqov' };
  const third = { id: 'teacher-third', username: 'AZ00008', name: 'Leyla', surname: 'Quliyeva' };
  const otherLesson = (date: string, lessonKind = 'seminar') => ({ ...lesson(date, lessonKind), team: 2, teacher: 'Old account name', teacherIds: [colleague.id] });
  const preserved = { id: 'manual', studentId: 10, subject: 'Hüquq nəzəriyyəsi', date: '2026-11-08', courseId: '1', teamId: '2', grade: 8.5, note: { lessonType: 'Seminar' } };
  const state = {
    teachers: { [colleague.id]: colleague, [third.id]: third },
    students: [{ id: 10, course: 1, team: 2 }, { id: 11, course: 1, team: 2 }],
    schedule: [otherLesson('2026-11-08'), { ...otherLesson('2026-11-09', 'lecture'), teacherIds: undefined, teacher: 'dos. Murad Sadıqov / Leyla Quliyeva' }, otherLesson('2026-11-10'), { ...otherLesson('2026-11-10', 'practice'), teacherIds: [third.id] }, otherLesson('2026-11-12'), otherLesson('2026-11-13')],
    grades: [preserved], attendance: [] as Array<Record<string, any>>,
  };
  assert.equal(completeDemoTeacherJournals(state, '2026-11-12'), 4);
  assert.equal(state.attendance.length, 8);
  assert.ok(state.attendance.some((row) => row.createdById === colleague.id));
  assert.ok(state.attendance.some((row) => row.createdById === third.id));
  assert.equal(state.attendance.filter((row) => row.date === '2026-11-09').every((row) => row.lessonType === 'Mühazirə'), true);
  assert.equal(state.attendance.some((row) => row.date === '2026-11-08' || row.date > '2026-11-12'), false);
  assert.equal(preserved.grade, 8.5);
  const before = structuredClone(state);
  assert.equal(completeDemoTeacherJournals(state, '2026-11-12'), 0);
  assert.deepEqual(state, before);
});

test('the presentation stays complete for every teacher as a saved demo advances to the next day', () => {
  const state = buildDemoState('2026-11-12');
  const before = { grades: state.grades.length, attendance: state.attendance.length, schedule: state.schedule.length };
  assert.equal(completeDemoTeacherJournals(state, '2026-11-12'), 0);
  assert.deepEqual({ grades: state.grades.length, attendance: state.attendance.length, schedule: state.schedule.length }, before);
  assert.ok(state.schedule.some((row) => row.date === '2026-11-12' && row.course === 1 && row.team === 1 && row.subject === 'Hüquq nəzəriyyəsi' && row.lessonKind === 'seminar'));
  assert.ok(completeDemoTeacherJournals(state, '2026-11-13') > 1);
  const authors = new Set(state.attendance.slice(before.attendance).map((row) => row.createdById));
  assert.ok(authors.size > 1, 'lessons that became past are completed for several accounts');
  assert.equal(completeDemoTeacherJournals(state, '2026-11-13'), 0);
});
