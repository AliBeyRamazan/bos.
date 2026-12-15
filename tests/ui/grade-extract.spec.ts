import { test, expect, type Page } from '@playwright/test';
import { optionValues, pick } from './select-helpers';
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

test('the grade extract groups the platoon, filters by group and exports what is shown', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginAdmin(page);
  await page.getByTestId('nav-grades').click();
  await page.getByRole('button', { name: 'Qiymət çıxarışı', exact: true }).click();
  await pick(page.getByLabel('Qiymət çıxarışı dövrü'), 'half-year');
  const extract = page.getByTestId('grade-extract');
  await expect(extract).toContainText('24 kursant');

  // The weakest group comes first; a chip shows only its cadets.
  await expect(extract.locator('tbody tr').first()).toContainText('Qeyri-kafi');
  const failChip = extract.getByRole('button', { name: /^Qeyri-kafi \d+$/ });
  const failCount = Number((await failChip.innerText()).replace(/\D/g, ''));
  await failChip.click();
  await expect(extract.locator('tbody tr')).toHaveCount(failCount);
  await extract.getByRole('button', { name: /^Hamısı/ }).click();
  await expect(extract.locator('tbody tr')).toHaveCount(24);

  const download = page.waitForEvent('download');
  await extract.getByRole('button', { name: 'İxrac', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Excel faylı' }).click();
  expect((await download).suggestedFilename()).toBe('qiymet-cixarisi-1-kurs-1-taqim.xlsx');
});

test('the course and platoon stay chosen on all extracts, and a whole course can be shown', async ({ page }) => {
  // This scenario renders a whole course (543 cadets), rather than one platoon. Its final
  // report can still be loading at the default five-second assertion deadline on a busy laptop.
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginAdmin(page);
  await page.getByTestId('nav-grades').click();
  await page.getByRole('button', { name: 'Qiymət çıxarışı', exact: true }).click();
  const extract = page.getByTestId('grade-extract');
  await expect(extract).toContainText('24 kursant');

  // The export menu closes on a click elsewhere and on Escape.
  await extract.getByRole('button', { name: 'İxrac', exact: true }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.getByRole('heading', { name: 'Qiymətlər', exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await extract.getByRole('button', { name: 'İxrac', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);

  // The semester runs from the first lesson of the uploaded schedule.
  await pick(page.getByLabel('Qiymət çıxarışı dövrü'), 'half-year');
  // (1st course: the autumn timetable of the schedule project, 14.09 — 28.12).
  await expect(extract).toContainText('15.09.2026 — 29.12.2026');

  // Every platoon of the 1st course, with the platoon of each cadet.
  await pick(page.getByLabel('Qiymət çıxarışı taqımı'), '');
  await expect(extract).toContainText('543 kursant');
  await expect(extract.locator('thead')).toContainText('Taqım');

  // The choice is kept on the other extracts.
  await pick(page.getByLabel('Qiymət çıxarışı taqımı'), '3');
  await page.getByTestId('nav-attendance').click();
  await page.getByRole('button', { name: 'Davamiyyət çıxarışı', exact: true }).click();
  await expect(page.getByLabel('Davamiyyət çıxarışı taqımı')).toHaveAttribute('data-value', '3');
  const attendance = page.getByTestId('attendance-extract');
  await expect(attendance).toContainText('kursant');
  await pick(page.getByLabel('Davamiyyət çıxarışı taqımı'), '');
  await attendance.getByRole('tab', { name: 'Taqımlar' }).click();
  // One row per platoon of the 1st course (the list also offers each birləşmə whole).
  const platoons = (await optionValues(page.getByLabel('Davamiyyət çıxarışı taqımı'))).filter((value) => /^\d+$/.test(value)).length;
  expect(platoons).toBeGreaterThan(10);
  await expect(attendance.locator('tbody tr')).toHaveCount(platoons);
  await page.getByTestId('nav-free-work').click();
  await page.getByRole('button', { name: 'İşlərin çıxarışı', exact: true }).click();
  await expect(page.getByLabel('Sərbəst işlər taqımı')).toHaveAttribute('data-value', '');
  await expect(page.getByTestId('free-work')).toContainText('543 kursant', { timeout: 20_000 });
});
