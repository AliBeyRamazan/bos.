// The electronic timetable project's backup file ("cedvel-ehtiyat-nusxesi.json", Ehtiyat nüsxə in
// the timetable site) read for the journal: the generated timetable of every course, its rooms, its
// academic calendar and the subjects' MTP hours. What a developer's script did before
// (scripts/import-cedvel-demo.py), now on the site.
//
// A lesson of the timetable has a week and a day of the semester (no date) and an hour (the pair):
// the date is the Monday of the semester's first week + (week - 1) × 7 + (day - 1), the hours are the
// academy's lesson times. Its groups are the timetable's ids ("101" = 2nd course, 1st platoon; "208-A"
// a half platoon): each platoon gets its own row; two halves of a platoon in one pair are one lesson
// taught by both halves' teachers.
import type { CalendarEvent } from '@/app/lib/calendar-api';
import type { Room } from '@/app/lib/rooms-api';

type AnyRecord = Record<string, any>;

export type ProjectLesson = {
  date: string;
  course: number;
  team: number;
  startTime: string;
  endTime: string;
  subject: string;
  teacher: string;
  room: string;
  lessonKind: 'lecture' | 'seminar' | 'practice' | 'kollokvium';
  topic: string;
};

export type ProjectSubject = { name: string; plan: Array<{ course: number; total: number; lecture: number; seminar: number; practice: number; kollokvium: number }> };

export type ProjectTimetable = {
  semester: { start: string; end: string };
  generatedAt: string | null;
  lessonsByCourse: Map<number, ProjectLesson[]>;
  firstDate: string;
  lastDate: string;
  teachers: string[];
  calendar: CalendarEvent[];
  rooms: Room[];
  subjects: ProjectSubject[];
  // What could not be placed: a pair beyond the academy's lessons, two subjects in one platoon's slot.
  skipped: { beyondLessons: number; clashes: number };
  truncated: boolean;
};

export class ProjectFileError extends Error {}

const KINDS: Record<string, ProjectLesson['lessonKind']> = { lecture: 'lecture', seminar: 'seminar', practice: 'practice', colloquium: 'kollokvium', kollokvium: 'kollokvium' };
// The journal's calendar kinds; the others keep their days and whether lessons stop.
const CALENDAR_KINDS: Record<string, string> = { qeyri_is_gunu: 'ders_yoxdur', ders_yoxdur: 'ders_yoxdur', andicme_merasimi: 'andicme_merasimi', sehra_telimi: 'sehra_telimi', araliq_imtahani: 'araliq_imtahani' };
// Teacher replacements are the timetable's own planning, not events of the academy.
const SKIPPED_CALENDAR_KINDS = new Set(['muellim_evezlenmesi']);

const isDay = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const mondayOf = (iso: string) => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));
const coursesOf = (value: unknown) => (String(value ?? 'all').trim() === 'all' || !String(value ?? '').trim()
  ? []
  : String(value).split(/[,; ]+/).map(Number).filter((course) => Number.isInteger(course) && course > 0));

