// Tests at the deep Data Projection seam and across legacy + v1 category HTTP routes:
// verifies schema drift elimination (nested student.family vs flat keys), zero leakage to teachers,
// consistent /cadets-family handling, Kafedra IDOR guard, allow-list redaction, and pagination.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { PASSWORD, call, db, login, startApp, stopApp } from './helpers.mjs';
import { cloneDatabase, emptyDatabase } from '../../dist/database/state.js';
import {
  applyPaginationHeaders,
  paginateRows,
} from '../../dist/utils/pagination.js';
import {
  buildCanonicalFamily,
  clearLegacyFamilyFields,
  extractCanonicalFamily,
  isFamilyStatus,
  isGuardian,
} from '../../dist/services/family.js';
import { sanitizeCategoryRecord } from '../../dist/security/dataClassification.js';
import {
  projectCadetFamilyRecord,
  projectCadetRecord,
  projectCadets,
  projectCadetsFamily,
} from '../../dist/services/cadetProjection.js';
import {
  guardDepartmentScope,
  guardDepartmentSubjectApproval,
  projectDepartmentJournal,
} from '../../dist/services/departmentJournal.js';

beforeEach(async () => {
  await startApp();
});
after(stopApp);

test('canonical cadet & family schema normalizes nested and legacy flat shapes and strips both from CADETS_CORE', () => {
  assert.equal(extractCanonicalFamily(null), null);
  assert.equal(extractCanonicalFamily({}), null);
  assert.equal(extractCanonicalFamily({ family: { status: '', guardian: '', note: '' } }), null);

  const fromNested = extractCanonicalFamily({
    id: 1,
    family: { status: 'ata-yoxdur', guardian: 'nene', note: 'Nested qeyd', updatedAt: '2026-10-01T00:00:00Z', updatedBy: 'admin' },
  });
  assert.deepEqual(fromNested, {
    status: 'ata-yoxdur',
    guardian: 'nene',
    note: 'Nested qeyd',
    updatedAt: '2026-10-01T00:00:00Z',
    updatedBy: 'admin',
  });

  const fromFlat = extractCanonicalFamily({
    id: 2,
    familyStatus: 'ayri',
    guardian: 'xala',
    familyNote: 'Legacy flat note',
    familyUpdatedAt: '2026-10-02T00:00:00Z',
    familyUpdatedBy: 'inspektor2',
  });
  assert.deepEqual(fromFlat, {
    status: 'ayri',
    guardian: 'xala',
    note: 'Legacy flat note',
    updatedAt: '2026-10-02T00:00:00Z',
    updatedBy: 'inspektor2',
  });

  assert.equal(buildCanonicalFamily({ familyStatus: '', guardian: '', familyNote: '   ' }), null);
  assert.equal(isFamilyStatus('tam'), true);
  assert.equal(isFamilyStatus('not-a-status'), false);
  assert.equal(isGuardian('emi'), true);
  assert.equal(isGuardian('not-a-guardian'), false);
  // Invalid enum values are sanitized out rather than blindly cast
  assert.equal(buildCanonicalFamily({ familyStatus: 'bogus', guardian: 'bogus', familyNote: '' }), null);
  assert.deepEqual(
    buildCanonicalFamily({ familyStatus: 'bogus', guardian: 'bogus', familyNote: 'Qeyd' }, 'admin', '2026-10-03T00:00:00Z'),
    { status: '', guardian: '', note: 'Qeyd', updatedAt: '2026-10-03T00:00:00Z', updatedBy: 'admin' }
  );
  const built = buildCanonicalFamily({ familyStatus: 'tam', guardian: 'emi', familyNote: '  Qeyd  ' }, 'admin', '2026-10-03T00:00:00Z');
  assert.deepEqual(built, {
    status: 'tam',
    guardian: 'emi',
    note: 'Qeyd',
    updatedAt: '2026-10-03T00:00:00Z',
    updatedBy: 'admin',
  });

  const mixed = {
    id: 1,
    name: 'Tural',
    surname: 'Rzayev',
    course: 2,
    team: 1,
    family: { status: 'ata-yoxdur', guardian: 'nene', note: 'Secret nested' },
    familyStatus: 'flat-secret',
    guardian: 'flat-guardian',
    familyNote: 'flat-note',
    password: 'hash',
    injectedField: 'drop-me',
  };

  // Strict CADETS_CORE projection strips nested family, flat family keys, secrets, and extra fields
  const stripped = sanitizeCategoryRecord('CADETS_CORE', mixed);
  assert.equal('family' in stripped, false);
  assert.equal('familyStatus' in stripped, false);
  assert.equal('guardian' in stripped, false);
  assert.equal('familyNote' in stripped, false);
  assert.equal('password' in stripped, false);

  const coreOnly = projectCadetRecord(mixed, { includeFamily: false });
  assert.deepEqual(coreOnly, { id: 1, name: 'Tural', surname: 'Rzayev', course: 2, team: 1 });

  // Manager projection attaches ONLY canonical nested family (flat keys & unexpected keys stay dropped)
  const forManager = projectCadetRecord(mixed, { includeFamily: true });
  assert.equal(forManager.family.status, 'ata-yoxdur');
  assert.equal(forManager.family.note, 'Secret nested');
  assert.equal('familyStatus' in forManager, false);
  assert.equal('injectedField' in forManager, false);

  // Canonical family record projection works identically for nested and flat
  const famRecord = projectCadetFamilyRecord(mixed);
  assert.equal(famRecord.studentId, 1);
  assert.equal(famRecord.familyStatus, 'ata-yoxdur');
  assert.equal(famRecord.guardian, 'nene');
  assert.equal(famRecord.familyNote, 'Secret nested');
  assert.deepEqual(famRecord.family, { status: 'ata-yoxdur', guardian: 'nene', note: 'Secret nested' });

  const cleanTarget = { ...mixed };
  clearLegacyFamilyFields(cleanTarget);
  assert.equal('familyStatus' in cleanTarget, false);
  assert.equal('guardian' in cleanTarget, false);
  assert.equal('familyNote' in cleanTarget, false);
});

