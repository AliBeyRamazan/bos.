import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cloneDatabase, emptyDatabase } from '../../dist/database/state.js';
import {
  DEPARTMENT_OVERSIGHT_ROLE_TOKEN_IDS,
  SYSADMIN_ROLE_TOKEN_IDS,
  anySystemAdmin,
  authorizeAccountModification,
  authorizeAnyRight,
  authorizeDataCategory,
  authorizeDepartmentScope,
  authorizeRight,
  authorizeRightGrant,
  authorizeRole,
  authorizeStudentAccess,
  canModifyRecordFor,
  deleteAccessFor,
  isSystemAdmin,
  maintenanceNoticeFor,
  resolvePrincipal,
  resolvePrincipalForAccount,
  roleRights,
} from '../../dist/security/accessControl.js';

function createFixtureDb() {
  const state = cloneDatabase(emptyDatabase);
  state.kafedras = [
    { id: 'k-law', name: 'Cinayət hüququ kafedrası' },
    { id: 'k-crim', name: 'Kriminalistika kafedrası' },
  ];
  state.subjects = [
    { id: 's-law', name: 'Cinayət hüququ', code: 'CH-1', kafedra: 'Cinayət hüququ kafedrası' },
    { id: 's-crim', name: 'Kriminalistika', code: 'KR-1', kafedra: 'Kriminalistika kafedrası' },
  ];
  state.students = [
    { id: 1, name: 'Elvin', surname: 'Həsənov', course: 2, team: 1 },
    { id: 2, name: 'Kamran', surname: 'Məmmədov', course: 2, team: 2 },
    { id: 3, name: 'Rəşad', surname: 'Əliyev', course: 3, team: 1 },
  ];
  state.courseLifecycle = { maxCourse: 4, teamsByCourse: { '2': [1, 2, 4], '3': [1] } };
  state.teachers = {
    'sys-1': {
      id: 'sys-1',
      username: 'sysadmin',
      isAdmin: true,
      systemAdmin: true,
      title: 'Administrator',
      kafedra: 'General',
    },
    'adm-1': {
      id: 'adm-1',
      username: 'plainadmin',
      isAdmin: true,
      systemAdmin: false,
      title: 'Akademiya rəhbərliyi',
      kafedra: 'General',
    },
    'adm-limited': {
      id: 'adm-limited',
      username: 'staffadmin',
      isAdmin: true,
      systemAdmin: false,
      title: 'Tədris şöbəsinin əməkdaşı',
      kafedra: 'General',
    },
    'adm-no-audit': {
      id: 'adm-no-audit',
      username: 'noaudit',
      isAdmin: true,
      systemAdmin: false,
      title: 'Akademiya rəhbərliyi',
      kafedra: 'General',
      rights: { ...roleRights('admin'), audit: 'none' },
    },
    'insp-2': {
      id: 'insp-2',
      username: 'inspector2',
      isInspector: true,
      title: 'Kurs rəisi',
      kafedra: 'General',
      assignedCourses: [{ course: 2, team: 0 }],
    },
    'insp-3-1': {
      id: 'insp-3-1',
      username: 'inspector31',
      isInspector: true,
      title: 'İnspektor',
      kafedra: 'General',
      assignedCourses: [{ course: 3, team: 1 }],
    },
    'st-law': {
      id: 'st-law',
      username: 'seniorlaw',
      isSeniorTeacher: true,
      title: 'Baş müəllim',
      kafedra: 'Cinayət hüququ kafedrası',
      assignedSubjectIds: ['s-law'],
    },
    't-1': {
      id: 't-1',
      username: 'teacher1',
      title: 'Müəllim',
      kafedra: 'Cinayət hüququ kafedrası',
      assignedSubjectIds: ['s-law'],
      assignedCourses: [{ course: 2, team: 1 }],
    },
    't-2': {
      id: 't-2',
      username: 'teacher2',
      title: 'Müəllim',
      kafedra: 'Kriminalistika kafedrası',
      rights: { ...roleRights('teacher'), journal: 'view' },
    },
  };
  state.schedule = [
    {
      id: 'sch-1',
      course: 2,
      team: 1,
      date: '2026-10-05',
      subject: 'Cinayət hüququ',
      lessonKind: 'seminar',
      teacherIds: ['t-1'],
    },
    {
      id: 'sch-2',
      course: 2,
      team: 1,
      date: '2026-10-06',
      subject: 'Cinayət hüququ',
      lessonKind: 'lecture',
      teacherIds: ['t-1'],
    },
    {
      id: 'sch-3',
      course: 2,
      team: 2,
      date: '2026-10-05',
      subject: 'Cinayət hüququ',
      lessonKind: 'seminar',
      teacherIds: ['t-1'], // outside t-1's assignedCourses (course 2, team 1)
    },
    {
      id: 'sch-4',
      course: 3,
      team: 1,
      date: '2026-10-05',
      subject: 'Kriminalistika',
      lessonKind: 'practice',
      teacherIds: ['t-2'],
    },
  ];
  return state;
}

