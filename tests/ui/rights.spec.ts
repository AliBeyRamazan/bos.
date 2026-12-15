import { test, expect, type Page } from '@playwright/test';
import { dismissRequestPopups } from './popup';
import { editManagement, optionValues, pick } from './select-helpers';

async function signIn(page: Page, user: string, password: string) {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill(user);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
}

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Çıxış' }).click();
  await expect(page.getByTestId('login-form')).toBeVisible();
}

const demoSaved = (page: Page) => expect.poll(() => page.evaluate(() => (window as unknown as { __DEMO_UNSAVED__?: () => boolean }).__DEMO_UNSAVED__?.() ?? false), { timeout: 60000 }).toBe(false);

test('leadership adds Fərhad Əliyev with a position and a rank from the lists and gives him every section but İdarəetmə', async ({ page }) => {
  test.setTimeout(150000);
  await signIn(page, 'AZ00001', 'admin123');
  await page.getByTestId('nav-management').click();
  await editManagement(page);
  await page.getByRole('group', { name: 'İdarəetmə bölmələri' }).getByRole('button', { name: 'Giriş hesabları' }).click();
  await page.getByTestId('account-new').click();
  const form = page.getByTestId('new-account-dialog');
  await form.getByRole('radio', { name: 'Rəhbərlik' }).click();
  await form.getByLabel('Soyad', { exact: true }).fill('Əliyev');
  await form.getByLabel('Ad', { exact: true }).fill('Fərhad');
  await form.getByLabel('Pasport ID (giriş adı)').fill('AZ09001');
  await form.getByLabel('Yeni hesabın şifrəsi').fill('Ferhad-2026');

  // The positions of the chosen role and the police ranks, as the Texniki panel keeps them.
  const positions = await optionValues(form.getByRole('combobox', { name: 'Vəzifə' }));
  expect(positions).toContain('Akademiya rəisinin tədris işləri üzrə müavini');
  expect(positions).not.toContain('Kurs rəisi');
  await pick(form.getByRole('combobox', { name: 'Vəzifə' }), 'Akademiya rəisinin tədris işləri üzrə müavini');
  const ranks = await optionValues(form.getByRole('combobox', { name: 'Rütbə' }));
  expect(ranks.slice(1, 4)).toEqual(['polis general-polkovniki', 'polis general-leytenantı', 'polis general-mayoru']);
  await pick(form.getByRole('combobox', { name: 'Rütbə' }), 'polis polkovniki');

  // His own rights: everything, İdarəetmə closed.
  await form.getByTestId('new-account-rights').locator('summary').click();
  await form.getByRole('radio', { name: 'Fərdi' }).click();
  for (const tab of ['Ümumi baxış', 'Kursantlar və taqımlar', 'Giriş hesabları', 'Kafedralar və fənlər', 'Akademik təqvim', 'Tənzimləmələr']) {
    await form.getByRole('radiogroup', { name: `${tab}: səlahiyyət` }).getByRole('radio', { name: 'Yoxdur' }).click();
  }
  await form.getByTestId('new-account-submit').click();
  await expect(form.getByTestId('new-account-created')).toContainText('AZ09001');
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: 'Hesablarda axtarış' }).fill('AZ09001');
  const row = page.getByTestId('accounts-table').locator('tbody tr').first();
  await expect(row).toContainText('Akademiya rəisinin tədris işləri üzrə müavini · polis polkovniki');
  await expect(row).toContainText('fərdi səlahiyyət');
  await demoSaved(page);

  await signOut(page);
  await signIn(page, 'AZ09001', 'Ferhad-2026');
  await expect(page.getByTestId('nav-dashboard')).toBeVisible();
  await expect(page.getByTestId('nav-grades')).toBeVisible();
  await expect(page.getByTestId('nav-audit')).toBeVisible();
  await expect(page.getByTestId('nav-management')).toHaveCount(0);
  await expect(page.getByTestId('nav-system')).toHaveCount(0);
  // The address of a closed section leads home.
  await page.goto('/#/idareetme');
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard');
});

