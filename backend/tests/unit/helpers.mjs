// Shared setup for the API tests: the real Express app on the in-memory database (see
// register-memory-db.mjs), a seeded academy and small request helpers.
import bcrypt from 'bcryptjs';

const { createApp } = await import('../../dist/app.js');
const memory = await import('../../dist/database/init.js');
const { resetLoginThrottle } = await import('../../dist/services/auth.js');
const { sessionStore } = await import('../../dist/security/sessionStore.js');
const {
  resetMemoryApiRequestLogs,
  resetMemorySecurityAuditEvents,
} = await import('../../dist/database/repositories/index.js');

export const PASSWORD = 'Parol123!';

// Grade ids are UUIDs, as the API validates them.
export const G = {
  'g-1': 'aaaaaaaa-0000-4000-8000-000000000001',
  'g-2': 'aaaaaaaa-0000-4000-8000-000000000002',
  'g-3': 'aaaaaaaa-0000-4000-8000-000000000003',
  'g-old': 'aaaaaaaa-0000-4000-8000-000000000004',
};
export const gradeKey = (id) => Object.keys(G).find((key) => G[key] === id) || id;
const hash = bcrypt.hashSync(PASSWORD, 4);

function account(id, username, name, surname, extra = {}) {
  return {
    id,
    username,
    password: hash,
    name,
    surname,
    title: 'Müəllim',
    kafedra: 'Cinayət hüququ kafedrası',
    isAdmin: false,
    isInspector: false,
    assignedCourses: [],
    assignedSubjectIds: [],
    authVersion: 1,
    ...extra,
  };
}

