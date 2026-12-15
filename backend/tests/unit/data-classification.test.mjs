import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyDatabase, cloneDatabase } from '../../dist/database/state.js';
import {
  ALL_ROLE_TOKEN_IDS,
  ROLE_TOKEN_DEFINITIONS,
  isRoleTokenId,
  matchesLiveRoleTokenId,
  resolveRoleTokenId,
} from '../../dist/security/roleTokens.js';
import {
  DATA_CATEGORY_IDS,
  DATA_CLASSIFICATION,
  DATA_SENSITIVITIES,
  getDataCategoryPolicy,
  isDataCategoryId,
  isDataSensitivity,
  isRoleAllowedForCategory,
  sanitizeCategoryRecord,
} from '../../dist/security/dataClassification.js';

test('role token IDs resolve accurately for every account role and reject mismatches', () => {
  assert.deepEqual(ALL_ROLE_TOKEN_IDS, ['RT_SYSADMIN', 'RT_ADMIN', 'RT_INSPECTOR', 'RT_SENIOR_TEACHER', 'RT_TEACHER']);
  assert.equal(ROLE_TOKEN_DEFINITIONS.RT_SYSADMIN.technicalAdmin, true);
  assert.equal(isRoleTokenId('RT_ADMIN'), true);
  assert.equal(isRoleTokenId('RT_UNKNOWN'), false);
  assert.equal(isRoleTokenId(42), false);

  const db = cloneDatabase(emptyDatabase);
  db.teachers = {
    sys: { id: 'sys', isAdmin: true, systemAdmin: true },
    adm: { id: 'adm', isAdmin: true, systemAdmin: false },
    ins: { id: 'ins', isInspector: true },
    tch: { id: 'tch' },
  };

  assert.equal(resolveRoleTokenId(db, db.teachers.sys), 'RT_SYSADMIN');
  assert.equal(resolveRoleTokenId(db, db.teachers.adm), 'RT_ADMIN');
  assert.equal(resolveRoleTokenId(db, db.teachers.ins), 'RT_INSPECTOR');
  assert.equal(resolveRoleTokenId(db, db.teachers.tch), 'RT_TEACHER');
  assert.equal(resolveRoleTokenId(db, null), null);

  assert.equal(matchesLiveRoleTokenId(db, db.teachers.sys, 'RT_SYSADMIN'), true);
  assert.equal(matchesLiveRoleTokenId(db, db.teachers.adm, 'RT_SYSADMIN'), false);
  assert.equal(matchesLiveRoleTokenId(db, db.teachers.tch, 'INVALID'), false);
  assert.equal(matchesLiveRoleTokenId(db, null, 'RT_TEACHER'), false);
});

test('data classification registry defines all 17 categories, sensitivity guards, permissions, and DTO redaction', () => {
  assert.equal(DATA_CATEGORY_IDS.length, 17);
  assert.equal(DATA_SENSITIVITIES.length, 5);
  assert.equal(isDataCategoryId('GRADES'), true);
  assert.equal(isDataCategoryId('NON_EXISTENT'), false);
  assert.equal(isDataSensitivity('CONFIDENTIAL_PII'), true);
  assert.equal(isDataSensitivity('BOGUS'), false);

  for (const id of DATA_CATEGORY_IDS) {
    const policy = getDataCategoryPolicy(id);
    assert.equal(policy.categoryId, id);
    assert.ok(policy.slug.length > 0);
    assert.ok(policy.storageSource.length > 0);
    assert.equal(isDataSensitivity(policy.sensitivity), true);
    assert.equal(DATA_CLASSIFICATION[id], policy);
  }

  assert.equal(isRoleAllowedForCategory('PUBLIC_META', null), true);
  assert.equal(isRoleAllowedForCategory('ACCOUNTS', null), false);
  assert.equal(isRoleAllowedForCategory('ACCOUNTS', 'RT_ADMIN'), true);
  assert.equal(isRoleAllowedForCategory('ACCOUNTS', 'RT_TEACHER'), false);
  assert.equal(isRoleAllowedForCategory('CADETS_SENSITIVE_PII', 'RT_INSPECTOR'), true);
  assert.equal(isRoleAllowedForCategory('CADETS_SENSITIVE_PII', 'RT_TEACHER'), false);

  const sanitizedCadet = sanitizeCategoryRecord('CADETS_CORE', {
    id: 1,
    name: 'Elvin',
    surname: 'Quliyev',
    familyStatus: 'sensitive-family',
    guardian: 'Secret Guardian',
    password: 'hash',
    extraField: 'extra',
  });
  assert.equal(sanitizedCadet.name, 'Elvin');
  assert.equal(sanitizedCadet.familyStatus, undefined);
  assert.equal(sanitizedCadet.guardian, undefined);
  assert.equal(sanitizedCadet.password, undefined);
  assert.equal(sanitizedCadet.extraField, 'extra');

  const allowListed = sanitizeCategoryRecord(
    'CADETS_CORE',
    { id: 1, name: 'Elvin', extraField: 'drop-me', familyStatus: 'drop' },
    { allowListOnly: true }
  );
  assert.deepEqual(allowListed, { id: 1, name: 'Elvin' });
});
