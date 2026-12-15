import assert from 'node:assert/strict';
import { test } from 'node:test';
import mammoth from 'mammoth';
import { buildDocx } from '../../dist/services/docx.js';
import { parseDocxCell, parseScheduleUpload } from '../../dist/services/scheduleUpload.js';

const row = { course: 2, team: 1, date: '2026-10-05', startTime: '09:00', endTime: '10:20', teacher: 'Rauf Əliyev', subject: 'Cinayət hüququ' };
const json = (value) => new TextEncoder().encode(JSON.stringify(value));
const options = { teacherNames: ['Rauf Əliyev', 'Elvin Məmmədov', 'Single'], subjectNames: ['Cinayət hüququ', 'Fiziki Hazırlıq'] };
const doc = (rows) => buildDocx([
  { kind: 'paragraph', text: 'Kurs 2' },
  { kind: 'table', header: ['Tarix', 'Dərs', 'Taqım 1', 'Taqım 2'], widths: [1500, 1000, 3500, 3500], rows },
]);

test('DOCX cell parsing handles blank cells, subject prefixes before full names and standalone short teacher names', () => {
  assert.deepEqual(parseDocxCell(' \n ', () => [], new Set()), { subject: '', teacher: '', topic: '', room: null });
  const text = 'Cinayət hüququ Rauf Əliyev';
  const row = parseDocxCell(text, () => [{ start: text.indexOf('Rauf'), end: text.length }], new Set());
  assert.equal(row.subject, 'Cinayət hüququ'); assert.equal(row.teacher, 'Rauf Əliyev');
  const short = parseDocxCell('Əliyev R.', () => [], new Set()); assert.equal(short.subject, ''); assert.equal(short.teacher, 'Əliyev R.');
});

test('DOCX tables place a normal cell after a vertical span in the middle of a row', async (context) => {
  const bytes = await doc([]);
  context.mock.method(mammoth, 'convertToHtml', async () => ({ value: '<p>Kurs 2</p><table><tr><th>Tarix</th><th>Dərs</th><th>Taqım 1</th><th>Taqım 2</th></tr><tr><td>05.10.2026</td><td rowspan="2">1</td><td>Cinayət hüququ</td><td>Cinayət hüququ</td></tr><tr><td>05.10.2026</td><td>Rauf Əliyev</td><td>Elvin Məmmədov</td></tr></table>' }));
  const result = await parseScheduleUpload(bytes, 'span-middle.docx', 2, options);
  assert.equal(result.error, null); assert.equal(result.rows.length, 2); assert.ok(result.rows.every((row) => row.startTime === '09:00'));
});

test('JSON schedules support normalized Azerbaijani headers, ranges, overrides and invalid-row rejection', async () => {
  const reply = await parseScheduleUpload(json({ schedule: [null, { ...row, course: -1 }, { ...row, team: 0 }, { ...row, date: 'invalid' }, { ...row, startTime: '99:99' }, { Kurs: 2, 'TAQIM ': 1, Tarix: '05.10.2026', Saat: '9:00 — 10:20', Müəllim: 'Rauf Əliyev', Fənn: 'Cinayət hüququ', 'Dərs mövzusu': 'M1', Otaq: '101', Növ: 'seminar' }] }), 'schedule.json');
  assert.equal(reply.error, null);
  assert.equal(reply.rows.length, 1);
  assert.deepEqual(reply.rows[0], { ...row, topic: 'M1', room: '101', lessonKind: 'seminar' });
  const override = await parseScheduleUpload(json([{ ...row, course: undefined, date: '2026-10-05T12:00:00Z' }]), 'schedule.json', 3);
  assert.equal(override.rows[0].course, 3); assert.equal(override.rows[0].date, '2026-10-05');
  for (const [value, course] of [[{}, null], [[{}], 2], [[{}], null], [[{ ...row, teacher: '' }], null]]) {
    const invalid = await parseScheduleUpload(json(value), 'schedule.json', course);
    assert.equal(invalid.rows.length, 0); assert.equal(typeof invalid.error, 'string');
  }
  assert.ok((await parseScheduleUpload(json([row]), 'schedule.xlsx')).error);
});

test('real DOCX cells join subject, teacher and room rows and keep lesson kinds and topics', async () => {
  const bytes = await doc([
    ['05.10.2026', '1', 'Müh M1 - Cinayət hüququ (mühazirə)', 'Fiziki Hazırlıq'],
    ['', '', 'dos. Rauf Əliyev auditoriya 101', 'Elvin Məmmədov'],
    ['06.10.2026', '2', 'Cinayət hüququ\nƏliyev R.', 'Cinayət hüququ\nFuad Qarayev'],
  ]);
  const result = await parseScheduleUpload(bytes, 'schedule.docx', undefined, options);
  assert.equal(result.error, null);
  assert.equal(result.rows.length, 4);
  const first = result.rows.find((item) => item.team === 1 && item.date === '2026-10-05');
  assert.equal(first.subject, 'Cinayət hüququ'); assert.equal(first.lessonKind, 'lecture');
  assert.equal(first.topic, 'Müh M1'); assert.match(first.room, /auditoriya 101/); assert.match(first.teacher, /Rauf Əliyev/);
  assert.ok(result.rows.some((item) => item.teacher === 'Fuad Qarayev'));
});

