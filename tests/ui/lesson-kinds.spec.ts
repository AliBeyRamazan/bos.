import { test, expect, type Page } from '@playwright/test';
import { pick, optionValues } from './select-helpers';
import { createTodayDemoDrafts } from './demo-fixtures';

// A fixed academy day keeps this 13–16 lecture fixture stable across weekdays. The real timetable
// can give this teacher a different joined group on another day. Timers still run normally.
async function openLecture(page: Page) {
  await page.clock.setFixedTime(new Date('2026-11-11T10:00:00+04:00'));
  await page.goto('/?freshLogin=1');
  await createTodayDemoDrafts(page, 'AZ00007');
  await page.getByTestId('login-user').fill('AZ00007');
  await page.getByTestId('login-password').fill('demo1234');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'journal', { timeout: 20000 });
  await chooseLecture(page);
}

// The journal opens on today's lesson by itself, here the lecture; chosen in the filters otherwise:
// first by its kind, then by the birləşmə (not a platoon).
async function chooseLecture(page: Page) {
  const main = page.getByTestId('main-content');
  try {
    await expect(main).toContainText('Birləşmə: 13–16-cı taqımlar', { timeout: 15000 });
    return;
  } catch {
    // another lesson is open
  }
  const unfold = page.getByRole('button', { name: /^Seçimləri dəyiş/ });
  if (await unfold.isVisible()) await unfold.click();
  // Choosing the value already chosen means "back to today's lesson": only what differs is picked.
  if (!(await main.innerText()).includes('1-ci kurs /')) await pick(page.locator('#journal-course'), '1');
  await pick(page.locator('#journal-date'), 'lecture');
  await expect(page.getByText('Birləşmə', { exact: true })).toBeVisible();
  // The birləşmə of platoons 13–16 is offered by its first platoon.
  expect(await optionValues(page.locator('#journal-team'))).toContain('13');
  await pick(page.locator('#journal-team'), '13');
  // A birləşmə with one subject gets it at once; otherwise it is picked.
  const opened = main.getByText('Birləşmə: 13–16-cı taqımlar');
  await expect(opened.or(page.locator('#journal-subject'))).toBeVisible();
  if (!(await opened.isVisible())) await pick(page.locator('#journal-subject'), 'Hüquq nəzəriyyəsi');
  await expect(opened).toBeVisible();
}

test('a lecture is one attendance journal for every joined platoon', async ({ page }) => {
  // A hundred cadets saved and the page reloaded: slow when the other tests run beside it.
  test.setTimeout(240000);
  await openLecture(page);
  const main = page.getByTestId('main-content');
  await expect(main.getByTestId('journal-kind')).toHaveText('Mühazirə');
  await expect(main).toContainText('Birləşmə: 13–16-cı taqımlar');
  // Four platoons, a line each, opened and closed by a click. A hundred cadets do not fit on this
  // screen, so the grid opens with the first platoon unfolded and the other three folded.
  const platoons = main.locator('table tbody').getByRole('button', { name: /^\d+-c[iıuü] taqım/ });
  await expect(platoons).toHaveCount(4);
  await expect(platoons.nth(0)).toHaveAttribute('aria-expanded', 'true');
  for (let index = 1; index < 4; index += 1) await expect(platoons.nth(index)).toHaveAttribute('aria-expanded', 'false');
  const studentRows = main.locator('table tbody tr').filter({ has: page.getByRole('combobox') });
  await expect(studentRows).toHaveCount(25);

  const p13 = main.getByRole('button', { name: /^13-cü taqım/ });
  const p16 = main.getByRole('button', { name: /^16-cı taqım/ });
  await expect(p13).toHaveAttribute('aria-expanded', 'true');

  // No grades at a lecture: the editable column offers attendance only.
  const values = await optionValues(studentRows.first().getByRole('combobox'));
  expect(values).toContain('qayıb');
  expect(values).not.toContain('7');

  // Three cadets of the 13th on service; then the 16th opens too and one cadet is on leave.
  for (let index = 0; index < 3; index += 1) await pick(studentRows.nth(index).getByRole('combobox'), 'xidmət');
  await p16.click();
  await expect(studentRows).toHaveCount(50);
  const lastRow = studentRows.last();
  await pick(lastRow.getByRole('combobox'), 'məzuniyyət');
  const lastName = (await lastRow.locator('td').nth(1).locator('button').textContent()) || '';
  // Folding a platoon keeps its marks and shows how many there are.
  await p13.click();
  await expect(p13).toHaveAttribute('aria-expanded', 'false');
  await expect(p13).toContainText('bu dərsdə 3 qeyd');
  await expect(studentRows).toHaveCount(25);

  await page.getByRole('button', { name: 'Yadda saxla' }).click();
  await page.getByRole('button', { name: 'Bəli, yadda saxla' }).click();
  // A hundred cadets are saved one by one; the blank ones are saved as present.
  await expect(main).toContainText('qeydi yadda saxlanıldı', { timeout: 60000 });
  await expect(main).toContainText('100 kursantın qeydi');
  const p14 = main.getByRole('button', { name: /^14-cü taqım/ });
  await p14.click();
  // Saved and locked: the column reads like the lessons before it (İE), no longer lists.
  const p14Cells = main.locator('table tbody tr').filter({ hasText: 'T14' }).locator('[id^="journal-grade-"][aria-disabled="true"]');
  await expect(p14Cells).toHaveCount(25);
  await expect(p14Cells.first()).toHaveText('İE');
  await expect(p14Cells.last()).toHaveText('İE');
  // After a reload the mark of the platoon-16 cadet is still there.
  // The demo keeps its data in the browser and writes it a moment after the last change: wait
  // until it is stored (on a busy machine the journal's write takes several seconds).
  await expect.poll(() => page.evaluate(() => (window as unknown as { __DEMO_UNSAVED__?: () => boolean }).__DEMO_UNSAVED__?.() ?? false), { timeout: 60000 }).toBe(false);
  await page.reload();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'journal', { timeout: 20000 });
  await chooseLecture(page);
  await main.getByRole('button', { name: /^16-cı taqım/ }).click();
  await expect(main.getByRole('row').filter({ hasText: lastName.trim() })).toContainText('Məzt.', { timeout: 15000 });
});

test('a seminar of the same subject keeps its own platoon and grades', async ({ page }) => {
  test.setTimeout(90000);
  await openLecture(page);
  // Unfold the choices again and switch the kind of lesson: the birləşmə becomes its first platoon.
  const unfold = page.getByRole('button', { name: /^Seçimləri dəyiş/ });
  if (await unfold.count()) await unfold.click();
  await pick(page.locator('#journal-date'), 'seminar');
  const main = page.getByTestId('main-content');
  await expect(main.getByTestId('journal-kind')).toHaveText('Seminar');
  await expect(main).toContainText('13-cü taqım');
  await expect(main.locator('table tbody').getByText('T14')).toHaveCount(0);
});
