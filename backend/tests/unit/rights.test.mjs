// Səlahiyyətlər, vəzifələr və rütbələr: a position's template and an account's own rights narrow what
// its role may open and change, on the server as well as in the menu; nobody gives more than they
// hold; the positions and ranks are kept in the Texniki panel (a held position is renamed with its
// holders, never deleted); the maintenance mode and ending every session.
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, test } from 'node:test';
import { PASSWORD, call, db, forgetTokens, login, seedState, startApp, stopApp } from './helpers.mjs';

const { applyAcademySettings } = await import('../../dist/services/academySettings.js');
const { roleRights } = await import('../../dist/services/accessRights.js');

// A technical administrator (admin) and a second, plain leader (admin2).
function academy() {
  const state = seedState();
  state.teachers['admin-1'].systemAdmin = true;
  state.teachers['admin-2'] = { ...state.teachers['admin-1'], id: 'admin-2', username: 'admin2', name: 'Səbinə', surname: 'Quliyeva', systemAdmin: false };
  return state;
}

beforeEach(() => {
  forgetTokens();
  return startApp(academy());
});
afterEach(() => applyAcademySettings({}));
after(stopApp);

const narrowed = (role, changes) => ({ ...roleRights(role), ...changes });
const status = async (path, token, init = {}) => (await call(path, { token, ...init })).status;

test('nothing set: every account keeps its role\'s sections, and the profile says which', async () => {
  const profile = await call('/auth/profile', { token: await login('admin2') });
  assert.equal(profile.json.rights.audit, 'view');
  assert.equal(profile.json.rights['management.accounts'], 'edit');
  assert.equal(profile.json.rights.journal, 'none', 'a teacher\'s journal is not leadership\'s');
  const teacher = await call('/auth/profile', { token: await login('raliyev') });
  assert.equal(teacher.json.rights.journal, 'edit');
  assert.equal(teacher.json.rights.grades, 'none');
});

test('an account\'s own rights close sections and make others read-only, on the server at once', async () => {
  const tech = await login('admin');
  const leader = await login('admin2');
  assert.equal(await status('/statistics/grade-extract?course=2', leader), 200);
  const changed = await call('/admin/teachers/admin-2', { method: 'PUT', token: tech, body: { rights: narrowed('admin', { grades: 'none', exams: 'view', 'management.settings': 'view' }) } });
  assert.equal(changed.status, 200, changed.text);

  // The same session (no new sign-in): the server follows the rights, and the session check tells the page.
  assert.equal(await status('/statistics/grade-extract?course=2', leader), 403);
  assert.equal(await status('/statistics/attendance-extract?course=2', leader), 200);
  assert.equal(await status('/exams/overview?course=2', leader), 200);
  const results = await call('/exams/results', { method: 'PUT', token: leader, body: { subject: 'Cinayət hüququ', course: 2, team: 1, type: 'semester', entries: [] } });
  assert.equal(results.status, 403);
  assert.match(results.json.error.message, /dəyişiklik etmək səlahiyyətiniz yoxdur/);
  assert.equal((await call('/admin/settings', { method: 'PUT', token: leader, body: { settings: {} } })).status, 403);
  const session = await call('/auth/session', { token: leader });
  assert.equal(session.json.rights.grades, 'none');
  assert.equal(session.json.rights.exams, 'view');

  // Null gives the position's back.
  assert.equal((await call('/admin/teachers/admin-2', { method: 'PUT', token: tech, body: { rights: null } })).status, 200);
  assert.equal(db().teachers['admin-2'].rights, undefined);
  assert.equal(await status('/statistics/grade-extract?course=2', leader), 200);
});

