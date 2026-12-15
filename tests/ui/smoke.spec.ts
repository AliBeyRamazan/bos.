import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { dismissRequestPopups } from './popup';
import { createUnfilledDemoLessons } from './demo-fixtures';
import { pick, optionValues, editManagement, openCadets } from './select-helpers';
import { buildXlsx } from '../../backend/src/services/xlsx';

// Demo mode: the real backend runs in the browser on sample data (src/demo-backend). Everyone logs in
// with a passport ID.
const DEMO_LOGINS: Record<string, [string, string]> = {
  admin: ['AZ00001', 'admin123'],
  muellim: ['AZ00006', 'demo1234'],
  inspektor: ['AZ00002', 'demo1234'],
};

async function login(page: Page, username: string, password?: string) {
  const [login, demoPassword] = DEMO_LOGINS[username] || [username, ''];
  await page.getByTestId('login-user').fill(login);
  await page.getByTestId('login-password').fill(password ?? demoPassword);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
}

async function freshLogin(page: Page, username: string, password?: string, withMissingLessons = false) {
  await page.goto('/?freshLogin=1');
  if (withMissingLessons) await createUnfilledDemoLessons(page);
  await login(page, username, password);
}

// Admins and inspectors with pending requests get the request popup once the request summary has
// loaded, a moment after the dashboard opens (later on a busy computer); others get none. One that
// comes after this wait is closed by the locator handler whenever it gets in the way.
async function closeRequestPopup(page: Page) {
  await dismissRequestPopups(page);
  const popup = page.getByRole('dialog').filter({ hasText: 'Sorğu bildirişi' });
  try {
    await popup.waitFor({ timeout: 3000 });
  } catch {
    return;
  }
  // Escape pressed while the popup is still opening can be lost; its close button is reliable. The
  // handler may close the popup first, and then there is no button left to click.
  await popup.getByRole('button', { name: 'Bağla' }).click({ timeout: 5000 }).catch(() => undefined);
  await expect(popup).toHaveCount(0);
}

async function logout(page: Page) {
  await page.getByRole('button', { name: 'Çıxış' }).click();
  await expect(page.getByTestId('login-form')).toBeVisible();
}

// The demo teacher (Elnur Bağırlı, AZ00006) has a seminar with the 1st course's 1st platoon every day
// the demo is opened; the journal shows the subject's lessons, today's column is the one to fill in.
const DEMO_SUBJECT = 'Hüquq nəzəriyyəsi';

// The journal opens on today's lesson going on now or next; the demo teacher's seminar with the
// 1st platoon (there every day) is taken from the "Bu gün" list when another lesson opened.
async function openJournal(page: Page) {
  const main = page.getByTestId('main-content');
  const place = `1-ci kurs / 1-ci taqım / ${DEMO_SUBJECT}`;
  await expect(main.locator('table tbody tr').first()).toBeVisible({ timeout: 30000 });
  if (!(await main.textContent())?.includes(place)) {
    await page.getByRole('button', { name: /^Bu gün · \d+ dərs/ }).click();
    await page.getByRole('region', { name: 'Bu günün dərsləri' }).getByRole('button').filter({ hasText: DEMO_SUBJECT }).filter({ hasText: '1-ci taqım' }).click();
  }
  await expect(main).toContainText(place);
  await expect(main.locator('table tbody tr').first()).toBeVisible();
}

const todayCell = (page: Page, cadet: string) => page.getByRole('combobox', { name: `${cadet}: qiymət və ya davamiyyət statusu` });
// A saved cell is a value, not a list: it changes through a correction request.
const savedCell = (page: Page, cadet: string) => page.getByLabel(new RegExp(`^${cadet}: .*\\(yadda saxlanılıb\\)$`));

async function saveJournal(page: Page) {
  await page.getByRole('button', { name: 'Yadda saxla', exact: true }).first().click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Jurnalı yadda saxla' });
  await dialog.getByRole('button', { name: 'Bəli, yadda saxla' }).click();
  // 24 cadets: one request each for the mark and the attendance.
  await expect(page.getByText(/kursantın qeydi yadda saxlanıldı/)).toBeVisible({ timeout: 20000 });
}

