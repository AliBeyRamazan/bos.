import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

const { classifyWeek, midtermGrade, defaultWeek, weekTitle } = await import('../../dist/services/weeklyReport.js');

beforeEach(async () => {
  await startApp();
});

after(stopApp);

const g = (subject, grade, kind = 'journal') => ({ subject, grade, kind, date: '2026-10-01' });
const category = (...grades) => classifyWeek(grades).category;

test('the week of a cadet is graded by the academy rules', () => {
  // Any 0–4: qeyri-kafi, whatever else the week has.
  assert.equal(category(g('A', 10), g('B', 10), g('C', 4)), 'qeyri-kafi');
  assert.equal(category(g('A', 0)), 'qeyri-kafi');
  // One 5–6 without two grades of 7–10: kafi.
  assert.equal(category(g('A', 6)), 'kafi');
  assert.equal(category(g('A', 5), g('B', 8)), 'kafi');
  // One 5–6 next to two grades of 7–10: not kafi; with two 9–10 still not əla (the owner's rule).
  assert.equal(category(g('A', 6), g('B', 7), g('C', 8)), 'adi');
  assert.equal(category(g('A', 6), g('B', 9), g('C', 10)), 'adi');
  // Two 5–6 are kafi even with ten good grades.
  assert.equal(category(g('A', 5), g('B', 6), ...Array.from({ length: 10 }, (_, index) => g(`S${index}`, 9))), 'kafi');
  // 9–10 in two different subjects and nothing below 7: əla; two in one subject is not enough.
  assert.equal(category(g('A', 9), g('B', 10), g('C', 7)), 'ela');
  assert.equal(category(g('A', 9), g('A', 10)), 'adi');
  assert.equal(category(), 'adi');
  // The grades that decide it are shown.
  assert.deepEqual(classifyWeek([g('A', 9), g('B', 4), g('C', 3)]).shown.map((item) => item.grade), [4, 3]);
  assert.deepEqual(classifyWeek([g('A', 6), g('B', 8)]).shown.map((item) => item.grade), [6, 8]);
});

test('a midterm counts on the 10-point scale, rounded half up', () => {
  assert.equal(midtermGrade(8.6, 10), 9);
  assert.equal(midtermGrade(8.4, 10), 8);
  assert.equal(midtermGrade(6.5, 10), 7);
  assert.equal(midtermGrade(15, 25), 6);
  assert.equal(midtermGrade(Number.NaN, 10), null);
});

test('the default week runs Saturday to Friday', () => {
  // 2026-10-02 is a Friday, 2026-10-05 a Monday, 2026-10-03 a Saturday.
  assert.deepEqual(defaultWeek('2026-10-02'), { from: '2026-09-26', to: '2026-10-02' });
  assert.deepEqual(defaultWeek('2026-10-05'), { from: '2026-09-26', to: '2026-10-02' });
  assert.deepEqual(defaultWeek('2026-10-03'), { from: '2026-09-26', to: '2026-10-02' });
  assert.equal(weekTitle('2026-09-26', '2026-10-02'), '26 sentyabr – 2 oktyabr 2026-cı il');
  assert.equal(weekTitle('2026-10-03', '2026-10-09'), '3 – 9 oktyabr 2026-cı il');
});

function seedWeek() {
  const week = { from: '2026-09-26', to: '2026-10-02' };
  db().students[0].fatherName = 'Elçin oğlu';
  db().grades.push(
    // Tural (1): 4 → qeyri-kafi. Murad (2): 9 and 10 in two subjects → əla. Orxan (3, platoon 2): one 6 → kafi.
    { id: 'w-1', studentId: 1, grade: 4, subject: 'Mülki hüquq-1', date: '2026-09-29', courseId: '2', teamId: '1' },
    { id: 'w-2', studentId: 2, grade: 9, subject: 'Mülki hüquq-1', date: '2026-09-29', courseId: '2', teamId: '1' },
    { id: 'w-3', studentId: 3, grade: 6, subject: 'Cinayət hüququ', date: '2026-09-30', courseId: '2', teamId: '2' },
    // Outside the week, and free work: not counted.
    { id: 'w-4', studentId: 3, grade: 2, subject: 'Cinayət hüququ', date: '2026-09-25', courseId: '2', teamId: '2' },
    { id: 'w-5', studentId: 3, grade: 1, subject: 'Cinayət hüququ', date: '2026-09-30', courseId: '2', teamId: '2', note: { entryType: 'free-work' } },
  );
  db().examResults.push({ id: 'm-1', type: 'midterm', sequence: 1, studentId: 2, subject: 'Cinayət hüququ', course: 2, team: 1, score: 9.6, maxScore: 10, date: '2026-10-01' });
  db().examAbsences = [{ studentId: 3, subject: 'Mülki hüquq-1', type: 'midterm', sequence: 1, date: '2026-10-01' }];
  return week;
}