test('a position\'s template reaches its holders; the account\'s own rights win over it', async () => {
  const tech = await login('admin');
  // The default list narrows "Tədris şöbəsinin əməkdaşı": everything read, no İdarəetmə, no audit log.
  const moved = await call('/admin/teachers/admin-2', { method: 'PUT', token: tech, body: { title: 'Tədris şöbəsinin əməkdaşı' } });
  assert.equal(moved.status, 200, moved.text);
  const staff = await login('admin2');
  assert.equal(await status('/audit', staff), 403);
  assert.equal(await status('/admin/teachers', staff), 403);
  assert.equal(await status('/statistics/overview', staff), 200);
  assert.equal(await status('/students/1/profile', staff), 200);
  assert.equal((await call('/students/1/notes', { method: 'POST', token: staff, body: { text: 'Qeyd' } })).status, 403);

  // Opening the audit log for this one account only.
  const own = narrowed('admin', { 'management.accounts': 'none', 'management.overview': 'none', 'management.students': 'none', 'management.catalog': 'none', 'management.calendar': 'none', 'management.settings': 'none' });
  assert.equal((await call('/admin/teachers/admin-2', { method: 'PUT', token: tech, body: { rights: own } })).status, 200);
  assert.equal(await status('/audit', staff), 200);
});

test('the rights narrow an inspector and a teacher too', async () => {
  const tech = await login('admin');
  const created = await call('/requests', { method: 'POST', token: await login('raliyev'), body: { teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: 'Cinayət hüququ', date: '2026-10-05', message: 'Düzəliş', requestType: 'grade-edit', studentId: 1, changeField: 'grade', currentValue: '8', proposedValue: '9' } });
  assert.equal(created.status, 201, created.text);
  assert.equal((await call('/admin/teachers/insp-2', { method: 'PUT', token: tech, body: { rights: narrowed('inspector', { requests: 'view' }) } })).status, 200);
  const inspector = await login('inspektor2');
  assert.equal(await status('/requests', inspector), 200);
  assert.equal((await call(`/requests/${created.json.id}`, { method: 'PUT', token: inspector, body: { status: 'Tesdiqlendi' } })).status, 403);

  assert.equal((await call('/admin/teachers/t-rauf', { method: 'PUT', token: tech, body: { rights: narrowed('teacher', { journal: 'view' }) } })).status, 200);
  const teacher = await login('raliyev');
  assert.equal(await status('/grades?course=2', teacher), 200, 'the journal is still read');
  const save = await call('/journal/lesson', { method: 'POST', token: teacher, body: { subject: 'Cinayət hüququ', date: '2026-10-05', lessonKind: 'seminar', entries: [{ studentId: 1, status: 'iştirak edir', grade: 9 }] } });
  assert.equal(save.status, 403);
  // Another role's work stays the role's own business: leadership still answers a request.
  assert.equal((await call(`/requests/${created.json.id}`, { method: 'PUT', token: tech, body: { status: 'Reddedildi' } })).status, 200);
});

