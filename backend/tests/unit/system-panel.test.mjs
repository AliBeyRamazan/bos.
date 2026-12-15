// The technical panel (Texniki panel): only a technical administrator opens it; while nobody is marked
// every admin is one. Its settings (the site's name and emblem, the grade and letter scales, and
// sessions) are checked, in force at once and logged; the configuration goes out as a
// file and comes back; the last technical administrator cannot lose the right.
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { PASSWORD, call, db, forgetTokens, login, seedState, startApp, stopApp } from './helpers.mjs';

const { sessionStore } = await import('../../dist/security/sessionStore.js');

const { applyAcademySettings, gradeBandIndex } = await import('../../dist/services/academySettings.js');
const { classifyWeek } = await import('../../dist/services/weeklyReport.js');
const { letterFor } = await import('../../dist/services/examScoring.js');

// A second admin, to tell a technical administrator from a plain one.
function twoAdmins() {
  const state = seedState();
  state.teachers['admin-2'] = { ...state.teachers['admin-1'], id: 'admin-2', username: 'admin2', name: 'Səbinə', surname: 'Quliyeva' };
  return state;
}

beforeEach(() => startApp(twoAdmins()));
afterEach(async () => {
  mock.restoreAll();
  // The next test's state brings its own settings into force.
  applyAcademySettings({});
});
after(stopApp);

const technical = (settings) => ({ method: 'PUT', body: { settings } });

test('while nobody is marked every admin opens the panel; the first mark leaves the others plain admins', async () => {
  const teacher = await login('raliyev');
  const inspector = await login('inspektor2');
  for (const token of [teacher, inspector]) assert.equal((await call('/system/info', { token })).status, 403);
  const first = await login('admin');
  const second = await login('admin2');
  assert.equal((await call('/system/info', { token: second })).status, 200);
  assert.equal((await call('/auth/profile', { token: second })).json.systemAdmin, true);

  // Marking the other admin marks the one marking too, so nobody is locked out.
  const marked = await call('/system/admins/admin-2', { method: 'PUT', token: first, body: { systemAdmin: true } });
  assert.equal(marked.status, 200);
  assert.equal(db().teachers['admin-1'].systemAdmin, true);
  assert.equal(db().teachers['admin-2'].systemAdmin, true);
  assert.equal((await call('/system/admins/admin-2', { method: 'PUT', token: first, body: { systemAdmin: false } })).status, 200);
  // Demoted RT_SYSADMIN token is immediately invalidated (401); fresh login gets plain RT_ADMIN (403 on system panel).
  assert.equal((await call('/system/info', { token: second })).status, 401, 'stale RT_SYSADMIN token rejected on demotion');
  forgetTokens();
  const plainSecond = await login('admin2');
  assert.equal((await call('/system/info', { token: plainSecond })).status, 403, 'a plain admin now');
  assert.equal((await call('/system/info', { token: first })).status, 200);

  // A plain admin cannot take the technical administrator's account over.
  const takeover = await call('/admin/teachers/admin-1', { method: 'PUT', token: plainSecond, body: { password: 'Yeni-parol-2026' } });
  assert.equal(takeover.status, 403);
  assert.match(takeover.json.error.message, /yalnız texniki administrator/);
  for (const [method, path] of [['POST', '/admin/teachers/admin-1/deactivate'], ['DELETE', '/admin/teachers/admin-1'], ['POST', '/admin/teachers/admin-1/sessions/end']]) {
    assert.equal((await call(path, { method, token: plainSecond })).status, 403, path);
  }
  assert.equal(db().teachers['admin-1'].isActive, undefined);
  assert.equal((await call('/admin/teachers/admin-2', { method: 'PUT', token: first, body: { title: 'Rəis müavini' } })).status, 200, 'the technical administrator changes the plain one');

  // The last one keeps the right; a teacher cannot be one.
  const last = await call('/system/admins/admin-1', { method: 'PUT', token: first, body: { systemAdmin: false } });
  assert.equal(last.status, 409);
  assert.equal(db().teachers['admin-1'].systemAdmin, true);
  assert.equal((await call('/system/admins/t-rauf', { method: 'PUT', token: first, body: { systemAdmin: true } })).status, 400);
});

