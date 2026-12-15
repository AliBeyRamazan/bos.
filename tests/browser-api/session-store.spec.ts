import { test, expect } from '@playwright/test';

const SAMPLE_OPTIONS = {
  courses: [1, 2],
  teamsByCourse: { '1': [1, 2], '2': [1] },
  subjectsByTeam: { '1-1': ['Hüquq'], '1-2': ['Hüquq'], '2-1': ['Kriminalistika'] },
  students: [{ id: 1, fullName: 'Test Kursant', studentNumber: 'AZ10001', course: 1, team: 1 }],
  semester: { startDate: '2026-09-15', endDate: '2026-12-30', fromSchedule: true },
};

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/fixtures/api-client.html');
});

test('exam options cache deduplicates concurrent and repeated calls, retries after failure, and refreshes on force', async ({ page }) => {
  let hits = 0;
  let shouldFail = false;
  await page.route('**/api/exams/options', async (route) => {
    hits += 1;
    if (shouldFail) {
      shouldFail = false;
      await route.fulfill({ status: 500, json: { error: 'Server xətası' } });
      return;
    }
    await route.fulfill({
      json: {
        ...SAMPLE_OPTIONS,
        courses: hits === 1 ? [1, 2] : [1, 2, 3],
      },
    });
  });

  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts');
    const store = await import('/src/app/lib/session-store.ts');
    const examsApi = await import('/src/app/lib/exams-api.ts');

    api.setAuthToken('user-a');
    let notifications = 0;
    const stop = store.subscribeExamOptions(() => {
      notifications += 1;
    });

    const [a, b, c] = await Promise.all([
      store.loadExamOptions(),
      examsApi.fetchExamOptions(),
      store.loadExamOptions(),
    ]);
    const d = await examsApi.fetchExamOptions();
    const afterFirstCache = {
      sameObject: a === b && b === c && c === d,
      courses: d.courses,
      snapshotCourses: store.getExamOptionsSnapshot().options?.courses,
      notifications,
    };

    const refreshed = await store.loadExamOptions({ force: true });
    stop();

    return {
      afterFirstCache,
      refreshedCourses: refreshed.courses,
      finalNotifications: notifications,
    };
  });

  expect(hits).toBe(2);
  expect(result.afterFirstCache.sameObject).toBe(true);
  expect(result.afterFirstCache.courses).toEqual([1, 2]);
  expect(result.afterFirstCache.snapshotCourses).toEqual([1, 2]);
  expect(result.afterFirstCache.notifications).toBeGreaterThanOrEqual(2);
  expect(result.refreshedCourses).toEqual([1, 2, 3]);
  expect(result.finalNotifications).toBeGreaterThan(result.afterFirstCache.notifications);

  shouldFail = true;
  const retryResult = await page.evaluate(async () => {
    const store = await import('/src/app/lib/session-store.ts');
    store.resetSessionReferenceCaches();
    let failedMessage = '';
    try {
      await store.loadExamOptions();
    } catch (error) {
      failedMessage = error instanceof Error ? error.message : String(error);
    }
    const snapshotAfterError = store.getExamOptionsSnapshot();
    const recovered = await store.loadExamOptions();
    return {
      failedMessage,
      errorInSnapshot: snapshotAfterError.error,
      recoveredCourses: recovered.courses,
      snapshotErrorAfterRecovery: store.getExamOptionsSnapshot().error,
    };
  });

  expect(retryResult.failedMessage).toBe('Server xətası');
  expect(retryResult.errorInSnapshot).toBe('Server xətası');
  expect(retryResult.recoveredCourses).toEqual([1, 2, 3]);
  expect(retryResult.snapshotErrorAfterRecovery).toBe('');
});