test('resolvePrincipal resolves all 5 canonical roles, sysadmin bootstrap, and maintenance rules', () => {
  const db = createFixtureDb();

  assert.equal(resolvePrincipal(db, undefined), null);
  assert.equal(resolvePrincipal(db, 'missing'), null);
  assert.equal(resolvePrincipalForAccount(db, null), null);

  const sys = resolvePrincipal(db, 'sys-1');
  const adm = resolvePrincipal(db, 'adm-1');
  const insp = resolvePrincipal(db, 'insp-2');
  const senior = resolvePrincipal(db, 'st-law');
  const teacher = resolvePrincipal(db, 't-1');

  assert.equal(sys.roleTokenId, 'RT_SYSADMIN');
  assert.equal(sys.canonicalRole, 'director');
  assert.equal(sys.isAdmin, true);
  assert.equal(sys.isSystemAdmin, true);
  assert.equal(sys.isManager, true);
  assert.equal(sys.scope, 'academy:all');

  assert.equal(adm.roleTokenId, 'RT_ADMIN');
  assert.equal(adm.isAdmin, true);
  assert.equal(adm.isSystemAdmin, false);

  assert.equal(insp.roleTokenId, 'RT_INSPECTOR');
  assert.equal(insp.isInspector, true);
  assert.equal(insp.isManager, true);
  assert.equal(insp.scope, 'courses:2:0');

  assert.equal(senior.roleTokenId, 'RT_SENIOR_TEACHER');
  assert.equal(senior.canonicalRole, 'senior_teacher');
  assert.equal(senior.isSeniorTeacher, true);
  assert.equal(senior.isTeacher, true);
  assert.equal(senior.kafedra, 'Cinayət hüququ kafedrası');
  assert.equal(senior.scope, 'department:Cinayət hüququ kafedrası');

  assert.equal(teacher.roleTokenId, 'RT_TEACHER');
  assert.equal(teacher.isTeacher, true);
  assert.equal(teacher.isSeniorTeacher, false);
  assert.equal(teacher.scope, 'lessons:own');

  // Maintenance mode blocks everyone except active technical administrators
  const activeNotice = { maintenance: true, maintenanceText: 'Texniki iş gedir' };
  assert.equal(maintenanceNoticeFor(db, 'sys-1', activeNotice), '');
  assert.equal(maintenanceNoticeFor(db, 'adm-1', activeNotice), 'Texniki iş gedir');
  assert.equal(maintenanceNoticeFor(db, 't-1', activeNotice), 'Texniki iş gedir');
  assert.equal(maintenanceNoticeFor(db, 'missing', activeNotice), 'Texniki iş gedir');
  assert.equal(maintenanceNoticeFor(db, 't-1', { maintenance: false, maintenanceText: 'Ignored' }), '');

  // Fresh installation bootstrap: when no active admin is marked systemAdmin, every active admin is one
  const fresh = cloneDatabase(emptyDatabase);
  fresh.teachers = {
    a1: { id: 'a1', isAdmin: true },
    a2: { id: 'a2', isAdmin: true, isActive: false },
    t1: { id: 't1' },
  };
  assert.equal(anySystemAdmin(fresh), false);
  assert.equal(isSystemAdmin(fresh, fresh.teachers.a1), true);
  assert.equal(isSystemAdmin(fresh, fresh.teachers.a2), false);
  assert.equal(isSystemAdmin(fresh, fresh.teachers.t1), false);
  assert.equal(resolvePrincipal(fresh, 'a1').roleTokenId, 'RT_SYSADMIN');

  // Marking one active admin downgrades unmarked admins to plain RT_ADMIN
  fresh.teachers.a3 = { id: 'a3', isAdmin: true, systemAdmin: true };
  assert.equal(anySystemAdmin(fresh), true);
  assert.equal(resolvePrincipal(fresh, 'a3').roleTokenId, 'RT_SYSADMIN');
  assert.equal(resolvePrincipal(fresh, 'a1').roleTokenId, 'RT_ADMIN');
});

