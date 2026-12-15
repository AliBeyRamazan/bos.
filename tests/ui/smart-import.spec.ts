import { test, expect, type Page } from '@playwright/test';
import { pick } from './select-helpers';

async function loginAdmin(page: Page) {
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
}

// Two cadets of the 1st course with their platoons, read from the cadet search.
async function firstCourseCadets(page: Page) {
  await page.getByTestId('nav-student-search').click();
  await pick(page.getByLabel('Kurs', { exact: true }), '1');
  const rows = page.locator('main table tbody tr');
  await expect(rows.first()).toContainText('1-ci kurs', { timeout: 60000 });
  const cadets: Array<{ name: string; team: number }> = [];
  for (let index = 0; cadets.length < 2 && index < 20; index += 1) {
    const text = await rows.nth(index).innerText();
    const name = text.split('\n')[0].trim();
    const team = Number(text.match(/1-ci kurs, (\d+)-/)?.[1]);
    if (name && team && !cadets.some((cadet) => cadet.name === name)) cadets.push({ name, team });
  }
  return cadets;
}

test('a whole course\'s test-system results are recognised, matched per platoon and saved', async ({ page }) => {
  test.setTimeout(150000);
  await loginAdmin(page);
  const [first, second] = await firstCourseCadets(page);

  // The test system's export: title lines, then S.A.A / Username / Qrup / Bal / Qiymət; the subject
  // and the midterm come from the file name.
  const csv = [
    'POLİS AKADEMİYASI',
    'ARALIQ-1 VƏRƏQƏSİ',
    ';İmtahan verildiyi tarix:;15.10.2026',
    ';S.A.A;Username;Qrup;Bal;Qiymət',
    `1;${first.name} Elçin oğlu;az-1;Taqım-${String(first.team).padStart(2, '0')}[I][Əyani];8.6;Əla`,
    `2;${second.name} Kamran oğlu;az-2;Taqım-${String(second.team).padStart(2, '0')}[I][Əyani];-;gəlmədi`,
    '3;Uydurma Kursant Adsız;az-3;Taqım-01[I][Əyani];7;Yaxşı',
    ';Kafedra rəisi:;',
  ].join('\n');

  await page.getByTestId('nav-exams').click();
  await page.getByTestId('smart-import-open').click();
  const dialog = page.getByTestId('smart-import-dialog');
  const input = dialog.getByLabel('İdxal faylı');
  await expect(input).toBeEnabled({ timeout: 30000 });
  await input.setInputFiles({ name: 'XDİAK-1-Aralıq-1-grades.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });

  const results = dialog.getByTestId('smart-import-results');
  await expect(results).toContainText('İmtahan nəticələri tanındı: 3 sətir');
  await expect(results).toContainText('tarix: 15.10.2026');
  await expect(results).toContainText('Yazılacaq: 1');
  await expect(results).toContainText('Gəlmədi: 1');
  await expect(results).toContainText('Xəta: 1');
  await expect(results).toContainText('Kursant tanınmadı');
  await expect(dialog.getByLabel('İdxal fənni')).not.toContainText('Fənni seçin');

  await dialog.getByTestId('smart-import-save').click();
  await expect(page.getByText(/1 nəticə saxlanıldı, 1 «gəlmədi» qeyd edildi/)).toBeVisible({ timeout: 30000 });
  await expect(dialog).toBeHidden();
});

test('a midterm timetable goes into the academic calendar', async ({ page }) => {
  test.setTimeout(120000);
  await loginAdmin(page);
  const csv = [
    '№;Tədris olunan fənlər;I mərhələ;;;II mərhələ;;',
    ';;Tarix;Saat;Mövzu;Tarix;Saat;Mövzu',
    'I kurs (Hüquqşünaslıq 500 nəfər)',
    ';Hüquq nəzəriyyəsi;16.10.2026;1530 - 1755;1-4;04.12.2026;1530 - 1755;1-12',
    ';Azərbaycan tarixi;06.11.2026;1530 - 1755;1-7;;;',
  ].join('\n');
  await page.getByTestId('nav-exams').click();
  await page.getByTestId('smart-import-open').click();
  const dialog = page.getByTestId('smart-import-dialog');
  const input = dialog.getByLabel('İdxal faylı');
  await expect(input).toBeEnabled({ timeout: 30000 });
  await input.setInputFiles({ name: 'aralıq yoxlama.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const schedule = dialog.getByTestId('smart-import-schedule');
  await expect(schedule).toContainText('Aralıq yoxlamaların cədvəli tanındı: 3 yoxlama, 1 kurs');
  await expect(schedule.locator('tbody tr')).toHaveCount(3);
  await expect(schedule).toContainText('15:30–17:55');
  await dialog.getByTestId('smart-import-save').click();
  await expect(page.getByText(/3 aralıq yoxlama təqvimə yazıldı/)).toBeVisible({ timeout: 30000 });
});

test('the test system\'s English export with the name in two columns and "Grade/10.00" is read too', async ({ page }) => {
  test.setTimeout(150000);
  await loginAdmin(page);
  const [first] = await firstCourseCadets(page);
  const [surname, name] = first.name.split(' ');
  const csv = [
    'Surname,First name,Email address,Groups,State,Started on,Completed,Time taken,Grade/10.00',
    `${surname},${name},,Taqım-${String(first.team).padStart(2, '0')}[I][Əyani],Finished,1 Oct 2026,1 Oct 2026,30 mins,8.60`,
    'Overall average,,,,,,,,7.10',
  ].join('\n');
  await page.getByTestId('nav-exams').click();
  await page.getByTestId('smart-import-open').click();
  const dialog = page.getByTestId('smart-import-dialog');
  const input = dialog.getByLabel('İdxal faylı');
  await expect(input).toBeEnabled({ timeout: 30000 });
  await input.setInputFiles({ name: 'XDİAK-1-Aralıq-1-grades.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const results = dialog.getByTestId('smart-import-results');
  await expect(results).toContainText('İmtahan nəticələri tanındı: 1 sətir');
  await expect(results).toContainText('Yazılacaq: 1');
  await expect(dialog.getByLabel('Fayldakı balın şkalası')).toContainText('10 bal üzrə');
});

test('a scanned results sheet (a picture) is read by OCR on this computer and matched to cadets', async ({ page, browser }) => {
  test.setTimeout(240000);
  await loginAdmin(page);
  const [first, second] = await firstCourseCadets(page);
  // The "scan": a printed results table photographed as a picture, one name with a letter off as a
  // reading can have it.
  const misspelt = second.name.replace(/^(\S)(\S)/, (_, head: string, next: string) => head + (next === 'a' ? 'o' : 'a'));
  const paper = await browser.newPage({ viewport: { width: 1240, height: 900 } });
  await paper.setContent(`<body style="margin:60px;font:28px 'DejaVu Serif',serif;background:#fff;color:#111">
    <p style="text-align:center;font-weight:bold">ARALIQ-1 VƏRƏQƏSİ</p>
    <table style="border-collapse:collapse;width:100%" border="1" cellpadding="10">
      <tr><th>№</th><th>S.A.A</th><th>Qrup</th><th>Bal</th></tr>
      <tr><td>1</td><td>${first.name}</td><td>Taqım-${first.team}</td><td>9</td></tr>
      <tr><td>2</td><td>${misspelt}</td><td>Taqım-${second.team}</td><td>7</td></tr>
    </table></body>`);
  const picture = await paper.screenshot({ type: 'png' });
  await paper.close();

  await page.getByTestId('nav-exams').click();
  await page.getByTestId('smart-import-open').click();
  const dialog = page.getByTestId('smart-import-dialog');
  const input = dialog.getByLabel('İdxal faylı');
  await expect(input).toBeEnabled({ timeout: 30000 });
  await input.setInputFiles({ name: 'XDİAK-1-Aralıq-1-skan.png', mimeType: 'image/png', buffer: picture });
  const results = dialog.getByTestId('smart-import-results');
  await expect(results).toBeVisible({ timeout: 180000 });
  await expect(results).toContainText('Skan mətn tanıma (OCR) ilə oxunub');
  await expect(results).toContainText('Yazılacaq: 2');
  await expect(results).toContainText(`${second.name} olduğunu yoxlayın`);
  // A scan's score can be corrected by hand before saving.
  await expect(results.getByLabel(/sətrin balı$/).first()).toBeVisible();
});
