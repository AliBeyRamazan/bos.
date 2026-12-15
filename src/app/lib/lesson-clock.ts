// The academy's pairs and where the clock is against them: the timetable's "İndi" marks and the
// home page's live line. The pairs are the academy's lesson times (İdarəetmə → Tənzimləmələr), the
// same the server reads a timetable file with; a lesson at other hours keeps its own.
import { ordinal } from '@backend/services/ordinals';
import { onAcademySettings } from '@backend/services/academySettings';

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
