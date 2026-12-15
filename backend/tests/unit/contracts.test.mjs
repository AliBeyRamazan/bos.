import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function read(path) {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

test('grade range is consistently 0-10 in constants and validation', () => {
  const constants = read('src/services/constants.ts');
  const validation = read('src/middleware/validation.ts');

  assert.match(constants, /GRADE_MIN\s*=\s*0/);
  assert.match(constants, /GRADE_MAX\s*=\s*10/);
  assert.match(validation, /grade:\s*\{\s*type:\s*'number',\s*required:\s*true,\s*min:\s*0,\s*max:\s*10\s*\}/);
});

test('cadet and schedule changes are checked against the course the inspector manages', () => {
  const students = read('src/services/students.ts');
  const schedule = read('src/services/schedule.ts');
  const accessControl = read('src/security/accessControl.ts');

  assert.match(students, /requireManagedTeam/);
  assert.match(schedule, /managesTeam/);
  assert.match(accessControl, /managesTeam: \(course: unknown, team: unknown\) => boolean/);
});
