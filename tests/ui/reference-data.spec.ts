import { test, expect, type Page } from '@playwright/test';
import { editManagement } from './select-helpers';
import { dismissRequestPopups } from './popup';

async function openManagement(page: Page, tab: string) {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
  await page.getByTestId('nav-management').click();
  await page.getByRole('group', { name: 'İdarəetmə bölmələri' }).getByRole('button', { name: tab, exact: true }).click();
}

test('the academic calendar is edited on the site and every screen reads it', async ({ page }) => {
  test.setTimeout(120000);
  await openManagement(page, 'Akademik təqvim');
  await expect(page.getByTestId('calendar-overview')).toContainText('Andiçmə mərasimi');
  await editManagement(page);
  const editor = page.getByTestId('calendar-editor');
  await editor.getByTestId('calendar-add').click();
  const row = editor.getByTestId('calendar-row').first();
  await row.getByLabel('Tədbirin adı').fill('Novruz bayramı');
  await row.getByLabel('Novruz bayramı: başlanğıc').fill('2027-03-20');
  await row.getByLabel('Novruz bayramı: son').fill('2027-03-24');
  await editor.getByTestId('calendar-save').click();
  await expect(page.getByText('Akademik təqvim yadda saxlanıldı')).toBeVisible();
  await page.getByTestId('management-edit-toggle').click();
  await expect(page.getByTestId('calendar-overview')).toContainText('Novruz bayramı');
  await expect(page.getByTestId('calendar-overview')).toContainText('20.03.2027 — 24.03.2027');
});

test('rooms and a subject\'s MTP hours are kept on the site', async ({ page }) => {
  test.setTimeout(120000);
  await openManagement(page, 'Tənzimləmələr');
  await editManagement(page);
  const rooms = page.getByTestId('settings-rooms');
  await rooms.getByLabel('Otaq axtarışı').fill('E-401');
  await rooms.getByLabel('E-401: yer sayı').fill('140');
  await rooms.getByTestId('rooms-save').click();
  await expect(page.getByText('Otaqlar yadda saxlanıldı')).toBeVisible();

  await page.getByRole('group', { name: 'İdarəetmə bölmələri' }).getByRole('button', { name: 'Kafedralar və fənlər', exact: true }).click();
  const subjects = page.getByTestId('kafedra-subjects');
  await subjects.getByRole('button', { name: 'MTP saatları' }).first().click();
  const dialog = page.getByTestId('subject-plan-dialog');
  await dialog.getByLabel('Plana kurs').selectOption({ index: 1 }).catch(() => undefined);
  const seminar = dialog.getByLabel(/-ci kurs: Seminar$/).first();
  await seminar.fill('40');
  await dialog.getByTestId('subject-plan-save').click();
  await expect(page.getByText(/MTP saatları saxlanıldı/)).toBeVisible();
});