export function readTimetableProject(raw: unknown, lessonTimes: Array<{ start: string; end: string }>): ProjectTimetable {
  const state = raw && typeof raw === 'object' ? (raw as AnyRecord) : null;
  const generation = state?.generatorData?.generation;
  const lessons: AnyRecord[] = Array.isArray(generation?.previewLessons) ? generation.previewLessons : [];
  if (!state || !Array.isArray(state.subjects) || !generation) {
    throw new ProjectFileError('Bu fayl elektron cədvəlin ehtiyat nüsxəsi deyil (cedvel-ehtiyat-nusxesi.json gözlənilir)');
  }
  if (!lessons.length) throw new ProjectFileError('Faylda yaradılmış cədvəl yoxdur: elektron cədvəldə cədvəli yaradın və ehtiyat nüsxəni yenidən endirin');
  const calendarSource = state.generatorData?.motorData?.calendar || {};
  const semesterStart = isDay(calendarSource.semester_start) ? calendarSource.semester_start : isDay(generation.startDate) ? generation.startDate : '';
  if (!semesterStart) throw new ProjectFileError('Faylda semestrin başlanğıc tarixi yoxdur');
  const firstMonday = mondayOf(semesterStart);

  // (date, course, team, pair) → the lesson; a second half of the platoon joins it.
  const slots = new Map<string, ProjectLesson & { teachers: string[] }>();
  const skipped = { beyondLessons: 0, clashes: 0 };
  for (const lesson of lessons) {
    const course = Number(lesson.course);
    const week = Number(lesson.week);
    const day = Number(lesson.day);
    const hour = Number(lesson.hour);
    if (![course, week, day, hour].every((value) => Number.isInteger(value) && value > 0)) continue;
    const time = lessonTimes[hour - 1];
    if (!time) {
      skipped.beyondLessons += 1;
      continue;
    }
    const date = addDays(firstMonday, (week - 1) * 7 + day - 1);
    const kind = lesson.isColloquium ? 'kollokvium' : KINDS[String(lesson.lessonType || '').toLowerCase()] || 'seminar';
    const names = [...String(lesson.teacher || '').split('+'), ...(Array.isArray(lesson.coTeachers) ? lesson.coTeachers : [])]
      .map((name) => String(name || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const teams = [...new Set((Array.isArray(lesson.groups) ? lesson.groups : [])
      .map((group: unknown) => Number.parseInt(String(group).split('-')[0], 10) - (course - 1) * 100)
      .filter((team: number) => Number.isInteger(team) && team > 0))].sort((a, b) => a - b);
    for (const team of teams) {
      const key = `${date}|${course}|${team}|${hour}`;
      const current = slots.get(key);
      if (!current) {
        slots.set(key, {
          date, course, team, startTime: time.start, endTime: time.end,
          subject: String(lesson.subject || '').trim(), teacher: '', teachers: [...new Set(names)],
          room: String(lesson.room || '').trim(), lessonKind: kind, topic: String(lesson.movzu || '').trim(),
        });
      } else if (current.subject === String(lesson.subject || '').trim()) {
        current.teachers = [...new Set([...current.teachers, ...names])];
      } else {
        skipped.clashes += 1;
      }
    }
  }

  const lessonsByCourse = new Map<number, ProjectLesson[]>();
  const teachers = new Set<string>();
  let firstDate = '';
  let lastDate = '';
  for (const { teachers: names, ...lesson } of slots.values()) {
    const row = { ...lesson, teacher: names.join(' / ') };
    names.forEach((name) => teachers.add(name));
    const list = lessonsByCourse.get(row.course) || [];
    list.push(row);
    lessonsByCourse.set(row.course, list);
    if (!firstDate || row.date < firstDate) firstDate = row.date;
    if (!lastDate || row.date > lastDate) lastDate = row.date;
  }
  for (const list of lessonsByCourse.values()) list.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.team - b.team);

  const holidays: AnyRecord[] = Array.isArray(state.holidays) && state.holidays.length ? state.holidays : Array.isArray(calendarSource.holidays) ? calendarSource.holidays : [];
  // The timetable's own list writes start_date / end_date, its generator's copy start / end.
  const calendar: CalendarEvent[] = holidays
    .map((event): AnyRecord => ({ ...event, start: event?.start_date ?? event?.start, end: event?.end_date ?? event?.end }))
    .filter((event) => isDay(event.start) && !SKIPPED_CALENDAR_KINDS.has(String(event.event_type || '')))
    .map((event) => ({
      start: event.start,
      end: isDay(event.end) && event.end >= event.start ? event.end : event.start,
      name: String(event.name || '').trim() || 'Tədbir',
      courses: coursesOf(event.courses),
      kind: CALENDAR_KINDS[String(event.event_type || '')] || 'diger',
      blocksLessons: Boolean(event.blocks_lessons),
    }));

  const rooms: Room[] = (Array.isArray(state.rooms) ? state.rooms : [])
    .filter((room: AnyRecord) => room && !room.is_mock && String(room.id || room.name || '').trim())
    .map((room: AnyRecord) => ({
      name: String(room.id || room.name).trim(),
      title: String(room.name || room.id).trim(),
      kind: String(room.type || ''),
      capacity: Math.max(0, Math.round(Number(room.capacity) || 0)),
    }));

  const byName = new Map<string, ProjectSubject>();
  for (const subject of state.subjects as AnyRecord[]) {
    const name = String(subject?.name || '').trim();
    const courses: number[] = Array.isArray(subject?.courses) && subject.courses.length ? subject.courses.map(Number) : [Number(subject?.course)];
    if (!name) continue;
    const parts = {
      lecture: Math.round(Number(subject.lecture_hours) || 0),
      seminar: Math.round(Number(subject.seminar_hours) || 0),
      practice: Math.round(Number(subject.practice_hours) || 0),
      kollokvium: Math.round(Number(subject.colloquium_hours) || 0),
    };
    const sum = parts.lecture + parts.seminar + parts.practice + parts.kollokvium;
    const total = Math.max(sum, Math.round(Number(subject.total_hours ?? subject.hours) || 0));
    const entry = byName.get(name) || { name, plan: [] };
    for (const course of courses.filter((value) => Number.isInteger(value) && value > 0)) {
      if (!entry.plan.some((row) => row.course === course)) entry.plan.push({ course, total, ...parts });
    }
    entry.plan.sort((a, b) => a.course - b.course);
    byName.set(name, entry);
  }

  return {
    semester: { start: semesterStart, end: isDay(calendarSource.semester_end) ? calendarSource.semester_end : lastDate },
    generatedAt: typeof generation.generatedAt === 'string' ? generation.generatedAt : null,
    lessonsByCourse: new Map([...lessonsByCourse.entries()].sort((a, b) => a[0] - b[0])),
    firstDate,
    lastDate,
    teachers: [...teachers].sort((a, b) => a.localeCompare(b, 'az')),
    calendar,
    rooms,
    subjects: [...byName.values()],
    skipped,
    truncated: Boolean(generation.previewTruncated),
  };
}
