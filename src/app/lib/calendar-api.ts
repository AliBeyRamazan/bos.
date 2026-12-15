// The academic calendar (oath, days without lessons, field training, midterm checks): cached per
// session in the session store and shared by the timetable, exams, and the home page.
import { apiJson } from '@/app/lib/api';
import {
  getSessionGeneration,
  loadCalendarEvents,
  refreshCalendarEvents,
  setCalendarEvents,
  syncCalendarEventsIfCurrent,
  useCalendarEvents,
} from '@/app/lib/session-store';
import { ordinal } from '@backend/services/ordinals';

export type CalendarEvent = {
  start: string;
  end: string;
  name: string;
  // Empty: every course.
  courses: number[];
  kind: string;
  blocksLessons: boolean;
  // A subject's midterm check from an imported midterm timetable.
  subject?: string;
  sequence?: number;
  time?: string;
  topics?: string;
};

export async function fetchCalendarEvents() {
  const generation = getSessionGeneration();
  const events = (await apiJson<{ events: CalendarEvent[] }>('/schedule/calendar', { fallback: 'Akademik təqvim yüklənmədi' })).events;
  syncCalendarEventsIfCurrent(events, generation);
  return events;
}

export type MidtermCheck = { course: number; subject: string; sequence: 1 | 2; date: string; time: string; topics: string };

// Saves a midterm timetable's checks into the calendar and refreshes every subscribed calendar view.
export async function importMidtermChecks(events: MidtermCheck[]) {
  const result = await apiJson<{ added: number; replaced: number; total: number }>('/schedule/calendar/midterms', {
    method: 'POST',
    json: { events },
    fallback: 'Aralıq yoxlamaların cədvəli saxlanılmadı',
  });
  await refreshCalendarEvents().catch(() => undefined);
  return result;
}

// Leadership's whole calendar, checked by the server; every subscriber refreshes immediately.
export async function saveCalendarEvents(events: CalendarEvent[]) {
  const saved = (await apiJson<{ events: CalendarEvent[] }>('/admin/calendar', {
    method: 'PUT',
    json: { events },
    fallback: 'Akademik təqvim saxlanılmadı',
  })).events;
  setCalendarEvents(saved);
  return saved;
}

export { loadCalendarEvents, refreshCalendarEvents, useCalendarEvents };

// The events of a day; with a course, only those of that course and of every course.
export function eventsOn(events: CalendarEvent[], date: string, course?: string | number) {
  const wanted = Number(course) || 0;
  return events.filter((event) => event.start <= date && date <= event.end && (!wanted || event.courses.length === 0 || event.courses.includes(wanted)));
}

export function eventCourses(event: CalendarEvent) {
  return event.courses.length === 0 ? 'Bütün kurslar' : `${event.courses.map((course) => ordinal(course)).join(', ')} kurs`;
}
