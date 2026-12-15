// Real-PostgreSQL integration suite verifying all 18 category-separated v1 endpoints,
// cross-category field isolation, Role Token ID scopes, and unified DB logging.
// Usage: npm run test:categories:pg --prefix backend
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { closeDatabase, initializeDatabase, updateDatabase } from '../../dist/database/init.js';
import { closePool, getConnection } from '../../dist/database/postgres.js';
import { DATABASE_URL, JWT_SECRET } from '../../dist/config/env.js';
import { createApp } from '../../dist/app.js';

const PASS = 'CatIsoTest#2026!';
const G1 = 'bbbbbbbb-0000-4000-8000-000000000001';
const G2 = 'bbbbbbbb-0000-4000-8000-000000000002';
const A1 = 'cccccccc-0000-4000-8000-000000000001';
const S1 = 'dddddddd-0000-4000-8000-000000000001';

if (!DATABASE_URL || !/^postgres(ql)?:\/\//i.test(DATABASE_URL.trim())) {
  console.error(
    'Missing DATABASE_URL for real PostgreSQL category-isolation test.\n' +
    'Set DATABASE_URL in .env to your free Neon/Supabase Direct PostgreSQL URI.'
  );
  process.exit(1);
}

async function seedAllCategories() {
  const hash = await bcrypt.hash(PASS, 6);
  const now = new Date().toISOString();
  await updateDatabase((db) => {
    db.settings = { branding: { systemName: 'Elektron Jurnal', academyName: 'Polis Akademiyası' } };
    db.teachers = {
      'it-sys': { id: 'it-sys', username: 'IT0001', password: hash, name: 'Sys', surname: 'Admin', title: 'Texniki', kafedra: 'General', isAdmin: true, systemAdmin: true, assignedCourses: [], authVersion: 1, createdAt: now, updatedAt: now },
      'it-adm': { id: 'it-adm', username: 'IT0002', password: hash, name: 'Plain', surname: 'Admin', title: 'Rəis', kafedra: 'General', isAdmin: true, systemAdmin: false, assignedCourses: [], authVersion: 1, createdAt: now, updatedAt: now },
      'it-ins': { id: 'it-ins', username: 'IT0003', password: hash, name: 'Nigar', surname: 'İnspektor', title: 'İnspektor', kafedra: 'General', isInspector: true, assignedCourses: [{ course: 2, team: 0 }], authVersion: 1, createdAt: now, updatedAt: now },
      'it-tch': { id: 'it-tch', username: 'IT0004', password: hash, name: 'Rauf', surname: 'Müəllim', title: 'Müəllim', kafedra: 'Hüquq', isAdmin: false, isInspector: false, assignedCourses: [], authVersion: 1, createdAt: now, updatedAt: now },
    };
    db.kafedras = [{ id: 'k-gen', name: 'General' }, { id: 'k-huq', name: 'Hüquq' }];
    db.subjects = [{ id: 's-ch', name: 'Cinayət hüququ', kafedra: 'Hüquq', code: 'CH-1' }];
    db.rooms = [{ name: '201', title: 'Auditoriya 201', kind: 'lecture', capacity: 60 }];
    db.calendarEvents = [{ start: '2026-09-15', end: '2026-09-15', name: 'Andiçmə', courses: [], kind: 'event', blocksLessons: false }];
    db.students = [
      { id: 101, name: 'Tural', surname: 'Rzayev', course: 2, team: 1, studentNumber: 'AZ20101', kafedra: 'General', familyStatus: 'SENSITIVE-C2', guardian: 'Ata-C2', familyNote: 'Private-C2' },
      { id: 201, name: 'Anar', surname: 'Kərimov', course: 3, team: 1, studentNumber: 'AZ30201', kafedra: 'General', familyStatus: 'SENSITIVE-C3', guardian: 'Ana-C3', familyNote: 'Private-C3' },
    ];
    db.studentNotes = [
      { id: 'n-c2', studentId: 101, text: 'Course-2 private note', createdAt: now },
      { id: 'n-c3', studentId: 201, text: 'Course-3 private note', createdAt: now },
    ];
    db.schedule = [
      { id: S1, course: 2, team: 1, date: '2026-10-05', startTime: '09:00', endTime: '10:20', subject: 'Cinayət hüququ', teacher: 'Rauf Müəllim', teacherIds: ['it-tch'], room: '201', lessonKind: 'seminar' },
    ];
    db.grades = [
      { id: G1, studentId: 101, grade: 9, subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '1', createdById: 'it-tch', createdByUsername: 'IT0004', teacher: 'IT0004', teacherName: 'Rauf Müəllim' },
      { id: G2, studentId: 201, grade: 7, subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '3', teamId: '1', createdById: 'it-sys', createdByUsername: 'IT0001', teacher: 'IT0001', teacherName: 'Sys Admin' },
    ];
    db.attendance = [
      { id: A1, studentId: 101, status: 'iştirak edir', subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '1', lessonType: 'Seminar', createdById: 'it-tch', createdByUsername: 'IT0004', teacher: 'IT0004' },
    ];
    db.examConfigs = [{ subject: 'Cinayət hüququ', midterms: 2, coefficient: 0.4 }];
    db.examResults = [{ id: 'ex-1', studentId: 101, subject: 'Cinayət hüququ', type: 'midterm', sequence: 1, semester: '2026-autumn', score: 8, date: '2026-10-10' }];
    db.clubs = [{ id: 'cl-1', name: 'Şahmat', active: true, courses: [2], members: [], sessions: [] }];
    db.requests = [{ id: 501, teacherId: 'it-tch', teacherName: 'Rauf Müəllim', course: '2', team: '1', subject: 'Cinayət hüququ', date: '2026-10-05', message: 'Test', status: 'Gozlemede', createdAt: now }];
    db.archivedStudents = [{ id: 901, name: 'Məzun', surname: 'Kursant', course: 4, team: 1, studentNumber: 'AZ40901', graduatedYear: 2025 }];
    db.deletedArchive = [];
    db.courseLifecycle = { maxCourse: 4, promotionMonth: 8, promotionDay: 30, lastPromotionYear: 2026, teamsByCourse: { 2: [1], 3: [1] } };
  });
}