test('DOCX HTML spans are bounded and merged cells retain date, pair and both platoons', async (context) => {
  const bytes = await doc([]);
  context.mock.method(mammoth, 'convertToHtml', async () => ({ value: '<p>Kurs 2</p><table><tr><th>Tarix</th><th>Dərs</th><th>Taqım 1</th><th>Taqım 2</th></tr><tr><td rowspan="2">05.10.2026</td><td rowspan="2">1</td><td colspan="2">Cinayət hüququ</td></tr><tr><td>Rauf Əliyev</td><td>Elvin Məmmədov</td></tr></table>' }));
  const reply = await parseScheduleUpload(bytes, 'span.docx', undefined, options);
  assert.equal(reply.error, null); assert.equal(reply.rows.length, 2);
  assert.deepEqual(reply.rows.map((item) => item.teacher), ['Rauf Əliyev', 'Elvin Məmmədov']);
  assert.ok(reply.rows.every((item) => item.date === '2026-10-05' && item.subject === 'Cinayət hüququ'));
});

test('DOCX parser refuses excessive expanded HTML, row counts and span cells with a controlled error', async (context) => {
  const bytes = await doc([]);
  let html;
  context.mock.method(mammoth, 'convertToHtml', async () => ({ value: html }));
  const candidates = [
    'x'.repeat(8 * 1024 * 1024 + 1),
    '<table>' + '<tr><td>x</td></tr>'.repeat(5001) + '</table>',
    '<table><tr>' + '<td rowspan="64" colspan="64">x</td>'.repeat(62) + '</tr></table>',
  ];
  for (html of candidates) {
    const reply = await parseScheduleUpload(bytes, 'bounded.docx', 2);
    assert.equal(reply.rows.length, 0); assert.ok(reply.error);
  }
});

test('DOCX ZIP validation rejects truncated directories, ZIP64 sizes, unknown compression and broken local headers', async () => {
  const bytes = Buffer.from(await doc([]));
  const central = bytes.indexOf(Buffer.from('504b0102', 'hex'));
  const eocd = bytes.lastIndexOf(Buffer.from('504b0506', 'hex'));
  const edits = [
    (copy) => copy.writeUInt16LE(10001, eocd + 10),
    (copy) => copy.writeUInt32LE(copy.length + 100, eocd + 16),
    (copy) => copy.writeUInt32LE(0, central),
    (copy) => copy.writeUInt32LE(0xffffffff, central + 24),
    (copy) => copy.writeUInt32LE(65 * 1024 * 1024, central + 24),
    (copy) => copy.writeUInt16LE(7, central + 10),
    (copy) => copy.writeUInt32LE(copy.length + 100, central + 42),
    (copy) => copy.writeUInt32LE(copy.length, central + 20),
  ];
  for (const edit of edits) {
    const copy = Buffer.from(bytes); edit(copy);
    const result = await parseScheduleUpload(copy, 'broken.docx', 2);
    assert.ok(result.error); assert.deepEqual(result.rows, []);
  }
});

test('DOCX validation accepts stored ZIP entries when compression is unavailable', async (context) => {
  context.mock.method(globalThis, 'CompressionStream', function() { throw new Error('unsupported'); });
  const bytes = await doc([['05.10.2026', '1', 'Cinayət hüququ\nRauf Əliyev', 'Cinayət hüququ\nElvin Məmmədov']]);
  const reply = await parseScheduleUpload(bytes, 'stored.docx', undefined, options);
  assert.equal(reply.error, null); assert.equal(reply.rows.length, 2);
});

test('DOCX parsing refuses a missing ZIP footer and skips a preamble without a lesson day or pair', async () => {
  const malformed = await parseScheduleUpload(new Uint8Array(40), 'missing-footer.docx');
  assert.ok(malformed.error); assert.deepEqual(malformed.rows, []);
  const bytes = await doc([['', '', 'Preamble', 'Preamble'], ['05.10.2026', '1', 'Cinayət hüququ\nRauf Əliyev', 'Cinayət hüququ\nElvin Məmmədov']]);
  const result = await parseScheduleUpload(bytes, 'preamble.docx', undefined, options);
  assert.equal(result.error, null); assert.equal(result.rows.length, 2);
});