test('rooms, calendar, and personnel mutations automatically refresh cache and notify subscribers', async ({ page }) => {
  let roomsGetHits = 0;
  let calendarGetHits = 0;
  let personnelGetHits = 0;
  let calendarEvents = [
    { start: '2026-10-01', end: '2026-10-01', name: 'Andiçmə', courses: [1], kind: 'andicme_merasimi', blocksLessons: true },
  ];

  await page.route('**/api/schedule/rooms', async (route) => {
    roomsGetHits += 1;
    await route.fulfill({ json: { rooms: [{ name: 'E-101', title: 'Zal 1', kind: 'lecture', capacity: 60 }] } });
  });
  await page.route('**/api/admin/rooms', async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({ json: { rooms: body.rooms } });
  });
  await page.route('**/api/schedule/calendar', async (route) => {
    calendarGetHits += 1;
    await route.fulfill({ json: { events: calendarEvents } });
  });
  await page.route('**/api/admin/calendar', async (route) => {
    const body = route.request().postDataJSON();
    calendarEvents = body.events;
    await route.fulfill({ json: { events: calendarEvents } });
  });
  await page.route('**/api/schedule/calendar/midterms', async (route) => {
    const body = route.request().postDataJSON();
    calendarEvents = [
      ...calendarEvents,
      ...body.events.map((item: { date: string; subject: string; course: number }) => ({
        start: item.date,
        end: item.date,
        name: `${item.subject} aralıq`,
        courses: [item.course],
        kind: 'araliq_imtahani',
        blocksLessons: false,
      })),
    ];
    await route.fulfill({ json: { added: body.events.length, replaced: 0, total: calendarEvents.length } });
  });
  await page.route('**/api/admin/personnel', async (route) => {
    personnelGetHits += 1;
    await route.fulfill({
      json: {
        ranks: ['polis leytenantı'],
        positions: [{ name: 'Müəllim', role: 'teacher', rights: null }],
      },
    });
  });
  await page.route('**/api/system/personnel', async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({
      json: {
        ranks: body.ranks,
        positions: body.positions,
        holders: {},
        ownRights: 0,
      },
    });
  });

  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts');
    const store = await import('/src/app/lib/session-store.ts');
    const roomsApi = await import('/src/app/lib/rooms-api.ts');
    const calendarApi = await import('/src/app/lib/calendar-api.ts');
    const personnelApi = await import('/src/app/lib/personnel.ts');
    const systemApi = await import('/src/app/lib/system-api.ts');

    api.setAuthToken('admin-token');

    const roomUpdates: number[] = [];
    const calendarUpdates: number[] = [];
    const personnelUpdates: string[][] = [];
    let storeEvents = 0;

    const unsubStore = store.subscribeSessionStore(() => { storeEvents += 1; });
    const unsubRooms = store.subscribeRooms(() => { roomUpdates.push(store.getRoomsSnapshot().length); });
    const unsubCalendar = store.subscribeCalendarEvents(() => { calendarUpdates.push(store.getCalendarEventsSnapshot().length); });
    const unsubPersonnel = store.subscribePersonnel(() => { personnelUpdates.push([...store.getPersonnelSnapshot().ranks]); });

    await roomsApi.loadRooms();
    await roomsApi.loadRooms();
    await calendarApi.loadCalendarEvents();
    await calendarApi.loadCalendarEvents();
    await personnelApi.loadPersonnel();
    await personnelApi.loadPersonnel();

    await roomsApi.saveRooms([
      { name: 'E-101', title: 'Zal 1', kind: 'lecture', capacity: 80 },
      { name: 'E-202', title: 'Seminar 2', kind: 'seminar', capacity: 30 },
    ]);

    await calendarApi.saveCalendarEvents([
      { start: '2026-10-01', end: '2026-10-01', name: 'Andiçmə', courses: [1], kind: 'andicme_merasimi', blocksLessons: true },
      { start: '2026-11-08', end: '2026-11-08', name: 'Zəfər günü', courses: [], kind: 'ders_yoxdur', blocksLessons: true },
    ]);

    await calendarApi.importMidtermChecks([
      { course: 1, subject: 'Hüquq', sequence: 1, date: '2026-11-20', time: '09:00', topics: '1-5' },
    ]);

    await systemApi.saveSystemPersonnel({
      ranks: ['polis polkovniki', 'polis mayoru'],
      positions: [{ name: 'Kafedra rəisi', role: 'teacher', rights: null }],
    });

    personnelApi.personnelChanged({
      ranks: ['polis general-mayoru'],
      positions: [{ name: 'Akademiyanın rəisi', role: 'admin', rights: null }],
    });

    unsubStore();
    unsubRooms();
    unsubCalendar();
    unsubPersonnel();

    return {
      roomUpdates,
      calendarUpdates,
      personnelUpdates,
      storeEvents,
      finalRooms: store.getRoomsSnapshot(),
      finalCalendarNames: store.getCalendarEventsSnapshot().map((event) => event.name),
      finalRanks: store.getPersonnelSnapshot().ranks,
    };
  });

  expect(roomsGetHits).toBe(1);
  expect(calendarGetHits).toBe(2); // initial load + automatic refresh after importMidtermChecks
  expect(personnelGetHits).toBe(1);
  expect(result.roomUpdates).toEqual([1, 2]);
  expect(result.calendarUpdates).toEqual([1, 2, 3]);
  expect(result.personnelUpdates).toEqual([
    ['polis leytenantı'],
    ['polis polkovniki', 'polis mayoru'],
    ['polis general-mayoru'],
  ]);
  expect(result.storeEvents).toBeGreaterThanOrEqual(7);
  expect(result.finalRooms).toHaveLength(2);
  expect(result.finalCalendarNames).toEqual(['Andiçmə', 'Zəfər günü', 'Hüquq aralıq']);
  expect(result.finalRanks).toEqual(['polis general-mayoru']);
});

