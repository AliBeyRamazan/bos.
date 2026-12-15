import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

test('a card number is "AZ" and five digits; lower case is tidied up', async () => {
  const token = await login('admin');
  const cadet = (studentNumber) => ({ name: 'Yeni', surname: 'Kursant', course: 2, team: 1, studentNumber });

  for (const wrong of ['PA2501001', 'AZ1234', 'AZ123456', 'A123456']) {
    const response = await call('/students', { method: 'POST', token, body: cadet(wrong) });
    assert.equal(response.status, 400, wrong);
    assert.match(response.json.error.message || response.json.error, /AZ və 5 rəqəm/);
  }

  const created = await call('/students', { method: 'POST', token, body: cadet('az54321') });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.json.studentNumber, 'AZ54321');
});

test('editing a cadet keeps an older number but a new one must follow the format', async () => {
  const token = await login('admin');
  db().students.find((item) => item.id === 1).studentNumber = 'OLD-7';

  const rename = await call('/students/1', { method: 'PUT', token, body: { name: 'Turalə', studentNumber: 'OLD-7' } });
  assert.equal(rename.status, 200, rename.text);
  assert.equal(rename.json.studentNumber, 'OLD-7');

  const wrong = await call('/students/1', { method: 'PUT', token, body: { studentNumber: 'PA-9' } });
  assert.equal(wrong.status, 400);

  const right = await call('/students/1', { method: 'PUT', token, body: { studentNumber: 'AZ11111' } });
  assert.equal(right.status, 200, right.text);
  assert.equal(right.json.studentNumber, 'AZ11111');
});

test('the profile carries the exams of this semester and the saved exam results', async () => {
  const token = await login('admin');
  const profile = (await call('/students/1/profile', { token })).json;
  assert.ok(Array.isArray(profile.exams.current));
  assert.ok(Array.isArray(profile.exams.history));
  for (const row of profile.exams.current) {
    assert.equal(typeof row.subject, 'string');
    assert.equal(typeof row.preExamTotal, 'number');
    assert.equal(row.midtermScores.length, row.scheme.midterms.length);
  }
});

test('older card numbers (PA2501001, STD-7) are turned into AZ numbers when the data loads', async () => {
  const { migrateStudentNumbers } = await import('../../dist/database/state.js');
  const state = {
    students: [
      { id: 1, studentNumber: 'PA2501001' },
      { id: 2, studentNumber: 'AZ10003' },
      { id: 3, studentNumber: 'STD-3' },
      { id: 4, studentNumber: 'az54321' },
    ],
    archivedStudents: [{ id: 900, studentNumber: 'PA2101005' }],
    deletedArchive: [{ data: { students: [{ id: 7, studentNumber: 'PA2101005' }] } }],
  };
  assert.equal(migrateStudentNumbers(state), true);
  assert.deepEqual(state.students.map((item) => item.studentNumber), ['AZ10001', 'AZ10003', 'AZ10000', 'AZ54321']);
  // AZ10003 was taken, so cadet 3 got the first free number; the same old number maps to one new number.
  assert.equal(state.archivedStudents[0].studentNumber, 'AZ10900');
  assert.equal(state.deletedArchive[0].data.students[0].studentNumber, 'AZ10900');
  assert.equal(migrateStudentNumbers(state), false);
});
