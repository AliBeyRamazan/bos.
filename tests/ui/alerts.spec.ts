import { createUnfilledDemoLessons } from './demo-fixtures';
import { test, expect, type Page } from '@playwright/test';
import { dismissRequestPopups } from './popup';

// Warnings count scheduled pairs. Fix the calendar for assertions about this fixture's two pairs.
const TWO_UNFILLED_PAIRS = new Date('2026-11-12T10:00:00+04:00');
test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(TWO_UNFILLED_PAIRS); });

async function login(page: Page, user: string, password: string) {
  // The request popup can open a moment after the dashboard; close it whenever it gets in the way.
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await createUnfilledDemoLessons(page);
  await page.getByTestId('login-user').fill(user);
  await page.getByTestId('login-password').fill(password);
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

test('a teacher is told about unfilled lessons and opens one straight from the notice', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'AZ00006', 'demo1234');
  // The red "!" next to the journal title opens the warnings.
  await page.getByRole('button', { name: /^Xəbərdarlıqlar: \d+/ }).click();
  const notice = page.getByRole('region', { name: 'Xəbərdarlıqların siyahısı' });
  // The test fixture leaves two of Elnur Bağırlı's seminars of the last two weeks unfilled: the button
  // shows their number, and their list is open with the popup.
  await expect(page.getByTestId('alerts-count')).toHaveText('2');
  await expect(notice.getByRole('button', { name: /2 dərsin jurnalı doldurulmayıb/ })).toBeVisible();
  const items = notice.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Jurnalı aç' }) });
  await expect(items).toHaveCount(2);
  const first = items.first();
  const date = (await first.innerText()).match(/\d{2}\.\d{2}\.\d{4}/)![0];
  const platoon = (await first.innerText()).match(/\d+-c[iıuü] taqım/);
  await first.getByRole('button', { name: 'Jurnalı aç' }).click();
  // The journal opens on that lesson: the filters fold away and the lesson's date is shown.
  const main = page.getByTestId('main-content');
  await expect(main).toContainText('Hüquq nəzəriyyəsi');
  await expect(page.getByTestId('journal-past-lesson')).toContainText(date);
  if (platoon) await expect(main).toContainText(platoon[0]);
});

test('leadership sees unfilled lessons per teacher and the risk group', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'AZ00001', 'admin123');
  await page.getByTestId('nav-alerts').click();
  await page.getByRole('button', { name: /Jurnal doldurulmayıb/ }).click();
  const unfilled = page.getByTestId('unfilled-lessons');
  // Both unfilled lessons of the fixture are Elnur Bağırlı's, in the 1st course.
  await expect(unfilled.getByText('Elnur Bağırlı')).toHaveCount(2);
  await expect(unfilled).toContainText('Hüquq nəzəriyyəsi');
  await page.getByRole('button', { name: /Risk qrupu/ }).first().click();
  const risk = page.getByTestId('risk-cadets');
  // The risk is about the semester exam: each cadet's reason names what admission lacks.
  await expect(risk.getByRole('row').nth(1)).toContainText(/17 lazımdır|imkanı qalmayıb/);
});

test('several unfilled pairs on the same day each count in warnings and keep their lesson links', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-13T10:00:00+04:00'));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'AZ00006', 'demo1234');
  await page.getByRole('button', { name: /^Xəbərdarlıqlar: \d+/ }).click();
  const notice = page.getByRole('region', { name: 'Xəbərdarlıqların siyahısı' });
  await expect(page.getByTestId('alerts-count')).toHaveText('3');
  const items = notice.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Jurnalı aç' }) });
  await expect(items).toHaveCount(3);
  const dates = (await items.allTextContents()).map((text) => text.match(/\d{2}\.\d{2}\.\d{4}/)![0]);
  expect(new Set(dates).size).toBe(2);
});
