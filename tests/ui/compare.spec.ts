import { test, expect } from '@playwright/test';
import { pick } from './select-helpers';

test('two courses or platoons compare side by side, the better figure marked', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
  await page.getByTestId('nav-courses').click();
  const compare = page.getByTestId('compare-units');
  await expect(compare).toContainText('1-ci kurs', { timeout: 60000 });
  await expect(compare).toContainText('Toplanmış bal (100)');
  await pick(compare.getByLabel('Müqayisənin ikinci tərəfi'), 't1-2');
  await expect(compare.locator('thead')).toContainText('1-ci kurs, 2-ci taqım');
  await expect(compare.locator('td.font-bold').first()).toBeVisible();
});
