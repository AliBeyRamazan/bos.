import { test, expect, type Page } from '@playwright/test';
import { demoSaved } from './demo-fixtures';

async function loginAdmin(page: Page) {
  await page.getByTestId('login-form').or(page.getByTestId('main-content')).waitFor();
  if (await page.getByTestId('login-form').isVisible()) {
    await page.getByTestId('login-user').fill('AZ00001');
    await page.getByTestId('login-password').fill('admin123');
    await page.getByTestId('login-submit').click();
  }
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
}

async function unfilled(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/app/lib/api.ts';
    const api = await import(path);
    return (await (await api.apiFetch(api.buildApiUrl('/alerts'), { headers: api.getAuthHeaders() })).json()).unfilled;
  });
}

async function todayLessons(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/app/lib/api.ts';
    const api = await import(path);
    return (await (await api.apiFetch(api.buildApiUrl('/statistics/overview'), { headers: api.getAuthHeaders() })).json()).todayLessons as { filled: boolean }[];
  });
}

async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const demoPath = '/src/demo-backend/index.ts';
    await (await import(demoPath)).demoApiFetch('/api/settings');
    const memoryPath = '/backend/src/database/memory.ts';
    const state = (await import(memoryPath)).getDatabase();
    return {
      grades: state.grades.length,
      attendance: state.attendance.length,
      freeWork: state.grades.filter((row: { note?: { entryType?: string } }) => row.note?.entryType === 'free-work').length,
      leaderName: state.teachers['teacher-admin-1'].name,
      customGrade: state.grades.find((row: { id: string }) => row.id === state.studentNotes.find((note: { id: string }) => note.id === 'presentation-preserved')?.gradeId)?.grade,
      customNote: state.studentNotes.find((note: { id: string }) => note.id === 'presentation-preserved')?.note,
    };
  });
}

test('the default teacher demo has no unfinished past lessons and still opens for teaching', async ({ page }) => {
  test.setTimeout(120000);
  await page.clock.setFixedTime(new Date('2026-11-12T10:00:00+04:00'));
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00006');
  await page.getByTestId('login-password').fill('demo1234');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'journal', { timeout: 20000 });
  await expect(page.getByTestId('main-content').locator('table tbody tr').first()).toBeVisible({ timeout: 30000 });
  const alerts = await page.evaluate(async () => {
    const path = '/src/app/lib/api.ts';
    const api = await import(path);
    return (await api.apiFetch(api.buildApiUrl('/alerts'), { headers: api.getAuthHeaders() })).json();
  });
  expect(alerts.unfilled.total).toBe(0);
  expect(alerts.unfilled.lessons).toHaveLength(0);
  await expect(page.getByTestId('journal-save')).toBeVisible();
});

