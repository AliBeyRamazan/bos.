import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scheduledBackupDue, scheduledRestoreDue } from '../../../deploy/docker/operations-schedule.mjs';
const now = (text) => Date.parse(text);
const good = (text) => ({ ok: true, at: text });

test('nightly backup uses 02:30 Baku and catches a missed run after a restart', () => {
  const last = good('2026-11-09T22:30:00Z');
  assert.equal(scheduledBackupDue(last, now('2026-11-10T22:29:00Z')), false);
  assert.equal(scheduledBackupDue(last, now('2026-11-10T22:30:00Z')), true);
  assert.equal(scheduledBackupDue(last, now('2026-11-11T08:00:00Z')), true);
  assert.equal(scheduledBackupDue(good('2026-11-10T22:31:00Z'), now('2026-11-11T08:00:00Z')), false);
  assert.equal(scheduledBackupDue(null), true);
});

test('restore drill uses Sunday 03:30 Baku, keeps failure retries due and catches old checks', () => {
  const last = good('2026-11-01T00:00:00Z');
  assert.equal(scheduledRestoreDue(last, now('2026-11-07T23:29:00Z')), false);
  assert.equal(scheduledRestoreDue(last, now('2026-11-07T23:30:00Z')), true);
  assert.equal(scheduledRestoreDue({ ok: false, at: '2026-11-07T23:31:00Z', lastSuccess: last }, now('2026-11-08T01:00:00Z')), true);
  assert.equal(scheduledRestoreDue(good('2026-11-07T23:31:00Z'), now('2026-11-08T01:00:00Z')), false);
  assert.equal(scheduledRestoreDue(last, now('2026-11-12T08:00:00Z')), true);
});
