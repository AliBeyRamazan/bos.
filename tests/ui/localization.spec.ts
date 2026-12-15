import { test, expect } from '@playwright/test';
import { dismissRequestPopups } from './popup';
import { pick } from './select-helpers';

test('the system kafedra is Azerbaijani in lists and search while filters keep its stored ID', async ({ page }) => {
  test.setTimeout(90000);
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
  await page.getByTestId('nav-management').click();
  const sections = page.getByRole('group', { name: 'İdarəetmə bölmələri' });
  await sections.getByRole('button', { name: 'Giriş hesabları', exact: true }).click();
  const table = page.getByTestId('accounts-table');
  await expect(table).toBeVisible();
  await pick(page.getByRole('combobox', { name: 'Hesabın kafedrası (filtr)' }), 'General');
  await expect(table).toContainText('AZ00001');
  await expect(table).not.toContainText('AZ00006');
  await expect(table).not.toContainText(/\bGeneral\b/);
  await expect(table).toContainText('Ümumi');

  await sections.getByRole('button', { name: 'Kafedralar və fənlər', exact: true }).click();
  const list = page.getByTestId('kafedra-list');
  await list.getByRole('textbox', { name: 'Kafedra və ya fənn axtar' }).fill('Ümumi');
  await list.getByRole('button').filter({ hasText: /^Ümumi/ }).click();
  await expect(page.getByTestId('kafedra-detail').getByRole('heading', { name: 'Ümumi', exact: true })).toBeVisible();
  await expect(list).not.toContainText(/\bGeneral\b/);
});