test('rights narrowing respects own rights > position template > role defaults and ignores foreign-role sections', () => {
  const db = createFixtureDb();

  const fullAdmin = resolvePrincipal(db, 'adm-1');
  assert.equal(fullAdmin.hasRight('audit', 'view'), true);
  assert.equal(fullAdmin.hasRight('management.accounts', 'edit'), true);
  // Sections not owned by the admin role (e.g. teacher's journal or inspector's requests) are not narrowed by rights
  assert.equal(fullAdmin.hasRight('requests', 'edit'), true);

  // Position template ("Tədris şöbəsinin əməkdaşı") closes audit & management and makes exams read-only
  const positionLimited = resolvePrincipal(db, 'adm-limited');
  assert.equal(positionLimited.hasRight('grades', 'view'), true);
  assert.equal(positionLimited.hasRight('audit', 'view'), false);
  assert.equal(positionLimited.hasRight('management.accounts', 'view'), false);
  assert.equal(positionLimited.hasRight('exams', 'view'), true);
  assert.equal(positionLimited.hasRight('exams', 'edit'), false);
  assert.equal(positionLimited.hasAnyRight([['audit', 'view'], ['grades', 'view']]), true);
  assert.equal(positionLimited.hasAnyRight([['audit', 'view'], ['exams', 'edit']]), false);

  // Account own rights win over its position template
  const teacherReadOnly = resolvePrincipal(db, 't-2');
  assert.equal(teacherReadOnly.hasRight('journal', 'view'), true);
  assert.equal(teacherReadOnly.hasRight('journal', 'edit'), false);
  assert.equal(authorizeRight(teacherReadOnly, 'journal', 'edit').status, 403);
  assert.equal(authorizeRight(null, 'journal', 'view', false).status, 401);
  assert.equal(authorizeRight(null, 'journal', 'view', true).status, 403);
  assert.equal(authorizeAnyRight(null, [['journal', 'view']], false).status, 401);
  assert.equal(authorizeAnyRight(positionLimited, [['audit', 'view']], true).status, 403);
});

test('account modification and right-grant governance unify sysadmin and stronger-account protection', () => {
  const db = createFixtureDb();
  const sys = resolvePrincipal(db, 'sys-1');
  const plainAdmin = resolvePrincipal(db, 'adm-1');
  const noAuditAdmin = resolvePrincipal(db, 'adm-no-audit');

  // Technical admin may modify any account and grant any right
  assert.equal(authorizeAccountModification(db, sys, 'adm-1').ok, true);
  assert.equal(authorizeAccountModification(db, sys, 'sys-1').ok, true);
  assert.equal(authorizeRightGrant(db, sys, 'admin', 'Akademiya rəhbərliyi', null), null);

  // Plain admin cannot modify a marked technical administrator
  const touchSys = authorizeAccountModification(db, plainAdmin, 'sys-1');
  assert.equal(touchSys.ok, false);
  assert.equal(touchSys.status, 403);
  assert.match(touchSys.error, /yalnız texniki administrator/);

  // Limited admin cannot modify a stronger plain admin (wider rights), but can modify self or a weaker/equal account
  const touchStronger = authorizeAccountModification(db, noAuditAdmin, 'adm-1');
  assert.equal(touchStronger.ok, false);
  assert.equal(touchStronger.status, 403);
  assert.match(touchStronger.error, /sizinkindən genişdir/);
  assert.equal(authorizeAccountModification(db, noAuditAdmin, 'adm-no-audit').ok, true);
  assert.equal(authorizeAccountModification(db, noAuditAdmin, 'adm-limited').ok, true);
  assert.equal(authorizeAccountModification(db, noAuditAdmin, 'missing-target').ok, true);

  // Anti-escalation on right grants: noAuditAdmin cannot grant full admin rights or an unrestricted admin position
  assert.ok(authorizeRightGrant(db, noAuditAdmin, 'admin', 'Akademiya rəhbərliyi', null));
  assert.equal(
    authorizeRightGrant(db, noAuditAdmin, 'admin', 'Akademiya rəhbərliyi', { ...roleRights('admin'), audit: 'none' }),
    null
  );
  // Granting a teacher's own sections does not escalate an admin's privileges
  assert.equal(authorizeRightGrant(db, noAuditAdmin, 'teacher', 'Müəllim', null), null);
  assert.ok(authorizeRightGrant(db, null, 'teacher', 'Müəllim', null));
});