test('sign-out and auth change atomically reset every reference cache, overview cache, and sessionStorage key including results-period', async ({ page }) => {
  let optionsHits = 0;
  await page.route('**/api/exams/options', async (route) => {
    optionsHits += 1;
    await route.fulfill({ json: { ...SAMPLE_OPTIONS, courses: [optionsHits] } });
  });
  await page.route('**/api/schedule/rooms', async (route) => {
    await route.fulfill({ json: { rooms: [{ name: 'A-1', title: 'A-1', kind: 'seminar', capacity: 25 }] } });
  });
  await page.route('**/api/schedule/calendar', async (route) => {
    await route.fulfill({
      json: { events: [{ start: '2026-10-01', end: '2026-10-01', name: 'Tədbir', courses: [], kind: 'diger', blocksLessons: false }] },
    });
  });
  await page.route('**/api/admin/personnel', async (route) => {
    await route.fulfill({ json: { ranks: ['xüsusi rütbə'], positions: [{ name: 'Xüsusi', role: 'admin', rights: null }] } });
  });

  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts');
    const store = await import('/src/app/lib/session-store.ts');
    const viewChoices = await import('/src/app/lib/view-choices.ts');

    api.setAuthToken('token-user-1');

    await Promise.all([
      store.loadExamOptions(),
      store.loadRooms(),
      store.loadCalendarEvents(),
      store.loadPersonnel(),
      store.getOrFetchOverview('token-user-1|grades|1|2026-09-01|2026-12-31', async () => ({ ok: true }), 60_000),
    ]);
    store.setExtractScope({ course: '2', team: '5' });
    store.setResultsPeriod('monthly');
    store.setJournalViewerSelection({ course: '2', team: '5', subject: 'Hüquq', journal: 'graded' });
    store.setJournalPendingDate({ key: '2|5|Hüquq|graded', date: '2026-10-15' });
    store.setManagementEditMode(true);
    store.setClosedAnnouncement('Sistem elanı');

    const storedBeforeSignOut = Object.fromEntries(
      viewChoices.SESSION_VIEW_CHOICE_KEYS.map((key) => [key, sessionStorage.getItem(key)]),
    );

    // Observe state inside the subscriber callback to verify reset atomicity.
    let atomicSnapshotInsideSubscriber: Record<string, unknown> | null = null;
    let forgottenEventCount = 0;
    const onForgotten = () => { forgottenEventCount += 1; };
    window.addEventListener(viewChoices.VIEW_CHOICES_FORGOTTEN, onForgotten);

    let resetNotifications = 0;
    const unsub = store.subscribeSessionStore(() => {
      resetNotifications += 1;
      atomicSnapshotInsideSubscriber = {
        options: store.getExamOptionsSnapshot().options,
        rooms: store.getRoomsSnapshot().length,
        calendar: store.getCalendarEventsSnapshot().length,
        personnelHasCustomRank: store.getPersonnelSnapshot().ranks.includes('xüsusi rütbə'),
        overviewSize: store.getOverviewCacheSize(),
        extractScope: store.getExtractScope(),
        resultsPeriod: store.getResultsPeriod(),
        journalSelection: store.getJournalViewerSelection(),
        pendingDate: store.getJournalPendingDate(),
        editMode: store.getManagementEditMode(),
        closedAnnouncement: store.getClosedAnnouncement(),
        storageKeysPresent: viewChoices.SESSION_VIEW_CHOICE_KEYS.filter((key) => sessionStorage.getItem(key) !== null),
      };
    });

    api.clearAuthToken();
    unsub();
    window.removeEventListener(viewChoices.VIEW_CHOICES_FORGOTTEN, onForgotten);

    api.setAuthToken('token-user-2');
    const user2Options = await store.loadExamOptions();
    store.setResultsPeriod('weekly');
    store.setExtractScope({ course: '1', team: '3' });

    api.setAuthToken('token-user-3');
    const afterDirectAuthSwap = {
      options: store.getExamOptionsSnapshot().options,
      extractScope: store.getExtractScope(),
      resultsPeriod: store.getResultsPeriod(),
      storedPeriod: sessionStorage.getItem(viewChoices.RESULTS_PERIOD_KEY),
      storedScope: sessionStorage.getItem(viewChoices.EXTRACT_SCOPE_KEY),
    };
    const user3Options = await store.loadExamOptions();

    return {
      storedBeforeSignOut,
      resetNotifications,
      forgottenEventCount,
      atomicSnapshotInsideSubscriber,
      user2Courses: user2Options.courses,
      afterDirectAuthSwap,
      user3Courses: user3Options.courses,
    };
  });

  expect(optionsHits).toBe(3);
  expect(result.storedBeforeSignOut['results-period']).toBe('monthly');
  expect(result.storedBeforeSignOut['extract-scope']).toBe(JSON.stringify({ course: '2', team: '5' }));
  expect(result.storedBeforeSignOut['management-edit-mode']).toBe('1');
  expect(result.storedBeforeSignOut['announcement-closed']).toBe('Sistem elanı');
  expect(result.resetNotifications).toBe(1);
  expect(result.forgottenEventCount).toBe(1);
  expect(result.atomicSnapshotInsideSubscriber).toEqual({
    options: null,
    rooms: 0,
    calendar: 0,
    personnelHasCustomRank: false,
    overviewSize: 0,
    extractScope: null,
    resultsPeriod: 'half-year',
    journalSelection: { course: '', team: '', subject: '', journal: '' },
    pendingDate: null,
    editMode: false,
    closedAnnouncement: '',
    storageKeysPresent: [],
  });
  expect(result.user2Courses).toEqual([2]);
  expect(result.afterDirectAuthSwap).toEqual({
    options: null,
    extractScope: null,
    resultsPeriod: 'half-year',
    storedPeriod: null,
    storedScope: null,
  });
  expect(result.user3Courses).toEqual([3]);
});