// A correction of today's saved journal: the cadet, the new grade and the reason.
async function sendGradeCorrection(page: Page, studentId: string, grade: string, message: string) {
  await page.getByRole('button', { name: 'Düzəliş sorğusu' }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Düzəliş sorğusu' });
  const selects = dialog.getByRole('combobox');
  await pick(selects.nth(0), studentId);
  await pick(selects.nth(2), grade);
  await dialog.getByLabel('Qısa səbəb').fill(message);
  await dialog.getByRole('button', { name: 'Göndər', exact: true }).click();
  await expect(page.getByTestId('main-content').getByText('Düzəliş sorğusu göndərildi.')).toBeVisible();
}

const todayLabel = (page: Page) => page.evaluate(() => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Baku', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date()).replace(/\//g, '.'));

// The list searches as you type; Enter searches at once.
async function searchCadet(page: Page, text: string) {
  const field = page.getByPlaceholder('Ad, soyad və ya vəsiqə nömrəsi');
  await field.fill(text);
  await field.press('Enter');
  await expect(page.getByTestId('result-count')).not.toContainText('Axtarılır');
}

test('login screen renders', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();
});

test('login and navigate core pages', async ({ page }) => {
  const username = process.env.UI_TEST_USER || process.env.TEST_USER;
  const password = process.env.UI_TEST_PASS || process.env.TEST_PASS;
  if (!username || !password) {
    if (process.env.CI) {
      throw new Error('Missing UI_TEST_USER/UI_TEST_PASS (or TEST_USER/TEST_PASS) for UI smoke test');
    }
    test.skip(true, 'Missing UI_TEST_USER/UI_TEST_PASS (or TEST_USER/TEST_PASS) for UI smoke test');
  }

  await page.goto('/');
  await expect(page.getByTestId('login-form')).toBeVisible();
  await login(page, username!, password!);

  const dashboardNav = page.getByTestId('nav-dashboard');
  const journalNav = page.getByTestId('nav-journal');
  const managementNav = page.getByTestId('nav-management');

  if (await dashboardNav.count()) {
    await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard');
  } else {
    await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'journal');
  }

  if (await journalNav.count()) {
    await journalNav.click();
    await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'journal');
  }

  if (await managementNav.count()) {
    await managementNav.click();
    await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'management');
  }
});

test('demo teacher sees a populated journal', async ({ page }) => {
  await freshLogin(page, 'muellim');

  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'journal');
  await expect(page.getByRole('heading', { name: /Elektron jurnal — Elnur Bağırlı/ })).toBeVisible();

  // The journal opens on today's lesson by itself; the header has the time.
  await openJournal(page);
  await expect(page.getByTestId('header-clock')).toBeVisible();
  await expect(page.getByTestId('journal-past-lesson')).toHaveCount(0);
  // 543 cadets in 22 platoons: platoon 1 has 24.
  await expect(page.locator('main table').first().locator('tbody tr')).toHaveCount(24);
  await expect(page.getByRole('row', { name: /Rzayev Tural/ })).toBeVisible();
  // Fifteen lesson places: today's column with the lessons before it.
  await expect(page.locator('main table').first().locator('thead th[data-lesson-slot]')).toHaveCount(15);
  await expect(page.locator('main table').first().locator('thead th[data-current]')).toContainText(await todayLabel(page));
  // Past lessons are filled in: marks from 0 to 10 next to the attendance abbreviations.
  await expect(page.locator('main table').first().locator('tbody td span').filter({ hasText: /^(10|[0-9])$/ }).first()).toBeVisible();

  await pick(todayCell(page, 'Rzayev Tural'), '10');
  await saveJournal(page);
  await expect(page.getByText('jurnal bağlandı')).toBeVisible();
  // A saved journal is closed for the teacher: changes go through a correction request.
  await expect(savedCell(page, 'Rzayev Tural')).toHaveAttribute('data-value', '10');
});

