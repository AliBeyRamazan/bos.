import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChangeTracker } from '../../dist/database/changeTracking.js';
import * as memory from '../../dist/database/memory.js';
import { cloneDatabase, emptyDatabase, ensureBaselineState, normalizeDeletionKey } from '../../dist/database/state.js';
import { applyAcademySettings, onAcademySettings } from '../../dist/services/academySettings.js';
import { isLectureAttendance } from '../../dist/services/lessonKinds.js';
import { loadJournalRecords } from '../../dist/database/journalRecords.js';

test('loading stored journal rows reports corrupt data and preserves valid rows with their database identity', async (context) => {
  const errors = [];
  context.mock.method(console, 'error', (...args) => errors.push(args.join(' ')));
  const rows = [
    { collection: 'unknown', recordId: 'x', recordJson: '{}' },
    ...['{broken', 'null', '[]', '7'].map((recordJson) => ({ collection: 'grades', recordId: 'bad', recordJson })),
    { collection: 'grades', recordId: 'kept', recordJson: JSON.stringify({ id: 'old-id', grade: 8 }) },
  ];
  const loaded = await loadJournalRecords({ async query() { return { rows }; } });
  assert.deepEqual(loaded, { grades: [{ id: 'kept', grade: 8 }], attendance: [], auditLog: [] });
  assert.equal(errors.length, 1); assert.match(errors[0], /5 journal_records rows/);
});

test('change tracker supports stored-row baselines, touch-by-id and rehashing filtered arrays', () => {
  const state = cloneDatabase(emptyDatabase);
  state.grades = [{ id: 'a', grade: 1 }, { id: 'b', grade: 2 }, { id: 'c', grade: 3 }];
  const tracker = new ChangeTracker();
  tracker.resetFromStoredRows('grades', [...state.grades, {}]);
  assert.equal(tracker.knownCount('grades'), 3);
  assert.equal(tracker.knownRecord('grades', 'a'), state.grades[0]);
  tracker.commit(tracker.collect(state, { full: true }));
  tracker.touchId('grades', 'a'); assert.equal(tracker.isTouched('grades', 'a'), true);
  tracker.touchId('grades', 'missing'); assert.equal(tracker.isTouched('grades', 'missing'), false);
  state.grades[0].grade = 5;
  const removed = state.grades[1]; tracker.touch('grades', removed);
  state.grades = state.grades.filter((record) => record.id !== 'b');
  state.grades[1].grade = 7;
  const changes = tracker.collect(state, { rehashAll: true });
  assert.deepEqual(changes.grades.deletes.map((row) => row.id), ['b']);
  assert.deepEqual(new Set(changes.grades.updates.map((row) => row.id)), new Set(['a', 'c']));
  assert.deepEqual(changes.grades.missed, ['c']);
});

test('memory adapter can disable tracking for the demo and save through its persistence callback', async () => {
  memory.setStrictChangeTracking(false);
  let persisted;
  memory.loadDatabaseState({ grades: [{ id: 'demo-grade', grade: 1 }] }, (state) => { persisted = state; });
  memory.getDatabase().grades[0].grade = 2;
  await memory.saveDatabase();
  assert.equal(persisted.grades[0].grade, 2);
  memory.setStrictChangeTracking(true);
  await memory.initializeDatabase();
});

test('baseline maintenance expires revoked tokens and normalizes deletion keys without dropping live tokens', () => {
  const state = cloneDatabase(emptyDatabase);
  state.revokedTokens = [{ tokenId: 'old', expiresAt: '2000-01-01T00:00:00Z' }, { tokenId: 'invalid', expiresAt: 'invalid' }, { tokenId: 'live', expiresAt: '2099-01-01T00:00:00Z' }];
  assert.equal(ensureBaselineState(state), true);
  assert.deepEqual(state.revokedTokens.map((row) => row.tokenId), ['live']);
  assert.equal(normalizeDeletionKey('  SUBJECT '), 'subject');
});

test('settings subscribers see current and changed values and stop receiving updates after unsubscribe', () => {
  const observed = []; const remove = onAcademySettings((settings) => observed.push(settings.branding.systemName));
  applyAcademySettings({ branding: { systemName: 'Sınaq A' } });
  remove(); applyAcademySettings({ branding: { systemName: 'Sınaq B' } });
  assert.equal(observed.at(-1), 'Sınaq A'); assert.ok(observed.length >= 2);
  assert.equal(isLectureAttendance('Mühazirə'), true); assert.equal(isLectureAttendance('Seminar'), false);
});
