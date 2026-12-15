import { test, expect } from '@playwright/test';
import { editManagement, openCadets } from './select-helpers';
import { dismissRequestPopups } from './popup';

test('"Yeni tədris ili" shows what moving the courses up does and asks about each inspector; not twice a year', async ({ page }) => {
  test.setTimeout(120000);
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
  await page.getByTestId('nav-management').click();
  await openCadets(page);
  await editManagement(page);
  await page.getByTestId('promotion-open').click();
  const dialog = page.getByTestId('promotion-dialog');
  const courses = dialog.getByTestId('promotion-courses');
  // The 4th course graduates; the others move up with their platoons; a new 1st course comes.
  const now = (course: string) => courses.getByRole('row').filter({ has: page.getByRole('cell', { name: course, exact: true }) });
  await expect(now('4-cü kurs')).toContainText('Məzun');
  await expect(now('1-ci kurs')).toContainText('2-ci kurs (taqımları ilə)');
  await expect(courses).toContainText('Yeni qəbul');
  // Each of the four inspectors is decided on.
  const inspectors = dialog.getByTestId('promotion-inspectors');
  await expect(inspectors.getByRole('radiogroup')).toHaveCount(4);
  await inspectors.getByRole('radiogroup').first().getByRole('radio', { name: 'Kursu ilə keçir' }).click();
  await expect(inspectors.getByRole('radiogroup').first().getByRole('radio', { name: 'Kursu ilə keçir' })).toHaveAttribute('aria-checked', 'true');
  // The demo's courses already moved up this year: a second move is refused.
  await expect(dialog.getByRole('alert')).toContainText('artıq keçirilib');
  await expect(dialog.getByTestId('promotion-run')).toBeDisabled();
});