test('a section given for reading only shows no buttons that change it', async ({ page }) => {
  test.setTimeout(150000);
  await signIn(page, 'AZ00001', 'admin123');
  await page.getByTestId('nav-management').click();
  await editManagement(page);
  await page.getByRole('group', { name: 'İdarəetmə bölmələri' }).getByRole('button', { name: 'Giriş hesabları' }).click();
  // The inspector of the 1st course: İmtahanlar and Dərs cədvəli read only.
  await page.getByRole('textbox', { name: 'Hesablarda axtarış' }).fill('AZ00002');
  await page.getByTestId('accounts-table').locator('tbody tr').first().click();
  const card = page.getByTestId('account-panel');
  await card.getByRole('radio', { name: 'Fərdi' }).click();
  for (const section of ['İmtahanlar', 'Dərs cədvəli']) {
    await card.getByRole('radiogroup', { name: `${section}: səlahiyyət` }).getByRole('radio', { name: 'Baxış' }).click();
  }
  await card.getByRole('button', { name: 'Səlahiyyəti saxla' }).click();
  await expect(page.getByText('Səlahiyyət yeniləndi')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await demoSaved(page);

  await signOut(page);
  await signIn(page, 'AZ00002', 'demo1234');
  await page.getByTestId('nav-exams').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'exams');
  await expect(page.getByTestId('smart-import-open')).toHaveCount(0);
  await page.getByTestId('nav-schedule').click();
  await expect(page.getByRole('button', { name: 'Yükləmə və redaktə' })).toHaveCount(0);
});

test('the Texniki panel keeps the ranks and positions, the announcement and the maintenance mode', async ({ page }) => {
  test.setTimeout(150000);
  await signIn(page, 'AZ00001', 'admin123');
  await page.getByTestId('nav-system').click();
  const tabs = page.getByRole('group', { name: 'Texniki panelin bölmələri' });

  // A rank and a position with its own template.
  await tabs.getByRole('button', { name: 'Vəzifələr və rütbələr' }).click();
  await page.getByLabel('Yeni rütbə').fill('polis giziri');
  await page.getByTestId('system-ranks').getByRole('button', { name: 'Əlavə et' }).click();
  await page.getByLabel('Yeni vəzifə', { exact: true }).fill('Növbətçi inspektor');
  await pick(page.getByRole('combobox', { name: 'Yeni vəzifənin rolu' }), 'inspector');
  await page.getByTestId('system-positions').getByRole('button', { name: 'Əlavə et' }).click();
  await page.getByLabel('Bu vəzifənin səlahiyyətlərini məhdudlaşdır').check();
  await page.getByRole('radiogroup', { name: 'Arxiv: səlahiyyət' }).getByRole('radio', { name: 'Yoxdur' }).click();
  await page.getByTestId('personnel-save').click();
  await expect(page.getByText('Vəzifələr və rütbələr yadda saxlanıldı')).toBeVisible();

  // The announcement for everyone.
  await tabs.getByRole('button', { name: 'Elan və texniki iş' }).click();
  await page.getByLabel('Elanı göstər').check();
  await page.getByLabel('Elanın mətni').fill('Sabah saat 10:00-da ümumi iclas');
  await page.getByTestId('system-save').click();
  await expect(page.getByText('Texniki tənzimləmələr yadda saxlanıldı')).toBeVisible();
  await expect(page.getByTestId('announcement')).toContainText('Sabah saat 10:00-da ümumi iclas');

  // The forms offer the new rank at once.
  await page.getByTestId('nav-management').click();
  await editManagement(page);
  await page.getByRole('group', { name: 'İdarəetmə bölmələri' }).getByRole('button', { name: 'Giriş hesabları' }).click();
  await page.getByTestId('account-new').click();
  expect(await optionValues(page.getByTestId('new-account-dialog').getByRole('combobox', { name: 'Rütbə' }))).toContain('polis giziri');
  await page.keyboard.press('Escape');

  // Maintenance: the others meet the text on the sign-in page and cannot come in.
  await page.getByTestId('nav-system').click();
  await tabs.getByRole('button', { name: 'Elan və texniki iş' }).click();
  await page.getByLabel('Texniki iş rejimini aç').check();
  await page.getByLabel('Texniki iş mətni').fill('Yeniləmə gedir, 15:00-da qayıdın.');
  await page.getByTestId('system-save').click();
  await expect(page.getByTestId('maintenance-on')).toBeVisible();
  await demoSaved(page);
  await signOut(page);
  await expect(page.getByTestId('login-maintenance')).toContainText('Yeniləmə gedir, 15:00-da qayıdın.');
  await page.getByTestId('login-user').fill('AZ00002');
  await page.getByTestId('login-password').fill('demo1234');
  await page.getByTestId('login-submit').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Yeniləmə gedir' })).toBeVisible();
});
