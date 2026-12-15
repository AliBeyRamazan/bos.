import { test, expect, type Page } from '@playwright/test';
import { editManagement, openCadets } from './select-helpers';
import { dismissRequestPopups } from './popup';

// Leadership demo account; the request popup may open a moment after the dashboard.
async function loginAdmin(page: Page) {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
}

test('an expired session asks for the password and keeps the screen and what was typed', async ({ page }) => {
  await loginAdmin(page);
  await page.getByTestId('nav-student-search').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'student-search');
  const search = page.getByPlaceholder('Ad, soyad və ya vəsiqə nömrəsi');

  // The token runs out while the user is working.
  await page.evaluate(() => sessionStorage.setItem('auth_token', 'demo.expired'));
  await search.fill('Yazılmış mətn');
  await search.press('Enter');

  const dialog = page.getByTestId('session-expired-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Pasport ID')).toHaveValue('AZ00001');
  // Escape and clicks outside do not close it.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();

  // A wrong password is reported inside the dialog; the user stays signed in to the screen.
  await dialog.getByLabel('Şifrə', { exact: true }).fill('sehv-parol');
  await dialog.getByRole('button', { name: 'Yenidən daxil ol' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(page.getByTestId('login-screen')).toHaveCount(0);

  await dialog.getByLabel('Şifrə', { exact: true }).fill('admin123');
  await dialog.getByRole('button', { name: 'Yenidən daxil ol' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'student-search');
  await expect(search).toHaveValue('Yazılmış mətn');
});

test('signing out from the expired-session dialog returns to the login screen', async ({ page }) => {
  await loginAdmin(page);
  await page.evaluate(() => sessionStorage.setItem('auth_token', 'demo.expired'));
  // Opening a section asks the server; a request of the home page still under way may meet the
  // expired token first, and then the dialog is already over the menu.
  await page.getByTestId('nav-student-search').click({ timeout: 5000 }).catch(() => undefined);
  const dialog = page.getByTestId('session-expired-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Çıxış' }).click();
  await expect(page.getByTestId('login-screen')).toBeVisible();
});

test('a cadet file with too many rows is refused, empty trailing lines are not counted', async ({ page }) => {
  await loginAdmin(page);
  await page.getByTestId('nav-management').click();
  await openCadets(page);
  await editManagement(page);
  await page.getByRole('button', { name: 'Siyahını fayldan idxal et' }).click();
  const dialog = page.getByRole('dialog');
  const input = dialog.getByLabel('Kursant siyahısı faylı');

  const header = 'Soyadı;Adı;Vəsiqə nömrəsi';
  const tooMany = [header, ...Array.from({ length: 10_001 }, (_, index) => `Soyad${index};Ad;AZ${String(10_000 + index).slice(-5)}`)].join('\n');
  await input.setInputFiles({ name: 'boyuk.csv', mimeType: 'text/csv', buffer: Buffer.from(tooMany) });
  await expect(dialog.getByRole('alert')).toContainText('sətirdən çox');

  const padded = [header, 'Hüseynli;Orxan;AZ77701', ...Array.from({ length: 20_000 }, () => ';;')].join('\n');
  await input.setInputFiles({ name: 'bos-setirler.csv', mimeType: 'text/csv', buffer: Buffer.from(padded) });
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.getByRole('row').filter({ hasText: 'Hüseynli' }).first()).toBeVisible();
});

test('three minutes before the idle limit the page warns, and "Davam et" continues the session', async ({ page }) => {
  await page.clock.install();
  await loginAdmin(page);
  await page.getByTestId('nav-student-search').click();
  const search = page.getByPlaceholder('Ad, soyad və ya vəsiqə nömrəsi');
  await search.fill('Yazılmış mətn');

  // Leadership is idle for 30 minutes at most: 28 quiet minutes later the warning shows.
  await page.clock.fastForward('28:00');
  const warning = page.getByTestId('session-warning-dialog');
  await expect(warning).toBeVisible();
  await expect(search).toHaveValue('Yazılmış mətn');

  await warning.getByTestId('session-continue').click();
  await expect(warning).toHaveCount(0);
  // The counting started again: two quiet minutes more are not a warning, 27 are.
  await page.clock.fastForward('02:00');
  await expect(warning).toHaveCount(0);
  await page.clock.fastForward('26:00');
  await expect(warning).toBeVisible();

  // Left alone, the session ends and the sign-in dialog opens over the same screen.
  await page.clock.fastForward('04:00');
  await expect(page.getByTestId('session-expired-dialog')).toBeVisible();
  await expect(search).toHaveValue('Yazılmış mətn');
});
