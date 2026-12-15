import { createUnfilledDemoLessons } from './demo-fixtures';
import { test, expect } from '@playwright/test';
import { pick } from './select-helpers';

// This warning scenario deliberately creates incomplete past journals for AZ00006.
test('the journal shows held lessons only, and filling a warned lesson updates the warnings', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/?freshLogin=1');
  await createUnfilledDemoLessons(page);
  await page.getByTestId('login-user').fill('AZ00006');
  await page.getByTestId('login-password').fill('demo1234');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'journal', { timeout: 20000 });

  const alerts = page.getByRole('button', { name: /^Xəbərdarlıqlar: / });
  await expect(alerts).toBeVisible({ timeout: 15000 });
  const before = Number((await alerts.getAttribute('aria-label'))?.replace(/\D/g, ''));
  await alerts.click();
  const popup = page.getByRole('region', { name: 'Xəbərdarlıqların siyahısı' });
  // The list of the lessons to fill in is open with the popup.
  await expect(popup.getByRole('button', { name: /dərsin jurnalı doldurulmayıb/ })).toBeVisible();
  await popup.getByRole('button', { name: 'Jurnalı aç' }).first().click();
  // The popup closes and the lesson opens.
  await expect(popup).toHaveCount(0);
  const main = page.getByTestId('main-content');
  await expect(main.locator('table tbody tr').first()).toBeVisible({ timeout: 15000 });

  // No column of a lesson still to come.
  const today = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baku' }).format(new Date()));
  const headers = await main.locator('table thead th').allInnerTexts();
  for (const text of headers) {
    const match = text.match(/(\d{2})\.(\d{2})\.(\d{4})/);
    if (match) expect(`${match[3]}-${match[2]}-${match[1]}` <= today).toBeTruthy();
  }

  // Everyone present with one link, saved after the explicit question.
  await page.getByRole('button', { name: 'Boşlara İE' }).click();
  await page.getByRole('button', { name: 'Yadda saxla' }).click();
  await expect(page.getByRole('dialog')).toContainText('Jurnalı yadda saxlamağa əminsiniz?');
  await page.getByRole('button', { name: 'Bəli, yadda saxla' }).click();
  await expect(main).toContainText('jurnal bağlandı', { timeout: 30000 });
  // One lesson fewer to fill in, without signing in again.
  await expect.poll(async () => Number((await alerts.getAttribute('aria-label'))?.replace(/\D/g, '')), { timeout: 15000 }).toBe(before - 1);
});

