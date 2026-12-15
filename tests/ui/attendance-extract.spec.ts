import { test, expect, type Page } from '@playwright/test';
import { dismissRequestPopups } from './popup';

async function loginAdmin(page: Page) {
  // The request popup can open a moment after the dashboard; close it whenever it gets in the way.
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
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

test('the attendance extract shows the worst attendance first and switches between views', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginAdmin(page);
  await page.getByTestId('nav-attendance').click();
  await page.getByRole('button', { name: 'Davamiyyət çıxarışı', exact: true }).click();
  const extract = page.getByTestId('attendance-extract');
  await expect(extract).toContainText('24 kursant');
  await expect(extract.locator('tbody tr')).toHaveCount(24);

  // Cadets with the lowest attendance first.
  const rates = (await extract.locator('tbody tr td:last-child').allInnerTexts()).map((text) => Number(text.replace('%', '')));
  expect(rates).toEqual([...rates].sort((a, b) => a - b));

  // Only cadets with an unexcused absence.
  await extract.getByRole('button', { name: /^Qayıb \d+$/ }).click();
  const absences = (await extract.locator('tbody tr td:nth-child(4)').allInnerTexts()).map(Number);
  expect(absences.every((value) => value > 0)).toBe(true);

  await extract.getByRole('tab', { name: 'Fənlər' }).click();
  await expect(extract.locator('thead')).toContainText('Fənn');
  await extract.getByRole('tab', { name: 'Günlər' }).click();
  await expect(extract.locator('thead')).toContainText('Tarix');

  const download = page.waitForEvent('download');
  await extract.getByRole('button', { name: 'İxrac', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Excel faylı' }).click();
  expect((await download).suggestedFilename()).toBe('davamiyyet-cixarisi-1-kurs-1-taqim.xlsx');
});
