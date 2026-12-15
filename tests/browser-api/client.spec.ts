import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => { await page.goto('/tests/fixtures/api-client.html'); });

test('the fixture uses real fetch and migrates an old token to this tab only', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts');
    localStorage.setItem('auth_token', 'old-tab-token');
    return { mock: api.USE_MOCK_API, token: api.getAuthToken(), old: localStorage.getItem('auth_token'), current: sessionStorage.getItem('auth_token') };
  });
  expect(result).toEqual({ mock: false, token: 'old-tab-token', old: null, current: 'old-tab-token' });
});

for (const [status, expires] of [[401, true], [403, false], [423, false], [500, false]] as const) {
  test(`HTTP ${status} ${expires ? 'ends' : 'keeps'} the session and preserves the response`, async ({ page }) => {
    await page.route('**/api/probe', (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Sınaq xətası' } }) }));
    const result = await page.evaluate(async () => {
      const api = await import('/src/app/lib/api.ts');
      api.setAuthToken('current-token');
      const events: string[] = [];
      api.onAuthExpired((message) => events.push(message));
      const response = await api.apiFetch('/api/probe');
      return { token: api.getAuthToken(), events, status: response.status, message: await api.readApiError(response, 'Fallback'), readable: (await response.json()).error.message };
    });
    expect(result.status).toBe(status);
    expect(result.token).toBe(expires ? null : 'current-token');
    expect(result.events).toHaveLength(expires ? 1 : 0);
    expect(result.message).toBe('Sınaq xətası');
    expect(result.readable).toBe('Sınaq xətası');
  });
}

for (const path of ['/auth/login', '/v1/categories/auth-sessions/login']) {
  test(`a rejected ${path} sign-in does not expire an existing session`, async ({ page }) => {
    await page.route(`**/api${path}`, (route) => route.fulfill({ status: 401, json: { error: 'Şifrə yanlışdır' } }));
    expect(await page.evaluate(async (path) => {
      const api = await import('/src/app/lib/api.ts');
      api.setAuthToken('other-session');
      let expired = false; api.onAuthExpired(() => { expired = true; });
      await api.apiFetch('/api' + path, { method: 'POST' });
      return { token: api.getAuthToken(), expired };
    }, path)).toEqual({ token: 'other-session', expired: false });
  });
}

test('an idle timeout carries the server reason to the dialog without consuming the answer', async ({ page }) => {
  await page.route('**/api/probe', (route) => route.fulfill({ status: 401, json: { error: { code: 'session_idle', message: 'Fəaliyyətsizlik səbəbindən sessiya bitib.' } } }));
  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts'); const events: string[] = [];
    api.onAuthExpired((text) => events.push(text));
    const response = await api.apiFetch('/api/probe');
    return { events, body: await response.json() };
  });
  expect(result.events).toEqual(['Fəaliyyətsizlik səbəbindən sessiya bitib.']);
  expect(result.body.error.code).toBe('session_idle');
});

test('a broken connection gives an Azerbaijani retry message and keeps the token', async ({ page }) => {
  await page.route('**/api/probe', (route) => route.abort('connectionreset'));
  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts'); api.setAuthToken('keep-on-network-failure');
    try { await api.apiFetch('/api/probe'); return { error: '', token: api.getAuthToken() }; }
    catch (error) { return { error: (error as Error).message, token: api.getAuthToken() }; }
  });
  expect(result.error).toContain('Şəbəkə bağlantısını yoxlayın');
  expect(result.token).toBe('keep-on-network-failure');
});

test('cancelling a request stays an AbortError and does not turn into a network failure', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts');
    const controller = new AbortController(); controller.abort();
    try { await api.apiFetch('/api/probe', { signal: controller.signal }); return ''; }
    catch (error) { return (error as Error).name; }
  });
  expect(result).toBe('AbortError');
});