test('leadership demo contains students and alumni', async ({ page }) => {
  await freshLogin(page, 'admin');

  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard');
  await expect(page.getByText('1 906', { exact: true }).first()).toBeVisible();
  await closeRequestPopup(page);

  await page.getByTestId('nav-student-search').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'student-search');
  // 543 + 568 + 495 + 300 cadets (the academy's numbers, at most 25 in a platoon) are shown page by page.
  await expect(page.getByTestId('pagination')).toContainText('1–50 / 1906');
  await searchCadet(page, 'Rzayev Tural');
  await expect(page.getByText('Rzayev Tural').first()).toBeVisible();
  // The list shows this semester's 100-point average and attendance.
  await expect(page.getByRole('row', { name: /Rzayev Tural/ }).first()).toContainText('%');
  await expect(page.getByTestId('main-content')).not.toContainText('@');

  await page.getByTestId('nav-archive').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'archive');
  await expect(page.getByText('Kərimov Anar').first()).toBeVisible();
  await expect(page.getByRole('row', { name: /Kərimov Anar/ }).first()).toContainText('32');

  // A graduate keeps the grades of all four courses.
  await page.getByRole('row', { name: /Kərimov Anar/ }).first().getByRole('button', { name: /Kərimov Anar/ }).click();
  await page.getByRole('tab', { name: 'Qiymətlər' }).click();
  await expect(page.getByTestId('profile-course-summary')).toContainText('1-ci kurs');
  await expect(page.getByTestId('profile-course-summary')).toContainText('4-cü kurs');
});

