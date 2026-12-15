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

test('free works show one row per cadet, the weakest first, and every work with its answers', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginAdmin(page);
  await page.getByTestId('nav-free-work').click();
  await page.getByRole('button', { name: 'İşlərin çıxarışı', exact: true }).click();
  const panel = page.getByTestId('free-work');
  await expect(panel).toContainText('24 kursant');
  await expect(panel.locator('tbody tr')).toHaveCount(24);
  await page.screenshot({ path: 'test-results/free-work-students.png', fullPage: true });

  // Cadets with the lowest average first.
  const averages = (await panel.locator('tbody tr td:last-child').allInnerTexts()).map(Number);
  expect(averages).toEqual([...averages].sort((a, b) => a - b));

  // One subject: a single score column.
  await pick(page.getByLabel('Sərbəst işlər fənni'), { index: 1 });
  await expect(panel.locator('thead th')).toHaveCount(3);

  // Only cadets with a work of 0–4.
  await pick(page.getByLabel('Sərbəst işlər fənni'), '');
  const weak = panel.getByRole('button', { name: /^Qeyri-kafi \d+$/ });
  if (await weak.isEnabled()) {
    await weak.click();
    // Each of them has a score of 0–4 in some subject.
    for (const row of await panel.locator('tbody tr').all()) {
      const scores = (await row.locator('td span.rounded.border').allInnerTexts()).map(Number);
      expect(scores.some((value) => Math.round(value) <= 4)).toBe(true);
    }
    await panel.getByRole('button', { name: 'Hamısı' }).click();
  }

  // Every work: ten answers as squares and the score out of 10.
  await panel.getByRole('tab', { name: 'Bütün işlər' }).click();
  await expect(panel.locator('thead')).toContainText('Cavablar');
  const firstRow = panel.locator('tbody tr').first();
  await expect(firstRow.locator('td:nth-child(3) [title]')).toHaveCount(10);
  await page.screenshot({ path: 'test-results/free-work-works.png', fullPage: true });

  // Another platoon reloads the list.
  await pick(page.getByLabel('Sərbəst işlər taqımı'), '2');
  await expect(page.getByLabel('Sərbəst işlər taqımı')).toHaveAttribute('data-value', '2');
  await expect(panel).not.toContainText('Yüklənir');
});
