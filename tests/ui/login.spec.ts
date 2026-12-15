import { test, expect } from '@playwright/test';

// The login card shows the password form cleanly and signs the user in.
test('password login screen starts clean and signs in a teacher', async ({ page }) => {
  await page.goto('/?freshLogin=1');
  await expect(page.getByRole('heading', { name: 'Sistemə giriş' })).toBeVisible();
  // A real login screen: nothing is filled in, no demo account list.
  await expect(page.getByTestId('login-user')).toHaveValue('');
  await expect(page.getByTestId('login-password')).toHaveValue('');
  await expect(page.getByText('Təqdimat hesabları')).toHaveCount(0);

  await page.getByRole('button', { name: 'Şifrəni göstər', exact: true }).click();
  await expect(page.getByTestId('login-password')).toHaveAttribute('type', 'text');

  await page.getByTestId('login-user').fill('AZ00006');
  await page.getByTestId('login-password').fill('demo1234');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'journal', { timeout: 20000 });
});

test('password visibility changes preserve the value and do not submit the form', async ({ page }) => {
  const submissions: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/auth/login')) submissions.push(request.url());
  });
  await page.goto('/?freshLogin=1');
  const password = page.getByTestId('login-password');
  await password.fill('Yoxlama-123!');
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Şifrəni göstər', exact: true }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await expect(password).toHaveValue('Yoxlama-123!');
  await page.keyboard.press('Enter');
  await expect(password).toHaveAttribute('type', 'password');
  await expect(password).toHaveValue('Yoxlama-123!');
  await expect(page.getByTestId('login-form')).toBeVisible();
  expect(submissions).toHaveLength(0);
});