test('malformed error bodies fall back safely and listeners can be removed', async ({ page }) => {
  await page.route('**/api/probe', (route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<html>Proxy failed</html>' }));
  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts'); let expired = 0; let restored = 0;
    const removeExpired = api.onAuthExpired(() => { expired++; });
    const removeRestored = api.onAuthRestored(() => { restored++; });
    removeExpired(); removeRestored(); api.notifyAuthExpired(); api.notifyAuthRestored();
    return { expired, restored, message: await api.readApiError(await api.apiFetch('/api/probe'), 'Yenidən cəhd edin') };
  });
  expect(result).toEqual({ expired: 0, restored: 0, message: 'Yenidən cəhd edin' });
});

for (const form of ['string', 'URL', 'Request'] as const) {
  test(`subject names round-trip through a ${form} request, including query and body`, async ({ page }) => {
    const received: { subject: string | null; body: unknown; header: string | undefined; override: string | undefined; method: string }[] = [];
    await page.route('**/api/subject-probe**', async (route) => {
      const request = route.request();
      received.push({ subject: new URL(request.url()).searchParams.get('subject'), body: request.postDataJSON(), header: request.headers()['x-probe'], override: request.headers()['x-override'], method: request.method() });
      await route.fulfill({ json: { subject: 'ADİAK' } });
    });
    const result = await page.evaluate(async (form) => {
      const api = await import('/src/app/lib/api.ts');
      const names = await import('/src/app/lib/subject-names.ts');
      names.setFullSubjectNames(true);
      const full = JSON.parse(names.withFullSubjectNames(JSON.stringify({ subject: 'ADİAK' }))).subject;
      const url = new URL('/api/subject-probe', location.origin); url.searchParams.set('subject', full);
      const init = { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Probe': 'kept' }, body: JSON.stringify({ subject: full }) };
      const response = form === 'Request'
        ? await api.apiFetch(new Request(url, init), { headers: { ...init.headers, 'X-Override': 'also-kept' } })
        : await api.apiFetch(form === 'URL' ? url : url.toString(), init);
      return { full, subject: (await response.json()).subject };
    }, form);
    expect(result.full).toContain('Azərbaycan dilində');
    expect(result.subject).toBe(result.full);
    expect(received).toEqual([{ subject: 'ADİAK', body: { subject: 'ADİAK' }, header: 'kept', override: form === 'Request' ? 'also-kept' : undefined, method: 'POST' }]);
  });
}

test('settings and print exports retain display names, and empty answers stay readable', async ({ page }) => {
  const received: unknown[] = [];
  await page.route('**/api/**', async (route) => {
    received.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts'); const names = await import('/src/app/lib/subject-names.ts');
    names.setFullSubjectNames(true);
    const full = JSON.parse(names.withFullSubjectNames('{"subject":"ADİAK"}')).subject;
    const statuses = [];
    for (const path of ['/admin/settings', '/statistics/export/table-pdf']) {
      const response = await api.apiFetch('/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subject: full }) });
      statuses.push({ status: response.status, text: await response.text() });
    }
    return { full, statuses };
  });
  expect(received).toEqual([{ subject: result.full }, { subject: result.full }]);
  expect(result.statuses).toEqual([{ status: 204, text: '' }, { status: 204, text: '' }]);
});

test('apiJson builds query URLs, injects auth and JSON headers, and decodes structured ApiError', async ({ page }) => {
  const received: { url: string; auth: string | undefined; contentType: string | undefined; body: unknown }[] = [];
  await page.route('**/api/deep-probe**', async (route) => {
    const request = route.request();
    received.push({
      url: new URL(request.url()).pathname + new URL(request.url()).search,
      auth: request.headers()['authorization'],
      contentType: request.headers()['content-type'],
      body: request.method() === 'POST' ? request.postDataJSON() : null,
    });
    if (request.method() === 'DELETE') {
      await route.fulfill({ status: 409, json: { error: { code: 'orphaned-results', message: 'Nəticələr var' } } });
      return;
    }
    await route.fulfill({ json: { ok: true } });
  });

  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts');
    api.setAuthToken('deep-token');
    const built = api.buildApiUrl('/deep-probe', { course: 2, records: 0, q: '  test  ', empty: '   ', skip: undefined, nil: null });
    const getResult = await api.apiJson<{ ok: boolean }>('/deep-probe', { query: { course: 2, records: 0, q: '  test  ', empty: '' } });
    const postResult = await api.apiJson<{ ok: boolean }>('/deep-probe', { method: 'POST', json: { hello: 'world' } });
    let errorInfo: { isApiError: boolean; message: string; status: number; code?: string } | null = null;
    try {
      await api.apiJson('/deep-probe', { method: 'DELETE', fallback: 'Fallback' });
    } catch (error) {
      if (error instanceof api.ApiError) {
        errorInfo = { isApiError: true, message: error.message, status: error.status, code: error.code };
      }
    }
    return { built, getResult, postResult, errorInfo };
  });

  expect(result.built).toBe('/api/deep-probe?course=2&records=0&q=test');
  expect(result.getResult).toEqual({ ok: true });
  expect(result.postResult).toEqual({ ok: true });
  expect(result.errorInfo).toEqual({ isApiError: true, message: 'Nəticələr var', status: 409, code: 'orphaned-results' });
  expect(received).toEqual([
    { url: '/api/deep-probe?course=2&records=0&q=test', auth: 'Bearer deep-token', contentType: undefined, body: null },
    { url: '/api/deep-probe', auth: 'Bearer deep-token', contentType: 'application/json', body: { hello: 'world' } },
    { url: '/api/deep-probe', auth: 'Bearer deep-token', contentType: undefined, body: null },
  ]);
});