test('in-flight requests from a signed-out session cannot repopulate the store after reset', async ({ page }) => {
  let releasePending!: () => void;
  const pendingGate = new Promise<void>((resolve) => { releasePending = resolve; });

  await page.route('**/api/exams/options', async (route) => {
    await pendingGate;
    await route.fulfill({ json: SAMPLE_OPTIONS });
  });

  const evaluation = page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts');
    const store = await import('/src/app/lib/session-store.ts');
    api.setAuthToken('stale-user');

    const pending = store.loadExamOptions();
    // Wait a tick so the fetch is in flight, then sign out before the server responds.
    await new Promise((resolve) => setTimeout(resolve, 20));
    api.clearAuthToken();

    let notifiedAfterReset = 0;
    const stop = store.subscribeExamOptions(() => { notifiedAfterReset += 1; });
    await pending;
    stop();

    return {
      snapshot: store.getExamOptionsSnapshot(),
      notifiedAfterReset,
    };
  });

  await page.waitForTimeout(80);
  releasePending();
  const result = await evaluation;

  expect(result.snapshot.options).toBeNull();
  expect(result.snapshot.loading).toBe(false);
  expect(result.notifiedAfterReset).toBe(0);
});

test('session expiry clears cached reference data while preserving view choices until explicit sign-out', async ({ page }) => {
  await page.route('**/api/exams/options', async (route) => {
    await route.fulfill({ json: SAMPLE_OPTIONS });
  });

  const result = await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts');
    const store = await import('/src/app/lib/session-store.ts');
    const viewChoices = await import('/src/app/lib/view-choices.ts');

    api.setAuthToken('active-user');
    await store.loadExamOptions();
    store.setExtractScope({ course: '2', team: '1' });
    store.setResultsPeriod('weekly');

    // Expiry blurs the screen so the same user can re-enter their password without losing selections.
    api.notifyAuthExpired();
    const duringExpiry = {
      options: store.getExamOptionsSnapshot().options,
      extractScope: store.getExtractScope(),
      resultsPeriod: store.getResultsPeriod(),
      storedPeriod: sessionStorage.getItem(viewChoices.RESULTS_PERIOD_KEY),
    };

    // Choosing sign-out from the expired dialog clears view choices and sessionStorage keys too.
    viewChoices.forgetViewChoices();
    const afterSignOut = {
      extractScope: store.getExtractScope(),
      resultsPeriod: store.getResultsPeriod(),
      storedPeriod: sessionStorage.getItem(viewChoices.RESULTS_PERIOD_KEY),
      storedScope: sessionStorage.getItem(viewChoices.EXTRACT_SCOPE_KEY),
    };

    return { duringExpiry, afterSignOut };
  });

  expect(result.duringExpiry).toEqual({
    options: null,
    extractScope: { course: '2', team: '1' },
    resultsPeriod: 'weekly',
    storedPeriod: 'weekly',
  });
  expect(result.afterSignOut).toEqual({
    extractScope: null,
    resultsPeriod: 'half-year',
    storedPeriod: null,
    storedScope: null,
  });
});