test('authorizeRole and authorizeDataCategory enforce anonymous, role, override, and fail-closed rules', () => {
  const db = createFixtureDb();
  const sys = resolvePrincipal(db, 'sys-1');
  const adm = resolvePrincipal(db, 'adm-1');
  const insp = resolvePrincipal(db, 'insp-2');
  const senior = resolvePrincipal(db, 'st-law');
  const teacher = resolvePrincipal(db, 't-1');

  assert.equal(authorizeRole(null, 'admin', { authenticated: false }).status, 401);
  assert.equal(authorizeRole(null, 'admin', { authenticated: true }).status, 403);
  assert.equal(authorizeRole(teacher, 'admin').status, 403);
  assert.equal(authorizeRole(insp, 'admin').status, 403);
  assert.equal(authorizeRole(adm, 'admin').ok, true);
  assert.equal(authorizeRole(insp, 'manager').ok, true);
  assert.equal(authorizeRole(teacher, 'manager').status, 403);
  assert.equal(authorizeRole(adm, 'sysadmin').status, 403);
  assert.equal(authorizeRole(sys, 'sysadmin').ok, true);

  // Data categories: anonymous vs authenticated vs role overrides
  const pubAnon = authorizeDataCategory(null, 'PUBLIC_META', { authenticated: false });
  assert.equal(pubAnon.ok, true);
  assert.equal(pubAnon.categoryId, 'PUBLIC_META');
  assert.equal(pubAnon.sensitivity, 'PUBLIC');

  const accAnon = authorizeDataCategory(null, 'ACCOUNTS', { authenticated: false });
  assert.equal(accAnon.ok, false);
  assert.equal(accAnon.status, 401);

  assert.equal(authorizeDataCategory(null, 'ACCOUNTS', { authenticated: true }).status, 403);
  assert.equal(authorizeDataCategory(teacher, 'ACCOUNTS').status, 403);
  assert.equal(authorizeDataCategory(insp, 'ACCOUNTS').status, 403);
  assert.equal(authorizeDataCategory(adm, 'ACCOUNTS').ok, true);

  // Explicit allowedRoles override (e.g., SYSTEM_CONFIG sysadmin-only, JOURNAL department oversight)
  assert.equal(authorizeDataCategory(adm, 'SYSTEM_CONFIG', { allowedRoles: SYSADMIN_ROLE_TOKEN_IDS }).status, 403);
  assert.equal(authorizeDataCategory(sys, 'SYSTEM_CONFIG', { allowedRoles: SYSADMIN_ROLE_TOKEN_IDS }).ok, true);
  assert.equal(authorizeDataCategory(senior, 'JOURNAL', { allowedRoles: DEPARTMENT_OVERSIGHT_ROLE_TOKEN_IDS }).ok, true);
  assert.equal(authorizeDataCategory(teacher, 'JOURNAL', { allowedRoles: DEPARTMENT_OVERSIGHT_ROLE_TOKEN_IDS }).status, 403);
});

