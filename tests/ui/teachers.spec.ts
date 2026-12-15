import { createUnfilledDemoLessons } from './demo-fixtures';
import { test, expect, type Page } from '@playwright/test';

async function loginAdmin(page: Page) {
  await page.goto('/?freshLogin=1');
  await createUnfilledDemoLessons(page);
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
}

test('leadership reads each teacher\'s journal, grading and load, and goes on to the journal and the week', async ({ page }) => {
  test.setTimeout(150000);
  // Fix the fixture's week: a different day can have several pairs sharing one unfilled journal.
  await page.clock.setFixedTime(new Date('2026-11-12T10:00:00+04:00'));
  await loginAdmin(page);
  await page.getByTestId('nav-teachers').click();

  // The kafedras come weakest journal first: the demo's two unwritten lessons are in Elnur Bağırlı's.
  const kafedras = page.getByTestId('kafedra-summary');
  await expect(kafedras.locator('tbody tr').first()).toContainText('Dövlət-hüquq fənləri kafedrası', { timeout: 60000 });
  await kafedras.getByRole('button', { name: 'Dövlət-hüquq fənləri kafedrası' }).click();
  await expect(page.getByTestId('teacher-kafedra-filter')).toContainText('Dövlət-hüquq fənləri kafedrası');

  // The teachers with unwritten journals first.
  const summary = page.getByTestId('teacher-summary');
  await summary.getByRole('button', { name: /^Yazılmayıb/ }).click();
  const first = summary.locator('tbody tr').first();
  await expect(first).toContainText('Elnur Bağırlı');
  await first.getByRole('button', { name: 'Elnur Bağırlı: müəllimin kartı' }).click();

  const card = page.getByTestId('teacher-card');
  await expect(card.getByTestId('teacher-card-journal')).toContainText(/\d+(\.\d)?%/);
  await expect(card.getByTestId('teacher-card-missing').locator('li')).toHaveCount(2);
  await expect(card.getByTestId('teacher-card-grades').locator('li')).toHaveCount(11);
  await expect(card.getByTestId('teacher-card-week')).toContainText('akademik saat');

  // An unwritten lesson opens in the journals' viewer, on its platoon and subject.
  await card.getByTestId('teacher-card-missing').getByRole('button', { name: /jurnalda aç$/ }).first().click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'journals');
  await expect(page.getByTestId('journal-viewer-summary')).toContainText('kursant');

  // The card's week button opens the timetable on the teacher.
  await page.getByTestId('nav-teachers').click();
  await page.getByPlaceholder('Müəllim, kafedra və ya fənn...').fill('Bağırlı');
  await summary.getByRole('button', { name: 'Elnur Bağırlı: müəllimin kartı' }).click();
  await page.getByTestId('teacher-card-schedule').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'schedule');
  await expect(page.getByTestId('schedule-teacher-input')).toHaveValue('Elnur Bağırlı');
});
