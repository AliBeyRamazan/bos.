import { test, expect, type Page } from '@playwright/test';

async function login(page: Page, user: string, password: string) {
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill(user);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
  // The demo's pending requests open their popup over the home page, late on a busy machine.
  const popup = page.getByRole('dialog', { name: 'Sorğu bildirişi' });
  try {
    await popup.waitFor({ timeout: 15000 });
    await popup.getByRole('button', { name: 'Bağla' }).click();
    await expect(popup).toHaveCount(0);
  } catch {
    // no popup
  }
}

test('leadership reads ADİAK and XDİAK by their full names, and its filters still find the data', async ({ page }) => {
  test.setTimeout(120000);
  await login(page, 'AZ00001', 'admin123');
  // The 1st platoon of the 1st course opens on its first subject, ADİAK.
  await page.getByTestId('nav-exams').click();
  await page.getByRole('button', { name: 'Aralıq imtahanlar', exact: true }).click();
  await expect(page.getByLabel('Aralıq imtahanı fənni')).toHaveText(/Azərbaycan dilində işgüzar və akademik kommunikasiya/);
  await expect(page.locator('main table tbody tr').first()).toBeVisible();
  await expect(page.getByTestId('main-content')).not.toContainText('ADİAk');

  // Chosen by its full name, XDİAK still finds the platoon's grades.
  await page.getByTestId('nav-grades').click();
  await page.getByRole('button', { name: 'Qiymət çıxarışı', exact: true }).click();
  await page.getByLabel('Qiymət çıxarışı fənni').click();
  await page.getByRole('listbox').locator('[role="option"]').filter({ hasText: 'Xarici dildə işgüzar və akademik kommunikasiya' }).first().click();
  await expect(page.getByTestId('grade-extract')).toContainText('24 kursant');
});

test('an inspector keeps the abbreviations', async ({ page }) => {
  test.setTimeout(120000);
  await login(page, 'AZ00002', 'demo1234');
  await page.getByTestId('nav-exams').click();
  await page.getByRole('button', { name: 'Aralıq imtahanlar', exact: true }).click();
  await expect(page.getByLabel('Aralıq imtahanı fənni')).toHaveText(/ADİAk/);
  await expect(page.getByTestId('main-content')).not.toContainText('işgüzar və akademik kommunikasiya');
});