test('/api/v1/categories/cadets does NOT leak raw student.family to teachers, inspectors, or admins; legacy /api/students shares the seam', async () => {
  const admin = await login('admin');
  const inspector = await login('inspektor2');
  const teacher = await login('raliyev');

  // Persist nested student.family via the real PUT /api/students/:id/family route
  const putRes = await call('/students/1/family', {
    method: 'PUT',
    token: admin,
    body: { familyStatus: 'ata-yoxdur', guardian: 'nene', familyNote: 'Məxfi ailə məlumatı' },
  });
  assert.equal(putRes.status, 200);
  // Also attach an unexpected field and a legacy flat field on cadet 2 to test allow-list & drift protection
  db().students[0].unexpectedSecret = 'must-be-dropped';
  db().students[1].familyStatus = 'ayri';
  db().students[1].familyNote = 'Flat secret note';

  // /api/v1/categories/cadets must NEVER leak nested student.family, flat keys, or extra fields to ANY role
  for (const [label, token] of [['teacher', teacher], ['inspector', inspector], ['admin', admin]]) {
    const res = await call('/v1/categories/cadets', { token });
    assert.equal(res.status, 200, label);
    assert.ok(res.json.length >= 1, label);
    assert.ok(!res.text.includes('Məxfi ailə məlumatı'), `${label} leaked nested family note`);
    assert.ok(!res.text.includes('Flat secret note'), `${label} leaked flat family note`);
    assert.ok(!res.text.includes('must-be-dropped'), `${label} leaked non-allow-listed field`);
    for (const cadet of res.json) {
      assert.equal('family' in cadet, false, `${label} received student.family`);
      assert.equal('familyStatus' in cadet, false, `${label} received familyStatus`);
      assert.equal('guardian' in cadet, false, `${label} received guardian`);
      assert.equal('familyNote' in cadet, false, `${label} received familyNote`);
      assert.equal('unexpectedSecret' in cadet, false, `${label} received unexpectedSecret`);
    }
  }

  // Legacy /api/students shares the same seam:
  // - Teachers receive strict CADETS_CORE allow-listed records (zero nested or flat family PII)
  const legacyTeacher = await call('/students?course=2&team=1', { token: teacher });
  assert.equal(legacyTeacher.status, 200);
  assert.ok(!legacyTeacher.text.includes('Məxfi ailə məlumatı'));
  assert.ok(!legacyTeacher.text.includes('Flat secret note'));
  assert.ok(!legacyTeacher.text.includes('must-be-dropped'));
  assert.ok(legacyTeacher.json.every((s) => !('family' in s) && !('familyStatus' in s) && !('unexpectedSecret' in s)));

  // - Managers receive canonical nested `family` (normalized from both nested and legacy flat), with flat/extra keys stripped
  const legacyAdmin = await call('/students?course=2&team=1', { token: admin });
  assert.equal(legacyAdmin.status, 200);
  const c1 = legacyAdmin.json.find((s) => s.id === 1);
  const c2 = legacyAdmin.json.find((s) => s.id === 2);
  assert.equal(c1.family.status, 'ata-yoxdur');
  assert.equal(c1.family.guardian, 'nene');
  assert.equal(c1.family.note, 'Məxfi ailə məlumatı');
  assert.equal('unexpectedSecret' in c1, false);
  assert.equal(c2.family.status, 'ayri');
  assert.equal(c2.family.note, 'Flat secret note');
  assert.equal('familyStatus' in c2, false);
});

