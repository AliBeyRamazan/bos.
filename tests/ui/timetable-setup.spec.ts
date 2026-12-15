import { test, expect } from '@playwright/test';
import { editManagement } from './select-helpers';
import { buildXlsx } from '../../backend/src/services/xlsx';
import { readTimetableSetup, staffSheet } from '../../src/app/lib/import/timetable-setup';
import { dismissRequestPopups } from './popup';

// A small backup of the electronic timetable (invented names): a new department with its subject and
// two teachers (one without a department, placed by the subject they teach), a platoon the demo's 4th
// course does not have yet, and what the demo already has.
const backup = {
  courses: [],
  departments: [{ id: 'D1', name: 'Sınaq', subjects: ['Sınaq fənni'] }, { id: 'D2', name: 'Dövlət-hüquq fənləri kafedrası', subjects: ['Hüquq nəzəriyyəsi'] }],
  subjects: [{ name: 'Sınaq fənni', course: 4, courses: [4] }, { name: 'Hüquq nəzəriyyəsi', course: 1, courses: [1] }],
  teachers: [
    { id: 'T1', name: 'Nuran Sınaqlı', department: 'Sınaq', subjects: ['Sınaq fənni'], staff_profile: { full_name: 'Sınaqlı Nuran Elxan qızı', patronymic: 'Elxan qızı', position: 'baş müəllim', special_rank: 'polis kapitanı', employment_type: 'sworn', academic_note: '' } },
    { id: 'T2', name: 'Orxan Təxminov', department: '', subjects: ['Sınaq fənni'] },
  ],
  rooms: [],
  holidays: [],
  generatorData: {
    motorData: { groups: [{ id: '1', course: 1, team: 1, active: true }, { id: '313', course: 4, team: 13, active: true }] },
    generation: { previewLessons: [] },
  },
};

test('the electronic timetable\'s backup adds the kafedras, subjects and platoons it has, and its staff list comes back as accounts', async ({ page }) => {
  test.setTimeout(150000);
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
  await page.getByTestId('nav-management').click();
  await editManagement(page);
  const tabs = page.getByRole('group', { name: 'İdarəetmə bölmələri' });
  await tabs.getByRole('button', { name: 'Kafedralar və fənlər', exact: true }).click();
  await page.getByTestId('kafedra-list').getByRole('button', { name: 'Elektron cədvəldən' }).click();

  const dialog = page.getByTestId('timetable-setup-dialog');
  await dialog.getByLabel('Elektron cədvəlin ehtiyat nüsxəsi').setInputFiles({ name: 'cedvel-ehtiyat-nusxesi.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  const preview = dialog.getByTestId('timetable-setup-preview');
  await expect(preview).toContainText('Sınaq kafedrası');
  await expect(preview.getByTestId('timetable-setup-subjects').getByRole('row').filter({ hasText: 'Sınaq fənni' })).toContainText('Sınaq kafedrası');
  // What the demo has stays: its subject is not offered again, its platoon is there.
  await expect(preview.getByTestId('timetable-setup-subjects')).not.toContainText('Hüquq nəzəriyyəsi');
  await expect(preview.getByTestId('timetable-setup-teams')).toContainText('1-ci kurs: 1 taqım (hamısı var)');
  await expect(preview.getByTestId('timetable-setup-teams')).toContainText('4-cü kurs: 1 taqım');

  const staffFile = page.waitForEvent('download');
  await preview.getByTestId('timetable-setup-staff').click();
  expect((await staffFile).suggestedFilename()).toMatch(/^muellimler-cedvelden_\d{4}-\d{2}-\d{2}\.xlsx$/);

  await preview.getByTestId('timetable-setup-run').click();
  await expect(dialog.getByTestId('timetable-setup-done')).toContainText('Əlavə edildi: 1 kafedra, 1 fənn, 1 taqım.');
  await dialog.getByRole('button', { name: 'Giriş hesablarına keç' }).click();
  await expect(page.getByTestId('accounts-table')).toBeVisible({ timeout: 20000 });

  // The staff list with one passport ID written in, as leadership sends it back.
  const rows = staffSheet(readTimetableSetup(backup).staff);
  const nuran = rows.findIndex((row) => row[1] === 'Sınaqlı');
  rows[nuran][4] = 'AZ72001';
  const file = await buildXlsx([{ name: 'Müəllimlər', rows }]);
  await page.getByTestId('accounts-import-open').click();
  const accounts = page.getByTestId('accounts-import-dialog');
  await accounts.getByLabel('Hesablar faylı').setInputFiles({ name: 'muellimler.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(file) });
  const table = accounts.getByTestId('accounts-import-rows');
  await expect(table.getByRole('row').filter({ hasText: 'Sınaqlı Nuran' })).toContainText('Sınaq kafedrası');
  await expect(table.getByRole('row').filter({ hasText: 'Təxminov Orxan' })).toContainText('Pasport ID');
  await accounts.getByTestId('accounts-import-submit').click();
  await expect(accounts.getByTestId('accounts-import-done')).toContainText('1 hesab yaradıldı.');
  await page.keyboard.press('Escape');

  // The new teacher is in the new kafedra with the position and rank the timetable wrote.
  await tabs.getByRole('button', { name: 'Kafedralar və fənlər', exact: true }).click();
  await page.getByTestId('kafedra-list').getByRole('button', { name: /^Sınaq kafedrası/ }).click();
  const detail = page.getByTestId('kafedra-detail');
  await detail.getByRole('button', { name: /^Müəllimlər/ }).click();
  await expect(detail.getByTestId('kafedra-teachers')).toContainText('Sınaqlı Nuran');
  await expect(detail.getByTestId('kafedra-teachers')).toContainText('Baş müəllim · polis kapitanı');
});
