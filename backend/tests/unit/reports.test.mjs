import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { G, call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

test('teacher activity shows each teacher once, by full name', async () => {
  const admin = await login('admin');
  // A grade that knows only the username, and one that knows only the display name.
  db().grades.push({ id: 'g-u', studentId: 1, grade: 7, subject: 'Cinayət hüququ', date: '2026-10-06', courseId: '2', teamId: '1', teacher: 'raliyev' });
  db().grades.push({ id: 'g-n', studentId: 2, grade: 7, subject: 'Cinayət hüququ', date: '2026-10-06', courseId: '2', teamId: '1', teacherName: 'Rauf Əliyev' });
  const response = await call('/statistics/teacher-activity', { token: admin });
  assert.equal(response.status, 200, response.text);
  const rows = response.json.teacherSummary.filter((item) => /Əliyev|raliyev/.test(item.teacher));
  const rauf = rows.filter((item) => item.username === 'raliyev');
  assert.equal(rauf.length, 1, JSON.stringify(rows));
  assert.equal(rauf[0].teacher, 'Rauf Əliyev');
  // l-1, l-2 and the co-taught l-5; grades g-1, g-old, g-u, g-n.
  assert.equal(rauf[0].lessonCount, 3);
  assert.equal(rauf[0].gradeCount, 4);
  assert.ok(response.json.gradingActivities.every((item) => item.teacher !== 'raliyev'), 'no usernames in place of names');
});

test('grade extract names the teacher, not the username', async () => {
  const admin = await login('admin');
  const response = await call('/statistics/grade-extract?course=2&team=1&dateFrom=2026-10-01&dateTo=2026-10-31', { token: admin });
  assert.equal(response.status, 200, response.text);
  assert.equal(response.json.grades.find((item) => item.id === G['g-1']).teacher, 'Rauf Əliyev');
});

test('PDF export embeds a font that has Azerbaijani letters', async () => {
  const admin = await login('admin');
  const pdf = await call('/statistics/export/pdf?course=2&team=1', { token: admin });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.text, /NotoSans/);
  assert.match(pdf.text, /FontFile2/, 'the TrueType font is embedded');
});

test('the CSV export lists the history with teacher names', async () => {
  const admin = await login('admin');
  const csv = await call('/statistics/export/csv?course=3&team=1', { token: admin });
  assert.equal(csv.status, 200);
  assert.match(csv.text, /Rauf Əliyev/, 'g-old (course 2) is part of the course-3 cadet history');
});