test('nobody gives more than they hold, nor changes an account that holds more', async () => {
  const tech = await login('admin');
  // admin2 runs the accounts but has no audit log.
  const limited = narrowed('admin', { audit: 'none' });
  assert.equal((await call('/admin/teachers/admin-2', { method: 'PUT', token: tech, body: { rights: limited } })).status, 200);
  const leader = await login('admin2');
  const account = { username: 'AZ09001', password: 'Yeni-parol-1', name: 'Fərhad', surname: 'Əliyev', title: 'Akademiyanın rəisi', kafedra: 'General', role: 'admin' };

  const wider = await call('/admin/teachers', { method: 'POST', token: leader, body: account });
  assert.equal(wider.status, 403, 'the position opens the audit log, which admin2 does not have');
  assert.match(wider.json.error.message, /Özünüzdə olmayan səlahiyyəti/);
  const same = await call('/admin/teachers', { method: 'POST', token: leader, body: { ...account, rights: limited } });
  assert.equal(same.status, 201, same.text);
  assert.equal(db().teachers[same.json.id].rank, '');
  // A teacher's own journal is no leader's power: giving it is fine.
  const teacher = await call('/admin/teachers', { method: 'POST', token: leader, body: { ...account, username: 'AZ09002', name: 'Vüqar', role: 'teacher', title: 'Baş müəllim', kafedra: 'Cinayət hüququ kafedrası' } });
  assert.equal(teacher.status, 201, teacher.text);

  // The leader with the whole set (the technical one is protected anyway): another plain leader with everything.
  db().teachers['admin-3'] = { ...db().teachers['admin-2'], id: 'admin-3', username: 'admin3', name: 'Tural', rights: undefined, systemAdmin: false };
  const stronger = await call('/admin/teachers/admin-3', { method: 'PUT', token: leader, body: { password: 'Ələ-keçir-2026' } });
  assert.equal(stronger.status, 403);
  assert.match(stronger.json.error.message, /sizinkindən genişdir/);
  assert.equal((await call('/admin/teachers/admin-3/deactivate', { method: 'POST', token: leader })).status, 403);
  // Nor can admin2 open their own audit log by giving it to themselves.
  assert.equal((await call('/admin/teachers/admin-2', { method: 'PUT', token: leader, body: { rights: null } })).status, 403);
  // The technical administrator can.
  assert.equal((await call('/admin/teachers/admin-3', { method: 'PUT', token: tech, body: { rights: limited } })).status, 200);
  assert.equal((await call('/admin/teachers/admin-3', { method: 'PUT', token: leader, body: { phone: '+994 12 555 00 00' } })).status, 200);
});

test('a new role drops the account\'s own rights; the change is in the audit log in words', async () => {
  const tech = await login('admin');
  assert.equal((await call('/admin/teachers/insp-2', { method: 'PUT', token: tech, body: { rights: narrowed('inspector', { grades: 'none' }) } })).status, 200);
  const logged = (await call('/audit?limit=5', { token: tech })).json.entries.find((entry) => entry.changes?.some((change) => change.field === 'Səlahiyyətlər'));
  const change = logged.changes.find((item) => item.field === 'Səlahiyyətlər');
  assert.equal(change.before, 'vəzifəyə görə');
  assert.match(change.after, /Qiymətlər: Yoxdur/);
  assert.equal((await call('/admin/teachers/insp-2', { method: 'PUT', token: tech, body: { role: 'teacher', assignedCourses: [] } })).status, 200);
  assert.equal(db().teachers['insp-2'].rights, undefined);
});