test('208 unfinished lessons across all teachers are completed in a saved demo without losing edits or duplicating records', async ({ page }) => {
  test.setTimeout(180000);
  await page.clock.setFixedTime(new Date('2026-11-12T10:00:00+04:00'));
  await page.goto('/?freshLogin=1');
  await snapshot(page);
  const missing = await page.evaluate(async () => {
    const path = '/backend/src/database/memory.ts';
    const memory = await import(path);
    const kindsPath = '/backend/src/services/lessonKinds.ts';
    const { normalizeLessonKind } = await import(kindsPath);
    type Row = Record<string, any>;
    const key = (row: Row) => JSON.stringify([Number(row.course ?? row.courseId), Number(row.team ?? row.teamId), row.subject, row.date, normalizeLessonKind(row.lessonKind ?? row.lessonType ?? row.note?.lessonType) || 'seminar']);
    const groups = new Map<string, Row[]>();
    for (const row of memory.getDatabase().schedule as Row[]) {
      if (row.date < '2026-10-01' || row.date >= '2026-11-12') continue;
      const group = key(row);
      groups.set(group, [...(groups.get(group) || []), row]);
    }
    const lessons = [...groups.values()].filter((rows) => rows.length === 1).slice(-208).map((rows) => rows[0]);
    const keys = new Set(lessons.map(key));
    await memory.updateDatabase((state: Record<string, any>) => {
      state.grades = state.grades.filter((row: Row) => row.note?.entryType === 'free-work' || !keys.has(key(row)));
      state.attendance = state.attendance.filter((row: Row) => !keys.has(key(row)));
      state.teachers['teacher-admin-1'].name = 'Campolad';
      const grade = state.grades.find((row: Record<string, any>) => row.note?.entryType !== 'free-work');
      grade.grade = 3.5;
      memory.touchRecord(state, 'grades', grade);
      state.studentNotes.push({ id: 'presentation-preserved', studentId: grade.studentId, gradeId: grade.id, note: 'Saved manual work' });
    });
    return { lessons: lessons.length, teachers: new Set(lessons.map((row) => row.teacher)).size };
  });
  expect(missing.lessons).toBe(208);
  expect(missing.teachers).toBeGreaterThan(1);
  await loginAdmin(page);
  expect((await unfilled(page)).total).toBe(208);
  await demoSaved(page);
  const before = await snapshot(page);
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('electronic-journal-demo', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('state', 'readwrite');
      transaction.objectStore('state').put('2026-11-12', 'demo-teacher-completed-journals-v1');
      transaction.objectStore('state').put('2026-11-12', 'demo-all-teachers-completed-journals-v2');
      transaction.objectStore('state').delete('demo-all-teachers-completed-journals-v3');
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onerror = () => { db.close(); reject(transaction.error); };
    };
  }));
  await page.reload();
  const completed = await snapshot(page);
  expect(completed.grades).toBeGreaterThan(before.grades);
  expect(completed.attendance).toBeGreaterThan(before.attendance);
  expect(completed.customGrade).toBe(3.5);
  expect(completed.customNote).toBe('Saved manual work');
  expect(completed.leaderName).toBe('Canpolad');
  expect(completed.freeWork).toBe(before.freeWork);
  await loginAdmin(page);
  expect((await unfilled(page)).total).toBe(0);
  await demoSaved(page);
  await page.reload();
  expect(await snapshot(page)).toEqual(completed);
  await loginAdmin(page);
  expect((await unfilled(page)).total).toBe(0);
});

test('the home page shows every current-day journal filled, including saved demos completed only through yesterday', async ({ page }) => {
  test.setTimeout(180000);
  await page.clock.setFixedTime(new Date('2026-11-17T15:55:00+04:00'));
  await page.goto('/?freshLogin=1');
  await loginAdmin(page);
  const initial = await todayLessons(page);
  expect(initial.length).toBeGreaterThan(0);
  expect(initial.every((lesson) => lesson.filled)).toBe(true);
  const panel = page.getByTestId('home-today-lessons');
  await expect(panel).toContainText(`jurnalı yazılıb: ${initial.length}`);
  await expect(panel.getByRole('button', { name: 'Yazılmayıb 0', exact: true })).toBeVisible();
  await page.evaluate(async () => {
    const path = '/backend/src/database/memory.ts';
    const store = await import(path);
    await store.updateDatabase((db: Record<string, any>) => {
      db.grades = db.grades.filter((row: { date: string; note?: { entryType?: string } }) => row.date !== '2026-11-17' || row.note?.entryType === 'free-work');
      db.attendance = db.attendance.filter((row: { date: string }) => row.date !== '2026-11-17');
    });
  });
  expect((await todayLessons(page)).every((lesson) => !lesson.filled)).toBe(true);
  await demoSaved(page);
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('electronic-journal-demo', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('state', 'readwrite');
      transaction.objectStore('state').put('2026-11-17', 'demo-all-teachers-completed-journals-v2');
      transaction.objectStore('state').delete('demo-all-teachers-completed-journals-v3');
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onerror = () => { db.close(); reject(transaction.error); };
    };
  }));
  await page.reload();
  await loginAdmin(page);
  expect(await todayLessons(page)).toEqual(initial);
  await expect(panel).toContainText(`jurnalı yazılıb: ${initial.length}`);
  await expect(panel.getByRole('button', { name: 'Yazılmayıb 0', exact: true })).toBeVisible();
  const saved = await snapshot(page);
  const locked = await page.evaluate(async () => {
    const path = '/backend/src/database/memory.ts';
    const state = (await import(path)).getDatabase();
    return [...state.grades, ...state.attendance].some((row) => row.date === '2026-11-17' && (row.lockedAt || row.submittedAt || row.note?.lockedAt || row.note?.submittedAt));
  });
  expect(locked).toBe(false);
  await panel.screenshot({ path: '/tmp/journal-today-demo/filled-today.png' });
  await demoSaved(page);
  await page.reload();
  await loginAdmin(page);
  expect(await snapshot(page)).toEqual(saved);
  expect(await todayLessons(page)).toEqual(initial);
});
