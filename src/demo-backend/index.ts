// Demo mode: the real backend (backend/src/app.ts with all its routes, checks and reports) runs in the
// browser on an in-memory database with sample data, so the demo behaves exactly like the real system.
// Vite swaps the Node-only modules (Express, PostgreSQL, JWT...) for the stand-ins in ./shims.
import { createApp } from '../../backend/src/app';
import { loadDatabaseState } from '../../backend/src/database/memory';
import { journalRevision, structureRevision } from '../../backend/src/database/revision';
import { buildDemoClubs, buildDemoState, completeDemoTeacherJournals, numberAddedLessonTopics } from './seed';
import { bakuToday } from '@/app/lib/academy-time';

type JsonRecord = Record<string, any>;
type DemoResult = { status: number; headers: Record<string, string>; body: string | Uint8Array | ArrayBuffer | null };

const DB_NAME = 'electronic-journal-demo';
const STORE = 'state';
// Bumped whenever the sample data changes (v3: passport-ID logins; v4: 530/550/480/300 cadets per course;
// v5: second Cinayət hüququ teacher for replacement requests; v6: autumn semester with three subjects
// per team, free work, midterm/semester exams and score schemes; v7: AZ12345 card numbers, two unfilled
// lessons for the early warnings; v8: the real numbers of cadets per course, 543/568/495/301; v9: exams dated
// before the last teaching week; v10: the last week's grade trend and autumn attendance; v11: a few past actions in the audit log; v12: the
// weekly trend differs between courses; v13 adds the current open lesson and its demo grades; v14
// fills summer journal marks; v15 adds enough demo lesson dates for the 26-date journal; v25: a seminar and a
// kollokvium of the same day each get their own records, every grade carries its lesson kind; v27: the schedule's current timetable with MTP topics, its calendar and midterms; v28: the MTP hours on the subjects; v29: the cadets' family situation; v30: the timetable's rooms; v31: the clubs' meetings; v32: invented teacher names, so no saved demo keeps the timetable's real ones; v33: weak cadets 1% instead of 10%; v34: at most 25 cadets in a platoon, so the 4th course has 300; v35: the accounts' last sign-in days; v36: the course's inspector, not leadership, answered the seeded request).
const STATE_KEY = 'v36';
// v3 also fills today's lessons, including demos previously completed only through yesterday.
// Stored in the same transaction as the completed records; a failed write is retried next start.
const COMPLETED_JOURNALS_KEY = 'demo-all-teachers-completed-journals-v3';
let completedJournalsDay = '';
// Set once the sample clubs are in the saved demo (see the start below).
const CLUBS_SEEDED_KEY = 'demo-clubs-seeded';
const LEGACY_STORAGE_KEY = 'electronic-journal-demo-state-v1';
const LEGACY_STATE_KEYS = ['v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8', 'v9', 'v10', 'v11', 'v12', 'v13', 'v14', 'v15', 'v16', 'v17', 'v18', 'v19', 'v20', 'v21', 'v22', 'v23', 'v24', 'v25', 'v26', 'v27', 'v28', 'v29', 'v30', 'v31', 'v32', 'v33', 'v34', 'v35'];
const SIMULATED_LATENCY_MS = 40;

