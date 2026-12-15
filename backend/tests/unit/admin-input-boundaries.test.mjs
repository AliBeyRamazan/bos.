import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';
import * as admin from '../../dist/services/admin.js';
beforeEach(() => startApp());
after(stopApp);
const teacherBody = (extra = {}) => ({ username: 'AZ00999', password: 'Sınaq-Parol-2026', name: 'Yeni', surname: 'Müəllim', title: 'Müəllim', kafedra: 'Cinayət hüququ kafedrası', ...extra });
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });
const cases = [
  ['createKafedra', {}, {}, 400], ['createKafedra', { name: '   ' }, {}, 400],
  ['updateKafedra', { name: '' }, { id: 'k-ch' }, 400], ['updateKafedra', { name: 'Yeni' }, { id: 'missing' }, 404],
  ['updateKafedra', { name: 'Yeni' }, { id: 'k-general' }, 400], ['updateKafedra', { name: 'General' }, { id: 'k-ch' }, 400],
  ['deleteKafedra', {}, { id: 'missing' }, 404], ['deleteKafedra', {}, { id: 'k-general' }, 400],
  ['createSubject', {}, {}, 400], ['createSubject', { name: 'Yeni', code: 'N', kafedra: 'missing' }, {}, 400],
  ['createSubject', { name: 'Cinayət hüququ', code: 'N', kafedra: 'General' }, {}, 400],
  ['createSubject', { name: 'Yeni', code: 'CH-1', kafedra: 'General' }, {}, 400],
  ['updateSubject', {}, { id: 'missing' }, 404], ['updateSubject', { kafedra: 'missing' }, { id: 's-ch' }, 400],
  ['updateSubject', { name: 'Kriminalistika' }, { id: 's-ch' }, 400], ['updateSubject', { code: 'KR-1' }, { id: 's-ch' }, 400],
  ['deleteSubject', {}, { id: 'missing' }, 404], ['createTeacher', {}, {}, 400],
  ['createTeacher', teacherBody({ password: 'x'.repeat(73) }), {}, 400], ['createTeacher', teacherBody({ kafedra: 'missing' }), {}, 400],
  ['createTeacher', teacherBody({ username: 'ADMIN' }), {}, 400], ['createTeacher', teacherBody({ name: 'Rauf', surname: 'Əliyev' }), {}, 400],
  ['updateTeacher', {}, { id: 'missing' }, 404], ['updateTeacher', { username: 'admin' }, { id: 't-rauf' }, 400],
  ['updateTeacher', { kafedra: 'missing' }, { id: 't-rauf' }, 400], ['updateTeacher', { role: 'teacher' }, { id: 'admin-1' }, 400],
  ['updateTeacher', { name: 'Elvin', surname: 'Məmmədov' }, { id: 't-rauf' }, 400],
  ['updateTeacher', { password: 'x'.repeat(73) }, { id: 't-rauf' }, 400],
  ['deleteTeacher', {}, { id: 'missing' }, 404], ['deleteTeacher', {}, { id: 'admin-1' }, 400],
  ['deactivateTeacher', {}, { id: 'missing' }, 404], ['deactivateTeacher', {}, { id: 'admin-1' }, 400],
];
test('admin service boundaries reject missing, duplicate and invalid values before changing persisted state', async (context) => {
  for (const [name, body, params, status] of cases) {
    await context.test(`${name}: ${JSON.stringify(body).slice(0, 80)} / ${JSON.stringify(params)}`, async () => {
      await startApp(); const before = structuredClone(db()); const res = response();
      await admin[name]({ body, params, teacher: { id: 'admin-1', username: 'admin' }, query: {} }, res);
      assert.equal(res.statusCode, status, JSON.stringify(res.body));
      assert.deepEqual(db(), before);
    });
  }
});

test('an inspector account keeps unique whole-course assignments and only subjects in its kafedra', async () => {
  const reply = await call('/admin/teachers', { method: 'POST', token: await login('admin'), body: teacherBody({
    role: 'inspector', rank: ' Mayor ', academicDegree: ' Dosent ', email: 'TEST@EXAMPLE.COM', phone: '+994501234567',
    assignedCourses: [{ course: 2, team: 1 }, { course: 2, team: 0 }, { course: 2, team: 0 }, { course: 3, team: 1 }, { course: 3, team: 1 }, { course: 0, team: 1 }],
    assignedSubjectIds: ['s-ch', 's-ch', '', 's-kr', 'missing'],
  }) });
  assert.equal(reply.status, 201, reply.text);
  assert.deepEqual(reply.json.assignedCourses, [{ course: 2, team: 0 }, { course: 3, team: 1 }]);
  assert.deepEqual(reply.json.assignedSubjectIds, ['s-ch']);
  assert.equal(reply.json.email, 'test@example.com'); assert.equal(reply.json.rank, 'Mayor');
  assert.ok(!('password' in reply.json));
});

test('renaming a non-system kafedra follows every related account, subject, cadet and archived snapshot', async () => {
  db().students[0].kafedra = 'Cinayət hüququ kafedrası';
  db().archivedStudents.push({ id: 90, kafedra: 'Cinayət hüququ kafedrası' });
  db().deletedArchive.push({ id: 'old', data: { students: [{ kafedra: 'Cinayət hüququ kafedrası' }], subjects: [{ kafedra: 'Cinayət hüququ kafedrası' }], kafedra: { name: 'Cinayət hüququ kafedrası' } } });
  const reply = await call('/admin/kafedras/k-ch', { method: 'PUT', token: await login('admin'), body: { name: 'Yeni kafedra' } });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(db().teachers['t-rauf'].kafedra, 'Yeni kafedra');
  assert.equal(db().subjects.find((item) => item.id === 's-ch').kafedra, 'Yeni kafedra');
  assert.equal(db().students[0].kafedra, 'Yeni kafedra');
  assert.equal(db().archivedStudents[0].kafedra, 'Yeni kafedra');
  assert.equal(db().deletedArchive[0].data.kafedra.name, 'Yeni kafedra');
});
