import { test, expect, type Page } from '@playwright/test';
import { pick } from './select-helpers';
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

async function openProtocol(page: Page) {
  await page.getByRole('button', { name: 'İmtahan cədvəli' }).click();
  await page.getByRole('menuitem', { name: /Çap et/ }).click();
  // The commission signs the sheet: its chair is written under the chair's line.
  const commission = page.getByTestId('exam-commission-dialog');
  await commission.getByLabel('Komissiyanın sədri').fill('Məmmədov Elçin');
  const [sheet] = await Promise.all([
    page.context().waitForEvent('page'),
    commission.getByTestId('exam-commission-confirm').click(),
  ]);
  await sheet.waitForLoadState();
  return sheet;
}

test.beforeEach(async ({ context }) => {
  // The sheet calls print(); the dialog would block the test.
  await context.addInitScript(() => { window.print = () => undefined; });
});

test('the midterm record sheet lists the platoon with scores and signature lines', async ({ page }) => {
  await loginAdmin(page);
  await page.getByTestId('nav-exams').click();
  await page.getByRole('button', { name: 'Aralıq imtahanlar', exact: true }).click();
  await expect(page.locator('table tbody tr').first()).toBeVisible();
  const subject = (await page.getByLabel('Aralıq imtahanı fənni').getAttribute('data-value'))!;
  const sheet = await openProtocol(page);
  await expect(sheet.getByText('POLİS AKADEMİYASI')).toBeVisible();
  await expect(sheet.getByRole('heading', { name: 'İMTAHAN CƏDVƏLİ' })).toBeVisible();
  await expect(sheet.getByText('1-ci aralıq imtahan', { exact: true })).toBeVisible();
  await expect(sheet.getByText(/tədris ili, payız semestri/)).toBeVisible();
  await expect(sheet.locator('dd', { hasText: subject }).first()).toBeVisible();
  await expect(sheet.getByText('İmtahan komissiyasının sədri:')).toBeVisible();
  await expect(sheet.getByText('Məmmədov Elçin')).toBeVisible();
  await expect(sheet.locator('tbody tr').first()).toContainText('AZ1');
  await sheet.setViewportSize({ width: 900, height: 1200 });
});

test('the semester record sheet shows admission, totals and letters', async ({ page }) => {
  await loginAdmin(page);
  await page.getByTestId('nav-exams').click();
  await page.getByRole('button', { name: 'Aralıq imtahanlar', exact: true }).click();
  await page.getByRole('button', { name: 'Semestr imtahanları', exact: true }).click();
  await pick(page.getByLabel('Semestr imtahanı kursu'), '4');
  await expect(page.locator('table tbody tr').first()).toBeVisible();
  const sheet = await openProtocol(page);
  await expect(sheet.getByText('Semestr imtahanı', { exact: true })).toBeVisible();
  await expect(sheet.getByText('İmtahana buraxılıb:')).toBeVisible();
  await expect(sheet.locator('th', { hasText: 'Yekun (100)' })).toBeVisible();
  await sheet.setViewportSize({ width: 900, height: 1200 });
});
