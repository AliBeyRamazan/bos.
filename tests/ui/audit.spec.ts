import { test, expect, type Page } from '@playwright/test';
import { dismissRequestPopups } from './popup';

const LOGINS: Record<string, [string, string]> = { admin: ['AZ00001', 'admin123'], inspektor: ['AZ00002', 'demo1234'] };

async function login(page: Page, who: keyof typeof LOGINS) {
  // The request popup can open a moment after the dashboard; close it whenever it gets in the way.
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill(LOGINS[who][0]);
  await page.getByTestId('login-password').fill(LOGINS[who][1]);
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

test('leadership sees who changed an exam score, with the old and new score', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, 'admin');
  await page.getByTestId('nav-exams').click();
  await page.getByRole('button', { name: 'Aralıq imtahanlar', exact: true }).click();
  const firstScore = page.locator('input[aria-label$="aralıq imtahan balı"]').first();
  await expect(firstScore).toBeVisible();
  const subject = (await page.getByLabel('Aralıq imtahanı fənni').getAttribute('data-value'))!;
  const cadet = (await firstScore.getAttribute('aria-label'))!.split(':')[0];
  await firstScore.fill('3.5');
  await page.getByRole('button', { name: 'Yadda saxla' }).click();
  await expect(page.getByText(/Yadda saxlanıldı: 1 nəticə/)).toBeVisible();

  await page.getByTestId('nav-audit').click();
  await expect(page.getByRole('heading', { name: 'Əməliyyat jurnalı' })).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'İmtahan nəticələri saxlanıldı' }).first();
  await expect(row).toContainText('Daanov Canpolad');
  await expect(row).toContainText(subject);
  await expect(row).toContainText(new RegExp(`${cadet}.*→ 3.5`));
  await expect(page.getByRole('row').filter({ hasText: 'Sistemə daxil oldu' }).first()).toBeVisible();
});

test('inspectors have no audit log', async ({ page }) => {
  await login(page, 'inspektor');
  await expect(page.getByTestId('nav-student-search')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('nav-audit')).toHaveCount(0);
});
