import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { call, db, forgetTokens, login, seedState, startApp, stopApp } from './helpers.mjs';

// Teachers' requests: hand-overs of a lesson to a colleague (Əvəzedici müəllim) and corrections of a
// saved journal cell (Düzəliş sorğusu), as the inspector answers them.
const SUBJECT = 'Cinayət hüququ';
const LOCK = '2026-10-06T10:00:00.000Z';

// l-1 and l-2 (2/1, Rauf Əliyev) are seminars, so their journal cells have a kind.
function state() {
  const seeded = seedState();
  for (const lesson of seeded.schedule) if (lesson.id === 'l-1' || lesson.id === 'l-2') lesson.lessonKind = 'seminar';
  return seeded;
}

beforeEach(async () => {
  await startApp(state());
});

afterEach(() => mock.timers.reset());

after(stopApp);

// The academy's clock stands at 10:00 (Baku) of a day; sessions are signed in again.
const at = (day) => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse(`${day}T06:00:00Z`) });
  forgetTokens();
};

const handOver = (overrides = {}) => ({
  teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: SUBJECT, date: '2026-10-06', lessonId: 'l-2',
  message: 'Ezamiyyət səbəbindən dərsin təhvili', requestType: 'replacement-teacher', targetTeacherId: 't-elvin', ...overrides,
});
const correction = (overrides = {}) => ({
  teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: SUBJECT, date: '2026-10-06',
  message: 'Səhv qeyd olunub, düzəliş lazımdır', requestType: 'grade-edit', studentId: 2, changeField: 'cell', lessonType: 'Seminar',
  proposedValue: '9', ...overrides,
});
const file = async (body, user = 'raliyev') => call('/requests', { method: 'POST', token: await login(user), body });
const answer = async (id, status, extra = {}, user = 'inspektor2') =>
  call(`/requests/${id}`, { method: 'PUT', token: await login(user), body: { status, ...extra } });
const teacherOf = (id) => db().schedule.find((lesson) => lesson.id === id)?.teacher;
const notices = async (user) => (await call('/alerts', { token: await login(user) })).json.importantNotifications;
// Cadet 2's seminar on 06.10: graded 8 and present, saved.
const saveCell = async () => {
  const token = await login('raliyev');
  const grade = await call('/grades', { method: 'POST', token, body: { studentId: 2, grade: 8, subject: SUBJECT, date: '2026-10-06', note: { entryType: 'regular', lessonType: 'Seminar', submittedAt: LOCK, lockedAt: LOCK } } });
  assert.equal(grade.status, 201, grade.text);
  const mark = await call('/attendance', { method: 'POST', token, body: { studentId: 2, status: 'iştirak edir', subject: SUBJECT, date: '2026-10-06', lessonType: 'Seminar', submittedAt: LOCK, lockedAt: LOCK } });
  assert.equal(mark.status, 201, mark.text);
};

test('a lesson of a past day cannot be handed over; one of today can', async () => {
  at('2026-10-06');
  const past = await file(handOver({ lessonId: 'l-1', date: '2026-10-05' }));
  assert.equal(past.status, 400, past.text);
  assert.equal(past.json.error.message, 'Keçmiş günün dərsini təhvil vermək olmaz');
  assert.equal(teacherOf('l-1'), 'Rauf Əliyev');
  const today = await file(handOver());
  assert.equal(today.status, 201, today.text);
  assert.equal(teacherOf('l-2'), 'Elvin Məmmədov (Rauf Əliyev əvəzinə)');
});

test('a colleague limited to other courses is neither offered nor accepted as the substitute', async () => {
  at('2026-10-05');
  db().teachers['t-elvin'].assignedCourses = [{ course: 3, team: 0 }];
  const token = await login('raliyev');
  const offered = async (query = '') => (await call(`/requests/replacement-teachers${query}`, { token })).json.map((item) => item.id).sort();
  assert.deepEqual(await offered(), ['t-rauf-e'], 'his lessons from today on are all in course 2');
  assert.deepEqual(await offered('?lessonId=l-2'), ['t-rauf-e']);
  // Another teacher's lesson is not his to hand over.
  assert.equal((await call('/requests/replacement-teachers?lessonId=l-6', { token })).status, 404);

  const refused = await file(handOver());
  assert.equal(refused.status, 400, refused.text);
  assert.equal(refused.json.error.message, 'Seçilən müəllim bu taqımın dərslərini apara bilməz: onun hesabı başqa kurslarla məhdudlaşdırılıb');
  assert.equal(teacherOf('l-2'), 'dos. Əliyev Rauf');

  // Limited to course 2 he can hold it.
  db().teachers['t-elvin'].assignedCourses = [{ course: 2, team: 1 }];
  assert.deepEqual(await offered('?lessonId=l-2'), ['t-elvin', 't-rauf-e']);
  assert.equal((await file(handOver())).status, 201);
});

