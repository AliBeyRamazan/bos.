import { test, expect, type Page } from '@playwright/test';
import { pick } from './select-helpers';
import { dismissRequestPopups } from './popup';

async function loginAdmin(page: Page) {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
}

test('the grades\' overview reads a course by subject and platoon, birləşmələr and the İT platoons apart', async ({ page }) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginAdmin(page);
  await page.getByTestId('nav-grades').click();
  await page.getByRole('group', { name: 'Kurs' }).getByRole('button', { name: '1-ci kurs' }).click();

  const heatmap = page.getByTestId('grade-heatmap');
  await expect(heatmap).toContainText('1–4-cü taqımlar', { timeout: 60000 });
  // The İT platoons of the 1st course (21, 22) have their own curriculum, marked [İT].
  await expect(heatmap).toContainText('İT: 21–22-ci taqımlar');
  await expect(heatmap).toContainText('İT ixtisası fənləri');
  await expect(page.getByTestId('platoon-bars')).toContainText('Birləşmə: 5–8-ci taqımlar');
  await expect(page.getByTestId('grade-trend')).toBeVisible();

  // A cell opens the extract of its platoon and subject.
  await heatmap.getByRole('button', { name: /^1-ci taqım, / }).first().click();
  const extract = page.getByTestId('grade-extract');
  await expect(extract).toContainText('24 kursant');
  await expect(page.getByLabel('Qiymət çıxarışı taqımı')).toHaveAttribute('data-value', '1');
});

test('the extract reads a birləşmə and the İT platoons, by either group rule, a cadet\'s grades opening on a click', async ({ page }) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginAdmin(page);
  await page.getByTestId('nav-grades').click();
  await page.getByRole('button', { name: 'Qiymət çıxarışı', exact: true }).click();
  await pick(page.getByLabel('Qiymət çıxarışı kursu'), '1');
  await pick(page.getByLabel('Qiymət çıxarışı dövrü'), 'half-year');

  // A birləşmə: its four platoons together, each platoon's average beside the others'.
  await pick(page.getByLabel('Qiymət çıxarışı taqımı'), 'b:1,2,3,4');
  const extract = page.getByTestId('grade-extract');
  await expect(extract).toContainText('96 kursant');
  await expect(extract.locator('thead')).toContainText('Taqım');
  await expect(page.getByTestId('grade-extract-unit')).toContainText('Birləşmə: 1-ci taqım, 2-ci taqım, 3-cü taqım, 4-cü taqım');
  await expect(page.getByTestId('platoon-bars').locator('li')).toHaveCount(4);

  // By the average fewer cadets are qeyri-kafi than by the lowest grade.
  const failCount = async () => Number((await extract.getByRole('button', { name: /^Qeyri-kafi \d+$/ }).innerText()).replace(/\D/g, ''));
  const byLowest = await failCount();
  await extract.getByRole('button', { name: 'Orta qiymətə görə' }).click();
  await expect.poll(failCount).toBeLessThan(byLowest);

  // A cadet's grades open under the line.
  await extract.getByTestId('grade-row-toggle').first().click();
  await expect(extract.getByTestId('grade-row-details')).toHaveCount(1);

  // The İT platoons together.
  await pick(page.getByLabel('Qiymət çıxarışı taqımı'), 'it:21,22');
  await expect(page.getByTestId('grade-extract-unit')).toContainText('İT ixtisası taqımları: 21-ci taqım, 22-ci taqım');
  await expect(extract.locator('tbody tr').first()).toContainText('İT');
});