test('leadership\'s settings leave the technical part alone, and the panel leaves leadership\'s alone', async () => {
  const admin = await login('admin');
  const name = await call('/system/settings', { ...technical({ branding: { systemName: 'Akademiya jurnalı', academyName: 'Polis Akademiyası', academyLine: 'Bakı', ministryLine: 'Daxili İşlər Nazirliyi' }, rules: { admissionMinScore: 30 } }), token: admin });
  assert.equal(name.status, 200);
  assert.equal(name.json.settings.branding.systemName, 'Akademiya jurnalı');
  assert.equal(name.json.settings.branding.ministryLine, 'Daxili İşlər Nazirliyi');
  assert.equal(name.json.settings.rules.admissionMinScore, 17, 'the admission rule is leadership\'s');
  const leadership = await call('/admin/settings', { method: 'PUT', token: admin, body: { settings: { branding: { systemName: 'Başqa' }, texts: { academyName: 'Polis Akademiyası', reportSigner: 'X' } } } });
  assert.equal(leadership.status, 200);
  assert.equal(leadership.json.settings.branding.systemName, 'Akademiya jurnalı', 'the name is the panel\'s');
  assert.equal((await call('/settings')).json.settings.branding.systemName, 'Akademiya jurnalı', 'everyone reads it, signed in or not');

  const entry = db().auditLog.find((item) => item.action === 'Texniki tənzimləmələr dəyişdirildi');
  assert.ok(entry, 'the change is logged');
  assert.ok(entry.changes.some((change) => change.field === 'Saytın adı' && change.after.startsWith('Akademiya jurnalı')));
});

test('nonsense is refused with the reason: a scale out of order, a picture that is not one', async () => {
  const admin = await login('admin');
  const refused = async (settings, pattern) => {
    const response = await call('/system/settings', { ...technical(settings), token: admin });
    assert.equal(response.status, 400, JSON.stringify(settings));
    assert.match(response.json.error.message, pattern);
  };
  await refused({ grading: { letters: { A: 90, B: 95, C: 70, D: 60, E: 51 } } }, /A > B > C > D > E/);
  await refused({ grading: { failMax: 6, satisfactoryMax: 6, excellentMin: 9 } }, /ardıcıl/);
  await refused({ branding: { logo: 'data:text/html;base64,PHNjcmlwdD4=' } }, /Gerb/);
  await refused({ branding: { logo: `data:image/png;base64,${'A'.repeat(500_000)}` } }, /300 KB/);
  await refused({ access: { sessionHours: 48 } }, /Sessiya/);
  await refused({ access: { idleMinutes: { admin: 1, inspector: 30, teacher: 60 } } }, /fəaliyyətsizlik/);
  assert.deepEqual(db().settings, {}, 'nothing is stored');
});

test('a new grade scale is the scale of the weekly report, the statistics and the exam letters at once', async () => {
  const admin = await login('admin');
  const week = [{ subject: 'Cinayət hüququ', grade: 5, kind: 'journal', date: '2026-10-05' }];
  assert.equal(classifyWeek(week).category, 'kafi');
  assert.equal(letterFor(85).letter, 'B');
  const saved = await call('/system/settings', { ...technical({ grading: { letters: { A: 85, B: 75, C: 65, D: 55, E: 45 }, failMax: 5, satisfactoryMax: 7, excellentMin: 10, weeklyExcellentSubjects: 3 } }), token: admin });
  assert.equal(saved.status, 200);
  assert.equal(classifyWeek(week).category, 'qeyri-kafi', '5 is a fail now');
  assert.equal(gradeBandIndex(9), 2, '9 is good, not excellent');
  assert.equal(letterFor(85).letter, 'A');
  const statistics = await call('/statistics', { token: admin });
  assert.equal(statistics.status, 200);
  const bands = ['Qeyri-kafi (0-5)', 'Kafi (6-7)', 'Yaxşı (8-9)', 'Əla (10)'];
  assert.ok(statistics.json.gradesDistribution.length > 0);
  for (const row of statistics.json.gradesDistribution) assert.ok(bands.includes(row.grade), row.grade);
});