test('presentation reports and AI actions work', async ({ page }) => {
  await freshLogin(page, 'admin', undefined, true);
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard');
  await closeRequestPopup(page);
  // The teachers' requests are the inspectors' alone: leadership does not see them.
  await expect(page.getByTestId('nav-requests')).toHaveCount(0);

  await page.getByTestId('nav-reports').click();
  await page.getByRole('group', { name: 'Hesabat növləri' }).getByRole('button', { name: 'Jurnal hesabatı' }).click();
  // The journal report downloads as a real Excel workbook (a zip), not a CSV.
  const excelPromise = page.waitForEvent('download');
  await page.getByTestId('journal-report-export').getByRole('button', { name: 'Excel', exact: true }).click();
  const excel = await excelPromise;
  expect(excel.suggestedFilename()).toBe('jurnal-hesabati.xlsx');
  expect((await readFile(await excel.path())).subarray(0, 2).toString()).toBe('PK');

  await page.getByTestId('nav-grades').click();
  await page.getByRole('button', { name: 'Qiymət çıxarışı', exact: true }).click();
  await pick(page.getByLabel('Qiymət çıxarışı kursu'), '1');
  await pick(page.getByLabel('Qiymət çıxarışı taqımı'), '1');
  await pick(page.getByLabel('Qiymət çıxarışı dövrü'), 'half-year');
  const extract = page.getByTestId('grade-extract');
  // The semester of the uploaded timetable.
  await expect(extract).toContainText('15.09.2026 — 29.12.2026');
  await expect(extract).toContainText('24 kursant');
  await expect(extract.locator('tbody tr')).toHaveCount(24);

  await page.getByTestId('nav-attendance').click();
  await page.getByRole('button', { name: 'Davamiyyət çıxarışı', exact: true }).click();
  const attendance = page.getByTestId('attendance-extract');
  await expect(attendance).toContainText('24 kursant');
  await expect(attendance).toContainText(/\d+ qeyd/);

  await page.getByTestId('nav-free-work').click();
  await page.getByRole('button', { name: 'İşlərin çıxarışı', exact: true }).click();
  await expect(page.getByTestId('free-work')).toContainText('24 kursant');

  await page.getByTestId('nav-journals').click();
  await page.getByRole('button', { name: 'Dərslərin icmalı', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Keçirilən dərslər' })).toBeVisible();
  // Only held lessons, each with its journal's state; one opens in the read-only journal.
  await page.getByRole('group', { name: 'Jurnalın statusu' }).getByRole('button', { name: /Yazılmayıb/ }).click();
  await page.getByTestId('held-lessons').locator('tbody tr').last().getByRole('button', { name: /jurnalda aç/i }).click();
  await expect(page.getByTestId('journal-viewer').locator('thead th[data-date]').first()).toBeVisible();

  await page.getByTestId('nav-reports').click();
  await page.getByRole('button', { name: 'Kursant təhlili', exact: true }).click();
  const aiSelects = page.locator('main [role="combobox"]');
  await pick(aiSelects.nth(0), '1');
  await pick(aiSelects.nth(1), '1');
  await pick(aiSelects.nth(2), { index: 1 });
  await page.getByRole('button', { name: 'Təhlili hazırla' }).click();
  await expect(page.getByRole('heading', { name: 'Kursant təhlili', exact: true })).toBeVisible();
  await expect(page.getByText(/^\d+(\.\d+)?%$/).first()).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Orta qiymət' })).toBeVisible();

  // The PDF is built by the backend code with the embedded font that has ə, ş, ğ, ı.
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PDF', exact: true }).click();
  const download = await downloadPromise;
  const pdf = await readFile(await download.path());
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.toString('latin1')).toContain('NotoSans');
});

test('cadet management creates a record without email', async ({ page }) => {
  await freshLogin(page, 'admin');
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard');
  await closeRequestPopup(page);
  await page.getByTestId('nav-management').click();
  await openCadets(page);
  await editManagement(page);

  // The 1st course has 543 cadets.
  await expect(page.getByText('543', { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId('main-content')).not.toContainText('Email');
  await page.getByPlaceholder('Ad', { exact: true }).fill('Cəsur');
  await page.getByPlaceholder('Soyad', { exact: true }).fill('Talıblı');
  await page.getByPlaceholder('Vəsiqə nömrəsi (AZ12345)').fill('AZ90009');
  await page.getByPlaceholder('Telefon').fill('+994 50 555 99 99');
  await page.getByRole('button', { name: 'Əlavə et', exact: true }).click();
  await expect(page.getByText('Kursant əlavə olundu')).toBeVisible();
  await expect(page.getByText('Talıblı Cəsur')).toBeVisible();
});

test('a saved grade and its correction request reach the inspector and the cadet profile', async ({ page }) => {
  // Three sign-ins (teacher, inspector, leadership) and five screens: longer than the default 30 s.
  test.setTimeout(60000);
  const requestMessage = `UI əlaqə yoxlaması ${Date.now()}`;

  await freshLogin(page, 'muellim');
  await openJournal(page);
  await pick(todayCell(page, 'Rzayev Tural'), '7');
  await saveJournal(page);
  await sendGradeCorrection(page, '1', '10', requestMessage);

  // The course's inspector answers the request from the popup of the pending requests.
  await logout(page);
  await login(page, 'inspektor');
  await page.getByRole('button', { name: 'Sorğu panelini aç' }).click();
  const answered = page.getByRole('row').filter({ hasText: requestMessage });
  await answered.getByRole('button', { name: 'Təsdiqlə' }).click();
  await expect(answered).toContainText('Təsdiqləndi');

  const requestRow = page.getByRole('row').filter({ hasText: requestMessage });
  await expect(requestRow).toContainText('Təsdiqləndi');

  // Leadership sees the corrected grade, not the request: no popup, no count, no requests page.
  await logout(page);
  await login(page, 'admin');
  await expect(page.getByTestId('nav-requests')).toHaveCount(0);

  await page.getByTestId('nav-student-search').click();
  // Two cadets are called Rzayev Tural; the vəsiqə number picks the one of course 1.
  await searchCadet(page, 'AZ10001');
  const studentRow = page.getByRole('row', { name: /Rzayev Tural/ });
  await studentRow.getByRole('button', { name: /Rzayev Tural/ }).click();
  await page.getByRole('tab', { name: 'Qiymətlər' }).click();
  // The approved correction replaced the 7 with a 10.
  const savedGradeRow = page.getByRole('row')
    .filter({ hasText: await todayLabel(page) })
    .filter({ hasText: DEMO_SUBJECT })
    .filter({ hasText: '10' });
  await expect(savedGradeRow.first()).toBeVisible();
});

test('demo inspector reads the assigned course; İdarəetmə is leadership\'s', async ({ page }) => {
  await freshLogin(page, 'inspektor');
  // Inspectors have the leadership screens for their course, but not İdarəetmə.
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
  await closeRequestPopup(page);
  for (const nav of ['nav-dashboard', 'nav-journals', 'nav-student-search', 'nav-archive', 'nav-reports']) {
    await expect(page.getByTestId(nav)).toBeVisible();
  }
  await expect(page.getByTestId('nav-management')).toHaveCount(0);
  // Only the lesson's teacher writes the journal: the inspector reads the course's journals and
  // approves the teachers' corrections.
  await expect(page.getByTestId('nav-journal')).toHaveCount(0);
  await page.getByTestId('nav-journals').click();
  // Only the assigned course is offered (the schedule loads asynchronously, so wait for it).
  await expect.poll(async () => (await optionValues(page.getByTestId('journal-viewer-course'))).filter(Boolean)).toEqual(['1']);

  // Cadet search covers only course 1.
  await page.getByTestId('nav-student-search').click();
  await expect(page.getByTestId('pagination')).toContainText('/ 543');
});

test('each course has its own demo inspector who sees only that course', async ({ page }) => {
  // Four sign-ins; each inspector's request popup may open late and is closed whenever it does.
  test.setTimeout(120000);
  await dismissRequestPopups(page);
  for (const [course, passportId] of [[1, 'AZ00002'], [2, 'AZ00003'], [3, 'AZ00004'], [4, 'AZ00005']] as const) {
    await page.goto('/?freshLogin=1');
    await page.getByTestId('login-user').fill(passportId);
    await page.getByTestId('login-password').fill('demo1234');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
    await closeRequestPopup(page);
    await page.getByTestId('nav-journals').click();
    await expect.poll(async () => (await optionValues(page.getByTestId('journal-viewer-course'))).filter(Boolean)).toEqual([String(course)]);
  }
  // Passport IDs are not case sensitive.
  await page.goto('/?freshLogin=1');
  await login(page, 'az00003', 'demo1234');
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard');
});

test('inspector approves a teacher request of the course', async ({ page }) => {
  const requestMessage = `İnspektor təsdiqi ${Date.now()}`;
  await freshLogin(page, 'muellim');
  await openJournal(page);
  await pick(todayCell(page, 'Rzayev Tural'), '5');
  await saveJournal(page);
  await expect(savedCell(page, 'Rzayev Tural')).toBeVisible();
  await sendGradeCorrection(page, '1', '8', requestMessage);

  await logout(page);
  await login(page, 'inspektor');
  // The course's seeded replacement request and this one; the pending request of course 2 is not the inspector's.
  await expect(page.getByText('Sizin gözləyən 2 sorğunuz var')).toBeVisible();
  // The popup shows only the inspector's own course.
  const popup = page.getByRole('dialog').filter({ hasText: 'Sorğu bildirişi' });
  await expect(popup).toContainText('1-ci kurs');
  await expect(popup).not.toContainText('2-ci kurs');
  await page.getByRole('button', { name: 'Sorğu panelini aç' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'texniki düzəliş' })).toHaveCount(0);
  const requestRow = page.getByRole('row').filter({ hasText: requestMessage });
  await requestRow.getByRole('button', { name: 'Təsdiqlə' }).click();
  await expect(requestRow).toContainText('Təsdiqləndi');

  // Handling a request does not bring the popup back on the dashboard.
  await page.getByTestId('nav-dashboard').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard');
  await page.waitForTimeout(800);
  await expect(page.getByText('Sorğu bildirişi')).toHaveCount(0);

  // The approved correction is in the teacher's journal.
  await logout(page);
  await login(page, 'muellim');
  await openJournal(page);
  await expect(savedCell(page, 'Rzayev Tural')).toHaveAttribute('data-value', '8');
});

test('a deleted cadet goes to the archive and comes back with the grades', async ({ page }) => {
  await freshLogin(page, 'admin');
  await closeRequestPopup(page);
  await page.getByTestId('nav-management').click();
  await openCadets(page);
  await editManagement(page);
  const turalRow = page.getByRole('row', { name: /Rzayev Tural/ });
  await turalRow.getByRole('button', { name: 'Sil', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText('arxivə köçürüləcək');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sil', exact: true }).click();
  await expect(page.getByText('Rzayev Tural silindi')).toBeVisible();

  await page.getByTestId('nav-archive').click();
  await page.getByTestId('archive-tab-deleted').click();
  const entry = page.getByRole('row').filter({ hasText: 'Rzayev Tural' });
  // The cadet's grades (journal marks and free works) travel with the archive entry.
  await expect(entry).toContainText(/\d+ qiymət/);
  await entry.getByTestId('deleted-archive-restore').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Bərpa et' }).click();
  await expect(page.getByText('bərpa edildi')).toBeVisible();

  await page.getByTestId('nav-student-search').click();
  await searchCadet(page, 'Rzayev Tural');
  await expect(page.getByRole('row', { name: /Rzayev Tural/ }).first()).toBeVisible();
});

test('a lesson reaches a teacher only by the exact full name', async ({ page }) => {
  await freshLogin(page, 'admin');
  await closeRequestPopup(page);
  await page.getByTestId('nav-schedule').click();
  await page.getByRole('button', { name: 'Yükləmə və redaktə', exact: true }).click();
  await pick(page.locator('#schedule-upload-course'), '1');

  // One letter off ("Bagırlı" instead of "Bağırlı"): the lesson matches no account.
  const firstRow = page.locator('main table tbody tr').first();
  await firstRow.getByRole('button', { name: 'Düzəlt' }).click();
  await page.getByLabel('Müəllim (ad və soyad hesabdakı kimi)').fill('Elnur Bagırlı');
  await page.locator('main table').getByRole('button', { name: 'Yadda saxla' }).click();
  await expect(page.getByText('"Elnur Bagırlı" adlı müəllim hesabı tapılmadı')).toBeVisible();
  await expect(page.getByText('Hesab tapılmadı').first()).toBeVisible();
});

test('admin-created inspector sees only the course chosen by the admin', async ({ page }) => {
  const username = `insp${Date.now()}`;

  await freshLogin(page, 'admin');
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard');
  await closeRequestPopup(page);
  await page.getByTestId('nav-management').click();
  await editManagement(page);
  await page.getByRole('button', { name: 'Giriş hesabları' }).click();

  // One form for every role: the inspector and the 2nd course.
  await page.getByTestId('account-new').click();
  const form = page.getByTestId('new-account-dialog');
  await form.getByRole('radio', { name: 'İnspektor' }).click();
  await form.getByLabel('Soyad', { exact: true }).fill('İnspektor');
  await form.getByLabel('Ad', { exact: true }).fill('Test');
  await form.getByLabel('Pasport ID (giriş adı)').fill(username);
  await form.getByLabel('Yeni hesabın şifrəsi').fill('Polis-Inspektor-2026');
  await form.getByTestId('assign-course-2').click();
  await form.getByTestId('new-account-submit').click();
  await expect(form.getByTestId('new-account-created')).toContainText(username.toUpperCase());
  await page.keyboard.press('Escape');
  // 133 accounts are listed page by page: the search finds the new one.
  await page.getByRole('textbox', { name: 'Hesablarda axtarış' }).fill(username);
  await expect(page.getByRole('row').filter({ hasText: username })).toContainText('2-ci kurs (bütün taqımlar)');

  await logout(page);
  await login(page, username, 'Polis-Inspektor-2026');
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
  await closeRequestPopup(page);
  await page.getByTestId('nav-journals').click();
  await expect.poll(async () => (await optionValues(page.getByTestId('journal-viewer-course'))).filter(Boolean)).toEqual(['2']);
});

test('an approved correction changes a saved journal grade', async ({ page }) => {
  const requestMessage = `Düzəliş yoxlaması ${Date.now()}`;

  await freshLogin(page, 'muellim');
  await openJournal(page);
  await pick(todayCell(page, 'Rzayev Tural'), '9');
  await saveJournal(page);
  await expect(savedCell(page, 'Rzayev Tural')).toBeVisible();
  await sendGradeCorrection(page, '1', '6', requestMessage);

  await logout(page);
  await login(page, 'inspektor');
  await page.getByRole('button', { name: 'Sorğu panelini aç' }).click();
  const requestRow = page.getByRole('row').filter({ hasText: requestMessage });
  await requestRow.getByRole('button', { name: 'Təsdiqlə' }).click();
  await expect(requestRow).toContainText('Təsdiqləndi');

  await logout(page);
  await login(page, 'muellim');
  await openJournal(page);
  await expect(savedCell(page, 'Rzayev Tural')).toHaveAttribute('data-value', '6');
});

test('midterm and semester exams: scores are entered, totals and admission follow', async ({ page }) => {
  await freshLogin(page, 'admin');
  await closeRequestPopup(page);

  await page.getByTestId('nav-exams').click();
  await page.getByRole('button', { name: 'Aralıq imtahanlar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Aralıq imtahanlar' })).toBeVisible();
  // The first midterm of the calendar is already held and entered; the second is still open.
  await pick(page.getByLabel('Aralıq imtahanın nömrəsi'), '2');
  const firstScore = page.locator('input[aria-label$="2-ci aralıq imtahan balı"]').first();
  await firstScore.fill('99');
  await expect(page.getByText(/Ən çox \d+/).first()).toBeVisible();
  await firstScore.fill('5.5');
  await page.getByRole('button', { name: 'Yadda saxla' }).click();
  await expect(page.getByText(/Yadda saxlanıldı: 1 nəticə/)).toBeVisible();

  await page.getByRole('button', { name: 'Semestr imtahanları', exact: true }).click();
  await pick(page.getByLabel('Semestr imtahanı kursu'), '4');
  // Cadets below 17 points or 3 grades cannot get a semester exam score.
  await expect(page.getByText('bağlı').first()).toBeVisible();

  await page.getByTestId('nav-alerts').click();
  await expect(page.getByRole('heading', { name: 'İmtahana buraxılmayan kursantlar' })).toBeVisible();
});

test('exam results are imported from an Excel file by card number or name', async ({ page }) => {
  await freshLogin(page, 'admin');
  await closeRequestPopup(page);
  await page.getByTestId('nav-exams').click();
  await page.getByRole('button', { name: 'Aralıq imtahanlar', exact: true }).click();
  await pick(page.getByLabel('Aralıq imtahanın nömrəsi'), '2');
  await expect(page.locator('input[aria-label$="2-ci aralıq imtahan balı"]').first()).toBeVisible();

  const rows = page.locator('table tbody tr');
  await expect(rows.nth(1)).toBeVisible();
  // Names repeat across platoons, so the name-only row uses a cadet whose name is unique in the course.
  const secondName = await rows.nth(1).locator('td').first().locator('p').first().innerText();
  const secondNumber = await rows.nth(1).locator('td').first().locator('p').nth(1).innerText();
  // A file as a commission would write it: a title, row numbers, the patronymic, no card number for one row.
  const workbook = await buildXlsx([{
    name: 'Nəticələr',
    rows: [
      ['1-ci aralıq imtahanın nəticələri'],
      ['№', 'Vəsiqə', 'Soyadı, adı, atasının adı', 'Bal'],
      [1, '', 'Rzayev Tural Vüqar oğlu', 6.5],
      [2, secondNumber, '', '3,5'],
      [3, 'AZ99999', 'Naməlum Şəxs', 4],
    ],
  }]);

  await page.getByRole('button', { name: 'İdxal' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Fayl seçin')).toBeVisible();
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'netice.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(workbook),
  });
  await expect(dialog.getByText('AZ99999: bu kursda belə vəsiqə nömrəsi yoxdur')).toBeVisible();
  await dialog.getByRole('button', { name: '2 nəticəni idxal et' }).click();
  await expect(page.getByText(/İdxal olundu: 2 nəticə/)).toBeVisible();
  await expect(page.locator('input[aria-label^="Rzayev Tural:"][aria-label$="aralıq imtahan balı"]')).toHaveValue('6.5');
  await expect(page.locator(`input[aria-label^="${secondName}:"][aria-label$="aralıq imtahan balı"]`).first()).toHaveValue('3.5');
});

test('cadet profile shows the phone, card number and exams; the list does not show phones', async ({ page }) => {
  await freshLogin(page, 'admin');
  await closeRequestPopup(page);
  await page.getByTestId('nav-student-search').click();
  await searchCadet(page, 'AZ10001');
  const row = page.getByRole('row', { name: /Rzayev Tural/ });
  await expect(row).toContainText('AZ10001');
  await expect(row).not.toContainText('+994');

  await row.getByRole('button', { name: /Rzayev Tural/ }).click();
  const profile = page.getByRole('dialog');
  await expect(profile.getByRole('heading', { name: 'Rzayev Tural' })).toBeVisible();
  await expect(profile.getByRole('link', { name: /\+994/ })).toBeVisible();
  await expect(profile).not.toContainText('Yenilənmə tarixi');
  // The exams tab opens first: this semester's subjects with the 100-point breakdown.
  await expect(profile.getByRole('tab', { name: 'İmtahanlar' })).toHaveAttribute('aria-selected', 'true');
  await expect(profile.getByRole('row').filter({ hasText: DEMO_SUBJECT }).first()).toBeVisible();
  await expect(profile.getByText('Bütün imtahan nəticələri')).toBeVisible();
  await profile.getByRole('tab', { name: 'Davamiyyət' }).click();
  await expect(profile.getByText(/iştirak edir: \d+/)).toBeVisible();
});