test('/api/v1/categories/cadets-family handles nested student.family and legacy flat fields consistently with course scope and allow-list', async () => {
  const admin = await login('admin');
  const inspector2 = await login('inspektor2');
  const teacher = await login('raliyev');

  // Write nested student.family on Course 2 cadet (id 1) and Course 3 cadet (id 4)
  assert.equal(
    (await call('/students/1/family', {
      method: 'PUT',
      token: admin,
      body: { familyStatus: 'ata-yoxdur', guardian: 'emi', familyNote: 'Kurs 2 gizli qeyd' },
    })).status,
    200
  );
  assert.equal(
    (await call('/students/4/family', {
      method: 'PUT',
      token: admin,
      body: { familyStatus: 'valideynsiz', guardian: 'baba', familyNote: 'Kurs 3 gizli qeyd' },
    })).status,
    200
  );
  // Seed a legacy flat-key cadet in Course 2 (id 2) and an unallowed field on a note
  db().students[1].familyStatus = 'ana-yoxdur';
  db().students[1].familyNote = 'Köhnə format qeydi';
  db().studentNotes = [
    { id: 'n-1', studentId: 1, note: 'Kurs 2 qeydi', leakedField: 'drop-note-extra', createdAt: '2026-10-05T10:00:00Z' },
    { id: 'n-4', studentId: 4, note: 'Kurs 3 qeydi', createdAt: '2026-10-05T10:00:00Z' },
  ];

  assert.equal((await call('/v1/categories/cadets-family', { token: teacher })).status, 403);

  // Course 2 inspector sees BOTH nested (id 1) and legacy flat (id 2) records in Course 2, NEVER Course 3 (id 4)
  const inspRes = await call('/v1/categories/cadets-family', { token: inspector2 });
  assert.equal(inspRes.status, 200);
  assert.deepEqual(inspRes.json.familyRecords.map((r) => r.studentId).sort(), [1, 2]);
  const rec1 = inspRes.json.familyRecords.find((r) => r.studentId === 1);
  const rec2 = inspRes.json.familyRecords.find((r) => r.studentId === 2);
  assert.equal(rec1.familyStatus, 'ata-yoxdur');
  assert.equal(rec1.guardian, 'emi');
  assert.equal(rec1.familyNote, 'Kurs 2 gizli qeyd');
  assert.equal(rec1.family.status, 'ata-yoxdur');
  assert.equal(rec2.familyStatus, 'ana-yoxdur');
  assert.equal(rec2.family.status, 'ana-yoxdur');
  assert.equal(rec2.familyNote, 'Köhnə format qeydi');
  assert.ok(!inspRes.text.includes('Kurs 3 gizli qeyd'));
  assert.ok(!inspRes.text.includes('drop-note-extra'));
  assert.deepEqual(inspRes.json.notes.map((n) => n.id), ['n-1']);
  assert.equal('leakedField' in inspRes.json.notes[0], false);

  const adminRes = await call('/v1/categories/cadets-family', { token: admin });
  assert.equal(adminRes.status, 200);
  assert.deepEqual(adminRes.json.familyRecords.map((r) => r.studentId).sort(), [1, 2, 4]);
});

