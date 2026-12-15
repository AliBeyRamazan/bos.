import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { db, startApp, stopApp } from './helpers.mjs';
import { generateAIStudentReport, ingestAIReport } from '../../dist/services/ai.js';
import { buildXlsx, zip } from '../../dist/services/xlsx.js';
import { inflateRawSync } from 'node:zlib';
beforeEach(() => startApp()); after(stopApp);
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });
const req = (body) => ({ teacher: { id: 'admin-1' }, body });

test('AI analysis normalizes numeric strings, filters requested metrics and explains low performance', async () => {
  db().grades = [
    { id: 'low', studentId: 1, grade: 2, subject: 'Cinayət hüququ', date: '2026-10-05' },
    { id: 'high', studentId: 1, grade: 8, subject: 'Kriminalistika', date: '2026-10-05' },
    { id: 'peer', studentId: 2, grade: 10, subject: 'Cinayət hüququ', date: '2026-10-05' },
  ];
  db().attendance = [{ id: 'absent', studentId: 1, status: 'qayıb', date: '2026-10-05' }, { id: 'peer', studentId: 2, status: 'iştirak edir', date: '2026-10-05' }];
  const res = response(); await generateAIStudentReport(req({ course: '2', team: '1', studentId: '1', requestedMetrics: ['summary', 'bad', 'subject_breakdown'], dateFrom: '2026-10-01', dateTo: '2026-10-31' }), res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body)); assert.equal(res.body.recommendations.length, 3);
  assert.ok(res.body.recommendations.some((text) => text.includes('davamiyyəti'))); assert.equal(res.body.summary.overallAverage, 5);
  for (const value of ['bad', '', null, {}, Infinity]) {
    const bad = response(); await generateAIStudentReport(req({ course: value, team: 1, studentId: 1 }), bad); assert.equal(bad.statusCode, 400);
  }
});

test('a cyclic report at the service boundary is refused without a snapshot', async () => {
  const report = { summary: {}, reportText: 'Cyclic input' }; report.summary.self = report;
  const res = response(); await ingestAIReport(req({ report }), res);
  assert.equal(res.statusCode, 400); assert.equal(db().aiReports.length, 0);
});

function contents(bytes) {
  const data = Buffer.from(bytes); const output = new Map(); let offset = 0;
  while (data.readUInt32LE(offset) === 0x04034b50) {
    const method = data.readUInt16LE(offset + 8); const size = data.readUInt32LE(offset + 18); const names = data.readUInt16LE(offset + 26); const extra = data.readUInt16LE(offset + 28);
    const name = data.subarray(offset + 30, offset + 30 + names).toString(); const begin = offset + 30 + names + extra; const compressed = data.subarray(begin, begin + size);
    output.set(name, (method === 8 ? inflateRawSync(compressed) : compressed).toString()); offset = begin + size;
  }
  return output;
}

test('workbooks make duplicate sheet names unique and fall back to stored ZIP when compression fails', async (context) => {
  const sheets = ['A'.repeat(40), 'a'.repeat(40), 'a'.repeat(40)].map((name) => ({ name, rows: [['value']] }));
  const workbook = contents(await buildXlsx(sheets)); const xml = workbook.get('xl/workbook.xml');
  assert.match(xml, /\(2\)/); assert.match(xml, /\(3\)/);
  context.mock.method(globalThis, 'CompressionStream', function() { throw new Error('deflate-raw unsupported'); });
  const stored = contents(await zip([{ name: 'test.txt', content: 'original content' }]));
  assert.equal(stored.get('test.txt'), 'original content');
});
