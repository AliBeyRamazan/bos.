import type { Page } from '@playwright/test';

// Admins and inspectors with pending requests get the "Sorğu bildirişi" popup a moment after the
// dashboard opens. Escape pressed while it is still opening can be lost, so it is closed with its
// close button whenever it gets in the way.
const armed = new WeakSet<Page>();

export async function dismissRequestPopups(page: Page) {
  // Once per page: helpers may ask for it again.
  if (armed.has(page)) return;
  armed.add(page);
  const popup = page.getByRole('dialog').filter({ hasText: 'Sorğu bildirişi' });
  await page.addLocatorHandler(popup, async () => {
    await popup.getByRole('button', { name: 'Bağla' }).click({ timeout: 5000 }).catch(() => page.keyboard.press('Escape'));
  });
}