test('the weekly report sorts a course into the three lists, for its managers only', async () => {
  const week = seedWeek();
  const admin = await login('admin');
  const report = await call(`/statistics/weekly-report?course=2&from=${week.from}&to=${week.to}`, { token: admin });
  assert.equal(report.status, 200, report.text);
  const names = (list) => list.map((row) => row.fullName);
  assert.deepEqual(names(report.json.groups['qeyri-kafi']), ['Rzayev Tural Elçin oğlu']);
  assert.deepEqual(names(report.json.groups.ela), ['Abbasov Murad']);
  assert.deepEqual(report.json.groups.ela[0].grades.map((item) => [item.kind, item.grade]), [['journal', 9], ['midterm', 10]]);
  assert.deepEqual(names(report.json.groups.kafi), ['Qasımov Orxan']);
  assert.deepEqual(report.json.absentMidterms.map((row) => [row.fullName, row.subject]), [['Qasımov Orxan', 'Mülki hüquq-1']]);
  assert.equal(report.json.standardsChecked, false);
  assert.equal(report.json.totals.students, 3);

  // One platoon.
  const platoon = await call(`/statistics/weekly-report?course=2&team=2&from=${week.from}&to=${week.to}`, { token: admin });
  assert.equal(platoon.json.totals.students, 1);

  assert.equal((await call(`/statistics/weekly-report?course=2`, { token: await login('inspektor2') })).status, 200);
  assert.equal((await call(`/statistics/weekly-report?course=2`, { token: await login('inspektor3') })).status, 404);
  assert.equal((await call(`/statistics/weekly-report?course=2`, { token: await login('raliyev') })).status, 403);
  assert.equal((await call(`/statistics/weekly-report?course=2&from=2026-10-05&to=2026-10-01`, { token: admin })).status, 400);
});

// The text of word/document.xml in a .docx (a zip of deflated or stored entries).
function documentXml(bytes) {
  for (let offset = 0; offset + 30 < bytes.length && bytes.readUInt32LE(offset) === 0x04034b50;) {
    const method = bytes.readUInt16LE(offset + 8);
    const size = bytes.readUInt32LE(offset + 18);
    const nameLength = bytes.readUInt16LE(offset + 26);
    const extra = bytes.readUInt16LE(offset + 28);
    const name = bytes.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const start = offset + 30 + nameLength + extra;
    const data = bytes.subarray(start, start + size);
    if (name === 'word/document.xml') return (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    offset = start + size;
  }
  return '';
}

test('the weekly report downloads as the academy\'s Word document', async () => {
  const week = seedWeek();
  const file = await call(`/statistics/weekly-report/docx?course=2&from=${week.from}&to=${week.to}`, { token: await login('admin') });
  assert.equal(file.status, 200, file.text);
  assert.match(file.headers.get('content-type'), /wordprocessingml/);
  assert.match(file.headers.get('content-disposition'), /heftelik-melumat-2-kurs-2026-09-26-2026-10-02\.docx/);
  const xml = documentXml(file.bytes);
  assert.ok(xml.includes('26 sentyabr – 2 oktyabr 2026-cı il tarixlərdə'), xml.slice(0, 400));
  assert.ok(xml.includes('II kurs kursantlarının tədris göstəriciləri barədə'));
  assert.ok(xml.includes('Rzayev Tural Elçin oğlu'));
  assert.ok(xml.includes('Mülki hüquq-1 - 4'));
  assert.ok(xml.includes('Cinayət hüququ (aralıq) - 10'));
  assert.ok(xml.includes('Aralıq yoxlamaya gəlməyən kursantlar'));
  assert.equal((await call(`/statistics/weekly-report/docx?course=2`, { token: await login('raliyev') })).status, 403);
});
