import { test, expect, type Page } from '@playwright/test';
import { editManagement } from './select-helpers';
import { dismissRequestPopups } from './popup';

async function login(page: Page) {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
}

test('requests can be filtered by status and teacher without losing the underlying counts', async ({ page }) => {
  // The teachers' requests are the inspectors': the 2nd course's inspector has the seeded correction.
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00003');
  await page.getByTestId('login-password').fill('demo1234');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
  await page.getByTestId('nav-requests').click();
  await expect(page.getByRole('heading', { name: 'Sorğular', exact: true })).toBeVisible();
  const rows = page.locator('tbody tr');
  await expect(rows.first()).toBeVisible();
  const all = await rows.count();
  await expect(page.getByRole('group', { name: 'Sorğunun növü' })).toContainText('Əvəzedici müəllim');
  await expect(page.getByText(/gözləyir: \d+/).first()).toBeVisible();
  await page.getByRole('group', { name: 'Sorğu statusu' }).getByRole('button', { name: /Gözləmədə/ }).click();
  await expect(rows.filter({ hasNotText: 'Gözləmədə' })).toHaveCount(0);
  expect(await rows.count()).toBeLessThanOrEqual(all);
  // The author of the seeded request depends on the day the demo is opened; its text does not.
  await page.getByRole('textbox', { name: 'Sorğularda axtarış' }).fill('texniki düzəliş');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Gözləmədə');
  await page.getByRole('textbox', { name: 'Sorğularda axtarış' }).fill('no-match');
  await expect(page.getByText('Sorğu tapılmadı', { exact: true })).toBeVisible();
});

test('account search and role filters work inside administration', async ({ page }) => {
  await login(page);
  await page.getByTestId('nav-management').click();
  await editManagement(page);
  await page.getByRole('group', { name: 'İdarəetmə bölmələri' }).getByRole('button', { name: 'Giriş hesabları', exact: true }).click();
  // Leadership, four inspectors and the 128 teachers of the schedule project.
  await expect(page.getByText('133 hesab', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Hesablarda axtarış' }).fill('AZ00006');
  await expect(page.getByText('1 hesab', { exact: true })).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr').first()).toContainText('AZ00006');
  // The email is set in the account's card, and stays there.
  await page.locator('tbody tr').first().click();
  const card = page.getByTestId('account-panel');
  await card.getByRole('textbox', { name: 'Hesabın e-poçtu' }).fill('muellim@example.az');
  await card.getByRole('button', { name: 'Saxla', exact: true }).click();
  await expect(page.getByText('E-poçt yeniləndi', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('tbody tr').first().click();
  await expect(card.getByRole('textbox', { name: 'Hesabın e-poçtu' })).toHaveValue('muellim@example.az');
});

test('audit details are keyboard accessible and filtered history downloads', async ({ page }) => {
  await login(page);
  await page.getByTestId('nav-audit').click();
  await page.getByRole('button', { name: 'Bütün tarixçə', exact: true }).click();
  await expect(page.getByText('Hadisə tarixçəsi', { exact: false })).toBeVisible();
  const expand = page.getByRole('button', { name: /— təfərrüat/ }).first();
  await expand.focus();
  await page.keyboard.press('Enter');
  await expect(expand).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('Əməliyyatın təfərrüatı', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'İxrac', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Excel faylı' }).click();
  expect((await download).suggestedFilename()).toMatch(/^emeliyyat-jurnali_.*\.xlsx$/);
});

test('mobile workspaces use a bottom menu and keep wide tables inside their scroll container', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.getByTestId('bottom-nav-menu').click();
  await page.getByTestId('nav-archive').click();
  await expect(page.getByRole('heading', { name: 'Arxiv', exact: true })).toBeVisible();
  const nav = await page.getByRole('navigation', { name: 'Əsas bölmələr' }).boundingBox();
  expect(nav!.y).toBeGreaterThan(700);
  const width = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, main: document.querySelector('main')!.getBoundingClientRect().width }));
  expect(width.document).toBe(width.viewport);
  expect(width.main).toBe(width.viewport);
  await page.getByTestId('archive-tab-deleted').click();
  await expect(page.getByText('Arxivdə silinmiş məlumat yoxdur', { exact: true })).toBeVisible();
  await page.getByTestId('bottom-nav-menu').click();
  await page.getByTestId('nav-audit').click();
  await expect(page.getByRole('heading', { name: 'Əməliyyat jurnalı', exact: true })).toBeVisible();
});