async function api(baseUrl, route, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${baseUrl}/api${route}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  return { status: res.status, headers: res.headers, json, text };
}

async function main() {
  await initializeDatabase();
  await seedAllCategories();
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const loginRole = async (userNumber, expectedRole) => {
      const r = await api(baseUrl, '/v1/categories/auth-sessions/login', { method: 'POST', body: { userNumber, password: PASS } });
      assert.equal(r.status, 200, `${userNumber}: ${r.text}`);
      assert.equal(r.json.teacher.roleTokenId, expectedRole);
      assert.ok(r.json.token.startsWith('ejt.v1.'));
      return r.json;
    };
    const sys = await loginRole('IT0001', 'RT_SYSADMIN');
    const adm = await loginRole('IT0002', 'RT_ADMIN');
    const ins = await loginRole('IT0003', 'RT_INSPECTOR');
    const tch = await loginRole('IT0004', 'RT_TEACHER');

    const forgedJwt = jwt.sign({ id: 'it-sys', username: 'IT0001', authVersion: 1 }, JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
    assert.equal((await api(baseUrl, '/v1/categories/accounts', { token: forgedJwt })).status, 401);

    const pub = await api(baseUrl, '/v1/categories/public-meta');
    assert.equal(pub.status, 200);
    assert.equal(pub.headers.get('x-data-category'), 'PUBLIC_META');
    assert.equal(pub.json.academyName, 'Polis Akademiyası');

    const acc = await api(baseUrl, '/v1/categories/accounts', { token: adm.token });
    assert.equal(acc.status, 200);
    assert.ok(acc.json.records.some((r) => r.username === 'IT0004' && r.roleTokenId === 'RT_TEACHER'));
    assert.ok(acc.json.records.every((r) => r.password === undefined && r.authVersion === undefined));
    assert.equal((await api(baseUrl, '/v1/categories/accounts', { token: ins.token })).status, 403);
    assert.equal((await api(baseUrl, '/v1/categories/accounts', { token: tch.token })).status, 403);

    const cat = await api(baseUrl, '/v1/categories/catalog', { token: tch.token });
    assert.equal(cat.status, 200);
    assert.ok(cat.json.subjects.some((s) => s.name === 'Cinayət hüququ'));
    const sch = await api(baseUrl, '/v1/categories/schedule', { token: tch.token });
    assert.equal(sch.status, 200);
    assert.ok(sch.json.every((item) => item.id === S1));

    const cadetsSys = await api(baseUrl, '/v1/categories/cadets', { token: sys.token });
    assert.equal(cadetsSys.status, 200);
    assert.equal(cadetsSys.json.length, 2);
    assert.ok(cadetsSys.json.every((s) => s.familyStatus === undefined && s.guardian === undefined && s.familyNote === undefined));

    const familyIns = await api(baseUrl, '/v1/categories/cadets-family', { token: ins.token });
    assert.equal(familyIns.status, 200);
    assert.equal(familyIns.json.familyRecords.length, 1);
    assert.equal(familyIns.json.familyRecords[0].studentId, 101);
    assert.ok(familyIns.json.notes.every((n) => n.studentId === 101));
    assert.equal((await api(baseUrl, '/v1/categories/cadets-family', { token: tch.token })).status, 403);

    const gradesTch = await api(baseUrl, '/v1/categories/grades', { token: tch.token });
    assert.equal(gradesTch.status, 200);
    assert.equal(gradesTch.json.length, 1);
    assert.equal(gradesTch.json[0].id, G1);
    const attTch = await api(baseUrl, '/v1/categories/attendance', { token: tch.token });
    assert.equal(attTch.status, 200);
    assert.equal(attTch.json[0].id, A1);
    const journalRes = await api(baseUrl, '/v1/categories/journal/lesson', {
      method: 'POST', token: tch.token,
      body: { subject: 'Cinayət hüququ', date: '2026-10-05', lessonKind: 'seminar', entries: [{ studentId: 101, status: 'iştirak edir', grade: 10 }] },
    });
    assert.equal(journalRes.status, 200, journalRes.text);

    assert.equal((await api(baseUrl, '/v1/categories/exams/configs', { token: adm.token })).status, 200);
    assert.equal((await api(baseUrl, '/v1/categories/clubs', { token: adm.token })).status, 200);
    assert.equal((await api(baseUrl, '/v1/categories/clubs', { token: ins.token })).status, 403);
    assert.equal((await api(baseUrl, '/v1/categories/requests', { token: tch.token })).status, 200);
    assert.equal((await api(baseUrl, '/v1/categories/archive/students', { token: ins.token })).status, 200);
    assert.equal((await api(baseUrl, '/v1/categories/archive/students', { token: tch.token })).status, 403);
    assert.equal((await api(baseUrl, '/v1/categories/analytics/overview', { token: adm.token })).status, 200);
    assert.equal((await api(baseUrl, '/v1/categories/analytics/overview', { token: tch.token })).status, 403);

    assert.equal((await api(baseUrl, '/v1/categories/system/info', { token: sys.token })).status, 200);
    assert.equal((await api(baseUrl, '/v1/categories/system/info', { token: adm.token })).status, 403);
    assert.equal((await api(baseUrl, '/v1/categories/system/classification', { token: adm.token })).json.totalCategories, 17);

    const rot = await api(baseUrl, '/v1/categories/auth-sessions/rotate', { method: 'POST', token: tch.token });
    assert.equal(rot.status, 200);
    assert.equal((await api(baseUrl, '/v1/categories/grades', { token: tch.token })).status, 401);
    assert.equal((await api(baseUrl, '/v1/categories/grades', { token: rot.json.token })).status, 200);

    await new Promise((resolve) => setTimeout(resolve, 400));
    const apiLogsRes = await api(baseUrl, '/v1/categories/audit/api-requests?limit=100', { token: sys.token });
    assert.equal(apiLogsRes.status, 200);
    assert.ok(apiLogsRes.json.count >= 20);

    const conn = await getConnection();
    try {
      const catCounts = await conn.query(`SELECT data_category, COUNT(*)::int AS cnt FROM api_request_logs GROUP BY data_category`);
      const loggedCategories = new Set(catCounts.rows.map((r) => r.data_category));
      for (const expected of ['PUBLIC_META', 'AUTH_SESSIONS', 'ACCOUNTS', 'CATALOG', 'SCHEDULE', 'CADETS_CORE', 'CADETS_SENSITIVE_PII', 'GRADES', 'ATTENDANCE', 'JOURNAL', 'EXAMS', 'CLUBS', 'REQUESTS', 'ARCHIVE', 'ANALYTICS_REPORTS', 'AUDIT_AND_MONITORING', 'SYSTEM_CONFIG']) {
        assert.ok(loggedCategories.has(expected), `missing logged category in PostgreSQL: ${expected}`);
      }
      const leaked = await conn.query(`SELECT COUNT(*)::int AS cnt FROM api_request_logs WHERE path LIKE '%?%' OR path LIKE '%ejt.v1%'`);
      assert.equal(leaked.rows[0].cnt, 0, 'zero query strings or tokens leaked in api_request_logs');
      const rawTokens = await conn.query(`SELECT COUNT(*)::int AS cnt FROM auth_sessions WHERE token_hash LIKE 'ejt.%'`);
      assert.equal(rawTokens.rows[0].cnt, 0, 'only hashed tokens stored in auth_sessions');
      console.log(`[test:categories:pg] SUCCESS — All 17 categories isolated, accurate DB retrieval verified, ${catCounts.rows.length} categories logged in unified PostgreSQL.`);
    } finally {
      conn.release();
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await closeDatabase();
    await closePool();
  }
}

main().catch(async (error) => {
  console.error('[test:categories:pg] FAILED:', error);
  await closeDatabase().catch(() => undefined);
  await closePool().catch(() => undefined);
  process.exit(1);
});
