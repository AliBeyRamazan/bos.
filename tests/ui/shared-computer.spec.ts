import { test, expect, type Page } from '@playwright/test';
import { dismissRequestPopups } from './popup';

// A classroom computer is used by several teachers in a day: what one leaves behind must not reach
// the next. Demo accounts: the teacher Elnur Bağırlı and leadership.
async function signIn(page: Page, user: string, password: string) {
  await page.getByTestId('login-user').fill(user);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
}

const storedText = (page: Page) => page.evaluate(() => {
  const all: string[] = [];
  for (const store of [localStorage, sessionStorage]) {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index) as string;
      all.push(`${key}=${store.getItem(key)}`);
    }
  }
  return all.join('\n');
});

test('after one teacher signs out, the next person starts from the login screen with nothing of theirs', async ({ page }) => {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await signIn(page, 'AZ00006', 'demo1234');
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'journal');
  await expect(page.locator('header')).toContainText('Bağırlı');
  expect(await page.evaluate(() => sessionStorage.getItem('auth_token'))).toBeTruthy();
  const journalAddress = page.url();

  await page.getByRole('button', { name: 'Çıxış' }).click();
  await expect(page.getByTestId('login-form')).toBeVisible();
  // The token is gone from the browser, and nothing the teacher saw is kept in its storage.
  expect(await page.evaluate(() => sessionStorage.getItem('auth_token'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('auth_token'))).toBeNull();
  expect(await storedText(page)).not.toContain('Bağırlı');
  // Opening the journal's address again does not bring the journal back.
  await page.goto(journalAddress);
  await expect(page.getByTestId('main-content')).toHaveCount(0);
  await expect(page.getByTestId('login-form')).toBeVisible();

  // The next person signs in with their own account and sees their own screen.
  await signIn(page, 'AZ00001', 'admin123');
  await expect(page.getByTestId('main-content')).not.toHaveAttribute('data-page', 'journal');
  await expect(page.locator('header')).not.toContainText('Bağırlı');
});

test('a closed tab does not stay signed in: a new tab asks for the password again', async ({ page, context }) => {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await signIn(page, 'AZ00006', 'demo1234');
  await page.close();
  const next = await context.newPage();
  await dismissRequestPopups(next);
  await next.goto('/');
  await expect(next.getByTestId('login-form')).toBeVisible({ timeout: 20000 });
  await expect(next.getByTestId('main-content')).toHaveCount(0);
});

test('when a session ends, the screen under the sign-in dialog is blurred and cannot be used', async ({ page }) => {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await signIn(page, 'AZ00006', 'demo1234');
  await page.evaluate(() => sessionStorage.setItem('auth_token', 'demo.expired'));
  // The next request finds the session dead (a background one may get there first and open the dialog).
  await page.getByTestId('nav-my-requests').click({ timeout: 5000 }).catch(() => undefined);
  await expect(page.getByTestId('session-expired-dialog')).toBeVisible();
  const main = page.getByTestId('main-content');
  await expect(main).toHaveClass(/blur-lg/);
  await expect(main).toHaveAttribute('aria-hidden', 'true');
  // "Çıxış" in the dialog leaves nothing behind for the next person.
  await page.getByTestId('session-expired-dialog').getByRole('button', { name: 'Çıxış' }).click();
  await expect(page.getByTestId('login-form')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('auth_token'))).toBeNull();
});

test('signing out clears persisted view choices including results-period and management edit mode', async ({ page }) => {
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await signIn(page, 'AZ00001', 'admin123');

  await page.getByTestId('nav-grades').click();
  await page.getByRole('button', { name: 'Bu ay', exact: true }).click();
  await page.getByTestId('nav-management').click();
  await page.getByTestId('management-edit-toggle').click();
  await expect(page.getByTestId('management-edit-toggle')).toHaveAttribute('aria-pressed', 'true');

  const beforeSignOut = await page.evaluate(() => ({
    period: sessionStorage.getItem('results-period'),
    editMode: sessionStorage.getItem('management-edit-mode'),
  }));
  expect(beforeSignOut).toEqual({ period: 'monthly', editMode: '1' });

  await page.getByRole('button', { name: 'Çıxış' }).click();
  await expect(page.getByTestId('login-form')).toBeVisible();

  const afterSignOut = await page.evaluate(() => ({
    authToken: sessionStorage.getItem('auth_token'),
    extractScope: sessionStorage.getItem('extract-scope'),
    resultsPeriod: sessionStorage.getItem('results-period'),
    journalSelection: sessionStorage.getItem('journal-viewer-selection'),
    editMode: sessionStorage.getItem('management-edit-mode'),
    announcementClosed: sessionStorage.getItem('announcement-closed'),
  }));
  expect(afterSignOut).toEqual({
    authToken: null,
    extractScope: null,
    resultsPeriod: null,
    journalSelection: null,
    editMode: null,
    announcementClosed: null,
  });
});
