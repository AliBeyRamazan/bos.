import { test, expect, type Page } from '@playwright/test';
import { editManagement } from './select-helpers';
import { buildXlsx } from '../../backend/src/services/xlsx';
import { dismissRequestPopups } from './popup';

async function openAccounts(page: Page) {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
  await page.getByTestId('nav-management').click();
  await editManagement(page);
  await page.getByRole('group', { name: 'İdarəetmə bölmələri' }).getByRole('button', { name: 'Giriş hesabları', exact: true }).click();
  await expect(page.getByTestId('accounts-table')).toBeVisible({ timeout: 20000 });
}

test('a staff list becomes accounts: checked row by row, kafedras matched, the login sheet downloaded', async ({ page }) => {
  test.setTimeout(120000);
  await openAccounts(page);
  const file = await buildXlsx([{ name: 'Siyahı', rows: [
    ['Kafedra əməkdaşlarının siyahısı'],
    ['№', 'Soyadı, adı, atasının adı', 'Pasport ID', 'Kafedra', 'Vəzifə', 'Rütbə'],
    [1, 'Səfərov Orxan Elçin oğlu', 'az71001', 'Dillər', 'Müəllim', 'Polis leytenantı'],
    [2, 'Nəbiyeva Leyla Kamran qızı', 'AZ71002', 'Hərbi tibb kafedrası', 'Baş müəllim', ''],
    [3, 'Rüstəmov Kamal Vüqar oğlu', 'AZ00006', 'Humanitar fənlər kafedrası', 'Müəllim', ''],
  ] }]);
  await page.getByTestId('accounts-import-open').click();
  const dialog = page.getByTestId('accounts-import-dialog');
  await dialog.getByLabel('Hesablar faylı').setInputFiles({ name: 'emekdaslar.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(file) });
  const rows = dialog.getByTestId('accounts-import-rows');
  // "Dillər" is the existing "Dillər kafedrası"; the unknown kafedra and the taken passport ID are told.
  await expect(rows.getByRole('row').filter({ hasText: 'Səfərov Orxan' })).toContainText('faylda: Dillər');
  await expect(rows.getByRole('row').filter({ hasText: 'Nəbiyeva Leyla' })).toContainText('Kafedra tapılmadı');
  await expect(rows.getByRole('row').filter({ hasText: 'Rüstəmov Kamal' })).toContainText('artıq sistemdə var');
  await dialog.getByText('Faylda olan yeni kafedraları yarat').click();
  await expect(rows.getByRole('row').filter({ hasText: 'Nəbiyeva Leyla' })).toContainText('yeni kafedra yaradılacaq');
  const download = page.waitForEvent('download');
  await dialog.getByTestId('accounts-import-submit').click();
  await expect(dialog.getByTestId('accounts-import-done')).toContainText('2 hesab yaradıldı. Yeni kafedralar: Hərbi tibb kafedrası.');
  expect((await download).suggestedFilename()).toMatch(/^giris-melumatlari_\d{4}-\d{2}-\d{2}\.xlsx$/);
  await page.keyboard.press('Escape');

  await page.getByRole('textbox', { name: 'Hesablarda axtarış' }).fill('AZ71001');
  const row = page.getByTestId('accounts-table').locator('tbody tr').first();
  await expect(row).toContainText('Səfərov Orxan');
  await expect(row).toContainText('Dillər kafedrası');
  await expect(row).toContainText('heç vaxt');
});

test('an account\'s card changes its role and courses, makes a password and ends its sessions', async ({ page }) => {
  test.setTimeout(120000);
  await openAccounts(page);
  await page.getByRole('textbox', { name: 'Hesablarda axtarış' }).fill('AZ00006');
  await page.getByTestId('accounts-table').locator('tbody tr').first().click();
  const card = page.getByTestId('account-panel');
  await expect(card).toContainText('Son əməliyyatlar');
  await card.getByRole('radio', { name: 'İnspektor' }).click();
  await card.getByTestId('assign-course-3').click();
  await card.getByRole('button', { name: 'Səlahiyyəti saxla' }).click();
  await expect(page.getByText('Səlahiyyət yeniləndi')).toBeVisible();
  await expect(card).toContainText('İnspektor');
  await card.getByRole('button', { name: 'Şifrə yarat' }).click();
  const password = await card.getByLabel('Hesabın yeni şifrəsi').inputValue();
  expect(password).toMatch(/^[A-Za-z2-9]{5}-[A-Za-z2-9]{5}$/);
  await card.getByRole('button', { name: 'Giriş məlumatlarını saxla' }).click();
  await expect(page.getByText(/Giriş məlumatları yeniləndi/)).toBeVisible();
  await card.getByTestId('account-end-sessions').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sessiyaları bağla' }).click();
  await expect(page.getByText('Hesabın sessiyaları bağlandı')).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  // The new password signs the account in, now as an inspector.
  await page.getByRole('button', { name: 'Çıxış' }).click();
  await page.getByTestId('login-user').fill('AZ00006');
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
});

test('a kafedra shows its subjects and teachers from the timetable; a subject is added and moved to another kafedra', async ({ page }) => {
  test.setTimeout(120000);
  await openAccounts(page);
  await page.getByRole('group', { name: 'İdarəetmə bölmələri' }).getByRole('button', { name: 'Kafedralar və fənlər', exact: true }).click();
  const detail = page.getByTestId('kafedra-detail');
  await page.getByTestId('kafedra-list').getByRole('button', { name: /^Dövlət-hüquq fənləri kafedrası/ }).click();
  const subjects = detail.getByTestId('kafedra-subjects');
  // The demo teacher's subject: its MTP hours, its platoons and lessons, its teachers.
  // In the edit mode a subject's name is a field: the row is found by it.
  const theory = subjects.getByRole('row').filter({ has: page.getByRole('textbox', { name: 'Hüquq nəzəriyyəsi: ad' }) });
  await expect(theory).toContainText('1-ci kurs: 86 saat');
  await expect(theory).toContainText('Bağırlı Elnur');

  await detail.getByRole('textbox', { name: 'Yeni fənnin adı' }).fill('Hüquq etikası');
  await detail.getByRole('button', { name: 'Fənn', exact: true }).click();
  await expect(page.getByText('Hüquq etikası əlavə edildi')).toBeVisible();
  const ethics = subjects.getByRole('row').filter({ has: page.getByRole('textbox', { name: 'Hüquq etikası: ad' }) });
  await expect(ethics).toContainText('cədvəldə yoxdur');
  await ethics.getByRole('combobox', { name: 'Hüquq etikası: kafedra' }).click();
  await page.getByRole('option', { name: 'Humanitar fənlər kafedrası' }).click();
  await expect(page.getByText('Hüquq etikası: Humanitar fənlər kafedrası')).toBeVisible();
  await expect(subjects.getByRole('textbox', { name: 'Hüquq etikası: ad' })).toHaveCount(0);
  await page.getByTestId('kafedra-list').getByRole('button', { name: /^Humanitar fənlər kafedrası/ }).click();
  await expect(subjects.getByRole('textbox', { name: 'Hüquq etikası: ad' })).toBeVisible();

  // A teacher of the kafedra opens the same account card as in "Giriş hesabları".
  await detail.getByRole('button', { name: /^Müəllimlər/ }).click();
  await detail.getByTestId('kafedra-teachers').locator('tbody tr').first().click();
  await expect(page.getByTestId('account-panel')).toContainText('Səlahiyyət');
});

test('İdarəetmə opens on the overview: the figures, who is signed in, failed sign-ins, and signals that open the list they count', async ({ page }) => {
  test.setTimeout(120000);
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
  await page.getByTestId('nav-management').click();
  const security = page.getByTestId('overview-security');
  await expect(security).toContainText('Son 24 saatda uğursuz giriş:');
  // Yesterday's seeded failure is inside the last 24 hours during the morning.
  const previousFailures = Number((await security.innerText()).match(/Son 24 saatda uğursuz giriş: (\d+)/)![1]);
  await page.getByRole('button', { name: 'Çıxış', exact: true }).click();
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('yanlis-parol-1');
  await page.getByTestId('login-submit').click();
  await expect(page.getByRole('alert').filter({ hasText: 'şifrə yanlışdır' })).toBeVisible();
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
  await page.getByTestId('nav-management').click();

  const overview = page.getByTestId('management-overview');
  // Leadership, four inspectors and the 128 teachers of the schedule project.
  await expect(overview.getByTestId('overview-figure').first()).toContainText('133', { timeout: 20000 });
  await expect(overview.getByTestId('overview-figure').first()).toContainText('128 müəllim · 4 inspektor · 1 rəhbərlik');
  await expect(page.getByTestId('overview-online')).toContainText('Daanov Canpolad');
  await expect(page.getByTestId('overview-security')).toContainText(`Son 24 saatda uğursuz giriş: ${previousFailures + 1}`);
  await expect(page.getByTestId('overview-security')).toContainText('AZ00001');
  await expect(page.getByTestId('overview-database')).toContainText('Demo rejimi');

  const idle = overview.getByTestId('overview-signal').filter({ hasText: '30 gündən çox girişsiz hesab' });
  const count = await idle.getByTestId('overview-signal-value').innerText();
  expect(Number(count)).toBeGreaterThan(0);
  await idle.click();
  await expect(page).toHaveURL(/bolme=login/);
  await expect(page.getByTestId('accounts-table')).toBeVisible();
  await expect(page.getByText(`${count} hesab`, { exact: true })).toBeVisible();
});