test('Kafedra IDOR guard and allow-list rules are enforced across category endpoints and directly at the projection seam', async () => {
  const admin = await login('admin');

  // Inject unallowed fields across accounts, catalog, grades, and attendance
  db().teachers['t-rauf'].secretExtra = 'drop-account-extra';
  db().kafedras[0].internalSecret = 'drop-kafedra-extra';
  db().subjects[0].internalSecret = 'drop-subject-extra';
  db().grades[0].internalSecret = 'drop-grade-extra';
  if (!db().attendance.length) {
    db().attendance.push({ id: 'att-sec-1', studentId: 1, subject: 'Cinayət hüququ', date: '2026-10-05', status: 'iştirak edir' });
  }
  db().attendance[0].internalSecret = 'drop-attendance-extra';

  // Promote raliyev (Cinayət hüququ kafedrası) to senior_teacher
  const promote = await call('/admin/teachers/t-rauf', { method: 'PUT', token: admin, body: { role: 'senior_teacher' } });
  assert.equal(promote.status, 200);
  const seniorLogin = await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: PASSWORD } });
  const seniorToken = seniorLogin.json.token;

  // ACCOUNTS & CATALOG enforce strict allow-list
  const accountsRes = await call('/v1/categories/accounts', { token: admin });
  assert.equal(accountsRes.status, 200);
  assert.ok(!accountsRes.text.includes('drop-account-extra'));
  const raufAccount = accountsRes.json.records.find((r) => r.id === 't-rauf');
  assert.equal(raufAccount.id, 't-rauf');
  assert.equal(raufAccount.secretExtra, undefined);

  const catalogRes = await call('/v1/categories/catalog', { token: seniorToken });
  assert.equal(catalogRes.status, 200);
  assert.ok(!catalogRes.text.includes('drop-kafedra-extra'));
  assert.ok(!catalogRes.text.includes('drop-subject-extra'));

  // Department journal enforces allow-list AND Kafedra IDOR guard
  const deptOwn = await call('/v1/categories/journal/department', { token: seniorToken });
  assert.equal(deptOwn.status, 200);
  assert.ok(!deptOwn.text.includes('drop-grade-extra'));
  assert.ok(!deptOwn.text.includes('drop-attendance-extra'));
  assert.ok(deptOwn.json.grades.every((g) => g.subject === 'Cinayət hüququ'));

  // Cross-kafedra IDOR attempt -> 403
  assert.equal(
    (await call('/v1/categories/journal/department?kafedra=Kriminalistika%20kafedras%C4%B1', { token: seniorToken })).status,
    403
  );

  // Subject without a kafedra cannot be approved by senior_teacher (IDOR boundary)
  db().subjects.push({ id: 's-nokaf', name: 'Kafedrasız fənn', kafedra: '' });
  const noKafApproval = await call('/v1/categories/journal/department/approve', {
    method: 'POST',
    token: seniorToken,
    body: { subject: 'Kafedrasız fənn', date: '2026-10-05', course: 2, team: 1 },
  });
  assert.equal(noKafApproval.status, 403);

  // Direct seam tests for guardDepartmentScope, guardDepartmentSubjectApproval, projectDepartmentJournal, null viewer, pagination
  const isolatedDb = cloneDatabase(emptyDatabase);
  isolatedDb.teachers = {
    st: { id: 'st', isSeniorTeacher: true, kafedra: 'Hüquq' },
    tch: { id: 'tch', kafedra: 'Hüquq' },
    dir: { id: 'dir', isAdmin: true, kafedra: 'General' },
  };
  isolatedDb.subjects = [
    { id: 's1', name: 'Fənn A', kafedra: 'Hüquq' },
    { id: 's2', name: 'Fənn B', kafedra: 'Taktika' },
    { id: 's3', name: 'Fənn C', kafedra: '' },
  ];

  assert.equal(guardDepartmentScope(isolatedDb, { id: 'tch', roleTokenId: 'RT_TEACHER' }).ok, false);
  assert.equal(guardDepartmentScope(isolatedDb, { id: 'st', roleTokenId: 'RT_SENIOR_TEACHER' }, 'Taktika').ok, false);
  assert.equal(guardDepartmentScope(isolatedDb, { id: 'dir', roleTokenId: 'RT_ADMIN' }, 'Taktika').ok, true);
  assert.equal(guardDepartmentSubjectApproval(isolatedDb, { id: 'st', roleTokenId: 'RT_SENIOR_TEACHER' }, 'Fənn A').ok, true);
  assert.equal(guardDepartmentSubjectApproval(isolatedDb, { id: 'st', roleTokenId: 'RT_SENIOR_TEACHER' }, 'Fənn B').status, 403);
  assert.equal(guardDepartmentSubjectApproval(isolatedDb, { id: 'st', roleTokenId: 'RT_SENIOR_TEACHER' }, 'Fənn C').status, 403);
  assert.equal(guardDepartmentSubjectApproval(isolatedDb, { id: 'st', roleTokenId: 'RT_SENIOR_TEACHER' }, 'Missing').status, 404);
  assert.equal(projectDepartmentJournal(isolatedDb, { id: 'tch', roleTokenId: 'RT_TEACHER' }).ok, false);

  assert.deepEqual(projectCadets(isolatedDb, null).records, []);
  assert.deepEqual(projectCadetsFamily(isolatedDb, null).familyRecords, []);

  const headers = {};
  const paged = paginateRows([1, 2, 3, 4, 5], { page: '2', limit: '2' });
  assert.deepEqual(paged.records, [3, 4]);
  assert.equal(paged.applied, true);
  applyPaginationHeaders({ setHeader(k, v) { headers[k] = v; } }, paged.pagination);
  assert.deepEqual(headers, { 'X-Total-Count': '5', 'X-Page': '2', 'X-Limit': '2', 'X-Total-Pages': '3' });
});