test('the positions and ranks: kept by technical administrators, renamed with their holders, never lost while held', async () => {
  const tech = await login('admin');
  assert.equal(await status('/system/personnel', await login('admin2')), 403);
  const lists = await call('/system/personnel', { token: tech });
  assert.equal(lists.status, 200);
  assert.ok(lists.json.ranks.includes('polis mayoru'));
  assert.ok(lists.json.positions.some((item) => item.name === 'Kurs rəisi' && item.role === 'inspector'));
  // The account forms read the same lists.
  assert.deepEqual((await call('/admin/personnel', { token: await login('admin2') })).json.ranks, lists.json.ranks);

  await call('/admin/teachers/insp-2', { method: 'PUT', token: tech, body: { title: 'Kurs rəisi' } });
  const positions = lists.json.positions.map((item) => (item.name === 'Kurs rəisi' ? { ...item, name: 'Kursun rəisi', was: 'Kurs rəisi', rights: narrowed('inspector', { archive: 'none' }) } : item));
  const saved = await call('/system/personnel', { method: 'PUT', token: tech, body: { ranks: [...lists.json.ranks, 'polis giziri'], positions } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(db().teachers['insp-2'].title, 'Kursun rəisi');
  assert.equal(saved.json.holders['Kursun rəisi'], 1);
  assert.equal(await status('/archive/deleted', await login('inspektor2')), 403, 'the renamed position\'s template is in force');

  // Held: not deleted, its role not changed.
  const without = await call('/system/personnel', { method: 'PUT', token: tech, body: { ranks: saved.json.ranks, positions: saved.json.positions.filter((item) => item.name !== 'Kursun rəisi') } });
  assert.equal(without.status, 409);
  assert.match(without.json.error.message, /Kursun rəisi/);
  const moved = saved.json.positions.map((item) => (item.name === 'Kursun rəisi' ? { ...item, role: 'admin' } : item));
  assert.equal((await call('/system/personnel', { method: 'PUT', token: tech, body: { ranks: saved.json.ranks, positions: moved } })).status, 409);

  // Nonsense is refused with the reason.
  const twice = await call('/system/personnel', { method: 'PUT', token: tech, body: { ranks: ['polis mayoru', 'Polis  mayoru'], positions: saved.json.positions } });
  assert.equal(twice.status, 400);
  assert.match(twice.json.error.message, /iki dəfə/);
  const audit = (await call('/audit?limit=10', { token: tech })).json.entries.find((entry) => entry.action === 'Vəzifələr və rütbələr dəyişdirildi');
  assert.ok(audit.changes.some((item) => item.field === 'Vəzifə: Kursun rəisi'));

  // The configuration file carries them; a file without a held position does not come back.
  const exported = (await call('/system/export', { token: tech })).json;
  assert.ok(exported.personnel.positions.some((item) => item.name === 'Kursun rəisi'));
  const broken = { ...exported, personnel: { ...exported.personnel, positions: exported.personnel.positions.filter((item) => item.name !== 'Kursun rəisi') } };
  assert.equal((await call('/system/import', { method: 'POST', token: tech, body: { config: broken } })).status, 400);
});

test('maintenance: only technical administrators work; the others are signed out with the panel\'s text', async () => {
  const tech = await login('admin');
  const teacher = await login('raliyev');
  const text = 'Yeniləmə gedir, saat 15:00-da qayıdın.';
  const on = await call('/system/settings', { method: 'PUT', token: tech, body: { settings: { notice: { maintenance: true, maintenanceText: text, announcement: { show: true, text: 'Sabah dərs yoxdur', roles: ['teacher'] } } } } });
  assert.equal(on.status, 200, on.text);

  const refused = await call('/schedule', { token: teacher });
  assert.equal(refused.status, 401);
  assert.equal(refused.json.error.code, 'maintenance');
  assert.equal(refused.json.error.message, text);
  assert.equal((await call('/auth/logout', { method: 'POST', token: teacher })).status, 204);
  const signIn = await call('/auth/login', { method: 'POST', body: { userNumber: 'admin2', password: PASSWORD } });
  assert.equal(signIn.status, 503);
  assert.equal(signIn.json.error.message, text);
  assert.equal(await status('/system/info', tech), 200);
  forgetTokens();
  assert.ok(await login('admin'), 'a technical administrator still signs in');

  // The sign-in page reads the mode, not the announcement; a signed-in user reads both.
  const anonymous = (await call('/settings')).json.settings.notice;
  assert.equal(anonymous.maintenance, true);
  assert.equal(anonymous.announcement.text, '');
  assert.equal((await call('/settings', { token: tech })).json.settings.notice.announcement.text, 'Sabah dərs yoxdur');
});

test('ending every session signs everyone out but the one asking', async () => {
  const tech = await login('admin');
  const others = [await login('admin2'), await login('inspektor2'), await login('raliyev')];
  const ended = await call('/system/sessions/end-all', { method: 'POST', token: tech });
  assert.equal(ended.status, 200);
  assert.equal(ended.json.ended, Object.keys(db().teachers).length - 1);
  for (const token of others) assert.equal(await status('/auth/profile', token), 401);
  assert.equal(await status('/auth/profile', tech), 200);
  assert.equal(await status('/system/sessions/end-all', others[0], { method: 'POST' }), 401);
});
