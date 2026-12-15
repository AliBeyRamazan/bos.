// The HTTP guards have their own matrix. Here the service boundary is tested directly after
// authorization: storage failure must produce a controlled response without exposing internals.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import { after, test } from 'node:test';

register('./fault-db-hooks.mjs', import.meta.url);
const { setDatabaseFault } = await import('./fault-database.mjs');
const { db, startApp, stopApp } = await import('./helpers.mjs');
const { errorHandler } = await import('../../dist/middleware/logging.js');
const skip = new Set(['access.getAccessContext', 'monitoring.getMetrics', 'monitoring.logClientEvent', 'auth.logout', 'auth.keepSessionAlive', 'auth.getSessionStatus', 'statistics.exportTablePdf', 'serverInfo.getServerInfo', 'backupStatus.getBackupStatus', 'systemService.backupNow', 'systemService.clearCaches']);
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; }, setHeader() {}, end() {}, send(body) { this.body = body; return this; } });
after(stopApp);

for (const file of fs.readdirSync(new URL('../../src/services/', import.meta.url)).filter((name) => name.endsWith('.ts'))) {
  const source = fs.readFileSync(new URL(`../../src/services/${file}`, import.meta.url), 'utf8');
  const declarations = [...source.matchAll(/export\s+(?:async\s+)?function\s+(\w+)\(_?req:\s*Request,\s*res:\s*Response[,)]/g)];
  const names = declarations.map((match) => match[1]);
  if (file === 'admin.ts') names.push('deactivateTeacher', 'reactivateTeacher');
  if (!names.length) continue;
  const moduleName = file.slice(0, -3);
  const handlers = await import(`../../dist/services/${moduleName}.js`);
  for (const name of names) {
    if (skip.has(`${moduleName}.${name}`)) continue;
    test(`${moduleName}.${name}: unavailable storage fails safely and leaves state intact`, async () => {
      await startApp();
      const before = structuredClone(db());
      const req = {
        teacher: db().teachers['admin-1'], method: 'POST', headers: {}, ip: '127.0.0.1', socket: {}, originalUrl: '/api/storage-failure', requestId: 'storage-failure',
        query: { course: '2', team: '1', studentId: '1', subject: 'Cinayət hüququ', dateFrom: '2026-10-01', dateTo: '2026-10-31' },
        params: { id: '1', course: '2', team: '1', type: 'student', teacherId: 't-rauf' },
        body: { course: 2, team: 1, studentId: 1, subject: 'Cinayət hüququ', date: '2026-10-05', dateFrom: '2026-10-01', dateTo: '2026-10-31',
          grade: 8, status: 'iştirak edir', name: 'Sınaq', surname: 'Kursant', studentNumber: 'AZ29999', note: 'Sınaq qeydi',
          userNumber: 'admin', username: 'AZ00999', password: 'Sınaq-Parol-2026', newPassword: 'Yeni-Parol-2026',
          report: { summary: {}, reportText: 'Sınaq hesabatı' }, ids: [1], students: [], teacherIds: ['t-rauf'],
          generatedReport: { summary: {}, reportText: 'Sınaq hesabatı' } },
      };
      Object.assign(req.body, { title: 'Müəllim', kafedra: 'General', code: 'SINAQ', teacher: 'Rauf Əliyev', startTime: '09:00', endTime: '10:20' });
      if (['checkTeacherImport', 'importTeachers'].includes(name)) req.body = { rows: [{ name: 'Sınaq', surname: 'Müəllim' }] };
      if (name === 'importConfiguration') req.body = { config: { kind: 'elektron-jurnal-konfiqurasiya', settings: {} } };
      if (name === 'replaceCalendar') req.body = { events: [] };
      if (name === 'replaceRooms') req.body = { rooms: [] };
      if (name === 'updateSubjectPlan') req.body = { plan: [] };
      const res = response();
      const failure = new Error('PRIVATE_STORAGE_FAILURE: password=do-not-leak');
      const originalError = console.error;
      console.error = () => {};
      setDatabaseFault(failure);
      try {
        try { await handlers[name](req, res); }
        catch (error) { errorHandler(error, req, res, () => assert.fail('unhandled storage failure')); }
      }
      finally { setDatabaseFault(null); console.error = originalError; }
      assert.equal(res.statusCode, 500, `${moduleName}.${name}: ${JSON.stringify(res.body)}`);
      assert.ok(res.body?.error, 'the caller receives a meaningful error');
      assert.ok(!JSON.stringify(res.body).includes('PRIVATE_STORAGE_FAILURE'), 'internal diagnostics stay out of the response');
      assert.deepEqual(db(), before, 'a failed service must not partially change data');
      const declaration = declarations.findIndex((item) => item[1] === name);
      const body = declaration >= 0 ? source.slice(declarations[declaration].index, declarations[declaration + 1]?.index) : '';
      if (/getAccessContext\(req, res\)|getKafedraData\(req, db\)/.test(body)) {
        const denied = response(); req.teacher = undefined;
        await handlers[name](req, denied);
        assert.ok([401, 403].includes(denied.statusCode), `${name}: a missing viewer must not proceed: ${JSON.stringify(denied.body)}`);
        assert.deepEqual(db(), before);
      }
    });
  }
}
