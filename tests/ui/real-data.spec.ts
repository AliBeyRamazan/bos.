import { test, expect, type Page } from '@playwright/test';
import { dismissRequestPopups } from './popup';

// The schedule project's real data in the demo (its timetable with MTP topics, its calendar, the
// MTP hours) and the pages built on it.
async function loginAdmin(page: Page) {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 30000 });
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginAdmin(page);
});

test('the academic calendar shows on the home page, in a week of the timetable and in İdarəetmə', async ({ page }) => {
  await expect(page.getByTestId('upcoming-events')).toContainText('Akademik təqvim');
  await page.getByTestId('nav-management').click();
  await page.getByRole('group', { name: 'İdarəetmə bölmələri' }).getByRole('button', { name: 'Akademik təqvim' }).click();
  const calendar = page.getByTestId('calendar-overview');
  await expect(calendar).toContainText('Andiçmə mərasimi');
  await expect(calendar).toContainText('Səhra təlimi');
  await expect(calendar).toContainText('Dərs keçirilməyən gün');
});

test('Hesabatlar compares the MTP hours with the timetable', async ({ page }) => {
  await page.getByTestId('nav-reports').click();
  await page.getByRole('button', { name: 'Tədris planı' }).click();
  const table = page.getByTestId('curriculum-table');
  await expect(table).toContainText('Hüquq nəzəriyyəsi', { timeout: 30000 });
  await expect(page.getByTestId('curriculum-figures')).toContainText('/ 16');
  await page.getByRole('group', { name: 'Kurs' }).getByRole('button', { name: '4-cü kurs' }).click();
  await expect(table.locator('tbody tr').first()).toBeVisible();
});

test('admission alerts tell which cadets can no longer reach the grades', async ({ page }) => {
  await page.getByTestId('nav-alerts').click();
  const list = page.getByTestId('notifications-admission');
  await expect(list).toContainText('dərs qalıb', { timeout: 60000 });
  await list.getByRole('button', { name: 'İmkan yoxdur' }).click();
  await expect(list.locator('tbody tr').first()).toContainText('İmkan yoxdur');
});

test('the cadet search sums up what it found and narrows to the risk group', async ({ page }) => {
  await page.getByTestId('nav-student-search').click();
  await expect(page.getByTestId('student-search-figures')).toContainText('Risk qrupu');
  const lens = page.getByTestId('student-search-lens');
  const risk = lens.getByRole('button', { name: /^Risk qrupu/ });
  await expect(risk).toHaveText(/Risk qrupu [1-9]/, { timeout: 30000 });
  const count = (await risk.innerText()).replace(/\D/g, '');
  await risk.click();
  await expect(page.getByTestId('result-count')).toContainText(`${count} kursant tapıldı`);
});

test('the audit log shows its activity', async ({ page }) => {
  await page.getByTestId('nav-audit').click();
  await page.getByRole('button', { name: 'Bütün tarixçə' }).click();
  await expect(page.getByTestId('audit-activity')).toContainText('Günlər üzrə fəallıq');
});

test('a cadet\'s family situation is kept in the profile and marked in the search', async ({ page }) => {
  await page.getByTestId('nav-student-search').click();
  const lens = page.getByTestId('student-search-lens');
  await expect(lens.getByRole('button', { name: /^Sosial vəziyyət [1-9]/ })).toBeVisible({ timeout: 30000 });
  await page.getByRole('textbox', { name: 'Ad, soyad və ya vəsiqə nömrəsi' }).fill('AZ10001');
  await page.getByRole('row', { name: /Rzayev Tural/ }).getByRole('button', { name: /Rzayev Tural/ }).click();
  const card = page.getByTestId('family-card');
  await card.getByRole('button', { name: 'Düzəlt' }).click();
  await page.getByLabel('Ailə vəziyyəti').click();
  await page.getByRole('option', { name: 'Natamam ailə: atası yoxdur' }).click();
  await page.getByLabel('Himayə').click();
  await page.getByRole('option', { name: 'Əmisinin yanında' }).click();
  await card.getByRole('button', { name: 'Yadda saxla' }).click();
  await expect(card).toContainText('əmisinin himayəsində');
  await expect(page.getByTestId('family-badge')).toHaveText('Natamam ailə');
});

test('the timetable shows rooms with their load and the timetable\'s checks; a teacher\'s card has the plan', async ({ page }) => {
  await page.getByTestId('nav-schedule').click();
  await page.getByTestId('schedule-view-room').click();
  await expect(page.getByTestId('room-load')).toContainText('Mühazirə zalları', { timeout: 30000 });
  await expect(page.getByTestId('room-issues')).toBeVisible();
  await page.getByTestId('schedule-view-teacher').click();
  await page.getByTestId('nav-teachers').click();
  await page.getByRole('button', { name: /: müəllimin kartı/ }).first().click();
  await expect(page.getByTestId('teacher-card-plan')).toContainText('Taqımlarının MTP saatı', { timeout: 30000 });
});

test('a platoon shows its plan, coming events and the cadets that need social attention', async ({ page }) => {
  await page.getByTestId('nav-courses').click();
  await page.getByTestId('platoon-row-1').click();
  await expect(page.getByTestId('platoon-plan')).toContainText('saat keçilib', { timeout: 30000 });
  await page.getByTestId('platoon-cadets').getByRole('button', { name: /^Sosial vəziyyət/ }).click();
  await expect(page.getByTestId('platoon-cadets').locator('tbody tr').first()).toContainText(/Natamam ailə|Himayədə|Valideynsiz/);
});

test('a club notes its meetings and sets its members\' results beside their courses', async ({ page }) => {
  await page.getByTestId('nav-clubs').click();
  await page.getByRole('button', { name: /: ətraflı/ }).first().click();
  const details = page.getByTestId('club-details');
  await expect(details.getByTestId('club-results')).toContainText('digərləri', { timeout: 30000 });
  const sessions = details.getByTestId('club-sessions');
  const before = await sessions.locator('li').count();
  await sessions.getByRole('button', { name: 'Məşğələ qeyd et' }).click();
  await sessions.getByTestId('club-session-save').click();
  await expect(sessions.locator('ul').last().locator('li')).toHaveCount(Math.min(8, before + 1));
});

test('the archive compares the graduation years and prints a personal file', async ({ page, context }) => {
  await context.addInitScript(() => { window.print = () => undefined; });
  await page.getByTestId('nav-archive').click();
  await expect(page.getByTestId('graduate-years')).toContainText('2025', { timeout: 30000 });
  await page.locator('tbody tr').first().click();
  const [sheet] = await Promise.all([page.context().waitForEvent('page'), page.getByTestId('personal-file').click()]);
  await sheet.waitForLoadState();
  await expect(sheet.getByRole('heading', { name: 'ŞƏXSİ İŞ' })).toBeVisible();
  await expect(sheet.getByText('Kurslar üzrə nəticələr')).toBeVisible();
});