test('mounted React hooks share one exam-options request, re-render on mutations, and reset cleanly on sign-out', async ({ page }) => {
  let optionsHits = 0;
  let calendarEvents = [
    { start: '2026-10-01', end: '2026-10-01', name: 'Andiçmə', courses: [1], kind: 'andicme_merasimi', blocksLessons: true },
  ];

  await page.route('**/api/exams/options', async (route) => {
    optionsHits += 1;
    await route.fulfill({ json: SAMPLE_OPTIONS });
  });
  await page.route('**/api/schedule/rooms', async (route) => {
    await route.fulfill({ json: { rooms: [{ name: 'E-101', title: 'Zal 1', kind: 'lecture', capacity: 60 }] } });
  });
  await page.route('**/api/admin/rooms', async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({ json: { rooms: body.rooms } });
  });
  await page.route('**/api/schedule/calendar', async (route) => {
    await route.fulfill({ json: { events: calendarEvents } });
  });
  await page.route('**/api/schedule/calendar/midterms', async (route) => {
    calendarEvents = [
      ...calendarEvents,
      { start: '2026-11-20', end: '2026-11-20', name: 'Hüquq aralıq', courses: [1], kind: 'araliq_imtahani', blocksLessons: false },
    ];
    await route.fulfill({ json: { added: 1, replaced: 0, total: calendarEvents.length } });
  });
  await page.route('**/api/admin/personnel', async (route) => {
    await route.fulfill({ json: { ranks: ['polis kapitanı'], positions: [{ name: 'Müəllim', role: 'teacher', rights: null }] } });
  });
  await page.route('**/api/system/personnel', async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({ json: { ranks: body.ranks, positions: body.positions, holders: {}, ownRights: 0 } });
  });

  const result = await page.evaluate(async () => {
    const { mountStoreHarness } = await import('/tests/fixtures/session-store-harness.tsx');
    const api = await import('/src/app/lib/api.ts');
    const store = await import('/src/app/lib/session-store.ts');
    const roomsApi = await import('/src/app/lib/rooms-api.ts');
    const calendarApi = await import('/src/app/lib/calendar-api.ts');
    const systemApi = await import('/src/app/lib/system-api.ts');

    api.setAuthToken('react-user-1');

    const harness = mountStoreHarness();
    const readDom = harness.read;

    const waitUntil = async (predicate: () => boolean) => {
      const deadline = Date.now() + 3000;
      while (!predicate() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
    };

    await waitUntil(() => readDom().opt3 === '1,2' && readDom().rooms === 'E-101' && readDom().calendar === 'Andiçmə' && readDom().ranks === 'polis kapitanı');
    const initial = readDom();

    await roomsApi.saveRooms([
      { name: 'E-101', title: 'Zal 1', kind: 'lecture', capacity: 60 },
      { name: 'E-305', title: 'Zal 3', kind: 'seminar', capacity: 25 },
    ]);
    await calendarApi.importMidtermChecks([
      { course: 1, subject: 'Hüquq', sequence: 1, date: '2026-11-20', time: '09:00', topics: '1-5' },
    ]);
    await systemApi.saveSystemPersonnel({
      ranks: ['polis mayoru'],
      positions: [{ name: 'Müəllim', role: 'teacher', rights: null }],
    });
    store.setResultsPeriod('monthly');
    store.setManagementEditMode(true);
    store.setClosedAnnouncement('Elan 1');
    await waitUntil(() => readDom().rooms === 'E-101,E-305' && readDom().calendar === 'Andiçmə,Hüquq aralıq' && readDom().ranks === 'polis mayoru' && readDom().period === 'monthly');
    const afterMutations = readDom();

    api.clearAuthToken();
    await waitUntil(() => readDom().opt1 === 'none' && readDom().rooms === '' && readDom().calendar === '' && readDom().period === 'half-year' && readDom().edit === 'false' && readDom().closed === '');
    const afterSignOut = readDom();
    const remainingKeys = store.SESSION_VIEW_CHOICE_KEYS.filter((key) => sessionStorage.getItem(key) !== null);

    harness.unmount();
    return { initial, afterMutations, afterSignOut, remainingKeys };
  });

  expect(optionsHits).toBe(1);
  expect(result.initial).toEqual({
    opt1: '1,2',
    opt2: '1,2',
    opt3: '1,2',
    rooms: 'E-101',
    calendar: 'Andiçmə',
    ranks: 'polis kapitanı',
    period: 'half-year',
    edit: 'false',
    closed: '',
  });
  expect(result.afterMutations).toEqual({
    opt1: '1,2',
    opt2: '1,2',
    opt3: '1,2',
    rooms: 'E-101,E-305',
    calendar: 'Andiçmə,Hüquq aralıq',
    ranks: 'polis mayoru',
    period: 'monthly',
    edit: 'true',
    closed: 'Elan 1',
  });
  expect(result.afterSignOut.opt1).toBe('none');
  expect(result.afterSignOut.opt2).toBe('none');
  expect(result.afterSignOut.opt3).toBe('none');
  expect(result.afterSignOut.rooms).toBe('');
  expect(result.afterSignOut.calendar).toBe('');
  expect(result.afterSignOut.period).toBe('half-year');
  expect(result.afterSignOut.edit).toBe('false');
  expect(result.afterSignOut.closed).toBe('');
  expect(result.remainingKeys).toEqual([]);
});
