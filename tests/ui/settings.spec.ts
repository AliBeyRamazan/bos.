import { test, expect, type Page } from '@playwright/test';
import { editManagement } from './select-helpers';
import { dismissRequestPopups } from './popup';

async function openSettings(page: Page) {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
  await page.getByTestId('nav-management').click();
  await page.getByRole('group', { name: 'İdarəetmə bölmələri' }).getByRole('button', { name: 'Tənzimləmələr' }).click();
  await expect(page.getByTestId('management-settings')).toBeVisible();
}

test('the academy\'s settings are changed on the site: refused when they make no sense, in force at once when saved', async ({ page }) => {
  test.setTimeout(120000);
  await openSettings(page);
  // Read only until "Redaktə et".
  await expect(page.getByLabel('Buraxılma üçün bal')).toBeDisabled();
  await editManagement(page);

  // Lessons that overlap are refused, with the reason, and nothing changes.
  await page.getByLabel('2-ci dərsin başlanğıcı').fill('10:00');
  await page.getByTestId('settings-save').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Dərs saatları ardıcıl olmalıdır' })).toBeVisible();
  await page.getByTestId('settings-cancel').click();
  await expect(page.getByLabel('2-ci dərsin başlanğıcı')).toHaveValue('10:35');

  // A new admission rule is in force on the warnings at once.
  await page.getByLabel('Buraxılma üçün bal').fill('20');
  await page.getByLabel('Hesabatı imzalayan').fill('Tədris şöbəsinin rəisi, polis polkovniki A. Əliyev');
  await page.getByTestId('settings-save').click();
  await expect(page.getByText('Tənzimləmələr yadda saxlanıldı')).toBeVisible();
  await page.getByTestId('nav-alerts').click();
  await expect(page.getByTestId('notifications-workspace')).toContainText('ən azı 20 imtahanaqədər bal', { timeout: 20000 });

  // The change is in the audit log with what it was.
  await page.getByTestId('nav-audit').click();
  await page.getByRole('button', { name: 'Bütün tarixçə', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: 'Tənzimləmələr dəyişdirildi' }).first();
  await expect(row).toContainText('Akademiyanın tənzimləmələri');
  await row.getByRole('button', { name: /təfərrüat/ }).click();
  await expect(page.getByTestId('main-content')).toContainText('17 bal, 3 qiymət');
  await expect(page.getByTestId('main-content')).toContainText('20 bal, 3 qiymət');
});
