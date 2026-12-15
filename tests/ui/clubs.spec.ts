import { test, expect, type Page } from '@playwright/test';

async function loginAdmin(page: Page) {
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'dashboard', { timeout: 20000 });
  // The demo's pending requests open their popup over the home page, late on a busy machine.
  const popup = page.getByRole('dialog', { name: 'Sorğu bildirişi' });
  try {
    await popup.waitFor({ timeout: 15000 });
    await popup.getByRole('button', { name: 'Bağla' }).click();
    await expect(popup).toHaveCount(0);
  } catch {
    // no popup
  }
}

test('leadership sees the clubs, admits a cadet after the entry check and creates a club', async ({ page }) => {
  test.setTimeout(120000);
  await loginAdmin(page);
  await page.getByTestId('nav-clubs').click();
  await expect(page.getByTestId('main-content')).toHaveAttribute('data-page', 'clubs');
  const cards = page.getByTestId('club-card');
  // Six active clubs and courses, then the two paused ones.
  await expect(cards).toHaveCount(8);
  await expect(cards.filter({ hasText: 'Qeyri-aktiv' })).toHaveCount(2);
  await expect(cards.last()).toContainText('Qeyri-aktiv');

  // A cadet passes the entry check of the cyber club and joins with the score.
  await page.getByRole('button', { name: 'Kiber klub: ətraflı' }).click();
  const details = page.getByTestId('club-details');
  const members = details.locator('tbody tr');
  await expect(members).toHaveCount(12);
  await details.getByLabel('Kursant axtar').fill('Abbasov');
  await details.getByRole('option').first().click();
  await details.getByLabel('Qəbul balı').fill('88');
  await details.getByRole('button', { name: 'Qəbul et' }).click();
  await expect(members).toHaveCount(13);
  await expect(details).toContainText('13 / 15');
  await page.keyboard.press('Escape');

  // A paused club takes no one.
  await page.getByRole('button', { name: 'Dil hazırlığı dərnəyi: ətraflı' }).click();
  await expect(page.getByTestId('club-details')).toContainText('yeni kursant qəbul edilmir');
  await page.keyboard.press('Escape');

  // A new club with its courses, conditions and checked skills.
  await page.getByTestId('club-create').click();
  const form = page.getByTestId('club-form');
  await form.getByPlaceholder('Məs: Kiber klub').fill('Hüquqşünas natiq dərnəyi');
  await form.getByRole('button', { name: '4-cü kurs' }).click();
  await form.getByLabel('Qəbul şərtləri').fill('Orta bal 65-dən yuxarı\nNatiqlik üzrə çıxış');
  await form.getByLabel('Yoxlanılan bilik və bacarıqlar').fill('İctimai çıxış');
  await form.getByRole('button', { name: 'Dərnəyi yarat' }).click();
  await expect(page.getByTestId('club-details')).toContainText('Hüquqşünas natiq dərnəyi');
  await expect(page.getByTestId('club-details')).toContainText('4-cü kurs');
  await page.keyboard.press('Escape');
  await expect(cards).toHaveCount(9);
});

// A demo saved by an earlier version has no club list, or an empty one when an open page saved the
// new state shape before the sample clubs arrived; neither carries the flag of the seeded clubs.
for (const saved of ['without a club list', 'with an empty club list'] as const) test(`a demo saved ${saved} gets the sample clubs on its next start`, async ({ page }) => {
  test.setTimeout(120000);
  await loginAdmin(page);
  // Let the first save of the fresh demo finish, then make it look like the old one.
  await page.waitForTimeout(1500);
  await page.evaluate(async (emptyList) => {
    const open = () => new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('electronic-journal-demo', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const store = await open();
    const raw: unknown = await new Promise((resolve, reject) => {
      const request = store.transaction('state', 'readonly').objectStore('state').get('v36');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const text = raw instanceof Blob ? await new Response(raw.stream().pipeThrough(new DecompressionStream('gzip'))).text() : String(raw);
    const state = JSON.parse(text);
    if (emptyList) state.clubs = [];
    else delete state.clubs;
    const blob = await new Response(new Blob([JSON.stringify(state)]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
    await new Promise<void>((resolve, reject) => {
      const transaction = store.transaction('state', 'readwrite');
      transaction.objectStore('state').put(blob, 'v36');
      transaction.objectStore('state').delete('demo-clubs-seeded');
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }, saved === 'with an empty club list');
  await page.reload();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
  const popup = page.getByRole('dialog', { name: 'Sorğu bildirişi' });
  try {
    await popup.waitFor({ timeout: 15000 });
    await popup.getByRole('button', { name: 'Bağla' }).click();
  } catch {
    // no popup
  }
  await page.getByTestId('nav-clubs').click();
  await expect(page.getByTestId('club-card')).toHaveCount(8);
});
