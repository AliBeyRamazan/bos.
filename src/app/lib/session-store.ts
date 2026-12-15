// Single session-scoped store for cached reference data (exam options, rooms, academic calendar,
// personnel, academy settings lifecycle, course overviews) and persisted view
// choices (extract scope, shared results period, journal viewer selection, management edit mode,
// dismissed announcement).
//
// Everything kept per tab/session lives here so:
// - Screens share one deduplicated cache with live subscriptions (useSyncExternalStore).
// - Mutations to rooms, calendar, personnel, or imported configuration refresh subscribers at once.
// - Signing out or changing auth atomically clears every cache, view choice, and sessionStorage key.
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { apiJson, getAuthToken, onAuthChanged, onAuthRestored } from '@/app/lib/api';
import type { ExamOptionsResponse } from '@/app/lib/exams-api';
import type { Room } from '@/app/lib/rooms-api';
import type { CalendarEvent } from '@/app/lib/calendar-api';
import { normalizePersonnel, type Personnel } from '@backend/services/personnel';
import { academySettings, onAcademySettings, type AcademySettings } from '@backend/services/academySettings';

// Every sessionStorage key owned by the session store (auth_token is managed by api.ts).
export const EXTRACT_SCOPE_KEY = 'extract-scope';
export const RESULTS_PERIOD_KEY = 'results-period';
export const JOURNAL_VIEWER_KEY = 'journal-viewer-selection';
export const MANAGEMENT_EDIT_MODE_KEY = 'management-edit-mode';
export const ANNOUNCEMENT_CLOSED_KEY = 'announcement-closed';
export const SESSION_VIEW_CHOICE_KEYS = [
  EXTRACT_SCOPE_KEY,
  RESULTS_PERIOD_KEY,
  JOURNAL_VIEWER_KEY,
  MANAGEMENT_EDIT_MODE_KEY,
  ANNOUNCEMENT_CLOSED_KEY,
] as const;
export const VIEW_CHOICES_FORGOTTEN = 'view-choices-forgotten';

export type ExtractScope = { course: string; team: string };
export type SharedPeriod = 'daily' | 'weekly' | 'monthly' | 'half-year';
export type JournalViewerKind = 'graded' | 'lecture';
export type JournalViewerSelection = { course: string; team: string; subject: string; journal: JournalViewerKind | '' };
export type JournalPendingDate = { key: string; date: string };
export type CourseLifecycle = { promotionMonth: number; promotionDay: number; maxCourse: number };

export type ExamOptionsSnapshot = {
  options: ExamOptionsResponse | null;
  loading: boolean;
  error: string;
};

export type AcademySettingsSnapshot = {
  settings: AcademySettings;
  lifecycle: CourseLifecycle;
};

export type SessionSlice =
  | 'examOptions'
  | 'rooms'
  | 'calendar'
  | 'personnel'
  | 'academySettings'
  | 'extractScope'
  | 'resultsPeriod'
  | 'journalSelection'
  | 'managementEditMode'
  | 'closedAnnouncement';

const REFERENCE_SLICES: SessionSlice[] = ['examOptions', 'rooms', 'calendar', 'personnel'];
const VIEW_CHOICE_SLICES: SessionSlice[] = [
  'extractScope',
  'resultsPeriod',
  'journalSelection',
  'managementEditMode',
  'closedAnnouncement',
];

const DEFAULT_LIFECYCLE: CourseLifecycle = { promotionMonth: 8, promotionDay: 30, maxCourse: 4 };
const EMPTY_ROOMS: Room[] = [];
const EMPTY_CALENDAR: CalendarEvent[] = [];
const DEFAULT_PERSONNEL: Personnel = normalizePersonnel(undefined);
const INITIAL_EXAM_OPTIONS: ExamOptionsSnapshot = { options: null, loading: false, error: '' };
export const NO_JOURNAL_SELECTION: JournalViewerSelection = { course: '', team: '', subject: '', journal: '' };

