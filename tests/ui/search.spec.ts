import { test, expect, type Page } from '@playwright/test';
import { pick } from './select-helpers';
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

test('the cadet search finds as you type, sorts by score and exports the list', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginAdmin(page);
  await page.getByTestId('nav-student-search').click();
  await expect(page.getByTestId('result-count')).toContainText('1906 kursant tapıldı');

  // Typing searches without a button.
  await page.getByPlaceholder('Ad, soyad və ya vəsiqə nömrəsi').fill('Rzayev');
  await expect(page.getByTestId('result-count')).not.toContainText('1906');
  await page.getByRole('button', { name: 'Axtarışı təmizlə' }).click();
  await expect(page.getByTestId('result-count')).toContainText('1906');

  // The weakest first by the 100-point average.
  await pick(page.getByLabel('Kurs', { exact: true }), '1');
  await pick(page.getByLabel('Taqım', { exact: true }), '1');
  await expect(page.getByTestId('result-count')).toContainText('24 kursant tapıldı');
  await page.getByRole('button', { name: /Orta bal \(100\)/ }).click();
  const scores = async () => (await page.locator('tbody tr td:nth-child(4)').allInnerTexts()).map(Number);
  let values = await scores();
  expect(values).toEqual([...values].sort((a, b) => b - a));
  await page.getByRole('button', { name: /Orta bal \(100\)/ }).click();
  values = await scores();
  expect(values).toEqual([...values].sort((a, b) => a - b));

  // The list downloads; a row opens the profile.
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'İxrac', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Excel faylı' }).click();
  expect((await download).suggestedFilename()).toBe('kursantlar.xlsx');
  await page.locator('tbody tr').first().click();
  await expect(page.getByRole('dialog').getByRole('tab', { name: 'İmtahanlar' })).toBeVisible();
});
