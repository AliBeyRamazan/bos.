import { createTodayDemoDrafts, createUnfilledDemoLessons } from './demo-fixtures';
import { test, expect, type Page } from '@playwright/test';

// Monday 26.10.2026, 10:45 in Baku: the second pair (10:35–11:55) is on.
const DURING_SECOND_PAIR = new Date('2026-10-26T10:45:00+04:00');

async function loginAdmin(page: Page) {
  await page.goto('/?freshLogin=1');
  await createUnfilledDemoLessons(page);
  await createTodayDemoDrafts(page);
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
}

const figure = async (page: Page, key: string) => Number(await page.getByTestId(`teacher-load-${key}`).innerText());

test('the timetable marks the pair on now and each held lesson\'s journal', async ({ page }) => {
  test.setTimeout(150000);
  await page.clock.setFixedTime(DURING_SECOND_PAIR);
  await loginAdmin(page);

  // The home page and the header follow the clock too.
  await expect(page.getByTestId('home-live')).toHaveAttribute('data-state', 'now');
  await expect(page.getByTestId('home-live')).toContainText('İndi 2-ci dərs');
  await expect(page.getByTestId('header-clock')).toContainText('10:45');

  await page.getByTestId('nav-schedule').click();
  const now = page.getByTestId('schedule-now');
  await expect(now).toHaveAttribute('data-state', 'now');
  await expect(now).toContainText('İndi: 2-ci dərs');
  const pairNow = page.locator('[data-testid="schedule-day-pair"][data-phase="now"]');
  await expect(pairNow).toHaveCount(1);
  await expect(pairNow.getByTestId('schedule-pair-now')).toContainText('bitməsinə 1 saat 10 dəq');
  // Going on now, still to come, or over and not written yet: today nothing is called missed.
  await expect(pairNow.locator('[data-testid="journal-state"][data-state="live"]').first()).toBeVisible();
  await expect(page.locator('[data-testid="schedule-day-pair"][data-phase="later"] [data-testid="journal-state"]').first()).toHaveAttribute('data-state', /later|written/);
  await expect(page.locator('[data-testid="journal-state"][data-state="unwritten"]')).toHaveCount(0);

  // A day before: written and unwritten journals, each a filter of its own.
  await page.getByTestId('schedule-day-prev').click();
  const summary = page.getByTestId('schedule-journal-summary');
  await expect(summary).toContainText('yazılıb');
  const rows = page.getByTestId('schedule-day-table').locator('tbody tr:not(:first-child)');
  const all = await rows.count();
  await summary.getByRole('button', { name: /yazılıb$/ }).click();
  await expect(summary.getByRole('button', { name: /yazılıb$/ })).toHaveAttribute('aria-pressed', 'true');
  const written = page.getByTestId('schedule-day-table').getByTestId('journal-state');
  await expect(written.first()).toBeVisible();
  expect(await written.evaluateAll((list) => list.every((item) => (item as HTMLElement).dataset.state === 'written'))).toBe(true);
  expect(await rows.count()).toBeLessThanOrEqual(all);
  await summary.getByRole('button', { name: /yazılıb$/ }).click();
  await expect(rows).toHaveCount(all);

  // The platoon's week marks the cell of the pair on now.
  await page.getByTestId('schedule-day-today').click();
  await page.getByTestId('schedule-view-team').click();
  await expect(page.locator('[data-testid="schedule-week-grid"] td[data-now]')).toHaveCount(1);
});

test('a teacher\'s week shows the load and prints on A4', async ({ page }) => {
  test.setTimeout(150000);
  await page.clock.setFixedTime(DURING_SECOND_PAIR);
  await loginAdmin(page);
  await page.getByTestId('nav-schedule').click();
  await page.getByTestId('schedule-view-teacher').click();
  await page.getByTestId('schedule-teacher-prompt').getByRole('button').first().click();

  const load = page.getByTestId('teacher-load');
  await expect(load).toContainText('Dərs növləri');
  const lessons = await figure(page, 'lessons');
  expect(lessons).toBeGreaterThan(0);
  // A pair is two academic hours.
  expect(await figure(page, 'hours')).toBe(lessons * 2);
  await expect(page.getByTestId('teacher-semester')).toContainText(/\d+ \/ \d+ dərs keçilib/);

  const download = page.waitForEvent('download');
  await page.getByTestId('schedule-week-pdf').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/heftelik-ders-cedveli_2026-10-26\.pdf$/);
});

test('the quick search opens a section, a teacher\'s week and a cadet search', async ({ page }) => {
  test.setTimeout(150000);
  await loginAdmin(page);
  const palette = page.getByTestId('command-palette');
  const input = page.getByTestId('palette-input');

  await page.keyboard.press('Control+K');
  await expect(palette).toBeVisible();
  // The sections and the quick actions are there before anything is typed.
  await expect(palette).toContainText('Bu günün dərs cədvəli');
  await input.fill('dərnək');
  await expect(page.getByTestId('palette-option').first()).toContainText('Dərnəklər');
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'clubs');

  // "/" opens it too, and letters typed without their marks find the name.
  await page.keyboard.press('/');
  await input.fill('bagirli');
  const teacher = page.getByTestId('palette-option').filter({ hasText: 'Elnur Bağırlı' });
  await expect(teacher).toHaveCount(1);
  await teacher.click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'schedule');
  await expect(page.getByTestId('schedule-viewer')).toHaveAttribute('data-view', 'teacher');
  await expect(page.getByTestId('schedule-teacher-input')).toHaveValue('Elnur Bağırlı');

  // The section opened last comes first next time.
  await page.getByTestId('palette-open').click();
  await expect(palette.getByRole('group', { name: 'Son açılanlar' })).toContainText('Elnur Bağırlı');
  await input.fill('Abbasov');
  await page.getByTestId('palette-option').filter({ hasText: '«Abbasov» üzrə kursant axtar' }).click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'student-search');
  await expect(page.getByPlaceholder('Ad, soyad və ya vəsiqə nömrəsi')).toHaveValue('Abbasov');
  await expect(page.locator('main table tbody tr').first()).toContainText('Abbasov');
});