function readSessionStorage(key: string): string | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSessionStorage(key: string, value: string) {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the choice stays in memory until the page reloads.
  }
}

function removeSessionStorage(key: string) {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(key);
  } catch {
    // nothing stored
  }
}

// ---------------------------------------------------------------------------
// Subscription registry

const storeListeners = new Set<() => void>();
const sliceListeners: Record<SessionSlice, Set<() => void>> = {
  examOptions: new Set(),
  rooms: new Set(),
  calendar: new Set(),
  personnel: new Set(),
  academySettings: new Set(),
  extractScope: new Set(),
  resultsPeriod: new Set(),
  journalSelection: new Set(),
  managementEditMode: new Set(),
  closedAnnouncement: new Set(),
};

function subscribeSlice(slice: SessionSlice, listener: () => void) {
  sliceListeners[slice].add(listener);
  return () => {
    sliceListeners[slice].delete(listener);
  };
}

function notifySlices(slices: SessionSlice[]) {
  const unique = new Set<() => void>();
  for (const slice of slices) {
    sliceListeners[slice].forEach((listener) => unique.add(listener));
  }
  storeListeners.forEach((listener) => unique.add(listener));
  unique.forEach((listener) => listener());
}

/** Subscribes to any change in the session store (reference caches, view choices, or resets). */
export function subscribeSessionStore(listener: () => void) {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

// ---------------------------------------------------------------------------
// Session generation (guards against stale in-flight responses across sign-out / auth changes)

let sessionGeneration = 0;

export function getSessionGeneration() {
  return sessionGeneration;
}

// ---------------------------------------------------------------------------
// Reference cache: Exam options (/exams/options)

let examOptionsSnapshot: ExamOptionsSnapshot = INITIAL_EXAM_OPTIONS;
let examOptionsLoaded = false;
let examOptionsPromise: Promise<ExamOptionsResponse> | null = null;

export const subscribeExamOptions = (listener: () => void) => subscribeSlice('examOptions', listener);
export const getExamOptionsSnapshot = () => examOptionsSnapshot;

export function loadExamOptions({ force = false }: { force?: boolean } = {}): Promise<ExamOptionsResponse> {
  if (!force && examOptionsLoaded && examOptionsSnapshot.options) {
    return Promise.resolve(examOptionsSnapshot.options);
  }
  if (!force && examOptionsPromise) {
    return examOptionsPromise;
  }

  const generation = sessionGeneration;
  examOptionsSnapshot = {
    options: force ? examOptionsSnapshot.options : null,
    loading: true,
    error: '',
  };
  notifySlices(['examOptions']);

  const request = apiJson<ExamOptionsResponse>('/exams/options').then(
    (data) => {
      if (generation !== sessionGeneration || examOptionsPromise !== request) return data;
      examOptionsPromise = null;
      examOptionsLoaded = true;
      examOptionsSnapshot = { options: data, loading: false, error: '' };
      notifySlices(['examOptions']);
      return data;
    },
    (failure) => {
      if (generation === sessionGeneration && examOptionsPromise === request) {
        examOptionsPromise = null;
        examOptionsLoaded = false;
        const message = failure instanceof Error ? failure.message : 'Seçimlər yüklənmədi';
        examOptionsSnapshot = { options: examOptionsSnapshot.options, loading: false, error: message };
        notifySlices(['examOptions']);
      }
      throw failure;
    },
  );
  examOptionsPromise = request;
  return request;
}

export function invalidateExamOptions() {
  examOptionsLoaded = false;
  examOptionsPromise = null;
  if (examOptionsSnapshot !== INITIAL_EXAM_OPTIONS) {
    examOptionsSnapshot = INITIAL_EXAM_OPTIONS;
    notifySlices(['examOptions']);
  }
  if (sliceListeners.examOptions.size > 0 && getAuthToken()) {
    void loadExamOptions({ force: true }).catch(() => undefined);
  }
}

export function useExamOptions() {
  const snapshot = useSyncExternalStore(subscribeExamOptions, getExamOptionsSnapshot);
  useEffect(() => {
    if (!examOptionsLoaded && !examOptionsPromise) {
      void loadExamOptions().catch(() => undefined);
    }
  }, []);
  const refresh = useCallback(async () => {
    try {
      return await loadExamOptions({ force: true });
    } catch {
      return null;
    }
  }, []);
  return { ...snapshot, refresh };
}

// ---------------------------------------------------------------------------
// Reference cache: Rooms (/schedule/rooms)

let roomsSnapshot: Room[] = EMPTY_ROOMS;
let roomsLoaded = false;
let roomsPromise: Promise<Room[]> | null = null;

export const subscribeRooms = (listener: () => void) => subscribeSlice('rooms', listener);
export const getRoomsSnapshot = () => roomsSnapshot;

export function setRooms(rooms: Room[]) {
  roomsPromise = null;
  roomsLoaded = true;
  roomsSnapshot = rooms;
  notifySlices(['rooms']);
}

export function syncRoomsIfCurrent(rooms: Room[], generation: number) {
  if (generation !== sessionGeneration) return;
  setRooms(rooms);
}

export function loadRooms({ force = false }: { force?: boolean } = {}): Promise<Room[]> {
  if (!force && roomsLoaded) return Promise.resolve(roomsSnapshot);
  if (!force && roomsPromise) return roomsPromise;

  const generation = sessionGeneration;
  const request = apiJson<{ rooms: Room[] }>('/schedule/rooms', { fallback: 'Otaqlar yüklənmədi' })
    .then((response) => {
      const list = response.rooms;
      if (generation !== sessionGeneration || roomsPromise !== request) return list;
      roomsPromise = null;
      roomsLoaded = true;
      roomsSnapshot = list;
      notifySlices(['rooms']);
      return list;
    })
    .catch((error) => {
      if (generation === sessionGeneration && roomsPromise === request) {
        roomsPromise = null;
      }
      throw error;
    });
  roomsPromise = request;
  return request;
}

export function refreshRooms() {
  roomsLoaded = false;
  roomsPromise = null;
  return loadRooms({ force: true });
}

export function invalidateRooms() {
  roomsLoaded = false;
  roomsPromise = null;
  if (roomsSnapshot !== EMPTY_ROOMS) {
    roomsSnapshot = EMPTY_ROOMS;
    notifySlices(['rooms']);
  }
  if (sliceListeners.rooms.size > 0 && getAuthToken()) {
    void loadRooms({ force: true }).catch(() => undefined);
  }
}

export function useRooms(): Room[] {
  const rooms = useSyncExternalStore(subscribeRooms, getRoomsSnapshot);
  useEffect(() => {
    if (!roomsLoaded && !roomsPromise) {
      void loadRooms().catch(() => undefined);
    }
  }, []);
  return rooms;
}

// ---------------------------------------------------------------------------
// Reference cache: Academic calendar (/schedule/calendar)

let calendarSnapshot: CalendarEvent[] = EMPTY_CALENDAR;
let calendarLoaded = false;
let calendarPromise: Promise<CalendarEvent[]> | null = null;

export const subscribeCalendarEvents = (listener: () => void) => subscribeSlice('calendar', listener);
export const getCalendarEventsSnapshot = () => calendarSnapshot;

export function setCalendarEvents(events: CalendarEvent[]) {
  calendarPromise = null;
  calendarLoaded = true;
  calendarSnapshot = events;
  notifySlices(['calendar']);
}

export function syncCalendarEventsIfCurrent(events: CalendarEvent[], generation: number) {
  if (generation !== sessionGeneration) return;
  setCalendarEvents(events);
}

export function loadCalendarEvents({ force = false }: { force?: boolean } = {}): Promise<CalendarEvent[]> {
  if (!force && calendarLoaded) return Promise.resolve(calendarSnapshot);
  if (!force && calendarPromise) return calendarPromise;

  const generation = sessionGeneration;
  const request = apiJson<{ events: CalendarEvent[] }>('/schedule/calendar', { fallback: 'Akademik təqvim yüklənmədi' })
    .then((response) => {
      const list = response.events;
      if (generation !== sessionGeneration || calendarPromise !== request) return list;
      calendarPromise = null;
      calendarLoaded = true;
      calendarSnapshot = list;
      notifySlices(['calendar']);
      return list;
    })
    .catch((error) => {
      if (generation === sessionGeneration && calendarPromise === request) {
        calendarPromise = null;
      }
      throw error;
    });
  calendarPromise = request;
  return request;
}

export function refreshCalendarEvents() {
  calendarLoaded = false;
  calendarPromise = null;
  return loadCalendarEvents({ force: true });
}

export function invalidateCalendarEvents() {
  calendarLoaded = false;
  calendarPromise = null;
  if (calendarSnapshot !== EMPTY_CALENDAR) {
    calendarSnapshot = EMPTY_CALENDAR;
    notifySlices(['calendar']);
  }
  if (sliceListeners.calendar.size > 0 && getAuthToken()) {
    void loadCalendarEvents({ force: true }).catch(() => undefined);
  }
}

export function useCalendarEvents(): CalendarEvent[] {
  const events = useSyncExternalStore(subscribeCalendarEvents, getCalendarEventsSnapshot);
  useEffect(() => {
    if (!calendarLoaded && !calendarPromise) {
      void loadCalendarEvents().catch(() => undefined);
    }
  }, []);
  return events;
}

// ---------------------------------------------------------------------------
// Reference cache: Personnel ranks & positions (/admin/personnel)

let personnelSnapshot: Personnel = DEFAULT_PERSONNEL;
let personnelLoaded = false;
let personnelPromise: Promise<Personnel> | null = null;

export const subscribePersonnel = (listener: () => void) => subscribeSlice('personnel', listener);
export const getPersonnelSnapshot = () => personnelSnapshot;

export function setPersonnel(personnel: Personnel) {
  const next: Personnel = { ranks: personnel.ranks, positions: personnel.positions };
  const unchanged =
    personnelLoaded &&
    JSON.stringify(personnelSnapshot) === JSON.stringify(next);
  personnelPromise = null;
  personnelLoaded = true;
  if (unchanged) return;
  personnelSnapshot = next;
  notifySlices(['personnel']);
}

export function loadPersonnel({ force = false }: { force?: boolean } = {}): Promise<Personnel> {
  if (!force && personnelLoaded) return Promise.resolve(personnelSnapshot);
  if (!force && personnelPromise) return personnelPromise;

  const generation = sessionGeneration;
  const request = apiJson<Personnel>('/admin/personnel')
    .then((personnel) => {
      if (generation !== sessionGeneration || personnelPromise !== request) return personnel;
      personnelPromise = null;
      personnelLoaded = true;
      personnelSnapshot = personnel;
      notifySlices(['personnel']);
      return personnel;
    })
    .catch(() => {
      if (generation === sessionGeneration && personnelPromise === request) {
        personnelPromise = null;
      }
      return personnelSnapshot;
    });
  personnelPromise = request;
  return request;
}

export function refreshPersonnel() {
  personnelLoaded = false;
  personnelPromise = null;
  return loadPersonnel({ force: true });
}

export function invalidatePersonnel() {
  personnelLoaded = false;
  personnelPromise = null;
  if (personnelSnapshot !== DEFAULT_PERSONNEL) {
    personnelSnapshot = DEFAULT_PERSONNEL;
    notifySlices(['personnel']);
  }
  if (sliceListeners.personnel.size > 0 && getAuthToken()) {
    void loadPersonnel({ force: true }).catch(() => undefined);
  }
}

export function usePersonnel(): Personnel {
  const personnel = useSyncExternalStore(subscribePersonnel, getPersonnelSnapshot);
  useEffect(() => {
    if (!personnelLoaded && !personnelPromise) {
      void loadPersonnel();
    }
  }, []);
  return personnel;
}

// ---------------------------------------------------------------------------
// Academy settings lifecycle & reactive snapshot

let courseLifecycle: CourseLifecycle = DEFAULT_LIFECYCLE;
let academySettingsSnapshot: AcademySettingsSnapshot = {
  settings: academySettings(),
  lifecycle: courseLifecycle,
};

onAcademySettings((settings) => {
  academySettingsSnapshot = { settings, lifecycle: courseLifecycle };
  notifySlices(['academySettings']);
});

export const subscribeAcademySettings = (listener: () => void) => subscribeSlice('academySettings', listener);
export const getAcademySettingsSnapshot = () => academySettingsSnapshot;
export const getCourseLifecycle = () => courseLifecycle;

export function setCourseLifecycle(next: CourseLifecycle) {
  courseLifecycle = next;
  academySettingsSnapshot = { settings: academySettings(), lifecycle: courseLifecycle };
  notifySlices(['academySettings']);
}

export function useAcademySettings(): AcademySettingsSnapshot {
  return useSyncExternalStore(subscribeAcademySettings, getAcademySettingsSnapshot);
}

/** Configuration imports can replace rooms, calendar, personnel, and exam configs. */
export function invalidateAfterConfigImport() {
  invalidateExamOptions();
  invalidateRooms();
  invalidateCalendarEvents();
  invalidatePersonnel();
  clearOverviewCache();
}

// ---------------------------------------------------------------------------
// Course overview request cache (5-minute TTL, cleared atomically on session reset)

const overviewCache = new Map<string, { at: number; request: Promise<unknown> }>();

export function getOrFetchOverview<T>(key: string, fetcher: () => Promise<T>, ttlMs: number): Promise<T> {
  let entry = overviewCache.get(key);
  if (!entry || Date.now() - entry.at > ttlMs) {
    const generation = sessionGeneration;
    const created = { at: Date.now(), request: fetcher() as Promise<unknown> };
    overviewCache.set(key, created);
    created.request.catch(() => {
      if (generation === sessionGeneration && overviewCache.get(key) === created) {
        overviewCache.delete(key);
      }
    });
    entry = created;
  }
  return entry.request as Promise<T>;
}

export function clearOverviewCache() {
  overviewCache.clear();
}

export function getOverviewCacheSize() {
  return overviewCache.size;
}

// ---------------------------------------------------------------------------
// View choice: Extract scope (course + platoon)

function readScopeFromAddress(): ExtractScope | null {
  if (typeof window === 'undefined') return null;
  const query = new URLSearchParams(window.location.hash.split('?')[1] || '');
  const course = query.get('kurs');
  return course && /^\d+$/.test(course) ? { course, team: query.get('taqim') || '' } : null;
}

function readInitialExtractScope(): ExtractScope | null {
  const fromAddress = readScopeFromAddress();
  if (fromAddress) return fromAddress;
  try {
    const saved = JSON.parse(readSessionStorage(EXTRACT_SCOPE_KEY) || 'null');
    return saved && typeof saved.course === 'string' && typeof saved.team === 'string' ? saved : null;
  } catch {
    return null;
  }
}

let extractScope: ExtractScope | null = readInitialExtractScope();

export const subscribeExtractScope = (listener: () => void) => subscribeSlice('extractScope', listener);
export const getExtractScope = () => extractScope;

export function setExtractScope(next: ExtractScope) {
  extractScope = next;
  writeSessionStorage(EXTRACT_SCOPE_KEY, JSON.stringify(next));
  notifySlices(['extractScope']);
}

export function useExtractScopeValue() {
  return useSyncExternalStore(subscribeExtractScope, getExtractScope);
}

// ---------------------------------------------------------------------------
// View choice: Shared results period

export const isSharedPeriod = (value: unknown): value is SharedPeriod =>
  ['daily', 'weekly', 'monthly', 'half-year'].includes(String(value));

function readInitialResultsPeriod(): SharedPeriod {
  if (typeof window === 'undefined') return 'half-year';
  const fromAddress = new URLSearchParams(window.location.hash.split('?')[1] || '').get('dovr');
  if (isSharedPeriod(fromAddress)) return fromAddress;
  const saved = readSessionStorage(RESULTS_PERIOD_KEY);
  return isSharedPeriod(saved) ? saved : 'half-year';
}

let resultsPeriod: SharedPeriod = readInitialResultsPeriod();

export const subscribeResultsPeriod = (listener: () => void) => subscribeSlice('resultsPeriod', listener);
export const getResultsPeriod = () => resultsPeriod;

function syncPeriodToAddress(next: SharedPeriod) {
  if (typeof window === 'undefined') return;
  const [path, query = ''] = window.location.hash.split('?');
  if (!path.startsWith('#/')) return;
  const params = new URLSearchParams(query);
  params.set('dovr', next);
  window.history.replaceState(
    window.history.state,
    '',
    `${window.location.pathname}${window.location.search}${path}?${params.toString()}`,
  );
}

export function setResultsPeriod(next: SharedPeriod) {
  resultsPeriod = next;
  writeSessionStorage(RESULTS_PERIOD_KEY, next);
  syncPeriodToAddress(next);
  notifySlices(['resultsPeriod']);
}

export function useResultsPeriod(): [SharedPeriod, (next: SharedPeriod) => void] {
  const value = useSyncExternalStore(subscribeResultsPeriod, getResultsPeriod);
  return [value, setResultsPeriod];
}

// ---------------------------------------------------------------------------
// View choice: Journal viewer selection + pending date

function readInitialJournalSelection(): JournalViewerSelection {
  try {
    const saved = JSON.parse(readSessionStorage(JOURNAL_VIEWER_KEY) || 'null');
    return saved &&
      typeof saved.course === 'string' &&
      typeof saved.team === 'string' &&
      typeof saved.subject === 'string' &&
      typeof saved.journal === 'string'
      ? saved
      : NO_JOURNAL_SELECTION;
  } catch {
    return NO_JOURNAL_SELECTION;
  }
}

let journalSelection: JournalViewerSelection = readInitialJournalSelection();
let journalPendingDate: JournalPendingDate | null = null;

export const subscribeJournalViewerSelection = (listener: () => void) => subscribeSlice('journalSelection', listener);
export const getJournalViewerSelection = () => journalSelection;

export function setJournalViewerSelection(
  next: JournalViewerSelection | ((previous: JournalViewerSelection) => JournalViewerSelection),
) {
  const resolved = typeof next === 'function' ? next(journalSelection) : next;
  journalSelection = resolved;
  writeSessionStorage(JOURNAL_VIEWER_KEY, JSON.stringify(resolved));
  notifySlices(['journalSelection']);
}

export function useJournalViewerSelection(): [
  JournalViewerSelection,
  (next: JournalViewerSelection | ((previous: JournalViewerSelection) => JournalViewerSelection)) => void,
] {
  const value = useSyncExternalStore(subscribeJournalViewerSelection, getJournalViewerSelection);
  return [value, setJournalViewerSelection];
}

export function getJournalPendingDate() {
  return journalPendingDate;
}

export function setJournalPendingDate(next: JournalPendingDate | null) {
  journalPendingDate = next;
}

export function consumeJournalPendingDate(key: string): string | null {
  if (!journalPendingDate || journalPendingDate.key !== key) return null;
  const date = journalPendingDate.date;
  journalPendingDate = null;
  return date;
}

// ---------------------------------------------------------------------------
// View choice: Management edit mode

let managementEditMode = readSessionStorage(MANAGEMENT_EDIT_MODE_KEY) === '1';

export const subscribeManagementEditMode = (listener: () => void) => subscribeSlice('managementEditMode', listener);
export const getManagementEditMode = () => managementEditMode;

export function setManagementEditMode(next: boolean) {
  managementEditMode = next;
  writeSessionStorage(MANAGEMENT_EDIT_MODE_KEY, next ? '1' : '0');
  notifySlices(['managementEditMode']);
}

export function useManagementEditMode(): [boolean, (next: boolean) => void] {
  const value = useSyncExternalStore(subscribeManagementEditMode, getManagementEditMode);
  return [value, setManagementEditMode];
}

// ---------------------------------------------------------------------------
// View choice: Dismissed announcement

let closedAnnouncement = readSessionStorage(ANNOUNCEMENT_CLOSED_KEY) || '';

export const subscribeClosedAnnouncement = (listener: () => void) => subscribeSlice('closedAnnouncement', listener);
export const getClosedAnnouncement = () => closedAnnouncement;

export function setClosedAnnouncement(text: string) {
  closedAnnouncement = text;
  writeSessionStorage(ANNOUNCEMENT_CLOSED_KEY, text);
  notifySlices(['closedAnnouncement']);
}

export function useClosedAnnouncement(): [string, (text: string) => void] {
  const value = useSyncExternalStore(subscribeClosedAnnouncement, getClosedAnnouncement);
  return [value, setClosedAnnouncement];
}

// ---------------------------------------------------------------------------
// Atomic resets & auth lifecycle wiring

function clearReferenceSlicesInMemory() {
  examOptionsSnapshot = INITIAL_EXAM_OPTIONS;
  examOptionsLoaded = false;
  examOptionsPromise = null;

  roomsSnapshot = EMPTY_ROOMS;
  roomsLoaded = false;
  roomsPromise = null;

  calendarSnapshot = EMPTY_CALENDAR;
  calendarLoaded = false;
  calendarPromise = null;

  personnelSnapshot = DEFAULT_PERSONNEL;
  personnelLoaded = false;
  personnelPromise = null;

  overviewCache.clear();
}

/** Clears cached reference data and overviews while keeping view choices (used during session expiry/restore). */
export function resetSessionReferenceCaches() {
  sessionGeneration += 1;
  clearReferenceSlicesInMemory();
  notifySlices(REFERENCE_SLICES);
}

/** Atomically resets every session reference cache, overview cache, in-memory view choice, and sessionStorage key. */
export function resetSessionStore() {
  sessionGeneration += 1;
  clearReferenceSlicesInMemory();

  extractScope = null;
  resultsPeriod = 'half-year';
  journalSelection = NO_JOURNAL_SELECTION;
  journalPendingDate = null;
  managementEditMode = false;
  closedAnnouncement = '';

  for (const key of SESSION_VIEW_CHOICE_KEYS) {
    removeSessionStorage(key);
  }

  notifySlices([...REFERENCE_SLICES, ...VIEW_CHOICE_SLICES]);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(VIEW_CHOICES_FORGOTTEN));
  }
}

if (typeof window !== 'undefined') {
  onAuthChanged((detail) => {
    const switchedAccount = detail.reason === 'set' && detail.previousToken !== null && detail.previousToken !== detail.token;
    if (detail.reason === 'clear' || switchedAccount) {
      resetSessionStore();
      return;
    }
    resetSessionReferenceCaches();
  });

  onAuthRestored(() => {
    if (sliceListeners.examOptions.size > 0) void loadExamOptions({ force: true }).catch(() => undefined);
    if (sliceListeners.rooms.size > 0) void loadRooms({ force: true }).catch(() => undefined);
    if (sliceListeners.calendar.size > 0) void loadCalendarEvents({ force: true }).catch(() => undefined);
    if (sliceListeners.personnel.size > 0) void loadPersonnel({ force: true }).catch(() => undefined);
  });
}
