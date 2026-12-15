import { test, expect, type Page } from '@playwright/test';

async function loginAdmin(page: Page) {
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginAdmin(page);
});

test('the attendance overview reads a course by subject and platoon, and a cell opens the extract', async ({ page }) => {
  await page.getByTestId('nav-attendance').click();
  await page.getByRole('group', { name: 'Kurs' }).getByRole('button', { name: '1-ci kurs' }).click();
  const heatmap = page.getByTestId('attendance-heatmap');
  await expect(heatmap).toContainText('İT: 21–22-ci taqımlar', { timeout: 60000 });
  await expect(page.getByTestId('attendance-overview-figures')).toContainText('Davamiyyət');
  await expect(page.getByTestId('absence-reasons')).toContainText('Qayıb (üzrsüz)');
  await expect(page.getByTestId('attendance-platoons')).toContainText('Birləşmə: 1–4-cü taqımlar');
  await expect(page.getByTestId('attendance-absentees').locator('tbody tr').first()).toBeVisible();

  await heatmap.getByRole('button', { name: /^3-cü taqım, / }).first().click();
  await expect(page.getByLabel('Davamiyyət çıxarışı taqımı')).toHaveAttribute('data-value', '3');
  await expect(page.getByTestId('attendance-extract')).toContainText('kursant');
});

test('the free works\' overview shows the hand-in, the questions\' difficulty and opens the works', async ({ page }) => {
  await page.getByTestId('nav-free-work').click();
  await page.getByRole('group', { name: 'Kurs' }).getByRole('button', { name: '1-ci kurs' }).click();
  const heatmap = page.getByTestId('free-work-heatmap');
  await expect(heatmap).toContainText('1–4-cü taqımlar', { timeout: 60000 });
  await expect(page.getByTestId('free-work-platoons')).toContainText('təhvil');
  // Ten questions to a work, each with the share that answered it right.
  await expect(page.getByTestId('free-work-questions').locator('li')).toHaveCount(10);

  await heatmap.getByRole('button', { name: /^2-ci taqım, / }).first().click();
  await expect(page.getByLabel('Sərbəst işlər taqımı')).toHaveAttribute('data-value', '2');
  await expect(page.getByTestId('free-work')).toContainText('kursant');
});

test('the exams\' overview shows admission, pre-exam points and opens the midterm results', async ({ page }) => {
  await page.getByTestId('nav-exams').click();
  await page.getByRole('group', { name: 'Kurs' }).getByRole('button', { name: '1-ci kurs' }).click();
  const heatmap = page.getByTestId('exams-heatmap');
  await expect(heatmap).toContainText('İT: 21–22-ci taqımlar', { timeout: 60000 });
  await expect(page.getByTestId('exams-overview-figures')).toContainText('İmtahana buraxılış');
  await page.getByRole('button', { name: 'İmtahanaqədər bal' }).click();
  await expect(page.getByRole('button', { name: 'İmtahanaqədər bal' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('exams-midterms')).toBeVisible();
  await expect(page.getByTestId('exams-not-admitted').locator('tbody tr').first()).toBeVisible();

  await heatmap.getByRole('button', { name: /^1-ci taqım, / }).first().click();
  await expect(page.getByRole('heading', { name: 'Aralıq imtahanlar' })).toBeVisible();
  await expect(page.getByLabel('Aralıq imtahanı taqımı')).toHaveAttribute('data-value', '1');
});

test('lectures read by birləşmə in the journals, and the courses page lists platoons by birləşmə', async ({ page }) => {
  await page.getByTestId('nav-journals').click();
  const picker = page.getByTestId('journal-picker');
  await picker.getByRole('button', { name: /^1-ci kurs/ }).click();
  await expect(picker.getByRole('group', { name: 'Birləşmə: 1–4-cü taqımlar' })).toBeVisible();
  await expect(picker.getByRole('group', { name: 'İT ixtisası' })).toContainText('21-ci taqım');
  await picker.getByRole('button', { name: '1-ci taqım', exact: true }).click();
  await picker.getByRole('button', { name: /^Hüquq nəzəriyyəsi/ }).click();
  await page.getByRole('button', { name: /^Mühazirə/ }).click();
  const grid = page.getByTestId('journal-viewer-grid');
  await expect(grid.locator('h3')).toContainText('Birləşmə: 1–4-cü taqımlar');
  await expect(page.getByTestId('journal-viewer-summary')).toContainText('96 kursant');

  await page.getByTestId('nav-courses').click();
  await expect(page.getByTestId('platoon-group-heading').first()).toContainText('Birləşmə', { timeout: 60000 });
});