test('course, platoon, timetable lesson, student, kafedra, delete, and record ownership scopes evaluate cleanly over Principal', () => {
  const db = createFixtureDb();
  const adm = resolvePrincipal(db, 'adm-1');
  const inspWhole = resolvePrincipal(db, 'insp-2');
  const inspTeam = resolvePrincipal(db, 'insp-3-1');
  const senior = resolvePrincipal(db, 'st-law');
  const teacher1 = resolvePrincipal(db, 't-1');
  const teacher2 = resolvePrincipal(db, 't-2');

  // Whole-course inspector covers configured empty teams (2:4) as well as student teams (2:1, 2:2)
  assert.equal(inspWhole.managesWholeCourse(2), true);
  assert.equal(inspWhole.managesWholeCourse(3), false);
  assert.equal(inspWhole.managesTeam(2, 4), true);
  assert.equal(inspWhole.managesTeam(3, 1), false);
  assert.deepEqual([...inspWhole.teamKeys].sort(), ['2:1', '2:2', '2:4']);

  // Single-platoon inspector covers only its assigned platoon
  assert.equal(inspTeam.managesWholeCourse(3), false);
  assert.equal(inspTeam.managesTeam(3, 1), true);
  assert.equal(inspTeam.managesTeam(3, 2), false);

  // Teacher timetable lesson index respects assignedCourses and distinguishes lecture vs graded kinds
  assert.equal(teacher1.coversTeam(2, 1), true);
  assert.equal(teacher1.coversTeam(2, 2), false); // sch-3 excluded by assignedCourses
  assert.equal(teacher1.hasLesson(2, 1, 'Cinayət hüququ', '2026-10-05'), true);
  assert.equal(teacher1.hasLessonOfKind(2, 1, 'Cinayət hüququ', '2026-10-05', 'graded'), true);
  assert.equal(teacher1.hasLessonOfKind(2, 1, 'Cinayət hüququ', '2026-10-05', 'lecture'), false);
  assert.equal(teacher1.hasGradedKind(2, 1, 'Cinayət hüququ', '2026-10-05', 'seminar'), true);
  assert.equal(teacher1.scheduledGradedKind(2, 1, 'Cinayət hüququ', '2026-10-05'), 'seminar');
  assert.equal(teacher1.hasLessonOfKind(2, 1, 'Cinayət hüququ', '2026-10-06', 'lecture'), true);
  assert.equal(teacher1.scheduledSubject(2, 1, '  cinayət   hüququ '), 'Cinayət hüququ');

  // Assigned subject keys: explicit subjects only, never implicitly all kafedra subjects
  assert.equal(teacher1.allowedSubjects.has('Cinayət hüququ'), true);
  assert.equal(teacher1.allowedSubjects.has('CH-1'), true);
  assert.equal(teacher1.allowedSubjects.has('s-law'), true);
  assert.equal(teacher2.allowedSubjects.size, 0);

  // Student access evaluation
  assert.equal(authorizeStudentAccess(db, teacher1, 1).ok, true);
  assert.equal(authorizeStudentAccess(db, teacher1, 2).status, 403);
  assert.equal(authorizeStudentAccess(db, teacher1, 999).status, 404);
  assert.equal(authorizeStudentAccess(db, inspWhole, 2).ok, true);
  assert.equal(authorizeStudentAccess(db, inspWhole, 3).status, 403);

  // Department (kafedra) scope evaluation
  const seniorOwn = authorizeDepartmentScope(senior);
  assert.equal(seniorOwn.ok, true);
  assert.equal(seniorOwn.department, 'Cinayət hüququ kafedrası');
  assert.equal(authorizeDepartmentScope(senior, 'Kriminalistika kafedrası').status, 403);
  assert.equal(authorizeDepartmentScope({ roleTokenId: 'RT_SENIOR_TEACHER', kafedra: null }).status, 403);
  assert.equal(authorizeDepartmentScope(adm, 'Kriminalistika kafedrası').ok, true);
  assert.equal(authorizeDepartmentScope(teacher1).status, 403);

  // Delete & record modification rules
  assert.equal(deleteAccessFor(adm, []), 'full');
  assert.equal(deleteAccessFor(inspWhole, ['2:1', '2:2']), 'full');
  assert.equal(deleteAccessFor(inspWhole, ['2:1', '3:1']), 'none');
  assert.equal(deleteAccessFor(teacher1, ['2:1']), 'own');
  assert.equal(deleteAccessFor(null, ['2:1']), 'none');

  assert.equal(canModifyRecordFor(adm, { createdById: 't-2' }), true);
  assert.equal(canModifyRecordFor(teacher1, { createdById: 't-1' }), true);
  assert.equal(canModifyRecordFor(teacher1, { createdById: 'other', teacher: 'teacher1' }), false);
  assert.equal(canModifyRecordFor(teacher1, { teacher: ' TEACHER1 ' }), true);
  assert.equal(canModifyRecordFor(null, { createdById: 't-1' }), false);
});
