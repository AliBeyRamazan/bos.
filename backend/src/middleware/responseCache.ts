import type { NextFunction, Request, Response } from 'express';
import { dataRevision, structureRevision } from '../database/revision.js';
import { getDatabase } from '../database/init.js';
import { academyDay } from '../services/dates.js';

// The heavy read-only reports (overviews, alerts, teacher activity) answer again from memory until
// the data changes, the day turns or five minutes pass: the same viewer and the same address get
// the same answer, so returning to a page is instant. A change of any record resets them all.
const MAX_AGE_MS = 5 * 60_000;
const MAX_ENTRIES = 300;
const entries = new Map<string, { revision: number; structure: number; day: string; at: number; body: unknown }>();

// The API tests change the state behind the database's back between requests: no remembering there.
// Read at each request, so one test file (the cache's own) can switch it on for its own process.
const cacheDisabled = () => typeof process !== 'undefined' && process.env?.REPORT_CACHE === 'off';

// Leadership's and the inspectors' reports may be a minute old: at the end of a pair a hundred
// teachers save within minutes, and every save changes the data; worked out again for each of them,
// the heavy reports (a second or two each) kept the server's one thread busy and the saves waiting.
// So a manager's report computed less than a minute ago is answered as it is when only the journal
// changed since (grades, attendance), unless the manager changed something themselves (their own
// change shows at once). Any other change (accounts and their courses, cadets, the timetable,
// settings) is worked out again at once; teachers always get the current data.
// REPORT_SETTLE_SECONDS sets the minute (0: never).
const settleMs = () => {
  const seconds = Number(typeof process !== 'undefined' ? process.env?.REPORT_SETTLE_SECONDS : undefined);
  return (Number.isFinite(seconds) && seconds >= 0 ? seconds : 60) * 1000;
};
const lastWriteAt = new Map<string, number>();

/** A change by this account went through: its own reports are worked out again. */
export function noteWriteBy(userId: string) {
  lastWriteAt.set(userId, Date.now());
  if (lastWriteAt.size > 5000) lastWriteAt.clear();
}

function settled(userId: string, hit: { at: number; structure: number }) {
  if (hit.structure !== structureRevision() || Date.now() - hit.at >= settleMs()) return false;
  const account = getDatabase().teachers?.[userId];
  if (!account || (!account.isAdmin && !account.isInspector)) return false;
  return (lastWriteAt.get(userId) || 0) < hit.at;
}

// Put after the route's role check (authMiddleware, requireAdminOrInspector, cacheReport): a remembered
// answer is then only ever served to someone who passes that check now. The key names the user as
// well, and a refusal (anything but 200) is never remembered, so this holds even if the order slips.
export function cacheReport(req: Request, res: Response, next: NextFunction) {
  if (cacheDisabled() || req.method !== 'GET' || !req.teacher?.id) return next();
  const key = `${req.teacher.id}|${req.originalUrl || req.url}`;
  const day = academyDay(new Date());
  const hit = entries.get(key);
  if (hit && hit.day === day && Date.now() - hit.at < MAX_AGE_MS && (hit.revision === dataRevision() || settled(req.teacher.id, hit))) {
    res.setHeader?.('X-Report-Cache', hit.revision === dataRevision() ? 'hit' : 'settled');
    return res.json(hit.body);
  }
  const revision = dataRevision();
  const send = res.json.bind(res);
  res.json = (body: unknown) => {
    // Only a complete answer computed on the data as it still is.
    if (res.statusCode === 200 && revision === dataRevision()) {
      entries.delete(key);
      entries.set(key, { revision, structure: structureRevision(), day, at: Date.now(), body });
      if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
    }
    return send(body);
  };
  next();
}

// A computation several answers read (a report's summary and each page of its records; the risk
// group and the unfilled lessons of a viewer), kept on the same terms as the answers above.
const MAX_COMPUTED = 200;
const computed = new Map<string, { revision: number; day: string; at: number; value: unknown }>();

export function rememberReport<T>(key: string, compute: () => T): T {
  if (cacheDisabled()) return compute();
  const day = academyDay(new Date());
  const revision = dataRevision();
  const hit = computed.get(key);
  if (hit && hit.revision === revision && hit.day === day && Date.now() - hit.at < MAX_AGE_MS) return hit.value as T;
  const value = compute();
  computed.delete(key);
  computed.set(key, { revision, day, at: Date.now(), value });
  if (computed.size > MAX_COMPUTED) computed.delete(computed.keys().next().value as string);
  return value;
}

// For tests: forget every remembered report.
export function clearReportCache() {
  entries.clear();
  computed.clear();
  lastWriteAt.clear();
}