test('apiBlob downloads binary payloads and FormData uploads keep multipart content-type', async ({ page }) => {
  let uploadContentType: string | undefined;
  await page.route('**/api/blob-probe**', (route) => route.fulfill({ status: 200, contentType: 'application/pdf', body: 'PDF-DATA' }));
  await page.route('**/api/upload-probe', (route) => {
    uploadContentType = route.request().headers()['content-type'];
    return route.fulfill({ status: 200, json: { uploaded: true } });
  });

  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts');
    api.setAuthToken('blob-token');
    const blob = await api.apiBlob('/blob-probe', { query: { course: 1 } });
    const form = new FormData();
    form.append('file', new Blob(['hello'], { type: 'text/plain' }), 'sample.txt');
    const uploaded = await api.apiJson<{ uploaded: boolean }>('/upload-probe', { method: 'POST', body: form });
    return { text: await blob.text(), size: blob.size, uploaded };
  });

  expect(result).toEqual({ text: 'PDF-DATA', size: 8, uploaded: { uploaded: true } });
  expect(uploadContentType).toContain('multipart/form-data');
});

test('extractApiErrorMessage localizes leaked English backend/proxy errors while keeping Azerbaijani text intact', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts');
    return {
      unauthorized: api.extractApiErrorMessage({ error: { message: 'Unauthorized' } }),
      forbidden: api.extractApiErrorMessage({ error: 'Forbidden' }),
      tooLarge: api.extractApiErrorMessage({ error: { message: 'File too large' } }),
      internal: api.extractApiErrorMessage({ error: { message: 'Internal Server Error' } }),
      demoEndpoint: api.extractApiErrorMessage({ error: { message: 'Demo API endpoint tapılmadı: GET /x' } }),
      generalKafedra: api.extractApiErrorMessage({ error: { message: 'General kafedrası sistem kafedrasıdır, adı dəyişdirilə bilməz' } }),
      codeOnly: api.extractApiErrorMessage({ error: { code: 'maintenance' } }),
      azerbaijani: api.extractApiErrorMessage({ error: { message: 'Yeniləmə gedir, 15:00-da qayıdın.' } }),
    };
  });

  expect(result).toEqual({
    unauthorized: 'Sessiya etibarsızdır. Yenidən daxil olun.',
    forbidden: 'Bu əməliyyat üçün icazəniz yoxdur.',
    tooLarge: 'Göndərilən məlumatın həcmi icazə verilən həddi aşır.',
    internal: 'Serverdə gözlənilməz xəta baş verdi.',
    demoEndpoint: 'Sorğu ünvanı tapılmadı.',
    generalKafedra: 'Ümumi kafedra sistem kafedrasıdır, adı dəyişdirilə bilməz',
    codeOnly: 'Sistemdə texniki işlər aparılır. Bir az sonra yenidən cəhd edin.',
    azerbaijani: 'Yeniləmə gedir, 15:00-da qayıdın.',
  });
});