test('a timetable upload keeps the hand-overs and reports those whose lesson it no longer has', async () => {
  at('2026-10-05');
  const moved = await file(handOver({ lessonId: 'l-1', date: '2026-10-05' }));
  const kept = await file(handOver());
  assert.equal(moved.status, 201, moved.text);
  assert.equal(kept.status, 201, kept.text);
  assert.equal((await answer(kept.json.id, 'Tesdiqlendi')).status, 200);

  // 05.10 moves to 11:00; 06.10 stays at 09:00 under the timetable's spelling of the teacher.
  const rows = [
    { course: 2, team: 1, date: '2026-10-05', startTime: '11:00', endTime: '12:20', teacher: 'Rauf Əliyev', subject: SUBJECT, room: '101', lessonKind: 'seminar' },
    { course: 2, team: 1, date: '2026-10-06', startTime: '09:00', endTime: '10:20', teacher: 'Rauf Əliyev', subject: SUBJECT, room: '101', lessonKind: 'seminar' },
  ];
  const form = new FormData();
  form.append('file', new Blob([JSON.stringify(rows)], { type: 'application/json' }), 'schedule.json');
  form.append('course', '2');
  const upload = await call('/schedule/upload', { method: 'POST', token: await login('admin'), body: form });
  assert.equal(upload.status, 200, upload.text);
  assert.equal(upload.json.carriedHandovers, 1);
  assert.deepEqual(upload.json.unmatchedHandovers.map((item) => [item.requestId, item.date, item.startTime, item.substitute]), [[moved.json.id, '2026-10-05', '09:00', 'Elvin Məmmədov']]);

  const lesson = db().schedule.find((item) => item.course === 2 && item.team === 1 && item.date === '2026-10-06' && item.subject === SUBJECT);
  assert.equal(lesson.teacher, 'Elvin Məmmədov (Rauf Əliyev əvəzinə)');
  assert.equal(lesson.replacementRequestId, String(kept.json.id));
  assert.equal(db().requests.find((item) => item.id === kept.json.id).lessonId, lesson.id, 'the request follows its lesson to the new row');
  assert.ok((await call('/schedule', { token: await login('emammadov') })).json.some((item) => item.id === lesson.id));
});

test('the stored request keeps only the checked fields; the type is one of the journal\'s two', async () => {
  at('2026-10-05');
  const created = await file(handOver({ requestType: ' Replacement-Teacher ', targetTeacherName: 'Saxta Ad', targetTeacherUsername: 'reliyev' }));
  assert.equal(created.status, 201, created.text);
  const stored = db().requests.find((item) => item.id === created.json.id);
  assert.equal(stored.requestType, 'replacement-teacher');
  // The id wins over the username, and the name is the account's.
  assert.equal(stored.targetTeacherId, 't-elvin');
  assert.equal(stored.targetTeacherUsername, 'emammadov');
  assert.equal(stored.targetTeacherName, 'Elvin Məmmədov');
  assert.equal(stored.lessonType, 'Seminar');
  assert.equal(stored.startTime, '09:00');

  for (const requestType of ['təhvil', 'handover', 'x']) {
    const refused = await file(handOver({ requestType, lessonId: 'l-1', date: '2026-10-05' }));
    assert.equal(refused.status, 400, `${requestType}: ${refused.text}`);
  }

  // Reports count hand-overs by their type, not by words of the message.
  db().requests.push({ id: 5, requestType: 'grade-edit', status: 'Gozlemede', course: '2-ci kurs', team: 'Taqim 1', subject: SUBJECT, date: '2026-10-05', message: 'Qiymət təhvil zamanı səhv yazılıb', teacherName: 'Rauf Əliyev', createdById: 't-rauf', createdAt: '2026-10-05T07:00:00.000Z' });
  const activity = await call('/statistics/teacher-activity', { token: await login('admin') });
  assert.equal(activity.status, 200, activity.text);
  assert.deepEqual(activity.json.handoverRequests.map((item) => [item.requestId, item.toTeacher]), [[created.json.id, 'Elvin Məmmədov']]);
});

test('a correction shows the cell as the journal holds it, and one cell has one pending correction', async () => {
  await saveCell();
  const created = await file(correction({ currentValue: '3' }));
  assert.equal(created.status, 201, created.text);
  assert.equal(created.json.currentValue, '8', 'not what the client said');

  const second = await file(correction({ proposedValue: 'qayıb' }));
  assert.equal(second.status, 409, second.text);
  assert.match(second.json.error.message, /gözləmədə olan düzəliş sorğusu var/);
  // Another cadet's cell is another cell.
  assert.equal((await file(correction({ studentId: 1, proposedValue: 'qayıb' }))).status, 201);

  // Once the first is answered, a new one may be filed.
  assert.equal((await answer(created.json.id, 'Tesdiqlendi')).status, 200);
  const next = await file(correction({ proposedValue: '10' }));
  assert.equal(next.status, 201, next.text);
  assert.equal(next.json.currentValue, '9');
});

