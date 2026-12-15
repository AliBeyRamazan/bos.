import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { PASSWORD, call, db, login, startApp, stopApp } from './helpers.mjs';
import { sessionStore } from '../../dist/security/sessionStore.js';
import {
  isSeniorTeacherAccount,
  resolveCanonicalRole,
  resolveDepartmentScope,
  resolveRoleTokenId,
} from '../../dist/security/roleTokens.js';

beforeEach(async () => {
  await startApp();
});
after(stopApp);

test('canonical roles, RT_SENIOR_TEACHER, director alias, and token departmentId/scope claims work end-to-end', async () => {
  const admin = await login('admin');

  const stRes = await call('/admin/teachers', {
    method: 'POST',
    token: admin,
    body: {
      username: 'AZ77001',
      password: 'Senior-Password-2026!',
      name: 'Vüqar',
      surname: 'Həsənov',
      title: 'Baş müəllim',
      kafedra: 'Cinayət hüququ kafedrası',
      role: 'senior_teacher',
    },
  });
  assert.equal(stRes.status, 201, stRes.text);

  const dirRes = await call('/admin/teachers', {
    method: 'POST',
    token: admin,
    body: {
      username: 'AZ77002',
      password: 'Director-Password-2026!',
      name: 'Əli',
      surname: 'Rəhbərli',
      title: 'Rəis',
      kafedra: 'General',
      role: 'director',
    },
  });
  assert.equal(dirRes.status, 201, dirRes.text);

  const stLogin = await call('/auth/login', {
    method: 'POST',
    body: { userNumber: 'AZ77001', password: 'Senior-Password-2026!' },
  });
  assert.equal(stLogin.status, 200, stLogin.text);
  assert.equal(stLogin.json.teacher.roleTokenId, 'RT_SENIOR_TEACHER');
  assert.equal(stLogin.json.teacher.canonicalRole, 'senior_teacher');
  assert.equal(stLogin.json.teacher.departmentId, 'Cinayət hüququ kafedrası');
  assert.equal(stLogin.json.teacher.scope, 'department:Cinayət hüququ kafedrası');

  const stClaims = sessionStore.inspect(stLogin.json.token);
  assert.equal(stClaims.roleTokenId, 'RT_SENIOR_TEACHER');
  assert.equal(stClaims.departmentId, 'Cinayət hüququ kafedrası');
  assert.equal(stClaims.scope, 'department:Cinayət hüququ kafedrası');

  assert.equal((await call('/auth/me', { token: stLogin.json.token })).json.canonicalRole, 'senior_teacher');
  assert.equal((await call('/v1/categories/auth-sessions/me', { token: stLogin.json.token })).json.roleTokenId, 'RT_SENIOR_TEACHER');

  const dirLogin = await call('/auth/login', {
    method: 'POST',
    body: { userNumber: 'AZ77002', password: 'Director-Password-2026!' },
  });
  assert.equal(dirLogin.status, 200);
  assert.equal(dirLogin.json.teacher.canonicalRole, 'director');
  assert.equal(dirLogin.json.teacher.scope, 'academy:all');

  assert.equal(isSeniorTeacherAccount(null), false);
  assert.equal(isSeniorTeacherAccount({ isAdmin: true, isSeniorTeacher: true }), false);
  assert.equal(resolveCanonicalRole(db(), null), null);
  assert.deepEqual(resolveDepartmentScope(db(), null), { departmentId: null, scope: 'none' });
  assert.equal(resolveDepartmentScope(db(), { id: 'ins', isInspector: true, assignedCourses: [] }).scope, 'courses:none');
  assert.equal(resolveDepartmentScope(db(), { id: 'st', isSeniorTeacher: true, kafedra: '' }).scope, 'department:none');
  assert.equal(resolveRoleTokenId(db(), { id: 'st', isSeniorTeacher: true }), 'RT_SENIOR_TEACHER');
});

test('senior_teacher kafedra oversight & approval blocks cross-kafedra IDOR and unauthorized roles', async () => {
  const admin = await login('admin');
  const teacher = await login('raliyev');
  const inspector = await login('inspektor2');

  const promoted = await call('/admin/teachers/t-rauf', {
    method: 'PUT',
    token: admin,
    body: { role: 'senior_teacher' },
  });
  assert.equal(promoted.status, 200, promoted.text);
  assert.equal((await call('/auth/me', { token: teacher })).status, 401);

  const stLogin = await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: PASSWORD } });
  const seniorToken = stLogin.json.token;

  const plainTeacher = await login('emammadov');
  assert.equal((await call('/v1/categories/journal/department', { token: plainTeacher })).status, 403);
  assert.equal((await call('/v1/categories/journal/department', { token: inspector })).status, 403);

  const ownDept = await call('/v1/categories/journal/department', { token: seniorToken });
  assert.equal(ownDept.status, 200, ownDept.text);
  assert.equal(ownDept.json.department, 'Cinayət hüququ kafedrası');
  assert.ok(ownDept.json.subjects.includes('Cinayət hüququ'));
  assert.ok(!ownDept.json.subjects.includes('Kriminalistika'));
  assert.ok(ownDept.json.grades.every((g) => g.subject === 'Cinayət hüququ'));

  // Cross-kafedra IDOR probe -> 403
  assert.equal((await call('/v1/categories/journal/department?kafedra=Kriminalistika%20kafedras%C4%B1', { token: seniorToken })).status, 403);

  // Missing kafedra -> 403
  db().teachers['t-rauf'].kafedra = '';
  assert.equal((await call('/v1/categories/journal/department', { token: seniorToken })).status, 403);
  db().teachers['t-rauf'].kafedra = 'Cinayət hüququ kafedrası';

  // Approve own kafedra -> 200; other kafedra -> 403; unknown subject -> 404
  const approveOwn = await call('/v1/categories/journal/department/approve', {
    method: 'POST',
    token: seniorToken,
    body: { subject: 'Cinayət hüququ', date: '2026-10-05', course: 2, team: 1, note: 'Yoxlanıldı' },
  });
  assert.equal(approveOwn.status, 200, approveOwn.text);
  assert.equal(approveOwn.json.approved, true);
  assert.match(approveOwn.json.approval.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  assert.equal(db().departmentApprovals.length, 1);
  assert.equal(db().departmentApprovals[0].id, approveOwn.json.approval.id);
  assert.equal((db().notifications || []).filter((n) => n.kind === 'department_journal_approval').length, 0);

  assert.equal(
    (await call('/v1/categories/journal/department/approve', {
      method: 'POST',
      token: seniorToken,
      body: { subject: 'Kriminalistika', date: '2026-10-05', course: 3, team: 1 },
    })).status,
    403
  );
  assert.equal(
    (await call('/v1/categories/journal/department/approve', {
      method: 'POST',
      token: seniorToken,
      body: { subject: 'Mövcud olmayan fənn', date: '2026-10-05', course: 2, team: 1 },
    })).status,
    404
  );

  // Director/admin inspects any kafedra; senior_teacher stays blocked on ACCOUNTS/SYSTEM_CONFIG/CLUBS
  assert.equal((await call('/v1/categories/journal/department?kafedra=Kriminalistika%20kafedras%C4%B1', { token: admin })).status, 200);
  assert.equal((await call('/v1/categories/accounts', { token: seniorToken })).status, 403);
  assert.equal((await call('/v1/categories/system/info', { token: seniorToken })).status, 403);
  assert.equal((await call('/v1/categories/clubs', { token: seniorToken })).status, 403);
});