test('today\'s lesson opens by itself, marks go in from the keyboard, and the requests are in «Sorğularım»', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00006');
  await page.getByTestId('login-password').fill('demo1234');
  await page.getByTestId('login-submit').click();
  const main = page.getByTestId('main-content');
  // No picking: one of the day's lessons is open (the one going on now or next); the 1st platoon's
  // seminar, there every day in the demo, is a click away in "Bu gün".
  await expect(main.locator('table tbody tr').first()).toBeVisible({ timeout: 30000 });
  await page.getByRole('button', { name: /^Bu gün · \d+ dərs/ }).click();
  await page.getByRole('region', { name: 'Bu günün dərsləri' }).getByRole('button').filter({ hasText: 'Hüquq nəzəriyyəsi' }).filter({ hasText: '1-ci taqım' }).click();
  await expect(main).toContainText('1-ci kurs / 1-ci taqım / Hüquq nəzəriyyəsi');

  // A digit is a grade (1 then 0 makes 10), a letter a status; Enter goes to the next cadet.
  const cells = main.locator('[id^="journal-grade-"]');
  await cells.first().focus();
  await page.keyboard.press('8');
  await page.keyboard.press('Enter');
  await page.keyboard.press('q');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('1');
  await page.keyboard.press('0');
  await expect.poll(async () => cells.evaluateAll((items) => items.slice(0, 3).map((item) => item.getAttribute('data-value')))).toEqual(['8', 'qayıb', '10']);
  await expect(page.getByTestId('journal-unsaved')).toBeVisible();

  // Saved: the absence and the grade are listed by name before the lesson locks.
  await page.getByTestId('journal-save').click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Jurnalı yadda saxla' });
  await expect(dialog.getByTestId('save-exceptions')).toContainText('Qayıb');
  await dialog.getByRole('button', { name: 'Bəli, yadda saxla' }).click();
  await expect(main).toContainText('jurnal bağlandı', { timeout: 30000 });
  await expect(main.getByTestId('journal-locked')).toBeVisible();

  // A correction request, then «Sorğularım»: waiting, and withdrawn in the site's own dialog.
  await page.getByRole('button', { name: 'Düzəliş sorğusu' }).click();
  const request = page.getByRole('dialog').filter({ hasText: 'Düzəliş sorğusu' });
  const selects = request.getByRole('combobox');
  await pick(selects.nth(0), { index: 1 });
  await pick(selects.nth(2), '9');
  await request.getByLabel('Qısa səbəb').fill('Yoxlama');
  await request.getByRole('button', { name: 'Göndər', exact: true }).click();
  await expect(main).toContainText('Düzəliş sorğusu göndərildi');
  await page.getByTestId('nav-my-requests').click();
  const item = page.getByTestId('my-request').filter({ hasText: 'Yoxlama' });
  await expect(item).toContainText('Gözləmədə');
  await expect(item).toContainText('9');
  await item.getByRole('button', { name: 'Geri götür' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Geri götür' }).click();
  await expect(item).toHaveCount(0);
});

test('a teacher looks up Giriş balları in the middle of a lesson and comes back to the unsaved marks', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00006');
  await page.getByTestId('login-password').fill('demo1234');
  await page.getByTestId('login-submit').click();
  const main = page.getByTestId('main-content');
  await expect(main.locator('table tbody tr').first()).toBeVisible({ timeout: 30000 });
  await page.getByRole('button', { name: /^Bu gün · \d+ dərs/ }).click();
  await page.getByRole('region', { name: 'Bu günün dərsləri' }).getByRole('button').filter({ hasText: 'Hüquq nəzəriyyəsi' }).filter({ hasText: '1-ci taqım' }).click();
  await expect(main).toContainText('1-ci kurs / 1-ci taqım / Hüquq nəzəriyyəsi');
  const cell = page.getByRole('combobox', { name: 'Rzayev Tural: qiymət və ya davamiyyət statusu' });
  await pick(cell, '9');

  // To Giriş balları and back: nothing to save or drop on the way, the lesson is as it was.
  await page.getByTestId('nav-admission').click();
  await expect(main).toHaveAttribute('data-page', 'admission');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByTestId('journal-kept-notice')).toContainText('yadda saxlanmamış qeydlər');
  await page.getByTestId('journal-kept-notice').getByRole('button', { name: 'Jurnala qayıt' }).click();
  await expect(main).toHaveAttribute('data-page', 'journal');
  await expect(main).toContainText('1-ci kurs / 1-ci taqım / Hüquq nəzəriyyəsi');
  await expect(cell).toHaveAttribute('data-value', '9');
  await expect(page.getByTestId('journal-kept-notice')).toHaveCount(0);

  // Signing out still asks, since that would lose the marks.
  await page.getByRole('button', { name: 'Çıxış' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Jurnalda yadda saxlanmamış qeydlər var');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Geri qayıt' }).click();

  // Saved, the journal leaves freely and the notice is gone.
  await page.getByRole('button', { name: 'Yadda saxla', exact: true }).first().click();
  await page.getByRole('dialog').filter({ hasText: 'Jurnalı yadda saxla' }).getByRole('button', { name: 'Bəli, yadda saxla' }).click();
  await expect(page.getByText(/kursantın qeydi yadda saxlanıldı/)).toBeVisible({ timeout: 20000 });
  await page.getByTestId('nav-admission').click();
  await expect(main).toHaveAttribute('data-page', 'admission');
  await expect(page.getByTestId('journal-kept-notice')).toHaveCount(0);
});