function openStore(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

// The academy's state is tens of megabytes of JSON, more than a browser stores as one string, so it
// is kept gzip-compressed as a Blob (about a tenth of the size). Written at once it would hold the
// page for a second, so it is serialised a slice of records at a time and fed to the compressor
// piece by piece, the browser free to answer clicks and paint in between.
const SLICE = 2000;
const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// The same text as JSON.stringify(state), in parts.
async function* jsonParts(state: JsonRecord): AsyncGenerator<string> {
  let since = performance.now();
  const breathe = async () => {
    if (performance.now() - since < 12) return;
    await yieldToBrowser();
    since = performance.now();
  };
  yield '{';
  let first = true;
  for (const [key, value] of Object.entries(state)) {
    if (value === undefined || typeof value === 'function') continue;
    yield `${first ? '' : ','}${JSON.stringify(key)}:`;
    first = false;
    if (Array.isArray(value) && value.length > SLICE) {
      yield '[';
      for (let start = 0; start < value.length; start += SLICE) {
        yield `${start ? ',' : ''}${JSON.stringify(value.slice(start, start + SLICE)).slice(1, -1)}`;
        await breathe();
      }
      yield ']';
    } else {
      yield JSON.stringify(value) ?? 'null';
      await breathe();
    }
  }
  yield '}';
}

// The compressor runs in a worker of its own: gzip of tens of MB would otherwise take the page's
// thread. It takes the parts as they come and answers the finished Blob.
const COMPRESSOR = `
const stream = new CompressionStream('gzip');
const output = new Response(stream.readable).blob();
const writer = stream.writable.getWriter();
const encoder = new TextEncoder();
onmessage = (event) => {
  if (event.data === null) writer.close().then(() => output).then((blob) => postMessage(blob), (error) => postMessage({ error: String(error) }));
  else writer.write(encoder.encode(event.data));
};`;

function compressorWorker(): Worker | null {
  try {
    return new Worker(URL.createObjectURL(new Blob([COMPRESSOR], { type: 'text/javascript' })));
  } catch {
    return null;
  }
}

async function compress(state: JsonRecord): Promise<Blob | string> {
  if (typeof CompressionStream !== 'function') return JSON.stringify(state);
  const worker = compressorWorker();
  if (worker) {
    try {
      const done = new Promise<Blob>((resolve, reject) => {
        worker.onmessage = (event) => (event.data instanceof Blob ? resolve(event.data) : reject(new Error(event.data?.error || 'gzip')));
        worker.onerror = () => reject(new Error('gzip'));
      });
      for await (const part of jsonParts(state)) worker.postMessage(part);
      worker.postMessage(null);
      return await done;
    } finally {
      worker.terminate();
    }
  }
  const stream = new CompressionStream('gzip');
  const output = new Response(stream.readable).blob();
  const writer = stream.writable.getWriter();
  const encoder = new TextEncoder();
  for await (const part of jsonParts(state)) await writer.write(encoder.encode(part));
  await writer.close();
  return output;
}

async function decompress(value: unknown): Promise<string | null> {
  if (typeof value === 'string') return value;
  if (!(value instanceof Blob) || typeof DecompressionStream !== 'function') return null;
  return new Response(value.stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

// The academy's big record lists are kept apart from the rest of the state and written again only
// when they changed: grades and attendance (about 100 MB of JSON) when the journal changed, the
// timetable when anything but the journal changed (database/revision.ts). A sign-in, a log entry or
// an account's change then rewrites a few megabytes instead of the whole academy.
const PARTS = [
  { name: 'journal', keys: ['grades', 'attendance'], revision: journalRevision },
  { name: 'timetable', keys: ['schedule'], revision: structureRevision },
] as const;
const PART_KEYS = new Set<string>(PARTS.flatMap((part) => part.keys));
const partKey = (stateKey: string, name: string) => `${stateKey}:${name}`;
// The revision each part was last written at; a part not in it is written at the next save.
const writtenAt = new Map<string, number>();

function readValues(store: IDBDatabase, keys: string[]) {
  return new Promise<unknown[]>((resolve) => {
    try {
      const objectStore = store.transaction(STORE, 'readonly').objectStore(STORE);
      const values: unknown[] = [];
      let left = keys.length;
      keys.forEach((key, index) => {
        const request = objectStore.get(key);
        request.onsuccess = () => {
          values[index] = request.result ?? null;
          if (--left === 0) resolve(values);
        };
        request.onerror = () => resolve(keys.map(() => null));
      });
    } catch {
      resolve(keys.map(() => null));
    }
  });
}

// The saved state and whether it came in parts (then what is stored is what was read).
async function readSavedState(): Promise<{ state: JsonRecord; inParts: boolean } | null> {
  const store = await openStore();
  if (!store) return null;
  // One read for the rest and every part: they are written together, so they match.
  const [raw, ...parts] = await readValues(store, [STATE_KEY, ...PARTS.map((part) => partKey(STATE_KEY, part.name))]);
  try {
    const text = await decompress(raw);
    if (!text) return null;
    const state = JSON.parse(text);
    if (!Array.isArray(state.__parts)) return { state, inParts: false };
    delete state.__parts;
    for (const value of parts) {
      const partText = await decompress(value);
      if (!partText) return null;
      Object.assign(state, JSON.parse(partText));
    }
    return { state, inParts: true };
  } catch {
    return null;
  }
}

async function writeSavedState(state: JsonRecord | null) {
  const store = await openStore();
  if (!store) return;
  const puts: Array<[string, unknown]> = [];
  const written: Array<[string, number]> = [];
  if (state !== null) {
    for (const part of PARTS) {
      const revision = part.revision();
      if (writtenAt.get(part.name) === revision) continue;
      const values = Object.fromEntries(part.keys.map((key) => [key, state[key]]));
      puts.push([partKey(STATE_KEY, part.name), await compress(values).catch(() => JSON.stringify(values))]);
      written.push([part.name, revision]);
    }
    const rest: JsonRecord = { __parts: PARTS.map((part) => part.name) };
    for (const [key, value] of Object.entries(state)) if (!PART_KEYS.has(key)) rest[key] = value;
    puts.push([STATE_KEY, await compress(rest).catch(() => JSON.stringify(rest))]);
    if (completedJournalsDay) puts.push([COMPLETED_JOURNALS_KEY, completedJournalsDay]);
  }
  // One transaction: the store never holds a new part beside an older rest.
  await new Promise<void>((resolve) => {
    try {
      const transaction = store.transaction(STORE, 'readwrite');
      const objectStore = transaction.objectStore(STORE);
      if (state === null) {
        for (const key of [STATE_KEY, COMPLETED_JOURNALS_KEY, ...PARTS.map((part) => partKey(STATE_KEY, part.name))]) objectStore.delete(key);
        writtenAt.clear();
      } else puts.forEach(([key, value]) => objectStore.put(value, key));
      transaction.oncomplete = () => {
        written.forEach(([name, revision]) => writtenAt.set(name, revision));
        resolve();
      };
      transaction.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// Small values kept beside the state in the same store (a flag such as "the sample clubs were added").
async function readStoreValue(key: string): Promise<unknown> {
  const store = await openStore();
  if (!store) return null;
  return new Promise<unknown>((resolve) => {
    try {
      const request = store.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeStoreValue(key: string, value: unknown) {
  const store = await openStore();
  if (!store) return;
  await new Promise<void>((resolve) => {
    try {
      const transaction = store.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function deleteSavedStates(keys: string[]) {
  const store = await openStore();
  if (!store) return;
  await new Promise<void>((resolve) => {
    try {
      const transaction = store.transaction(STORE, 'readwrite');
      for (const key of keys) {
        transaction.objectStore(STORE).delete(key);
        for (const part of PARTS) transaction.objectStore(STORE).delete(partKey(key, part.name));
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

let saveTimer: number | null = null;
let pendingState: unknown = null;
// A change not yet written: waiting for the pause, or for the browser to be idle.
let unsaved = false;

let writing: Promise<void> | null = null;

// One write at a time: a change made while one is under way is written after it, so an older state
// never lands last (the state may also change between the slices of a write).
function writePending() {
  if (!unsaved || writing) return;
  unsaved = false;
  const write = writeSavedState(pendingState as JsonRecord).finally(() => {
    if (writing === write) writing = null;
    writePending();
  });
  writing = write;
}

// Automated checks wait for this before reloading the page: true while a change is not yet stored.
(window as unknown as { __DEMO_UNSAVED__?: () => boolean }).__DEMO_UNSAVED__ = () => unsaved || writing !== null;

// Leaving the page while a change is still being written would lose it: the browser asks first.
window.addEventListener('beforeunload', (event) => {
  if (!unsaved && writing === null) return;
  event.preventDefault();
  event.returnValue = '';
});

// Saving serialises the whole academy (tens of MB): it waits until changes stop for a moment and
// the browser is idle, so a login or a screen that is loading is not held up by it.
// Changes are written soon after they stop coming: a teacher who saves and reloads the page at once
// must still find the saved journal (the write that pagehide starts may not finish before the unload).
function scheduleSave(state: unknown) {
  pendingState = state;
  unsaved = true;
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    writePending();
  }, 200);
}

// A change made just before the tab closes or reloads is still saved, also when it was already
// waiting for an idle moment.
window.addEventListener('pagehide', () => {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
  writePending();
});

// The backend logs every request; in the browser console that is only noise.
function silenceRequestLogs() {
  const original = console.info.bind(console);
  console.info = (...args: unknown[]) => {
    if (typeof args[0] === 'string' && (args[0].startsWith('[request]') || args[0].startsWith('[audit]') || args[0].startsWith('[auth]'))) return;
    original(...args);
  };
}

let appPromise: Promise<ReturnType<typeof createApp>> | null = null;

function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      silenceRequestLogs();
      try {
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        // storage may be unavailable
      }
      await deleteSavedStates(LEGACY_STATE_KEYS);
      const read = await readSavedState();
      const saved = read?.state ?? null;
      // Rename the original sample leader in saved demos too, without resetting the user's work.
      const leader = saved?.teachers?.['teacher-admin-1'];
      const renamedLeader = leader?.username === 'AZ00001' && (
        (leader.name === 'Rəşad' && leader.surname === 'Hüseynov') ||
        (leader.name === 'Campolad' && leader.surname === 'Daanov')
      );
      if (renamedLeader) {
        leader.name = 'Canpolad';
        leader.surname = 'Daanov';
      }
      // A demo saved before the clubs existed gets the sample clubs once and keeps everything else.
      // An empty list counts too: a page open while the site was updated may have saved the new,
      // empty list before this step arrived. The flag keeps clubs deleted by hand from coming back.
      const clubsSeeded = Boolean(await readStoreValue(CLUBS_SEEDED_KEY));
      const addClubs = Boolean(saved) && !clubsSeeded && (!Array.isArray(saved?.clubs) || saved.clubs.length === 0);
      if (saved && addClubs) saved.clubs = buildDemoClubs(Array.isArray(saved.students) ? saved.students : []);
      // Complete legacy sample gaps in place once per academy day; do not reset saved user work.
      completedJournalsDay = bakuToday();
      const migrateJournals = await readStoreValue(COMPLETED_JOURNALS_KEY) !== completedJournalsDay;
      if (saved && migrateJournals) completeDemoTeacherJournals(saved, completedJournalsDay);
      // A demo saved before its added lessons had MTP topic numbers gets them in place.
      const retopiced = Boolean(saved) && Array.isArray(saved?.schedule) && numberAddedLessonTopics(saved!.schedule);
      const state = loadDatabaseState(saved || buildDemoState(), scheduleSave);
      if (!saved || addClubs || retopiced || renamedLeader || migrateJournals) scheduleSave(state);
      // Read in parts and not changed on the way in: the stored parts are the memory's.
      if (read?.inParts && !unsaved) PARTS.forEach((part) => writtenAt.set(part.name, part.revision()));
      if (!clubsSeeded) await writeStoreValue(CLUBS_SEEDED_KEY, true);
      return createApp();
    })();
  }
  return appPromise;
}

// Starts the demo over with the original sample data.
export async function resetDemoData() {
  await writeSavedState(null);
  completedJournalsDay = bakuToday();
  loadDatabaseState(buildDemoState(), scheduleSave);
}

function headerRecord(headers?: HeadersInit) {
  const result: Record<string, string> = {};
  new Headers(headers || {}).forEach((value, key) => {
    result[key.toLowerCase()] = value;
  });
  return result;
}

function parseQuery(params: URLSearchParams) {
  const query: Record<string, string | string[]> = {};
  params.forEach((value, key) => {
    const current = query[key];
    if (current === undefined) query[key] = value;
    else query[key] = Array.isArray(current) ? [...current, value] : [current, value];
  });
  return query;
}

function createResponse(onDone: (result: DemoResult) => void) {
  const headers: Record<string, string> = {};
  const finishListeners: Array<() => void> = [];
  const res: JsonRecord = {
    statusCode: 200,
    headersSent: false,
    locals: {},
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    setHeader(name: string, value: unknown) {
      headers[name.toLowerCase()] = String(value);
      return res;
    },
    set(name: string, value: unknown) {
      return res.setHeader(name, value);
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    removeHeader(name: string) {
      delete headers[name.toLowerCase()];
    },
    on(event: string, listener: () => void) {
      if (event === 'finish') finishListeners.push(listener);
      return res;
    },
    json(data: unknown) {
      if (!headers['content-type']) headers['content-type'] = 'application/json; charset=utf-8';
      return finish(JSON.stringify(data));
    },
    send(data: unknown) {
      if (data instanceof Uint8Array || data instanceof ArrayBuffer) return finish(data);
      if (data !== null && typeof data === 'object') return res.json(data);
      if (data === undefined) return finish(null);
      if (!headers['content-type']) headers['content-type'] = 'text/html; charset=utf-8';
      return finish(String(data));
    },
    end(data?: unknown) {
      return finish(data === undefined || data === null ? null : String(data));
    },
  };

  function finish(body: DemoResult['body']) {
    if (res.headersSent) return res;
    res.headersSent = true;
    onDone({ status: res.statusCode, headers: { ...headers }, body });
    queueMicrotask(() => finishListeners.forEach((listener) => listener()));
    return res;
  }

  return res;
}

export async function demoApiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const app = await getApp();
  const started = performance.now();
  await new Promise((resolve) => setTimeout(resolve, SIMULATED_LATENCY_MS));

  const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
  const method = String(init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const headers = headerRecord(init?.headers);
  let body: unknown = {};
  let rawLength = 0;
  let formData: FormData | null = null;

  if (init?.body instanceof FormData) {
    formData = init.body;
    const fields: JsonRecord = {};
    init.body.forEach((value, key) => {
      if (typeof value === 'string') fields[key] = value;
    });
    body = fields;
  } else if (typeof init?.body === 'string' && init.body.length > 0) {
    rawLength = new TextEncoder().encode(init.body).length;
    try {
      body = JSON.parse(init.body);
    } catch {
      return new Response(JSON.stringify({ error: { message: 'JSON formatı düzgün deyil' } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
  }

  const path = url.pathname;
  const req: JsonRecord = {
    method,
    url: `${path}${url.search}`,
    originalUrl: `${path}${url.search}`,
    path,
    query: parseQuery(url.searchParams),
    params: {},
    body,
    headers,
    ip: '127.0.0.1',
    socket: { remoteAddress: '127.0.0.1' },
    get: (name: string) => headers[name.toLowerCase()],
    header: (name: string) => headers[name.toLowerCase()],
    _rawBodyLength: rawLength,
    _formData: formData,
  };

  const result = await new Promise<DemoResult>((resolve) => {
    const res = createResponse(resolve);
    // Express runs requests through app.handle; the demo's stand-in implements the same method.
    (app as unknown as { handle: (req: JsonRecord, res: JsonRecord, done: (error?: any) => void) => void }).handle(req, res, (error?: any) => {
      if (res.headersSent) return;
      if (error) {
        res.status(Number(error.status) || 500).json({ error: { message: error.message || 'Xəta baş verdi' } });
        return;
      }
      res.status(404).json({ error: { message: `Demo API endpoint tapılmadı: ${method} ${path}` } });
    });
  });

  // Automated checks of the demo read the answers here (the demo makes no network requests to watch).
  const log = (window as unknown as { __DEMO_API_LOG__?: unknown[] }).__DEMO_API_LOG__;
  if (Array.isArray(log)) log.push({ method, path: `${path}${url.search}`, status: result.status, at: Date.now(), ms: Math.round(performance.now() - started - SIMULATED_LATENCY_MS), kb: typeof result.body === 'string' ? Math.round(result.body.length / 1024) : 0 });

  const responseBody = result.status === 204 || result.status === 304 ? null : (result.body as BodyInit | null);
  return new Response(responseBody, { status: result.status, headers: result.headers });
}