test('a correction whose cell changed after it was filed is not approved over the newer value', async () => {
  await saveCell();
  const created = await file(correction());
  assert.equal(created.status, 201, created.text);
  // The cell changes in the meantime (another way than this request).
  const grade = db().grades.find((item) => item.studentId === 2 && item.date === '2026-10-06');
  grade.grade = 7;

  const stale = await answer(created.json.id, 'Tesdiqlendi');
  assert.equal(stale.status, 409, stale.text);
  assert.match(stale.json.error.message, /sorğu göndəriləndən sonra dəyişib \(indi: 7\)/);
  assert.equal(grade.grade, 7);
  assert.equal(db().requests.find((item) => item.id === created.json.id).status, 'Gozlemede');
  // It can still be rejected.
  assert.equal((await answer(created.json.id, 'Reddedildi')).status, 200);

  // A request filed before the server kept the cell's value is approved as before.
  db().requests.push({ id: 77, status: 'Gozlemede', requestType: 'grade-edit', course: '2-ci kurs', team: 'Taqim 1', subject: SUBJECT, date: '2026-10-06', lessonType: 'Seminar', studentId: 2, changeField: 'cell', currentValue: '3', proposedValue: '6', teacherName: 'Rauf Əliyev', message: 'köhnə sorğu', createdById: 't-rauf', createdByUsername: 'raliyev' });
  assert.equal((await answer(77, 'Tesdiqlendi')).status, 200);
  assert.equal(grade.grade, 6);
});

test('the teacher hears how a correction was answered and reads it in "Sorğularım"', async () => {
  await saveCell();
  const approved = await file(correction());
  assert.equal((await answer(approved.json.id, 'Tesdiqlendi')).status, 200);
  const rejected = await file(correction({ studentId: 2, proposedValue: 'qayıb', message: 'Kursant dərsdə deyildi' }));
  assert.equal(rejected.status, 201, rejected.text);
  const answered = await answer(rejected.json.id, 'Reddedildi', { note: 'Davamiyyət jurnalı ilə uyğun gəlmir' });
  assert.equal(answered.status, 200, answered.text);

  const mine = await notices('raliyev');
  assert.deepEqual(mine.map((item) => item.title), ['Düzəliş sorğusu rədd edildi', 'Düzəliş sorğusu təsdiqləndi']);
  assert.equal(mine[1].message, 'Cinayət hüququ — 2-ci kurs, Taqım 1, 06.10.2026: Abbasov Murad: 8 → 9.');
  assert.match(mine[0].message, /9 → qayıb\. Qeyd: Davamiyyət jurnalı ilə uyğun gəlmir$/);
  assert.equal((await notices('emammadov')).length, 0, 'nobody else');

  const list = await call('/requests', { token: await login('raliyev') });
  const [latest, first] = list.json;
  assert.equal(latest.id, rejected.json.id);
  assert.equal(latest.requestType, 'grade-edit');
  assert.equal(latest.status, 'Reddedildi');
  assert.equal(latest.lessonType, 'Seminar');
  assert.equal(latest.currentValue, '9');
  assert.equal(latest.proposedValue, 'qayıb');
  assert.equal(latest.resolutionNote, 'Davamiyyət jurnalı ilə uyğun gəlmir');
  assert.equal(latest.resolvedByName, 'Nigar Əliyeva');
  assert.equal(latest.resolvedByRole, 'inspector');
  assert.ok(latest.resolvedAt && latest.createdAt);
  assert.ok(!('resolvedByUsername' in latest) && !('createdByUsername' in latest));
  assert.equal(first.status, 'Tesdiqlendi');
});

test('a hand-over is announced to the substitute and the inspector; its approval to both teachers', async () => {
  at('2026-10-05');
  const created = await file(handOver());
  assert.equal(created.status, 201, created.text);
  const filed = await notices('emammadov');
  assert.equal(filed.length, 1);
  assert.equal(filed[0].title, 'Dərs əvəzedici müəllimə verildi');
  assert.equal(filed[0].message, 'Cinayət hüququ — 2-ci kurs, Taqım 1, 06.10.2026 09:00: Rauf Əliyev dərsi Elvin Məmmədov müəllimə təhvil verdi. Sorğu inspektorun təsdiqini gözləyir.');
  assert.equal((await notices('inspektor2')).length, 1, 'the inspector of the course');
  assert.equal((await notices('inspektor3')).length, 0);

  assert.equal((await answer(created.json.id, 'Tesdiqlendi')).status, 200);
  for (const user of ['raliyev', 'emammadov']) {
    const [latest] = await notices(user);
    assert.equal(latest.title, 'Əvəzedici müəllim sorğusu təsdiqləndi', user);
    assert.equal(latest.message, 'Cinayət hüququ — 2-ci kurs, Taqım 1, 06.10.2026: dərsi Elvin Məmmədov keçirir.');
  }
  const [mine] = (await call('/requests', { token: await login('raliyev') })).json;
  assert.equal(mine.targetTeacherName, 'Elvin Məmmədov');
  assert.equal(mine.targetTeacherId, 't-elvin');
  assert.equal(mine.lessonType, 'Seminar');
  assert.ok(!('targetTeacherUsername' in mine));
  // The backend calls the role "Əvəzedici" everywhere.
  assert.ok(db().notifications.every((item) => !/əvəzləyici/iu.test(`${item.title} ${item.message}`)));
});