test('sessions: the panel\'s idle limits and longest session are the server\'s, until switched back', async () => {
  const admin = await login('admin');
  const hours = (token) => {
    const { exp, iat } = sessionStore.inspect(token);
    return (exp - iat) / 3600;
  };
  assert.equal(hours(admin), 8, 'the server\'s own');
  const saved = await call('/system/settings', { ...technical({ access: { sessionHours: 6, idleMinutes: { admin: 15, inspector: 20, teacher: 90 } } }), token: admin });
  assert.equal(saved.status, 200);
  assert.equal(hours(await login('admin2')), 6);
  const kept = await call('/auth/session/keepalive', { method: 'POST', token: admin });
  assert.equal(kept.json.idleLimitSeconds, 15 * 60);
  await call('/system/settings', { ...technical({ access: { sessionHours: null, idleMinutes: null } }), token: admin });
  forgetTokens();
  assert.equal(hours(await login('admin2')), 8);
  assert.equal((await call('/auth/session/keepalive', { method: 'POST', token: admin })).json.idleLimitSeconds, 30 * 60);
});

test('the configuration goes out as a file, without accounts or journal, and comes back on another server', async () => {
  const admin = await login('admin');
  await call('/system/settings', { ...technical({ branding: { systemName: 'Akademiya jurnalı' } }), token: admin });
  await call('/admin/rooms', { method: 'PUT', token: admin, body: { rooms: [{ name: '305', title: 'Mühazirə zalı', kind: 'lecture', capacity: 120 }] } });
  await call('/admin/calendar', { method: 'PUT', token: admin, body: { events: [{ name: 'Andiçmə', start: '2026-09-20', kind: 'andicme_merasimi', courses: [1] }] } });
  const exported = await call('/system/export', { token: admin });
  assert.equal(exported.status, 200);
  const config = exported.json;
  assert.equal(config.kind, 'elektron-jurnal-konfiqurasiya');
  assert.equal(config.settings.branding.systemName, 'Akademiya jurnalı');
  assert.equal(config.rooms[0].name, '305');
  const text = JSON.stringify(config);
  // No accounts, cadets or journal records ("teachers" is also a section's name in the positions' rights).
  for (const part of ['teachers', 'students', 'grades', 'attendance']) assert.ok(!(part in config), `no ${part}`);
  for (const secret of ['password', PASSWORD, 'admin2']) assert.ok(!text.includes(secret), `no ${secret}`);

  // Another server, as it was installed.
  await startApp(twoAdmins());
  const other = await login('admin');
  assert.equal((await call('/system/import', { method: 'POST', token: other, body: { config: { kind: 'başqa' } } })).status, 400);
  const broken = await call('/system/import', { method: 'POST', token: other, body: { config: { ...config, rooms: [{ name: '' }] } } });
  assert.equal(broken.status, 400);
  assert.deepEqual(db().rooms || [], [], 'nothing of a refused file is stored');
  const imported = await call('/system/import', { method: 'POST', token: other, body: { config } });
  assert.equal(imported.status, 200);
  assert.equal((await call('/settings')).json.settings.branding.systemName, 'Akademiya jurnalı');
  assert.equal(db().rooms[0].title, 'Mühazirə zalı');
  assert.equal(db().calendarEvents[0].name, 'Andiçmə');
  assert.ok(db().auditLog.some((item) => item.action.includes('Konfiqurasiya')), 'the import is logged');
});

test('a backup now says when the server keeps none; the remembered reports are forgotten on request', async () => {
  const admin = await login('admin');
  const backup = await call('/system/backup', { method: 'POST', token: admin });
  assert.ok([200, 409].includes(backup.status));
  assert.equal((await call('/system/cache/clear', { method: 'POST', token: admin })).json.ok, true);
  const info = await call('/system/info', { token: admin });
  assert.equal(info.json.records.accounts, 7);
  assert.equal(typeof info.json.node, 'string');
});