// The parts of a .xlsx (zip) file, by name.
function unzip(bytes) {
  const files = {};
  let offset = 0;
  while (offset + 30 <= bytes.length && bytes.readUInt32LE(offset) === 0x04034b50) {
    const method = bytes.readUInt16LE(offset + 8);
    const size = bytes.readUInt32LE(offset + 18);
    const nameLength = bytes.readUInt16LE(offset + 26);
    const extraLength = bytes.readUInt16LE(offset + 28);
    const name = bytes.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const start = offset + 30 + nameLength + extraLength;
    const data = bytes.subarray(start, start + size);
    files[name] = (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    offset = start + size;
  }
  return files;
}

test('the Excel export is a workbook with one sheet per section', async () => {
  const admin = await login('admin');
  const response = await call('/statistics/export/excel?course=3&team=1', { token: admin });
  assert.equal(response.status, 200, response.text);
  assert.equal(response.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const files = unzip(response.bytes);
  assert.ok(files['[Content_Types].xml'] && files['xl/styles.xml'], Object.keys(files).join(', '));
  for (const sheet of ['Xülasə', 'Kursantlar', 'Bütün qiymət qeydləri', 'Bütün davamiyyət qeydləri']) {
    assert.match(files['xl/workbook.xml'], new RegExp(`name="${sheet}"`));
  }
  assert.match(files['xl/sharedStrings.xml'], /Rauf Əliyev/, 'grade history with teacher names');
  assert.match(files['xl/sharedStrings.xml'], /3-cü kurs, 1-ci taqım/);
});

test('an inspector report names the inspector\'s course, not "all courses"', async () => {
  const inspector = await login('inspektor2');
  const workbook = await call('/statistics/export/excel', { token: inspector });
  assert.equal(workbook.status, 200, workbook.text);
  const strings = unzip(workbook.bytes)['xl/sharedStrings.xml'];
  assert.doesNotMatch(strings, /Bütün kurslar/);
  assert.match(strings, /2-ci kurs, bütün taqımlar/);
});

test('grade extract covers exactly the chosen date range and, optionally, one cadet', async () => {
  const admin = await login('admin');
  db().grades.push(
    { id: 'aaaaaaaa-0000-4000-8000-000000000011', studentId: 1, grade: 10, subject: 'Cinayət hüququ', date: '2026-09-01', courseId: '2', teamId: '1', teacher: 'raliyev' },
    { id: 'aaaaaaaa-0000-4000-8000-000000000012', studentId: 2, grade: 5, subject: 'Cinayət hüququ', date: '2026-09-03', courseId: '2', teamId: '1', teacher: 'raliyev' },
    { id: 'aaaaaaaa-0000-4000-8000-000000000013', studentId: 1, grade: 6, subject: 'Cinayət hüququ', date: '2026-09-04', courseId: '2', teamId: '1', teacher: 'raliyev' },
  );

  const range = await call('/statistics/grade-extract?course=2&team=1&dateFrom=2026-09-01&dateTo=2026-09-03', { token: admin });
  assert.equal(range.status, 200, range.text);
  assert.deepEqual(range.json.range, { startDate: '2026-09-01', endDate: '2026-09-03' });
  assert.deepEqual(range.json.grades.map((item) => item.date).sort(), ['2026-09-01', '2026-09-03']);

  const oneCadet = await call('/statistics/grade-extract?course=2&team=1&dateFrom=2026-09-01&dateTo=2026-09-03&student=1', { token: admin });
  assert.equal(oneCadet.status, 200, oneCadet.text);
  assert.equal(oneCadet.json.filters.studentId, 1);
  assert.equal(oneCadet.json.overview.studentCount, 1);
  assert.deepEqual(oneCadet.json.grades.map((item) => item.studentId), [1]);
  assert.ok(oneCadet.json.studentSummary.every((item) => item.studentId === 1));

  // Orxan Qasımov is in team 2: picking him for team 1 must not silently return the whole team.
  const otherTeam = await call('/statistics/grade-extract?course=2&team=1&student=3', { token: admin });
  assert.equal(otherTeam.status, 404, otherTeam.text);
});

test('one extract table exports as a PDF with the Azerbaijani font', async () => {
  const admin = await login('admin');
  const table = {
    title: 'Yalnız əla (9-10)',
    subtitle: '2-ci kurs, Taqım 1 · 01.09.2026 — 03.09.2026',
    columns: ['Kursant', 'Vəsiqə', 'Orta'],
    rows: [['Rzayev Tural', 'AZ20001', 9.5], ['Abbasov Murad', 'AZ20002', null]],
  };
  const pdf = await call('/statistics/export/table-pdf', { method: 'POST', token: admin, body: table });
  assert.equal(pdf.status, 200, pdf.text);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.text, /NotoSans/);

  const anonymous = await call('/statistics/export/table-pdf', { method: 'POST', body: table });
  assert.equal(anonymous.status, 401);

  const tooWide = await call('/statistics/export/table-pdf', {
    method: 'POST',
    token: admin,
    body: { ...table, columns: Array.from({ length: 21 }, (_, index) => `S${index}`) },
  });
  assert.equal(tooWide.status, 400);

  const malformed = await call('/statistics/export/table-pdf', { method: 'POST', token: admin, body: { ...table, rows: ['x'] } });
  assert.equal(malformed.status, 400);
});

test('free-work overview can be narrowed to one subject', async () => {
  const admin = await login('admin');
  const freeWork = (id, studentId, subject, totalScore) => ({
    id, studentId, grade: totalScore, subject, date: '2026-10-07', courseId: '2', teamId: '1', createdById: 't-rauf',
    note: { entryType: 'free-work', answers: [totalScore - 1, 1], totalScore },
  });
  db().grades.push(
    freeWork('aaaaaaaa-0000-4000-8000-000000000021', 1, 'Cinayət hüququ', 8),
    freeWork('aaaaaaaa-0000-4000-8000-000000000022', 2, 'Cinayət hüququ', 6),
    freeWork('aaaaaaaa-0000-4000-8000-000000000023', 1, 'Kriminalistika', 9),
  );

  const all = await call('/statistics/free-work-overview?course=2&team=1', { token: admin });
  assert.equal(all.status, 200, all.text);
  assert.equal(all.json.overview.recordCount, 3);

  // Matched like the grade extract: case- and letter-insensitive ("cinayet" finds "Cinayət hüququ").
  for (const subject of ['Cinayət hüququ', 'cinayet']) {
    const narrowed = await call(`/statistics/free-work-overview?course=2&team=1&subject=${encodeURIComponent(subject)}`, { token: admin });
    assert.equal(narrowed.status, 200, narrowed.text);
    assert.equal(narrowed.json.filters.subject, subject);
    assert.deepEqual(narrowed.json.records.map((item) => item.subject), ['Cinayət hüququ', 'Cinayət hüququ']);
    assert.equal(narrowed.json.overview.recordCount, 2);
    assert.equal(narrowed.json.overview.studentCount, 2);
    assert.deepEqual(narrowed.json.courseTeamSummary.map((item) => [item.recordCount, item.averageScore]), [[2, 7]]);
  }

  const other = await call(`/statistics/free-work-overview?subject=${encodeURIComponent('Kriminalistika')}`, { token: admin });
  assert.equal(other.status, 200, other.text);
  assert.deepEqual(other.json.records.map((item) => [item.subject, item.totalScore, item.answers]), [['Kriminalistika', 9, [8, 1]]]);
});

test('lesson overview counts the grades of each lesson', async () => {
  const admin = await login('admin');
  const response = await call('/statistics/lesson-overview', { token: admin });
  assert.equal(response.status, 200, response.text);
  const byId = Object.fromEntries(response.json.recentLessons.map((item) => [item.id, item]));
  // g-1 (2/1, Cinayət hüququ, 2026-10-05) belongs to l-1; g-3 (3/1, Kriminalistika) to l-6.
  assert.equal(byId['l-1'].gradeCount, 1);
  assert.equal(byId['l-6'].gradeCount, 1);
  assert.equal(byId['l-2'].gradeCount, 0);
  assert.equal(byId['l-5'].gradeCount, 0);
});
