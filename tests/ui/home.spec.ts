import { createUnfilledDemoLessons } from './demo-fixtures';
import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { dismissRequestPopups } from './popup';

// One part of a .docx (zip) file, by name.
function zipPart(bytes: Buffer, wanted: string) {
  let offset = 0;
  while (offset + 30 <= bytes.length && bytes.readUInt32LE(offset) === 0x04034b50) {
    const method = bytes.readUInt16LE(offset + 8);
    const size = bytes.readUInt32LE(offset + 18);
    const nameLength = bytes.readUInt16LE(offset + 26);
    const start = offset + 30 + nameLength + bytes.readUInt16LE(offset + 28);
    const data = bytes.subarray(start, start + size);
    if (bytes.subarray(offset + 30, offset + 30 + nameLength).toString('utf8') === wanted) return (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    offset = start + size;
  }
  return '';
}

async function loginInspector(page: Page) {
  // The request popup can open a moment after the dashboard; close it whenever it gets in the way.
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await createUnfilledDemoLessons(page);
  await page.getByTestId('login-user').fill('AZ00002');
  await page.getByTestId('login-password').fill('demo1234');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
  const popup = page.getByRole('dialog').filter({ hasText: 'Sorğu bildirişi' });
  try {
    await popup.waitFor({ timeout: 3000 });
    await page.keyboard.press('Escape');
  } catch {
    // no pending requests
  }
}

test('leadership\'s home page is for reading: the academy\'s figures, today\'s lessons and the courses, nothing to worry about', async ({ page }) => {
  test.setTimeout(120000);
  await page.clock.setFixedTime(new Date('2026-11-12T10:00:00+04:00'));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
  await expect(page.getByTestId('home-figures')).toContainText('1 906', { timeout: 20000 });
  // The banner greets by name and shows where the term is.
  await expect(page.getByTestId('home-banner')).toContainText('Xoş gəlmisiniz, Canpolad Daanov');
  await expect(page.getByTestId('home-semester')).toContainText(/\d+-(ci|cı|cu|cü) həftə \/ \d+/);
  await expect(page.getByTestId('home-course')).toHaveCount(4);
  await expect(page.getByTestId('home-platoons')).toContainText('Ən yaxşı');
  await expect(page.getByTestId('home-absences')).toContainText('kursant');
  await expect(page.getByRole('figure', { name: /Heydər Əliyev/ })).toContainText('Mən yer üzündə müəllimdən');
  // Nothing to worry about on leadership's home: no counts of what is wrong (they are in
  // Xəbərdarlıqlar), no audit lines, and nothing of the teachers' requests, which are the inspectors'.
  await expect(page.getByRole('region', { name: 'Diqqət' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Diqqət tələb edir' })).toHaveCount(0);
  await expect(page.getByTestId('main-content')).not.toContainText('Gözləyən sorğular');
  await expect(page.getByTestId('recent-activity')).toHaveCount(0);
  await expect(page.getByTestId('nav-requests')).toHaveCount(0);
  await page.waitForTimeout(3000);
  await expect(page.getByRole('dialog').filter({ hasText: 'Sorğu bildirişi' })).toHaveCount(0);

  // A course card's quick link opens its grades on that course.
  await page.getByTestId('home-course').nth(2).getByTestId('home-course-links').getByRole('button', { name: 'Qiymətlər' }).click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'grades');
  await expect(page.getByRole('button', { name: '3-cü kurs' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('nav-dashboard').click();

  // A course card opens the courses section on that course; the absences open attendance.
  await page.getByTestId('home-course').nth(1).getByRole('button', { name: 'Taqımlara bax' }).click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'courses');
  await expect(page.getByTestId('main-content')).toContainText('2-ci kurs — taqımlar');
  await page.getByTestId('nav-dashboard').click();
  await page.getByTestId('home-absences').getByRole('button', { name: 'Davamiyyətə bax' }).click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'attendance');
});

test('the weekly summary for leadership\'s meeting is in Hesabatlar, without the teachers\' requests', async ({ page }) => {
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
  await page.getByTestId('nav-reports').click();
  const card = page.getByTestId('weekly-summary');
  await expect(card).toContainText(/Həftə: /);
  const summary = page.waitForEvent('download');
  await card.getByTestId('weekly-summary-download').click();
  const file = await summary;
  expect(file.suggestedFilename()).toMatch(/^heftelik-icmal_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.docx$/);
  const document = zipPart(await readFile(await file.path()), 'word/document.xml');
  expect(document).toContain('HƏFTƏLİK İCMAL');
  expect(document).not.toContain('sorğu');
});

test('the inspector\'s home page shows what needs attention and the course with its platoons', async ({ page }) => {
  // This Thursday's demo has two unfilled pairs; the count changes with the teaching calendar.
  await page.clock.setFixedTime(new Date('2026-11-12T10:00:00+04:00'));
  // The quote sits beside the page title on wide screens.
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginInspector(page);
  const attention = page.getByRole('region', { name: 'Diqqət tələb edir' });
  // The first figures of a fresh demo take a moment to compute; both unfilled lessons are the 1st course's.
  await expect(attention.getByRole('button', { name: /Doldurulmamış dərslər/ })).toContainText('2', { timeout: 20000 });
  await expect(page.getByTestId('course-overview').locator('tbody tr')).toHaveCount(1);
  await expect(page.getByTestId('course-overview').locator('tfoot')).toContainText('543');
  await expect(page.getByTestId('recent-activity')).toHaveCount(0);
  await expect(page.getByRole('figure', { name: /Heydər Əliyev/ })).toContainText('Mən yer üzündə müəllimdən');

  // A course opens into its platoons; the best and weakest platoons are listed.
  const courses = page.getByTestId('course-overview');
  await courses.getByRole('button', { name: '1-ci kurs', exact: true }).click();
  await expect(courses.locator('tbody tr')).toHaveCount(1 + 22);
  await expect(page.getByTestId('platoon-ranking')).toContainText('Ən yaxşı');

  // A platoon's name opens its cadets; a cadet opens the profile; the risk count opens its list.
  await courses.getByRole('button', { name: '1-ci taqım', exact: true }).click();
  const platoon = page.getByRole('dialog').filter({ hasText: '1-ci kurs, 1-ci taqım — kursantlar' });
  await expect(platoon.locator('tbody tr')).toHaveCount(24);
  await platoon.getByRole('button', { name: /Rzayev Tural/ }).click();
  await expect(page.getByRole('heading', { name: 'Rzayev Tural' })).toBeVisible();
  await page.getByRole('button', { name: 'Bağla' }).click();
  await page.keyboard.press('Escape');
  await courses.getByRole('button', { name: 'Risk qrupu: 1-ci kurs', exact: true }).click();
  await expect(page.getByRole('dialog').filter({ hasText: 'Risk qrupu — 1-ci kurs' }).locator('tbody tr').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('absences')).toContainText('Bu gün');

  // The report downloads as PDF and as Excel.
  for (const [item, extension] of [['PDF faylı', '.pdf'], ['Excel faylı', '.xlsx']]) {
    const download = page.waitForEvent('download');
    await courses.getByRole('button', { name: 'Hesabat' }).click();
    await page.getByRole('menuitem', { name: item }).click();
    expect((await download).suggestedFilename()).toMatch(new RegExp(`^akademiya-veziyyet-.*\\${extension}$`));
  }

  await attention.getByRole('button', { name: /Doldurulmamış dərslər/ }).click();
  await expect(page.getByTestId('unfilled-lessons')).toBeVisible();

  // The cards open the sections they count.
  await page.getByTestId('nav-dashboard').click();
  await attention.getByRole('button', { name: /Gözləyən sorğular/ }).click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'requests');
});
