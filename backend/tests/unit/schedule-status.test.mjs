import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

const status = (query, token) => call(`/statistics/lesson-status?${query}`, { token });

test('the timetable reads which held lessons have journal records', async () => {
  const admin = await login('admin');
  const response = await status('dateFrom=2026-10-05&dateTo=2026-10-07', admin);
  assert.equal(response.status, 200, response.text);
  const filled = Object.fromEntries(response.json.lessons.map((item) => [item.id, item.filled]));
  // g-1 fills l-1 (2/1, 05.10), g-2 fills l-4 (2/2, 06.10), g-3 fills l-6 (3/1, 05.10).
  assert.deepEqual(filled, { 'l-1': true, 'l-2': false, 'l-3': false, 'l-4': true, 'l-5': false, 'l-6': true, 'l-7': false });

  // An inspector sees the lessons of their course only.
  const inspector = await login('inspektor3');
  const own = await status('dateFrom=2026-10-05&dateTo=2026-10-07', inspector);
  assert.equal(own.status, 200, own.text);
  assert.deepEqual(own.json.lessons, [{ id: 'l-6', filled: true }]);
});

test('lessons after today are not asked about, and the range is checked', async () => {
  const admin = await login('admin');
  db().schedule.push({ id: 'l-future', course: 2, team: 1, date: '2099-01-04', startTime: '09:00', endTime: '10:20', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', topic: '', room: '101' });
  const future = await status('dateFrom=2099-01-01&dateTo=2099-01-07', admin);
  assert.equal(future.status, 200, future.text);
  assert.deepEqual(future.json.lessons, []);

  assert.equal((await status('dateFrom=2026-10-05', admin)).status, 400, 'both dates are required');
  assert.equal((await status('dateFrom=2026-10-07&dateTo=2026-10-05', admin)).status, 400, 'in order');
  assert.equal((await status('dateFrom=2026-01-01&dateTo=2026-10-05', admin)).status, 400, 'at most two months');
  assert.equal((await status('dateFrom=2026-10-05&dateTo=2026-10-07', await login('raliyev'))).status, 403, 'not for teachers');
});

test('a timetable week prints on one landscape A4 page', async () => {
  const admin = await login('admin');
  const table = {
    title: '2-ci kurs, 1-ci taqım: həftəlik dərs cədvəli',
    subtitle: '05.10 – 10.10.2026',
    columns: ['Dərs', 'Bazar ertəsi', 'Çərşənbə axşamı', 'Çərşənbə', 'Cümə axşamı', 'Cümə', 'Şənbə'],
    rows: [['1-ci dərs\n09:00–10:20', 'Cinayət hüququ\nSeminar · otaq 101\nRauf Əliyev', null, null, null, null, null]],
  };
  const pdf = await call('/statistics/export/table-pdf', { method: 'POST', token: admin, body: { ...table, layout: 'week' } });
  assert.equal(pdf.status, 200, pdf.text);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  // A4 landscape: 841.89 × 595.28 points.
  const box = pdf.text.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
  assert.deepEqual(box && [Math.round(Number(box[1])), Math.round(Number(box[2]))], [842, 595]);
  assert.equal(pdf.text.match(/\/Type \/Page\b(?!s)/g)?.length, 1, 'one page');
  assert.equal((await call('/statistics/export/table-pdf', { method: 'POST', token: admin, body: { ...table, layout: 'poster' } })).status, 400);
});
