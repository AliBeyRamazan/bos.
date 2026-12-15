import { createUnfilledDemoLessons } from './demo-fixtures';
import { test, expect, type Page } from '@playwright/test';
import { dismissRequestPopups } from './popup';

async function signIn(page: Page, user: string, password: string, withMissingLessons = false) {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  if (withMissingLessons) await createUnfilledDemoLessons(page);
  await page.getByTestId('login-user').fill(user);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
}

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Çıxış' }).click();
  await expect(page.getByTestId('login-form')).toBeVisible();
}

const demoSaved = (page: Page) => expect.poll(() => page.evaluate(() => (window as unknown as { __DEMO_UNSAVED__?: () => boolean }).__DEMO_UNSAVED__?.() ?? false), { timeout: 60000 }).toBe(false);

test('a teacher reads the week in "Dərs cədvəlim" and opens a lesson in the journal', async ({ page }) => {
  await signIn(page, 'AZ00006', 'demo1234', true);
  await page.getByTestId('nav-my-schedule').click();
  const week = page.getByTestId('my-schedule');
  await expect(week.getByTestId('my-schedule-day').first()).toBeVisible();
  await expect(week.getByTestId('my-schedule-day').filter({ hasText: 'bu gün' })).toContainText('Hüquq nəzəriyyəsi');

  // Last week's lessons: the one with an unwritten journal opens in it.
  await week.getByRole('button', { name: 'Əvvəlki həftə' }).click();
  const unwritten = week.getByTestId('my-schedule-day').getByText('Jurnal yazılmayıb').first();
  await expect(unwritten).toBeVisible();
  await week.getByTestId('my-schedule-day').locator('li').filter({ hasText: 'Jurnal yazılmayıb' }).first().getByRole('button', { name: 'Jurnalda aç' }).click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'journal');
});

test('anyone changes their own password; a wrong current one is refused', async ({ page }) => {
  await signIn(page, 'AZ00006', 'demo1234');
  await page.getByTestId('change-password-open').click();
  const dialog = page.getByTestId('change-password-dialog');
  await dialog.getByLabel('Hazırkı şifrə').fill('yanlış');
  await dialog.getByLabel('Yeni şifrə', { exact: true }).fill('Ferhad-2027');
  await dialog.getByLabel('Yeni şifrə bir daha').fill('Ferhad-2027');
  await dialog.getByTestId('change-password-submit').click();
  await expect(dialog.getByRole('alert')).toContainText('Hazırkı şifrə düz deyil');
  await dialog.getByLabel('Hazırkı şifrə').fill('demo1234');
  await dialog.getByTestId('change-password-submit').click();
  await expect(page.getByText('Şifrə dəyişdirildi', { exact: false })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  // The session goes on with the new token.
  await page.getByTestId('nav-my-requests').click();
  await expect(page.getByTestId('my-requests')).toBeVisible();
  await demoSaved(page);

  await signOut(page);
  await signIn(page, 'AZ00006', 'Ferhad-2027');
  await expect(page.getByTestId('nav-journal')).toBeVisible();
});

test('the course\'s inspector reminds a teacher of unwritten journals, and the teacher reads it in the journal', async ({ page }) => {
  test.setTimeout(120000);
  await signIn(page, 'AZ00002', 'demo1234', true);
  await page.getByTestId('nav-alerts').click();
  await page.locator('.notification-kind').filter({ hasText: 'Jurnal doldurulmayıb' }).click();
  await page.getByLabel('Xəbərdarlıqlarda axtarış').fill('Bağırlı');
  await expect(page.getByTestId('remind-one').first()).toBeVisible();
  await page.getByTestId('remind-all').click();
  await expect(page.getByText(/müəllimə \d+ dərs üzrə xatırlatma göndərildi/)).toBeVisible();
  await demoSaved(page);

  await signOut(page);
  await signIn(page, 'AZ00006', 'demo1234');
  await page.getByRole('button', { name: /^Xəbərdarlıqlar: / }).click();
  const list = page.getByRole('dialog', { name: 'Xəbərdarlıqların siyahısı' }).or(page.getByLabel('Xəbərdarlıqların siyahısı'));
  await expect(list.first()).toContainText('Jurnal xatırlatması');
  await expect(list.first()).toContainText('Əliyeva Nigar: bu dərslərin jurnalı yazılmayıb');
});
