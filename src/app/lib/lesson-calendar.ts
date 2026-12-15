// Lessons as a calendar file (.ics) for a phone's calendar: Baku time written in UTC.
import { saveBlob } from '@/app/lib/download';

export type CalendarLesson = { id: string; date: string; start: string; end: string; summary: string; location?: string; description?: string };

const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/[,;]/g, (match) => `\\${match}`).replace(/\n/g, '\\n');

function utc(date: string, time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), hours - 4, minutes)).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** Saves the lessons as `<file>.ics`; answers how many went in. */
export function saveLessonCalendar(name: string, file: string, lessons: CalendarLesson[]) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const events = lessons.filter((lesson) => lesson.start && lesson.end).map((lesson) => [
    'BEGIN:VEVENT',
    `UID:${lesson.id}-${lesson.date}@elektron-jurnal`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${utc(lesson.date, lesson.start)}`,
    `DTEND:${utc(lesson.date, lesson.end)}`,
    `SUMMARY:${escape(lesson.summary)}`,
    ...(lesson.location ? [`LOCATION:${escape(lesson.location)}`] : []),
    ...(lesson.description ? [`DESCRIPTION:${escape(lesson.description)}`] : []),
    'END:VEVENT',
  ].join('\r\n'));
  const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Polis Akademiyasi//Elektron jurnal//AZ', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${escape(name)}`, ...events, 'END:VCALENDAR'].join('\r\n');
  saveBlob(new Blob([body], { type: 'text/calendar;charset=utf-8' }), `${file}.ics`);
  return events.length;
}
