import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dismissRequestPopups } from './popup';

// A 1×1 PNG, the academy's emblem for the test.
const EMBLEM = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function signIn(page: Page, user: string, password: string) {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill(user);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
}

const demoSaved = (page: Page) => expect.poll(() => page.evaluate(() => (window as unknown as { __DEMO_UNSAVED__?: () => boolean }).__DEMO_UNSAVED__?.() ?? false), { timeout: 60000 }).toBe(false);

test('the technical administrator changes the site\'s name, emblem and grade scale on the site, and takes the configuration as a file', async ({ page }) => {
  test.setTimeout(150000);
  await signIn(page, 'AZ00001', 'admin123');
  await page.getByTestId('nav-system').click();
  await expect(page.getByTestId('system-branding')).toBeVisible();

  // The name and the emblem, in the header and the browser's tab at once.
  await page.getByLabel('Saytın adı', { exact: true }).fill('Akademiya jurnalı');
  await page.getByLabel('Saytın adının altındakı sətir').fill('Polis Akademiyası · Bakı');
  await page.locator('input[type=file][aria-label="Gerbin şəkli"]').setInputFiles({ name: 'gerb.png', mimeType: 'image/png', buffer: EMBLEM });
  await page.getByTestId('system-save').click();
  await expect(page.getByText('Texniki tənzimləmələr yadda saxlanıldı')).toBeVisible();
  const header = page.locator('header').first();
  await expect(header).toContainText('Akademiya jurnalı');
  await expect(header).toContainText('Polis Akademiyası · Bakı');
  await expect(header.getByRole('img').first()).toHaveAttribute('src', /^data:image\/(png|webp|jpeg);base64,/);
  await expect(page).toHaveTitle('Akademiya jurnalı');

  // A scale out of order is refused with the reason, and nothing changes.
  await page.getByRole('group', { name: 'Texniki panelin bölmələri' }).getByRole('button', { name: 'Qiymət şkalası' }).click();
  await page.getByLabel('Kafinin ən yuxarı qiyməti', { exact: true }).fill('3');
  await page.getByTestId('system-save').click();
  await expect(page.getByRole('alert').filter({ hasText: 'qeyri-kafi < kafi < əla' })).toBeVisible();
  await page.getByTestId('system-cancel').click();
  await expect(page.getByLabel('Kafinin ən yuxarı qiyməti', { exact: true })).toHaveValue('6');

  // The configuration as a file: the settings, no accounts.
  await page.getByRole('group', { name: 'Texniki panelin bölmələri' }).getByRole('button', { name: 'Xidmət' }).click();
  const download = page.waitForEvent('download');
  await page.getByTestId('system-export').click();
  const file = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(file.kind).toBe('elektron-jurnal-konfiqurasiya');
  expect(file.settings.branding.systemName).toBe('Akademiya jurnalı');
  expect(JSON.stringify(file)).not.toContain('AZ00006');

  // The name stays after a reload, on the sign-in page too.
  await demoSaved(page);
  await page.reload();
  await expect(page.locator('header').first()).toContainText('Akademiya jurnalı', { timeout: 20000 });

  // The change is in the audit log.
  await page.getByTestId('nav-audit').click();
  await page.getByRole('button', { name: 'Bütün tarixçə', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Texniki tənzimləmələr dəyişdirildi' }).first()).toBeVisible();
});

test('an inspector has no technical panel', async ({ page }) => {
  await signIn(page, 'AZ00002', 'demo1234');
  await expect(page.getByTestId('nav-system')).toHaveCount(0);
  // The panel's address leads an inspector to their own home page.
  await page.goto('/#/texniki-panel');
  await expect(page.getByTestId('main-content')).toBeVisible();
  await expect(page.getByTestId('system-branding')).toHaveCount(0);
});
