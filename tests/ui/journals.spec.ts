import { test, expect, type Page } from '@playwright/test';

async function loginAdmin(page: Page) {
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
}

test('leadership picks a journal by tiles and reads the subject\'s figures and the last two weeks', async ({ page }) => {
  test.setTimeout(120000);
  await loginAdmin(page);
  await page.getByTestId('nav-journals').click();
  // Course, platoon and subject without drop-downs.
  const picker = page.getByTestId('journal-picker');
  await picker.getByRole('button', { name: /^1-ci kurs/ }).click();
  await picker.getByRole('button', { name: '1-ci taqım', exact: true }).click();
  await picker.getByRole('button', { name: /^Hüquq nəzəriyyəsi/ }).click();
  const graded = page.getByRole('button', { name: /^Qiymət jurnalı/ });
  if (await graded.count()) await graded.first().click();
  const summary = page.getByTestId('journal-viewer-summary');
  await expect(summary).toContainText('24 kursant');
  await expect(summary).toContainText(/orta qiymət \d+\.\d/);
  await expect(summary).toContainText(/davamiyyət \d+(\.\d)?%/);

  // The overview of held lessons opens with the last two weeks by day.
  await page.getByRole('button', { name: 'Dərslərin icmalı', exact: true }).click();
  await expect(page.getByTestId('lessons-by-day')).toContainText('Son iki həftə');
  await expect(page.getByTestId('held-lessons').locator('tbody tr').first()).toBeVisible();
});