export function seedState() {
  const lesson = (id, course, team, date, subject, teacher) => ({
    id, course, team, date, startTime: '09:00', endTime: '10:20', subject, teacher, topic: '', room: '101',
  });
  return {
    teachers: {
      'admin-1': account('admin-1', 'admin', 'Rəşad', 'Hüseynov', { isAdmin: true, kafedra: 'General' }),
      'insp-2': account('insp-2', 'inspektor2', 'Nigar', 'Əliyeva', { isInspector: true, kafedra: 'General', assignedCourses: [{ course: 2, team: 0 }] }),
      'insp-3': account('insp-3', 'inspektor3', 'Kamran', 'Vəliyev', { isInspector: true, kafedra: 'General', assignedCourses: [{ course: 3, team: 0 }] }),
      't-rauf': account('t-rauf', 'raliyev', 'Rauf', 'Əliyev', { assignedSubjectIds: ['s-ch'] }),
      // Same letters except ə/e: must not receive "Rauf Əliyev"'s lessons.
      't-rauf-e': account('t-rauf-e', 'reliyev', 'Rauf', 'Eliyev'),
      't-elvin': account('t-elvin', 'emammadov', 'Elvin', 'Məmmədov', { assignedSubjectIds: ['s-kr'] }),
    },
    kafedras: [
      { id: 'k-general', name: 'General' },
      { id: 'k-ch', name: 'Cinayət hüququ kafedrası' },
      { id: 'k-kr', name: 'Kriminalistika kafedrası' },
    ],
    subjects: [
      { id: 's-ch', name: 'Cinayət hüququ', kafedra: 'Cinayət hüququ kafedrası', code: 'CH-1' },
      { id: 's-kr', name: 'Kriminalistika', kafedra: 'Kriminalistika kafedrası', code: 'KR-1' },
    ],
    students: [
      { id: 1, name: 'Tural', surname: 'Rzayev', course: 2, team: 1, studentNumber: 'AZ20001', kafedra: 'General' },
      { id: 2, name: 'Murad', surname: 'Abbasov', course: 2, team: 1, studentNumber: 'AZ20002', kafedra: 'General' },
      { id: 3, name: 'Orxan', surname: 'Qasımov', course: 2, team: 2, studentNumber: 'AZ20003', kafedra: 'General' },
      { id: 4, name: 'Anar', surname: 'Kərimov', course: 3, team: 1, studentNumber: 'AZ30001', kafedra: 'General' },
    ],
    schedule: [
      lesson('l-1', 2, 1, '2026-10-05', 'Cinayət hüququ', 'Rauf Əliyev'),
      lesson('l-2', 2, 1, '2026-10-06', 'Cinayət hüququ', 'dos. Əliyev Rauf'),
      lesson('l-3', 2, 2, '2026-10-05', 'Cinayət hüququ', 'Əliyev R.'),
      lesson('l-4', 2, 2, '2026-10-06', 'Cinayət hüququ', 'Rauf Eliyev'),
      lesson('l-5', 2, 1, '2026-10-05', 'Kriminalistika', 'Elvin Məmmədov / Rauf Əliyev'),
      lesson('l-6', 3, 1, '2026-10-05', 'Kriminalistika', 'Elvin Məmmədov'),
      lesson('l-7', 2, 2, '2026-10-07', 'Cinayət hüququ', 'Rauf Əliyeva'),
    ],
    grades: [
      { id: G['g-1'], studentId: 1, grade: 8, subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '1', createdById: 't-rauf', createdByUsername: 'raliyev', teacher: 'raliyev', teacherName: 'Rauf Əliyev' },
      { id: G['g-2'], studentId: 3, grade: 6, subject: 'Cinayət hüququ', date: '2026-10-06', courseId: '2', teamId: '2', createdById: 't-rauf-e', createdByUsername: 'reliyev', teacher: 'reliyev' },
      { id: G['g-3'], studentId: 4, grade: 9, subject: 'Kriminalistika', date: '2026-10-05', courseId: '3', teamId: '1', createdById: 't-elvin', createdByUsername: 'emammadov', teacher: 'emammadov' },
      // Grade from the cadet's previous course: must stay in the system and in the history.
      { id: G['g-old'], studentId: 4, grade: 7, subject: 'Cinayət hüququ', date: '2025-10-05', courseId: '2', teamId: '1', createdById: 't-rauf', createdByUsername: 'raliyev', teacher: 'raliyev' },
    ],
    attendance: [],
    requests: [],
    courseLifecycle: { maxCourse: 4, promotionMonth: 8, promotionDay: 30, lastPromotionYear: new Date().getFullYear(), teamsByCourse: { 1: [1], 2: [1, 2], 3: [1], 4: [1] } },
  };
}

let server;
let baseUrl;
const tokens = new Map();

export async function startApp(state = seedState()) {
  memory.loadDatabaseState(state);
  resetLoginThrottle();
  sessionStore.reset();
  resetMemoryApiRequestLogs();
  resetMemorySecurityAuditEvents();
  tokens.clear();
  if (!server) {
    const app = createApp();
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  }
  return memory.getDatabase();
}

export async function stopApp() {
  if (server) await new Promise((resolve) => server.close(resolve));
  server = null;
}

export function apiBaseUrl() {
  return baseUrl;
}

export function db() {
  return memory.getDatabase();
}

export async function call(path, { method = 'GET', token, body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const response = await fetch(`${baseUrl}${path}`, init);
  const bytes = Buffer.from(await response.arrayBuffer());
  const text = bytes.toString('utf8');
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: response.status, json, text, bytes, headers: response.headers };
}

export async function login(username, password = PASSWORD) {
  const key = `${username}:${password}`;
  if (tokens.has(key)) return tokens.get(key);
  const result = await call('/auth/login', { method: 'POST', body: { userNumber: username, password } });
  if (result.status !== 200) throw new Error(`login ${username}: ${result.status} ${result.text}`);
  tokens.set(key, result.json.token);
  return result.json.token;
}

export function forgetTokens() {
  tokens.clear();
}

// Silence the request logger: the tests read assertions, not access logs.
const quiet = () => {};
console.info = quiet;
console.log = quiet;
console.warn = quiet;
