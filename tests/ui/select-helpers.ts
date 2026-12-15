// The site's drop-down lists are Radix selects (a button and a listbox), not native <select>s.
import { expect, type Locator, type Page } from '@playwright/test';

/** Opens the list and picks the option with this value (or the n-th option). */
export async function pick(trigger: Locator, value: string | { index: number }) {
  const page = trigger.page();
  await trigger.click();
  const listbox = page.getByRole('listbox');
  const option = typeof value === 'string'
    ? listbox.locator(`[role="option"][data-value=${JSON.stringify(value)}]`)
    : listbox.getByRole('option').nth(value.index);
  await option.click();
  await expect(listbox).toHaveCount(0);
}

/** The values of the list's options (the list is opened and closed again). */
export async function optionValues(trigger: Locator) {
  const page = trigger.page();
  await trigger.click();
  const listbox = page.getByRole('listbox');
  await expect(listbox).toBeVisible();
  const values = await listbox.locator('[role="option"]').evaluateAll((items) => items.map((item) => item.getAttribute('data-value') || ''));
  await page.keyboard.press('Escape');
  await expect(listbox).toHaveCount(0);
  return values;
}

/** İdarəetmə opens for reading; the tests that add or change things turn the edit mode on. */
export async function editManagement(page: Page) {
  const toggle = page.getByTestId('management-edit-toggle');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
}

// İdarəetmə opens on "Ümumi baxış" for leadership; inspectors have only the cadets.
export async function openCadets(page: Page) {
  await page.getByRole('group', { name: 'İdarəetmə bölmələri' }).getByRole('button', { name: 'Kursantlar və taqımlar' }).click();
}
