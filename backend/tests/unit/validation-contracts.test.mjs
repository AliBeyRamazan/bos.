import assert from 'node:assert/strict';
import { test } from 'node:test';
import { protectAdminFields, validateRequestBody, validateRequestParams, validateRequestQuery } from '../../dist/middleware/validation.js';
import { getDatabase, loadDatabaseState } from '../../dist/database/init.js';
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });

test('generic numeric schemas check bounds and reject strings without implicit coercion', () => {
  for (const [factory, field] of [[validateRequestQuery, 'query'], [validateRequestParams, 'params']]) {
    for (const [input, expected] of [[2, 200], [0, 400], [6, 400], ['2', 400], ['bad', 400]]) {
      const req = { [field]: { page: input } }; const res = response(); let calls = 0;
      factory({ page: { type: 'number', min: 1, max: 5 } })(req, res, () => calls++);
      assert.equal(res.statusCode, expected, JSON.stringify(res.body));
      assert.equal(calls, expected === 200 ? 1 : 0);
      if (expected === 200) assert.equal(req[field].page, 2);
    }
  }
});

test('body type validation rejects arrays, strings and numbers in the wrong fields', () => {
  const guard = validateRequestBody({ text: { type: 'string', required: true }, count: { type: 'number', required: true } });
  for (const body of [{ text: {}, count: 1 }, { text: [], count: 1 }, { text: 'valid', count: '1' }]) {
    const res = response(); guard({ body }, res, () => assert.fail('wrong type passed'));
    assert.equal(res.statusCode, 400); assert.ok(res.body.error);
  }
});

test('text minima and repeated query arrays are validated with the schema type preserved', () => {
  const short = response(); validateRequestBody({ title: { type: 'string', min: 2 } })({ body: { title: 'x' } }, short, () => assert.fail('short text accepted'));
  assert.equal(short.statusCode, 400);
  const res = response(); let calls = 0;
  validateRequestQuery({ tags: { type: 'array' } })({ query: { tags: ['a', 'b'] } }, res, () => calls++);
  assert.equal(res.statusCode, 200); assert.equal(calls, 1);
});

test('privilege fields are refused for an ordinary, missing or signed-out account before the handler runs', () => {
  loadDatabaseState({ teachers: { ordinary: { id: 'ordinary', isAdmin: false } } });
  const before = structuredClone(getDatabase());
  const privileges = ['isAdmin', 'isInspector', 'assignedCourses', 'role', 'roles', 'permissions', 'rights', 'status', 'privileges'];
  for (const teacher of [{ id: 'ordinary' }, { id: 'missing' }, undefined]) {
    for (const field of privileges) {
      const body = { name: 'Sınaq', [field]: true };
      const res = response();
      protectAdminFields({ teacher, body }, res, () => assert.fail('privilege change reached the handler'));
      assert.equal(res.statusCode, 403);
      assert.deepEqual(res.body.deniedFields, [field]);
      assert.match(res.body.error, /icazəniz yoxdur/);
      assert.deepEqual(body, { name: 'Sınaq', [field]: true });
    }
  }
  assert.deepEqual(getDatabase(), before);
});

test('administrators may pass privilege changes but nobody may supply server-owned account fields', () => {
  loadDatabaseState({ teachers: { administrator: { id: 'administrator', isAdmin: true }, ordinary: { id: 'ordinary', isAdmin: false } } });
  for (const id of ['administrator', 'ordinary']) {
    const req = { teacher: { id }, body: { name: 'Sınaq', id: 'forged', createdAt: 'forged', failedLoginAttempts: 0, lockedUntil: '', passwordResetToken: 'forged' } };
    if (id === 'administrator') req.body.role = 'inspector';
    const res = response(); let calls = 0;
    protectAdminFields(req, res, () => calls++);
    assert.equal(res.statusCode, 200);
    assert.equal(calls, 1);
    assert.deepEqual(req.body, { name: 'Sınaq', ...(id === 'administrator' ? { role: 'inspector' } : {}) });
  }
});
