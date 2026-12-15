import { test, expect, type Page } from '@playwright/test';
import { editManagement, openCadets } from './select-helpers';
import { buildXlsx } from '../../backend/src/services/xlsx';
import { dismissRequestPopups } from './popup';

async function loginAdmin(page: Page) {
  // The request popup can open a moment after the dashboard; close it whenever it gets in the way.
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
  const popup = page.getByRole('dialog').filter({ hasText: 'Sorğu bildirişi' });
  try {
    await popup.waitFor({ timeout: 3000 });
    await page.keyboard.press('Escape');
  } catch {
    // no pending requests
  }
}

test('a cadet list is imported from an Excel file with a full-name column', async ({ page }) => {
  await loginAdmin(page);
  await page.getByTestId('nav-management').click();
  await openCadets(page);
  await editManagement(page);
  await page.getByRole('button', { name: 'Siyahını fayldan idxal et' }).click();
  const dialog = page.getByRole('dialog');

  const workbook = await buildXlsx([{
    name: 'Siyahı',
    rows: [
      ['1-ci kurs kursantlarının siyahısı'],
      ['№', 'Soyadı, adı, atasının adı', 'Vəsiqə nömrəsi', 'Telefon'],
      [1, 'Hüseynli Orxan Rauf oğlu', 'az 77701', '0501234567'],
      [2, 'Məmmədova Leyla Kamran qızı', 'AZ77702', ''],
      [3, 'Rzayev Tural Elçin oğlu', 'AZ10001', ''],
      [4, 'Quliyev Samir', 'PA1234', ''],
    ],
  }]);
  await dialog.getByLabel('Kursant siyahısı faylı').setInputFiles({
    name: 'siyahi.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(workbook),
  });
  await expect(dialog.getByText('Bu vəsiqə nömrəsi sistemdə artıq var')).toBeVisible();
  await expect(dialog.getByText(/AZ və 5 rəqəm/)).toBeVisible();
  await expect(dialog.getByRole('row').filter({ hasText: 'Hüseynli Orxan' })).toContainText('+994 50 123 45 67');
  await dialog.getByRole('button', { name: '2 kursantı əlavə et' }).click();
  await expect(page.getByText(/Əlavə olundu: 2 kursant/)).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'AZ77701' })).toContainText('Hüseynli Orxan');
});

test('a scanned cadet list (a picture) is read by OCR and shown for a check before adding', async ({ page, browser }) => {
  test.setTimeout(240000);
  await loginAdmin(page);
  const paper = await browser.newPage({ viewport: { width: 1240, height: 600 } });
  await paper.setContent(`<body style="margin:60px;font:28px 'DejaVu Serif',serif;background:#fff;color:#111">
    <table style="border-collapse:collapse;width:100%" border="1" cellpadding="10">
      <tr><th>№</th><th>Soyadı, adı, atasının adı</th><th>Vəsiqə nömrəsi</th></tr>
      <tr><td>1</td><td>Hüseynli Orxan Rauf oğlu</td><td>AZ77701</td></tr>
      <tr><td>2</td><td>Məmmədova Leyla Kamran qızı</td><td>AZ77702</td></tr>
    </table></body>`);
  const picture = await paper.screenshot({ type: 'png' });
  await paper.close();

  await page.getByTestId('nav-management').click();
  await openCadets(page);
  await editManagement(page);
  await page.getByRole('button', { name: 'Siyahını fayldan idxal et' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Kursant siyahısı faylı').setInputFiles({ name: 'siyahi-skan.png', mimeType: 'image/png', buffer: picture });
  await expect(dialog.getByTestId('scan-note')).toContainText('mətn tanıma (OCR)', { timeout: 180000 });
  await expect(dialog.getByRole('row').filter({ hasText: 'Hüseynli Orxan' })).toContainText('AZ77701');
  await expect(dialog.getByRole('row').filter({ hasText: 'Məmmədova Leyla' })).toContainText('AZ77702');
});

test('cadets move to another platoon from the platoon grid, which shows each platoon against the limit of 25', async ({ page }) => {
  test.setTimeout(120000);
  await loginAdmin(page);
  await page.getByTestId('nav-management').click();
  await openCadets(page);
  await expect(page.getByTestId('platoon-3')).toContainText('/ 25', { timeout: 20000 });
  await editManagement(page);
  await page.getByTestId('platoon-3').click();
  const roster = page.getByTestId('platoon-roster');
  await expect(roster).toContainText('1-ci kurs, 3-cü taqım · 24 kursant');
  // The 1st platoon has 24 too: the 3rd platoon's own rows are waited for.
  await expect(roster.locator('tbody tr')).toHaveCount(24);
  await expect(roster.getByText('Yüklənir...')).toHaveCount(0);
  const names = await roster.locator('tbody tr td:nth-child(3)').evaluateAll((cells) => cells.slice(0, 2).map((cell) => cell.textContent?.trim() || ''));
  await roster.getByRole('checkbox', { name: /seç$/ }).nth(1).check();
  await roster.getByRole('checkbox', { name: /seç$/ }).nth(2).check();
  await page.getByTestId('cadet-bulk-bar').getByRole('button', { name: 'Başqa taqıma köçür' }).click();
  const move = page.getByTestId('move-dialog');
  await move.getByRole('radio', { name: /^4-cü taqım/ }).click();
  await expect(move.getByRole('alert')).toContainText('26 kursant olacaq');
  await page.getByTestId('move-submit').click();
  await expect(page.getByText('2 kursant 1-ci kurs, 4-cü taqıma köçürüldü (taqımda indi 26 kursant)')).toBeVisible();
  await expect(roster).toContainText('22 kursant');
  await expect(page.getByTestId('platoon-4')).toContainText('1 artıq');

  // The search over every course opens the cadet's new platoon and marks the row.
  await page.getByRole('textbox', { name: 'Kursant axtarışı (bütün kurslar)' }).fill(names[0]);
  await page.getByTestId('cadet-search-results').getByRole('button').filter({ hasText: '4-cü taqım' }).first().click();
  await expect(roster).toContainText('1-ci kurs, 4-cü taqım');
  await expect(roster.locator('tr.bg-warning-soft')).toContainText(names[0]);
});
