import { test, expect } from '@playwright/test';

test('leadership reads a course\'s week for the leave and downloads it as a Word document', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });

  await page.getByTestId('nav-weekly').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'weekly');
  const figures = page.getByTestId('weekly-report-figures');
  await expect(figures).toContainText('Qeyri-kafi');
  await expect(figures).toContainText(/Kursantlar\s*\d+/, { timeout: 60000 });
  for (const group of ['qeyri-kafi', 'kafi', 'ela']) await expect(page.getByTestId(`weekly-group-${group}`)).toBeVisible();
  await expect(page.getByText('Normativlər (fiziki hazırlığın 4 kateqoriyası) sistemdə hələ yoxdur')).toBeVisible();

  // The week before: the dates move by seven days.
  const start = page.getByLabel('Həftənin başlanğıcı');
  const before = await start.inputValue();
  await page.getByRole('button', { name: 'Əvvəlki həftə' }).click();
  await expect(start).not.toHaveValue(before);

  const download = page.waitForEvent('download');
  await page.getByTestId('weekly-report-docx').click();
  expect((await download).suggestedFilename()).toMatch(/^heftelik-melumat_1-kurs_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.docx$/);
});
