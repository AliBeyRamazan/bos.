import { useEffect, useState } from 'react';
import { onAcademySettings } from '@backend/services/academySettings';
import { formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';

// The academy works on Baku time (UTC+4). `toISOString()` gives the UTC day, which between 00:00
// and 04:00 local time is still yesterday, so "today" is always taken from the Baku calendar.
export function bakuToday(now: Date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Baku', calendar: 'gregory', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

// Minutes since midnight on the Baku clock, for what follows the time of day (the pair on now).
export function bakuMinutes(now: Date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Baku', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value || 0);
  return part('hour') * 60 + part('minute');
}

// getUTCDay() order: Sunday first.
export const WEEKDAYS = ['Bazar', 'Bazar ertəsi', 'Çərşənbə axşamı', 'Çərşənbə', 'Cümə axşamı', 'Cümə', 'Şənbə'] as const;

// "Çərşənbə axşamı" (or "çərşənbə axşamı") for "2026-10-27", whatever the browser's zone.
export function weekdayOf(value: string, casing: 'title' | 'lower' = 'title') {
  const day = new Date(`${String(value).slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(day.getTime())) return '';
  const name = WEEKDAYS[day.getUTCDay()];
  return casing === 'lower' ? name.toLocaleLowerCase('az') : name;
}

export type SemesterRange = { startDate: string; endDate: string; fromSchedule?: boolean };

// The semester the screens name: the teaching weeks of the timetable (its first and last lesson in
// the current half-year), or the calendar half-year while no timetable is loaded. The figures still
// count the whole half-year, but journal records only exist on lesson days.
// "Payız semestri: 15.09.2026 — 29.12.2026"; `until` ends the range earlier, e.g. "today".
export function semesterText(semester: SemesterRange | null | undefined, until?: string) {
  if (!semester) return '';
  const name = Number(semester.startDate.slice(5, 7)) >= 7 ? 'Payız semestri' : 'Yaz semestri';
  const end = until && until < semester.endDate ? until : semester.endDate;
  return `${name}: ${formatDate(semester.startDate)} — ${formatDate(end)}${until && until < semester.endDate ? ' (bu günədək)' : ''}`;
}

// The current time, refreshed every `step` milliseconds and when the tab comes back into view, for
// screens that follow the clock (the pair on now, the minutes left of it).
export function useClock(step = 30_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, step);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [step]);
  return now;
}

// The academy's pairs and where the clock is against them: the timetable's "İndi" marks and the
// home page's live line. The pairs are the academy's lesson times (İdarəetmə → Tənzimləmələr), the
// same the server reads a timetable file with; a lesson at other hours keeps its own.
export const PAIRS: Array<[start: string, end: string]> = [];
// Kept in place: the screens hold this very list.
onAcademySettings((settings) => {
  PAIRS.splice(0, PAIRS.length, ...settings.lessonTimes.map((time): [string, string] => [time.start, time.end]));
});

export const pairLabel = (index: number) => `${ordinal(index + 1)} dərs`;

// "10:35" -> 635; NaN for a missing or malformed time.
export function minutesOf(time: string) {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(time || ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN;
}

// "25 dəq", "1 saat", "2 saat 5 dəq".
export function durationLabel(minutes: number) {
  const whole = Math.max(0, Math.round(minutes));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (!hours) return `${rest} dəq`;
  return rest ? `${hours} saat ${rest} dəq` : `${hours} saat`;
}

export type LessonPhase = 'done' | 'now' | 'later';

// A lesson's place against the clock on its own day.
export function lessonPhase(start: string, end: string, minutes: number): LessonPhase | null {
  const from = minutesOf(start);
  const to = minutesOf(end);
  if (Number.isNaN(from)) return null;
  if (minutes < from) return 'later';
  // Without an end time the lesson is taken as over once it has started.
  return !Number.isNaN(to) && minutes < to ? 'now' : 'done';
}

export type DayClock =
  | { state: 'before'; next: number; startsIn: number }
  | { state: 'pair'; index: number; endsIn: number; progress: number }
  | { state: 'break'; next: number; startsIn: number }
  | { state: 'after' };

// Where a teaching day is at the given minute: before the first pair, inside one, between two, or over.
export function dayClock(minutes: number): DayClock {
  for (let index = 0; index < PAIRS.length; index += 1) {
    const start = minutesOf(PAIRS[index][0]);
    const end = minutesOf(PAIRS[index][1]);
    if (minutes < start) return { state: index === 0 ? 'before' : 'break', next: index, startsIn: start - minutes };
    if (minutes < end) return { state: 'pair', index, endsIn: end - minutes, progress: (minutes - start) / (end - start) };
  }
  return { state: 'after' };
}
