import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { db, startApp, stopApp } from './helpers.mjs';
import * as permissions from '../../dist/security/accessControl.js';
import { findPhraseSpans, normalizeReplacementText, scheduleTeacherParts, teacherNameKeys } from '../../dist/services/teacherNames.js';

beforeEach(() => startApp());
after(stopApp);

test('permission helpers fail closed for unknown identities and preserve explicit team assignments', () => {
  const state = db();
  assert.equal(permissions.isAdminUser(state), false);
  assert.equal(permissions.isInspectorUser(state), false);
  assert.equal(permissions.isInspectorUser(state, 'insp-2'), true);
  assert.equal(permissions.getViewerAccess(state, 'missing'), null);
  assert.equal(permissions.canWriteAcademicRecords(state, 'missing'), false);
  assert.equal(permissions.canWriteAcademicRecords(state, 't-rauf'), true);
  assert.equal(permissions.canManageSchedule(state, 't-rauf'), false);
  assert.equal(permissions.canManageSchedule(state, 'insp-2'), true);
  assert.equal(permissions.buildAccessibleTeamKeys(state).size, 0);
  assert.equal(permissions.buildAccessibleTeamKeys(state, 'admin-1').size, 0);
  assert.equal(permissions.getAssignedTeamKeysForInspector(state).size, 0);
  assert.equal(permissions.getAssignedTeamKeysForInspector(state, 't-rauf').size, 0);
  assert.ok(permissions.buildAccessibleTeamKeys(state, 't-rauf').has('2:1'));
  assert.ok(permissions.buildAccessibleTeamKeys(state, 'insp-2').has('2:2'));
  assert.equal(permissions.teacherCoversTeam({ assignedCourses: [{ course: 2, team: 1 }] }, 2, 2), false);
  assert.equal(permissions.teacherCoversTeam({ assignedCourses: [{ course: 2, team: 0 }] }, 2, 8), true);
  assert.equal(permissions.canAccessScheduledSubject(state, undefined, 'Cinayət hüququ', 2, 1), false);
  assert.equal(permissions.canAccessScheduledSubject(state, 't-rauf', '', 2, 1), false);
  assert.equal(permissions.canAccessScheduledSubject(state, 't-rauf', 'Cinayət hüququ', 2, 1), true);
});

test('whole-course inspector assignments include configured empty teams and valid legacy rows', () => {
  const state = db();
  state.teachers['insp-2'].assignedCourses = [{ course: 2, team: 0 }, { course: 3, team: 1 }];
  state.students.push({ id: 99, course: 2, team: 4 }, { id: 100, course: 'invalid', team: -1 });
  state.courseLifecycle.teamsByCourse['2'] = [1, 2, 5];
  assert.deepEqual([...permissions.getAssignedTeamKeysForInspector(state, 'insp-2')].sort(), ['2:1', '2:2', '2:4', '2:5', '3:1']);
  const index = permissions.buildTeacherLessonIndex(state, 'missing');
  assert.equal(index.hasLesson(2, 1, 'Cinayət hüququ'), false);
  assert.equal(index.hasSubject(2, 1, 'Cinayət hüququ'), false);
});

test('delete access, record ownership and legacy username matching cannot grant access through a reused author name', () => {
  const state = db();
  for (const [id, keys, expected] of [[undefined, ['2:1'], 'none'], ['admin-1', [], 'full'], ['insp-2', [], 'none'], ['insp-2', ['2:1'], 'full'], ['insp-2', ['2:1', '3:1'], 'none'], ['t-rauf', ['2:1'], 'own']]) assert.equal(permissions.getDeleteAccess(state, id, keys), expected);
  assert.equal(permissions.isRecordOwnedByTeacher(null, 't-rauf', 'raliyev'), false);
  assert.equal(permissions.isRecordOwnedByTeacher({ teacher: ' RALIYEV ' }, 't-rauf', 'raliyev'), true);
  assert.equal(permissions.isRecordOwnedByTeacher({ createdById: 'other', teacher: 'raliyev' }, 't-rauf', 'raliyev'), false);
  assert.equal(permissions.canModifyRecord(state, {}, undefined), false);
  assert.equal(permissions.canModifyRecord(state, {}, 'admin-1'), true);
  assert.equal(permissions.canModifyRecord(state, { createdById: 'other', teacher: 'raliyev' }, 't-rauf', 'raliyev'), false);
  assert.deepEqual(permissions.getTeacherIdentity(), { id: 'system', username: 'system' });
});

test('legacy replacement labels normalize to the substitute and name matching requires whole words', () => {
  assert.equal(normalizeReplacementText('Rauf Əliyev (Əvəz edir Elvin Məmmədov) / Fuad Qarayev'), 'Elvin Məmmədov (Rauf Əliyev əvəzinə) / Fuad Qarayev');
  assert.deepEqual(scheduleTeacherParts('Rauf Əliyev (Əvəz edir Elvin Məmmədov)'), ['elvin məmmədov']);
  assert.deepEqual(teacherNameKeys({ name: 'Rauf' }), []);
  const phrases = ['rauf əliyev'];
  assert.equal(findPhraseSpans('Xrauf əliyevX', phrases).spans.length, 0);
  assert.equal(findPhraseSpans('Rauf Əliyev / Rauf Əliyev', phrases).spans.length, 2);
});
