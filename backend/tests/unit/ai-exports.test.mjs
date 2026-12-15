import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(() => startApp());
after(stopApp);
const ID = 'bbbbbbbb-0000-4000-8000-000000000101';
function seedReport({ empty = false, minimal = false } = {}) {
  const report = empty ? {} : { generatedReport: minimal ? { summary: {}, metricData: { dailyLessonAverage: [{ date: '2026-10-05', lessonCount: 0 }] } } : {
    student: { fullName: 'Sınaq Kursantı', studentNumber: 'AZ20001', course: 2, team: 1 },
    summary: { overallAverage: 0, overallAttendanceRate: 50, gradeRecords: 2, attendanceRecords: 2, teamAverageGrade: 'invalid', teamAttendanceRate: '', systemAverageGrade: 8 },
    reportText: 'Hesabat mətni. '.repeat(500), recommendations: ['=2+2', 'Müəllimlə məsləhət', 'Davamiyyəti yaxşılaşdır'],
    metricData: {
      subjectBreakdown: [{ subject: 'Cinayət hüququ', averageGrade: 0, totalGrades: 2 }, {}],
      attendanceDaily: [{ date: '2026-10-05', scheduledLessonCount: 2, gradedLessonCount: 1, attendanceRecordCount: 2, dayAverageGrade: 0, dayAttendanceRate: 50 }],
    },
  }, filters: { course: 2, team: 1, dateFrom: '2026-10-01', dateTo: '2026-10-31' } };
  const snapshot = { id: ID, createdAt: '2026-10-31T12:00:00Z', createdById: 'insp-2', filters: { course: 2, team: 1 }, report };
  db().aiReports.push(snapshot);
  return snapshot;
}
function unzip(bytes) {
  const files = {};
  for (let offset = 0; offset + 30 <= bytes.length && bytes.readUInt32LE(offset) === 0x04034b50;) {
    const method = bytes.readUInt16LE(offset + 8), size = bytes.readUInt32LE(offset + 18), names = bytes.readUInt16LE(offset + 26), extra = bytes.readUInt16LE(offset + 28);
    const name = bytes.subarray(offset + 30, offset + 30 + names).toString();
    const start = offset + 30 + names + extra; const body = bytes.subarray(start, start + size);
    files[name] = (method === 8 ? inflateRawSync(body) : body).toString(); offset = start + size;
  }
  return files;
}

test('AI CSV exports the selected snapshot, preserves zero and neutralizes formula-like recommendations', async () => {
  seedReport();
  const reply = await call(`/statistics/export/csv?snapshotId=${ID}`, { token: await login('inspektor2') });
  assert.equal(reply.status, 200, reply.text);
  assert.match(reply.headers.get('content-disposition'), /ai-hesabat.csv/);
  assert.match(reply.text, /Sınaq Kursantı/);
  assert.match(reply.text, /Cinayət hüququ/);
  assert.match(reply.text, /'=2\+2/);
  assert.match(reply.text, /Ümumi orta qiymət,0/);
  assert.ok(!reply.text.includes('invalid'));
});

test('AI PDF produces multiple pages for a long report and embeds the Azerbaijani font', async () => {
  seedReport();
  const reply = await call(`/statistics/export/pdf?snapshotId=${ID}`, { token: await login('admin') });
  assert.equal(reply.status, 200);
  assert.match(reply.headers.get('content-disposition'), /ai-hesabat.pdf/);
  assert.ok(reply.bytes.subarray(0, 5).equals(Buffer.from('%PDF-')));
  assert.match(reply.text, /NotoSans/);
  assert.ok([...reply.text.matchAll(/\/Type \/Page\b/g)].length > 1);
});

test('AI Excel separates the report, subjects and days and writes recommendations as text', async () => {
  seedReport();
  const reply = await call(`/statistics/export/excel?snapshotId=${ID}`, { token: await login('admin') });
  assert.equal(reply.status, 200, reply.text.slice(0, 100));
  assert.match(reply.headers.get('content-disposition'), /ai-hesabat.xlsx/);
  const files = unzip(reply.bytes);
  for (const sheet of ['Hesabat', 'Fənlər', 'Günlər']) assert.ok(files['xl/workbook.xml'].includes(`name="${sheet}"`));
  assert.ok(files['xl/sharedStrings.xml'].includes('=2+2'));
  assert.ok(Object.entries(files).filter(([name]) => name.includes('/worksheets/')).every(([, text]) => !text.includes('<f>')));
});

test('minimal and legacy empty AI snapshots export without inventing cadet details or crashing', async () => {
  const token = await login('admin');
  for (const options of [{ minimal: true }, { empty: true }]) {
    db().aiReports.length = 0; seedReport(options);
    for (const format of ['csv', 'pdf', 'excel']) {
      const reply = await call(`/statistics/export/${format}?snapshotId=${ID}`, { token });
      assert.equal(reply.status, 200, `${format}: ${reply.text.slice(0, 100)}`);
      assert.ok(!reply.text.includes('Sınaq Kursantı'));
    }
  }
});

test('an inspector cannot extract another course report by guessing its snapshot ID', async () => {
  const snapshot = seedReport(); snapshot.createdById = 'insp-3'; snapshot.filters = { course: 3, team: 1 };
  snapshot.report.generatedReport.reportText = 'PRIVATE_OTHER_COURSE_REPORT';
  const token = await login('inspektor2');
  for (const id of [ID, 'bbbbbbbb-0000-4000-8000-000000000999']) {
    const reply = await call(`/statistics/export/csv?snapshotId=${id}`, { token });
    assert.equal(reply.status, 200, reply.text);
    assert.ok(!reply.text.includes('PRIVATE_OTHER_COURSE_REPORT'));
    assert.ok(!reply.text.includes('Kərimov'));
  }
});
