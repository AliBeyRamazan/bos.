import type { Page } from '@playwright/test';

// Warning scenarios create their own missing journals; the presentation itself is complete.
// This only touches the owned test browser's in-memory demo, never the PostgreSQL API.
export async function createUnfilledDemoLessons(page: Page) {
  await page.getByTestId('login-form').waitFor();
  await page.evaluate(async () => {
    const apiPath = '/src/app/lib/api.ts';
    const api = await import(apiPath);
    if (!api.USE_MOCK_API) throw new Error('The warning fixture requires the browser demo');
    const demoPath = '/src/demo-backend/index.ts';
    const demo = await import(demoPath);
    await demo.demoApiFetch('/api/settings');
    const memoryPath = '/backend/src/database/memory.ts';
    const store = await import(memoryPath);
    type Row = Record<string, any>;
    const state = store.getDatabase();
    const teacher = (Object.values(state.teachers) as Row[]).find((row) => row.username === 'AZ00006')!;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baku' }).format(new Date());
    const since = new Date(`${day}T12:00:00Z`); since.setUTCDate(since.getUTCDate() - 14);
    const key = (row: Row) => JSON.stringify([Number(row.course ?? row.courseId), Number(row.team ?? row.teamId), row.subject, row.date]);
    const missing = new Set([...new Set((state.schedule as Row[]).filter((row) => row.teacher === `${teacher.name} ${teacher.surname}` && row.lessonKind !== 'lecture' && row.date < day && row.date >= since.toISOString().slice(0, 10)).map(key))].slice(-2));
    await store.updateDatabase((db: { grades: Row[]; attendance: Row[] }) => {
      db.grades = db.grades.filter((row) => row.note?.entryType === 'free-work' || !missing.has(key(row)));
      db.attendance = db.attendance.filter((row) => !missing.has(key(row)));
    });
  });
  await demoSaved(page);
}

export async function demoSaved(page: Page) {
  await page.waitForFunction(() => !(window as unknown as { __DEMO_UNSAVED__?: () => boolean }).__DEMO_UNSAVED__?.(), undefined, { timeout: 60000 });
}

// Entry workflows start with their own blank lesson; the presentation's current day is filled.
export async function createTodayDemoDrafts(page: Page, username?: string) {
  await page.getByTestId('login-form').waitFor();
  await page.evaluate(async (username) => {
    const apiPath = '/src/app/lib/api.ts';
    if (!(await import(apiPath)).USE_MOCK_API) throw new Error('The draft fixture requires the browser demo');
    const demoPath = '/src/demo-backend/index.ts';
    await (await import(demoPath)).demoApiFetch('/api/settings');
    const memoryPath = '/backend/src/database/memory.ts';
    const store = await import(memoryPath);
    const ownersPath = '/backend/src/services/scheduleTeachers.ts';
    const { teachersOfScheduleRow } = await import(ownersPath);
    type Row = Record<string, any>;
    const state = store.getDatabase();
    const teacher = username ? (Object.values(state.teachers) as Row[]).find((row) => row.username === username) : null;
    if (username && !teacher) throw new Error('Unknown demo teacher');
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baku' }).format(new Date());
    const key = (row: Row) => JSON.stringify([Number(row.course ?? row.courseId), Number(row.team ?? row.teamId), row.subject, row.date]);
    const keys = new Set((state.schedule as Row[]).filter((row) => row.date === today && (!teacher || teachersOfScheduleRow(state, row).some((owner: Row) => owner.id === teacher.id))).map(key));
    await store.updateDatabase((db: { grades: Row[]; attendance: Row[] }) => {
      db.grades = db.grades.filter((row) => row.note?.entryType === 'free-work' || !keys.has(key(row)));
      db.attendance = db.attendance.filter((row) => !keys.has(key(row)));
    });
  }, username);
  await demoSaved(page);
}
