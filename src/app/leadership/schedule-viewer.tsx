// "Cədvələ baxış": the timetable by day, by platoon and by teacher. Everything is worked out here from
// the timetable the app has already loaded (the whole academy for leadership, only their courses for
// an inspector), so the three views share one set of indexes that is built once per load.
import { DayEvents, WeekDayEvents } from '@/app/components/calendar-events';
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AlertCircle, ArrowRight, CalendarDays, CalendarX2, CheckCircle2, ChevronLeft, ChevronRight, Clock3, DoorOpen, FileDown, Loader2, Repeat2, RotateCcw, Search, UserRound, Users, X, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { ScheduleEntry } from '@/app/components/schedule-upload';
import { WorkspaceEmpty, WorkspaceNotice, workButton, workInput } from '@/app/components/workspace-ui';
import { Select } from '@/app/components/ui/select';
import { DateField } from '@/app/components/ui/date-field';
import { cn } from '@/app/components/ui/utils';
import { useSlidingPill } from '@/app/components/ui/sliding-pill';
import { ItTag, platoonOptions, useItPlatoons, usePlatoonGroups } from '@/app/components/platoon-picker';
import { PAIRS, bakuMinutes, bakuToday, durationLabel, lessonPhase, minutesOf, pairLabel, useClock, weekdayOf, type LessonPhase } from '@/app/lib/academy-time';
import { exportTablePdf, fetchLessonStatus } from '@/app/lib/statistics-api';
import { fileSlug } from '@/app/lib/download';
import { ROOM_KINDS, useRooms, type Room as RoomInfo } from '@/app/lib/rooms-api';
import { LESSON_KINDS, LESSON_KIND_LABELS, type LessonKind } from '@backend/services/lessonKinds';
import { REPLACEMENT_NOTE, normalizePersonName, normalizeReplacementText } from '@backend/services/teacherNames';
import { ordinal } from '@backend/services/ordinals';
import { memoText } from '@backend/utils/memoText';
import { formatDate } from '@backend/services/dates';
import type { Role } from '@/app/leadership/sections';
import { formatCount } from '@/app/lib/format';
import { saveLessonCalendar } from '@/app/lib/lesson-calendar';

type View = 'day' | 'team' | 'teacher' | 'room';
type ScheduleStatus = 'loading' | 'ready' | 'error';

// ---------------------------------------------------------------------------------------------
// Pairs, dates and labels

// start and end: the hours the clock is held against ("İndi", "Növbəti").
type Slot = { key: string; label: string; time: string; order: string; start: string; end: string };

// The academy's four pairs (academy-time.ts); a lesson at other hours keeps its own.
const PAIR_SLOTS: Slot[] = PAIRS.map(([start, end], index) => ({ key: `pair-${index + 1}`, label: pairLabel(index), time: `${start}–${end}`, order: start, start, end }));
// Sorts after every time of day.
const NO_TIME_SLOT: Slot = { key: 'no-time', label: 'Saat göstərilməyib', time: '', order: '~', start: '', end: '' };

// A lesson belongs to the pair it starts with; one that starts at another time gets a row of its own.
function slotOf(start: string, end: string): Slot {
  const index = PAIRS.findIndex(([pairStart]) => pairStart === start);
  if (index >= 0) return PAIR_SLOTS[index];
  if (!start) return NO_TIME_SLOT;
  return { key: `time-${start}-${end}`, label: 'Fərqli saat', time: end ? `${start}–${end}` : start, order: start, start, end };
}

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

// Calendar days are counted in UTC, so a timezone or a daylight saving change never shifts a date.
function dayNumber(iso: string) {
  const [year, month, day] = iso.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}
const addDays = (iso: string, days: number) => new Date(dayNumber(iso) + days * DAY_MS).toISOString().slice(0, 10);
const weekday = (iso: string) => new Date(dayNumber(iso)).getUTCDay();
// Teaching runs Monday to Saturday, so on a Sunday the week that matters is the one starting tomorrow.
const weekStartOf = (iso: string) => (weekday(iso) === 0 ? addDays(iso, 1) : addDays(iso, 1 - weekday(iso)));
// "26.10.2026, bazar ertəsi", as the home page writes a day.
const dayTitle = (iso: string) => `${formatDate(iso)}, ${weekdayOf(iso, 'lower')}`;

function weekLabel(start: string) {
  const end = addDays(start, 5);
  return start.slice(0, 4) === end.slice(0, 4) ? `${formatDate(start).slice(0, 5)} – ${formatDate(end)}` : `${formatDate(start)} – ${formatDate(end)}`;
}

const collator = new Intl.Collator('az', { numeric: true, sensitivity: 'base' });
const byText = (left: string, right: string) => collator.compare(left, right);
const count = (value: number) => formatCount(value);
// A semester's timetable repeats the same few hundred texts in tens of thousands of rows: each is
// tidied and folded once (memoText).
const tidy = memoText((text) => text.normalize('NFC').replace(/\s+/g, ' ').trim());

// Search ignores case and the Azerbaijani letters people often type without their marks
// ("eliyev" finds "Əliyev", "sahin" finds "Şahin").
const fold = memoText((text) => text.toLocaleLowerCase('az').replace(/ə/g, 'e').replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, ''));

const isNumber = (value: string) => /^\d+$/.test(value);
const courseLabel = (course: string) => (isNumber(course) ? `${ordinal(course)} kurs` : course);
const teamLabel = (team: string) => (isNumber(team) ? `${ordinal(team)} taqım` : `Taqım ${team}`);

// "3-cü taqım", "1–4-cü taqımlar" or "13, 15-ci taqımlar": the platoons of a lecture read together,
// named as the journal names them.
function teamsLabel(teams: string[]) {
  if (teams.length === 1) return teamLabel(teams[0]);
  if (!teams.every(isNumber)) return `${teams.join(', ')} taqımlar`;
  const numbers = teams.map(Number);
  const last = numbers[numbers.length - 1];
  const consecutive = numbers.every((value, index) => index === 0 || value === numbers[index - 1] + 1);
  return consecutive ? `${numbers[0]}–${ordinal(last)} taqımlar` : `${numbers.slice(0, -1).join(', ')}, ${ordinal(last)} taqımlar`;
}
const placeLabel = (course: string, teams: string[]) => `${courseLabel(course)}, ${teamsLabel(teams)}`;

// ---------------------------------------------------------------------------------------------
// Indexes

type Teacher = { name: string; replaces?: string };

type Session = {
  id: string;
  date: string;
  start: string;
  end: string;
  slot: Slot;
  // The lesson's own hours when it starts with a pair but ends at another time.
  ownTime: string;
  course: string;
  teams: string[];
  // Each platoon's topic and timetable row, in the order of teams: every platoon keeps its own journal.
  topics: string[];
  entryIds: string[];
  subject: string;
  kind?: LessonKind;
  teachers: Teacher[];
  room: string;
  // Subject, teachers and room, folded for the day's search.
  searchText: string;
};

// A lesson in a teacher's week: one they teach, or one a substitute took over from them.
type TeacherEntry = { session: Session; teacher?: Teacher; handedTo?: string };
type TeacherInfo = { key: string; name: string; folded: string; entries: TeacherEntry[]; lessons: number };

type ScheduleIndex = {
  byDate: Map<string, Session[]>;
  byTeam: Map<string, Session[]>;
  teachers: TeacherInfo[];
  teacherByKey: Map<string, TeacherInfo>;
  dates: string[];
  courses: string[];
  teamsByCourse: Map<string, string[]>;
  teamCount: number;
  teacherCount: number;
};

const teamKey = (course: string, team: string) => `${course}|${team}`;

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function splitNames(text: string) {
  return normalizeReplacementText(text).split('/').map((part) => tidy(part.replace(REPLACEMENT_NOTE, ''))).filter(Boolean);
}

// "A / B (C əvəzinə)": A teaches, and B teaches instead of C (older records, "C (Əvəz edir B)", read the
// same after normalizeReplacementText). A row that names the original teachers only in
// replacedTeacher marks the teachers who are not among them as the substitutes.
function teachersOf(entry: ScheduleEntry): Teacher[] {
  const teachers = normalizeReplacementText(entry.teacher)
    .split('/')
    .map((part): Teacher => {
      const note = part.match(REPLACEMENT_NOTE);
      const name = tidy(part.replace(REPLACEMENT_NOTE, ''));
      return note ? { name, replaces: tidy(note[1]) } : { name };
    })
    .filter((teacher) => teacher.name);
  const original = entry.replacedTeacher ? splitNames(entry.replacedTeacher) : [];
  if (original.length && !teachers.some((teacher) => teacher.replaces)) {
    const same = (left: string, right: string) => normalizePersonName(left) === normalizePersonName(right);
    const gone = original.filter((name) => !teachers.some((teacher) => same(teacher.name, name)));
    if (gone.length) {
      for (const teacher of teachers) {
        if (!original.some((name) => same(name, teacher.name))) teacher.replaces = gone.join(' / ');
      }
    }
  }
  return teachers;
}

// The index of a loaded timetable is built once: opening the page again reads it from here.
const builtIndexes = new WeakMap<ScheduleEntry[], ScheduleIndex>();
function indexOf(schedule: ScheduleEntry[]) {
  let index = builtIndexes.get(schedule);
  if (!index) {
    index = buildIndex(schedule);
    builtIndexes.set(schedule, index);
  }
  return index;
}

function buildIndex(schedule: ScheduleEntry[]): ScheduleIndex {
  type Draft = Omit<Session, 'teams' | 'topics' | 'entryIds'> & { members: Array<[team: string, topic: string, id: string]> };
  const drafts = new Map<string, Draft>();
  for (const entry of schedule) {
    const date = String(entry.date || '').slice(0, 10);
    const course = tidy(entry.course);
    const team = tidy(entry.team);
    if (!ISO_DAY.test(date) || !course || !team) continue;
    const [timeStart = '', timeEnd = ''] = String(entry.time || '').split('-').map(tidy);
    const start = tidy(entry.startTime) || timeStart;
    const end = tidy(entry.endTime) || timeEnd;
    const subject = tidy(entry.subject);
    const room = tidy(entry.room || entry.classroom);
    // The timetable has one row per platoon, so a lecture read to a group of platoons together is
    // several rows; here it becomes one lesson that names all of them.
    const key = [date, start, end, course, subject, tidy(entry.teacher), tidy(entry.replacedTeacher), room, entry.lessonKind || ''].join('\u0001');
    let draft = drafts.get(key);
    if (!draft) {
      const slot = slotOf(start, end);
      const pair = PAIRS.find(([pairStart]) => pairStart === start);
      const teachers = teachersOf(entry);
      draft = {
        id: entry.id || key,
        date,
        start,
        end,
        slot,
        ownTime: pair && end && end !== pair[1] ? `${start}–${end}` : '',
        course,
        subject,
        kind: entry.lessonKind,
        teachers,
        room,
        searchText: fold([subject, room, ...teachers.flatMap((teacher) => [teacher.name, teacher.replaces || ''])].join(' ')),
        members: [],
      };
      drafts.set(key, draft);
    }
    draft.members.push([team, tidy(entry.topic), String(entry.id || '')]);
  }

  const sessions: Session[] = [];
  for (const { members, ...draft } of drafts.values()) {
    members.sort(([left], [right]) => byText(left, right));
    // A platoon listed twice for the same lesson (a duplicated row) is shown once.
    const unique = members.filter(([team], index) => index === 0 || team !== members[index - 1][0]);
    sessions.push({ ...draft, teams: unique.map(([team]) => team), topics: unique.map(([, topic]) => topic), entryIds: unique.map(([, , id]) => id) });
  }
  sessions.sort((left, right) =>
    (left.date < right.date ? -1 : left.date > right.date ? 1 : 0)
    || left.slot.order.localeCompare(right.slot.order)
    || left.start.localeCompare(right.start)
    || byText(left.course, right.course)
    || byText(left.teams[0], right.teams[0])
    || byText(left.subject, right.subject));

  const byDate = new Map<string, Session[]>();
  const byTeam = new Map<string, Session[]>();
  const teamSets = new Map<string, Set<string>>();
  const teacherByKey = new Map<string, TeacherInfo>();
  const teacherInfo = (name: string) => {
    const key = normalizePersonName(name);
    let info = teacherByKey.get(key);
    if (!info) {
      info = { key, name, folded: fold(name), entries: [], lessons: 0 };
      teacherByKey.set(key, info);
    }
    return info;
  };

  for (const session of sessions) {
    push(byDate, session.date, session);
    const teams = teamSets.get(session.course) || new Set<string>();
    teamSets.set(session.course, teams);
    for (const team of session.teams) {
      teams.add(team);
      push(byTeam, teamKey(session.course, team), session);
    }
    // Each teacher once per lesson, even when the timetable repeats a name.
    const seen = new Set<string>();
    for (const teacher of session.teachers) {
      const info = teacherInfo(teacher.name);
      if (seen.has(info.key)) continue;
      seen.add(info.key);
      info.entries.push({ session, teacher });
      info.lessons += 1;
    }
    // The replaced teacher still sees the lesson in their week, marked as taken over.
    for (const teacher of session.teachers) {
      for (const name of teacher.replaces ? teacher.replaces.split(' / ') : []) {
        const info = teacherInfo(name);
        if (seen.has(info.key)) continue;
        seen.add(info.key);
        info.entries.push({ session, handedTo: teacher.name });
      }
    }
  }

  const teamsByCourse = new Map<string, string[]>();
  for (const [course, teams] of teamSets) teamsByCourse.set(course, [...teams].sort(byText));
  const teachers = [...teacherByKey.values()].sort((left, right) => byText(left.name, right.name));
  return {
    byDate,
    byTeam,
    teachers,
    teacherByKey,
    dates: [...byDate.keys()].sort(),
    courses: [...teamsByCourse.keys()].sort(byText),
    teamsByCourse,
    teamCount: byTeam.size,
    teacherCount: teachers.filter((teacher) => teacher.lessons > 0).length,
  };
}

function summarize(sessions: Session[]) {
  const teams = new Set<string>();
  const teachers = new Set<string>();
  let platoonLessons = 0;
  for (const session of sessions) {
    platoonLessons += session.teams.length;
    for (const team of session.teams) teams.add(teamKey(session.course, team));
    for (const teacher of session.teachers) teachers.add(normalizePersonName(teacher.name));
  }
  return { lessons: sessions.length, platoonLessons, teams: teams.size, teachers: teachers.size };
}

function groupBySlot(sessions: Session[]) {
  const groups = new Map<string, { slot: Slot; sessions: Session[] }>();
  for (const session of sessions) {
    const group = groups.get(session.slot.key);
    if (group) group.sessions.push(session);
    else groups.set(session.slot.key, { slot: session.slot, sessions: [session] });
  }
  return [...groups.values()].sort((left, right) => left.slot.order.localeCompare(right.slot.order));
}

// ---------------------------------------------------------------------------------------------
// Small parts

const labelClass = 'mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-slate-800';
const iconButton = 'work-button inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-800 hover:border-slate-400 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50';
const linkClass = 'text-left font-medium text-brand-hover underline-offset-2 hover:text-brand hover:underline';
const headCell = 'px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700';

// Lectures in the navy tint, a kollokvium (a graded seminar) solid navy, seminars and practice in slate.
const KIND_TAG: Record<LessonKind, string> = {
  lecture: 'border-brand-muted bg-brand-soft text-brand',
  seminar: 'border-slate-300 bg-white text-slate-700',
  practice: 'border-slate-300 bg-slate-100 text-slate-800',
  kollokvium: 'border-brand bg-brand text-white',
};

function KindTag({ kind }: { kind?: LessonKind }) {
  if (!kind) return null;
  return <span className={cn('inline-flex shrink-0 items-center rounded-md border px-1.5 py-px text-[11px] font-semibold leading-4', KIND_TAG[kind])}>{LESSON_KIND_LABELS[kind]}</span>;
}

function ReplacementNote({ children }: { children: ReactNode }) {
  return (
    <span className="mt-1 flex w-fit max-w-full items-start gap-1 rounded-md border border-warning-border bg-warning-soft px-1.5 py-0.5 text-[11px] font-semibold leading-4 text-warning-strong">
      <Repeat2 className="mt-px h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </span>
  );
}

function TodayPill() {
  return <span className="inline-flex items-center rounded-full bg-brand px-2 py-0.5 text-[10px] font-bold uppercase leading-none tracking-wide text-white">Bu gün</span>;
}

function Room({ room }: { room: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-slate-700">
      <DoorOpen className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
      <span className="sr-only">Otaq: </span>
      {room || '—'}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Journal state

// Timetable row id -> whether that platoon's journal has records of the lesson's kind.
type JournalStatuses = Map<string, boolean>;
type JournalState = { written: number; total: number };

// The journal state of the held lessons in a date range, asked again when the range changes and
// when the tab comes back into view (teachers keep writing during the day). Null until it arrives.
function useJournalStatuses(from: string, to: string, enabled: boolean) {
  const [result, setResult] = useState<{ key: string; statuses: JournalStatuses } | null>(null);
  const [version, setVersion] = useState(0);
  const key = enabled && from && to ? `${from}|${to}` : '';
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') setVersion((value) => value + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    fetchLessonStatus(from, to)
      .then((answer) => {
        if (!cancelled) setResult({ key, statuses: new Map(answer.lessons.map((item) => [item.id, item.filled])) });
      })
      // Without the answer the lessons simply carry no journal mark.
      .catch(() => {
        if (!cancelled) setResult({ key, statuses: new Map() });
      });
    return () => {
      cancelled = true;
    };
  }, [key, from, to, version]);
  return key && result?.key === key ? result.statuses : null;
}

// A joint lecture is written when every platoon's journal is.
function journalStateOf(session: Session, statuses: JournalStatuses | null): JournalState | null {
  if (!statuses) return null;
  let written = 0;
  let total = 0;
  for (const id of session.entryIds) {
    const filled = statuses.get(id);
    if (filled === undefined) continue;
    total += 1;
    if (filled) written += 1;
  }
  return total ? { written, total } : null;
}

type BadgeTone = 'written' | 'partial' | 'unwritten' | 'pending' | 'live' | 'later';
type Badge = { tone: BadgeTone; label: string; title: string };

const BADGE_TONE: Record<BadgeTone, string> = {
  written: 'border-success-border bg-success-soft text-success-strong',
  partial: 'border-warning-border bg-warning-soft text-warning-strong',
  unwritten: 'border-warning-border bg-warning-soft text-warning-strong',
  pending: 'border-slate-200 bg-slate-50 text-slate-700',
  live: 'border-live-border bg-live-soft text-live-strong',
  later: 'border-slate-200 bg-white text-meta',
};

// The journal's mark for a lesson. On the lesson's own day one that is going on or still to come is
// not called unwritten, and one just over is "not written yet": like the warnings, only the days
// before today count as missed.
function journalBadge(state: JournalState | null, phase: LessonPhase | null): Badge | null {
  if (state && state.written === state.total) return { tone: 'written', label: 'Yazılıb', title: 'Jurnal yazılıb' };
  if (phase === 'later') return { tone: 'later', label: 'Başlamayıb', title: 'Dərs hələ başlamayıb' };
  if (phase === 'now') return { tone: 'live', label: 'Dərs gedir', title: 'Dərs indi gedir' };
  if (!state) return null;
  if (state.written > 0) return { tone: 'partial', label: `${state.written}/${state.total} taqım`, title: `Jurnal ${state.total} taqımdan ${state.written} taqımda yazılıb` };
  if (phase === 'done') return { tone: 'pending', label: 'Hələ yazılmayıb', title: 'Dərs bu gün keçilib, jurnal hələ yazılmayıb' };
  return { tone: 'unwritten', label: 'Yazılmayıb', title: 'Jurnal yazılmayıb' };
}

// A lesson's mark in a week: held lessons only, and on today's date the clock has its say.
function weekBadge(session: Session, today: string, minutes: number, statuses: JournalStatuses | null) {
  if (session.date > today) return null;
  return journalBadge(journalStateOf(session, statuses), session.date === today ? lessonPhase(session.start, session.end, minutes) : null);
}

const BADGE_ICON: Partial<Record<BadgeTone, LucideIcon>> = { written: CheckCircle2, partial: AlertCircle, unwritten: AlertCircle, later: Clock3 };

function JournalBadge({ badge }: { badge: Badge }) {
  const Icon = BADGE_ICON[badge.tone];
  return (
    <span data-testid="journal-state" data-state={badge.tone} title={badge.title} className={cn('inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-px text-[11px] font-semibold leading-4', BADGE_TONE[badge.tone])}>
      {badge.tone === 'live' ? <span aria-hidden="true" className="live-dot" /> : Icon && <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />}
      <span className="sr-only">{badge.title}</span>
      <span aria-hidden="true">{badge.label}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// A week: its days and pairs (the grid and its PDF share them)

function weekDays(weekStart: string, sessions: Session[]) {
  const list = Array.from({ length: 6 }, (_, offset) => addDays(weekStart, offset));
  const sunday = addDays(weekStart, 6);
  // Teaching runs Monday to Saturday; a lesson set on a Sunday still gets its column.
  if (sessions.some((session) => session.date === sunday)) list.push(sunday);
  return list;
}

function weekSlots(sessions: Session[]) {
  const extra = new Map<string, Slot>();
  for (const session of sessions) if (!PAIR_SLOTS.includes(session.slot)) extra.set(session.slot.key, session.slot);
  return [...PAIR_SLOTS, ...extra.values()].sort((left, right) => left.order.localeCompare(right.order));
}

// The week as the PDF's table: the pairs down the side, the days across, a cell's lessons as lines.
function weekTable<T extends { session: Session }>(weekStart: string, items: T[], cellText: (item: T) => string[]) {
  const sessions = items.map((item) => item.session);
  const days = weekDays(weekStart, sessions);
  const cells = new Map<string, T[]>();
  for (const item of items) push(cells, `${item.session.date}|${item.session.slot.key}`, item);
  return {
    columns: ['Dərs', ...days.map((day) => `${weekdayOf(day)}\n${formatDate(day)}`)],
    rows: weekSlots(sessions).map((slot) => [
      [slot.label, slot.time].filter(Boolean).join('\n'),
      ...days.map((day) => {
        const list = cells.get(`${day}|${slot.key}`);
        return list ? list.map((item) => cellText(item).filter(Boolean).join('\n')).join('\n\n') : null;
      }),
    ]),
  };
}

const lessonLine = (session: Session) => [session.kind ? LESSON_KIND_LABELS[session.kind] : '', session.room ? `otaq ${session.room}` : ''].filter(Boolean).join(' · ');

function PdfButton({ onExport }: { onExport: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      data-testid="schedule-week-pdf"
      disabled={busy}
      title="Həftəni A4 vərəqində PDF kimi yüklə"
      className={cn(workButton, 'shrink-0')}
      onClick={async () => {
        setBusy(true);
        try {
          await onExport();
        } catch (error) {
          toast.error(error instanceof Error ? error.message : 'PDF hazırlanmadı');
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin text-live" aria-hidden="true" /> : <FileDown className="h-4 w-4" aria-hidden="true" />}
      PDF (A4)
    </button>
  );
}

const VIEWS: Array<{ key: View; label: string; icon: LucideIcon }> = [
  { key: 'day', label: 'Gün', icon: CalendarDays },
  { key: 'team', label: 'Taqım', icon: Users },
  { key: 'teacher', label: 'Müəllim', icon: UserRound },
  { key: 'room', label: 'Otaq', icon: DoorOpen },
];

function ViewSwitch({ value, onChange }: { value: View; onChange: (view: View) => void }) {
  const { ref, pill } = useSlidingPill<HTMLDivElement>(value);
  return (
    <div ref={ref} role="group" aria-label="Cədvəlin görünüşü" data-sliding={pill ? '' : undefined} className="relative inline-flex w-full gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 sm:w-auto">
      {pill}
      {VIEWS.map(({ key, label, icon: Icon }) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          data-testid={`schedule-view-${key}`}
          onClick={() => onChange(key)}
          className={cn(
            'inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors sm:flex-none',
            value === key ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-900',
          )}
        >
          <Icon className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );
}

// The card above each view: the choice of view, what the timetable covers, and the view's own fields.
function Toolbar({ top, label, children }: { top: ReactNode; label: string; children: ReactNode }) {
  return (
    <section className="work-surface p-4 sm:p-5" aria-label={label}>
      {top}
      <div className="mt-4 border-t border-slate-200 pt-4">{children}</div>
    </section>
  );
}

function WeekNav({ weekStart, today, onAnchorChange }: { weekStart: string; today: string; onAnchorChange: (anchor: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <button type="button" aria-label="Əvvəlki həftə" data-testid="schedule-week-prev" className={iconButton} onClick={() => onAnchorChange(addDays(weekStart, -7))}>
        <ChevronLeft className="h-4 w-4" />
      </button>
      <p aria-live="polite" className="flex min-h-10 min-w-0 flex-1 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-2 text-center text-[13px] font-semibold tabular-nums text-slate-900 sm:w-48 sm:flex-none sm:px-3 sm:text-sm" data-testid="schedule-week-label">
        <span className="sr-only">Həftə: </span>
        {weekLabel(weekStart)}
      </p>
      <button type="button" aria-label="Növbəti həftə" data-testid="schedule-week-next" className={iconButton} onClick={() => onAnchorChange(addDays(weekStart, 7))}>
        <ChevronRight className="h-4 w-4" />
      </button>
      <button type="button" data-testid="schedule-week-current" className={cn(workButton, 'shrink-0 max-sm:px-3')} disabled={weekStart === weekStartOf(today)} onClick={() => onAnchorChange(today)}>
        Bu həftə
      </button>
    </div>
  );
}

// The heading of a view's content card.
function ContentHeader({ id, title, actions, children }: { id: string; title: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
      <div className="min-w-0">
        <h3 id={id} className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-900">{title}</h3>
        {children}
      </div>
      {actions}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The week grid shared by the platoon and teacher views

function WeekGrid<T extends { session: Session }>({ weekStart, today, minutes, items, itemKey, renderItem, caption, course }: {
  weekStart: string;
  // The platoon's course: the calendar under each day shows that course's events and everyone's.
  course?: string;
  today: string;
  // The Baku clock: today's pair on now is marked.
  minutes: number;
  items: T[];
  itemKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  caption: string;
}) {
  const days = useMemo(() => weekDays(weekStart, items.map((item) => item.session)), [weekStart, items]);
  const slots = useMemo(() => weekSlots(items.map((item) => item.session)), [items]);
  const nowSlot = days.includes(today) ? slots.find((slot) => lessonPhase(slot.start, slot.end, minutes) === 'now')?.key : undefined;
  const cells = useMemo(() => {
    const map = new Map<string, T[]>();
    for (const item of items) push(map, `${item.session.date}|${item.session.slot.key}`, item);
    return map;
  }, [items]);

  return (
    // The grid keeps its width on a phone and scrolls sideways inside this box; the pair column stays.
    <div className="overflow-x-auto" data-testid="schedule-week-grid">
      <table className="w-full min-w-[60rem] table-fixed border-separate border-spacing-0 text-sm [&_tbody_tr:last-child>*]:border-b-0">
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          <col className="w-[5.5rem] sm:w-[7.5rem]" />
          {days.map((day) => <col key={day} />)}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className={cn(headCell, 'sticky left-0 z-[2] border-b border-r border-slate-200 bg-slate-100 px-2.5 sm:px-3')}>Dərs</th>
            {days.map((day) => {
              const isToday = day === today;
              return (
                <th key={day} scope="col" aria-current={isToday ? 'date' : undefined} className={cn('border-b border-slate-200 px-3 py-2.5 text-left align-top font-normal', isToday ? 'bg-brand-muted' : 'bg-slate-100')}>
                  <span className={cn('block text-xs font-bold', isToday ? 'text-brand' : 'text-slate-800')}>{weekdayOf(day)}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums text-slate-600">
                    {formatDate(day)}
                    {isToday && <TodayPill />}
                  </span>
                  <WeekDayEvents date={day} course={course} />
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {slots.map((slot) => (
            <tr key={slot.key}>
              <th scope="row" className="sticky left-0 z-[1] border-b border-r border-slate-200 bg-white px-2.5 py-3 text-left align-top font-normal sm:px-3">
                <span className="block text-xs font-bold text-slate-900">{slot.label}</span>
                {slot.time && <span className="mt-0.5 block text-[11px] tabular-nums text-slate-600">{slot.time}</span>}
                {slot.key === nowSlot && <span className="live-pill mt-1.5"><span aria-hidden="true" className="live-dot" />İndi</span>}
              </th>
              {days.map((day) => {
                const list = cells.get(`${day}|${slot.key}`);
                const now = day === today && slot.key === nowSlot;
                return (
                  <td key={day} data-now={now || undefined} className={cn('border-b border-slate-200 p-1.5 align-top', now ? 'bg-live-soft shadow-[inset_0_0_0_2px_var(--color-live-border)]' : day === today && 'bg-brand-soft')}>
                    {list ? (
                      <div className="space-y-1.5">{list.map((item) => <Fragment key={itemKey(item)}>{renderItem(item)}</Fragment>)}</div>
                    ) : (
                      <span className="block px-2 py-2 text-xs text-slate-300">
                        <span aria-hidden="true">—</span>
                        <span className="sr-only">Dərs yoxdur</span>
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LessonCard({ session, muted = false, badge, children }: { session: Session; muted?: boolean; badge?: Badge | null; children: ReactNode }) {
  return (
    <div data-spotlight={muted ? undefined : ''} className={cn('lesson-card rounded-lg border p-2', muted ? 'border-dashed border-slate-300 bg-slate-50' : 'border-slate-200 bg-white shadow-sm')}>
      <p className={cn('text-[13px] font-semibold leading-snug [overflow-wrap:anywhere]', muted ? 'text-slate-600' : 'text-slate-900')}>{session.subject || 'Fənn göstərilməyib'}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <KindTag kind={session.kind} />
        <Room room={session.room} />
      </div>
      <div className="mt-1.5 space-y-1 text-xs leading-snug text-slate-700">{children}</div>
      {session.ownTime && <p className="mt-1 text-[11px] tabular-nums text-meta">{session.ownTime}</p>}
      {badge && <div className="mt-1.5"><JournalBadge badge={badge} /></div>}
    </div>
  );
}

// An empty week: where the nearest lessons are, with a button that goes there.
function EmptyWeek({ sessions, weekStart, onAnchorChange, who }: { sessions: Session[]; weekStart: string; onAnchorChange: (anchor: string) => void; who: string }) {
  const weekEnd = addDays(weekStart, 6);
  const next = sessions.find((session) => session.date > weekEnd);
  let previous: Session | undefined;
  for (let index = sessions.length - 1; index >= 0 && !previous; index -= 1) if (sessions[index].date < weekStart) previous = sessions[index];
  const target = next || previous;
  return (
    <div data-testid="schedule-week-empty">
      <WorkspaceEmpty
        icon={CalendarX2}
        title={`Bu həftə ${who} dərsi yoxdur`}
        description={next ? `Növbəti dərs: ${dayTitle(next.date)}.` : previous ? `Cədvəldə bundan sonra dərs yoxdur. Son dərs: ${dayTitle(previous.date)}.` : 'Cədvəldə dərs tapılmadı.'}
        action={target && (
          <button type="button" className={workButton} onClick={() => onAnchorChange(target.date)}>
            {next ? 'Həmin həftəyə keç' : 'Son dərs həftəsinə keç'}
            <ArrowRight className="h-4 w-4" />
          </button>
        )}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Day view

// Written: every journal of the lesson has records; unwritten: a held lesson missing some. Lessons
// going on or still to come are on neither side.
type JournalFilter = '' | 'written' | 'unwritten';
type DayFilters = { course: string; kind: LessonKind | ''; query: string; journal: JournalFilter };
const NO_FILTERS: DayFilters = { course: '', kind: '', query: '', journal: '' };

function journalSide(badge: Badge | null): JournalFilter {
  if (!badge) return '';
  if (badge.tone === 'written') return 'written';
  return badge.tone === 'partial' || badge.tone === 'unwritten' || badge.tone === 'pending' ? 'unwritten' : '';
}

const summaryChip = 'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring';

function DayView({ index, today, minutes, statuses, day, onDayChange, filters, onFiltersChange, onOpenTeam, onOpenTeacher, top }: {
  index: ScheduleIndex;
  today: string;
  minutes: number;
  statuses: JournalStatuses | null;
  day: string;
  onDayChange: (day: string) => void;
  filters: DayFilters;
  onFiltersChange: (filters: DayFilters) => void;
  onOpenTeam: (course: string, team: string) => void;
  onOpenTeacher: (name: string) => void;
  top: ReactNode;
}) {
  const headingId = useId();
  const dateLabelId = useId();
  const itPlatoons = useItPlatoons();
  // A course that is no longer in the timetable (after a new upload) stops filtering.
  const course = index.teamsByCourse.has(filters.course) ? filters.course : '';
  const { kind, query } = filters;
  const isToday = day === today;
  // Lessons after today have no journal to fill yet.
  const held = day <= today;
  const journal = held ? filters.journal : '';
  const daySessions = useMemo(() => index.byDate.get(day) || [], [index, day]);
  const dayGroups = useMemo(() => groupBySlot(daySessions), [daySessions]);
  const matching = useMemo(() => {
    const needle = fold(query.trim());
    return daySessions.filter((session) => (!course || session.course === course) && (!kind || session.kind === kind) && (!needle || session.searchText.includes(needle)));
  }, [daySessions, course, kind, query]);
  const phaseOf = (start: string, end: string) => (isToday ? lessonPhase(start, end, minutes) : null);
  const badges = new Map(matching.map((session) => [session.id, held ? journalBadge(journalStateOf(session, statuses), phaseOf(session.start, session.end)) : null]));
  const sides = { written: 0, unwritten: 0 };
  for (const badge of badges.values()) {
    const side = journalSide(badge);
    if (side) sides[side] += 1;
  }
  const visible = journal ? matching.filter((session) => journalSide(badges.get(session.id) ?? null) === journal) : matching;
  const groups = groupBySlot(visible);
  const shown = summarize(visible);
  const filtered = Boolean(course || kind || query.trim() || journal);

  // Today: the pair on now, else the next one, from the whole day whatever the filters show.
  const current = isToday ? dayGroups.find(({ slot }) => lessonPhase(slot.start, slot.end, minutes) === 'now') : undefined;
  const next = isToday ? dayGroups.find(({ slot }) => lessonPhase(slot.start, slot.end, minutes) === 'later') : undefined;

  const step = (direction: 1 | -1) => {
    let target = addDays(day, direction);
    // Sunday is not a teaching day: the arrows go from Saturday to Monday unless that Sunday has lessons.
    if (weekday(target) === 0 && !index.byDate.has(target)) target = addDays(target, direction);
    onDayChange(target);
  };

  let content: ReactNode;
  if (!daySessions.length) {
    const following = index.dates.find((date) => date > day);
    let previous: string | undefined;
    for (let position = index.dates.length - 1; position >= 0 && !previous; position -= 1) if (index.dates[position] < day) previous = index.dates[position];
    content = (
      <div data-testid="schedule-day-empty">
        <WorkspaceEmpty
          icon={CalendarX2}
          title={isToday ? 'Bu gün dərs yoxdur' : `${formatDate(day)} tarixində dərs yoxdur`}
          description={following ? `Növbəti dərs günü: ${dayTitle(following)}.` : previous ? `Cədvəldə bu tarixdən sonra dərs yoxdur. Son dərs günü: ${dayTitle(previous)}.` : undefined}
          action={(following || previous) && (
            <button type="button" className={workButton} data-testid="schedule-day-jump" onClick={() => onDayChange((following || previous) as string)}>
              {following ? `${formatDate(following)} tarixinə keç` : 'Son dərs gününə keç'}
              <ArrowRight className="h-4 w-4" />
            </button>
          )}
        />
      </div>
    );
  } else if (!visible.length) {
    content = (
      <WorkspaceEmpty
        icon={Search}
        title="Seçimə uyğun dərs tapılmadı"
        description="Kursu, dərs növünü, jurnalın vəziyyətini və ya axtarış sözünü dəyişin."
        action={<button type="button" className={workButton} onClick={() => onFiltersChange(NO_FILTERS)}><X className="h-4 w-4" />Filtrləri təmizlə</button>}
      />
    );
  } else {
    content = (
      // A table on wide screens; on a phone every lesson stacks into a short card of lines. The pair's
      // heading stays at the top of the screen while its lessons scroll by: browsers keep a sticky box
      // inside the scroll area's padding, so the negative offsets match the page area's top padding
      // (pt-4, md:py-6 on main#main-content in App.tsx) and the heading meets the very top edge.
      <table className="w-full border-separate border-spacing-0 text-sm max-md:block" data-testid="schedule-day-table">
        <thead className="max-md:hidden">
          <tr>
            <th scope="col" className={cn(headCell, 'w-[15rem] border-b border-slate-300 bg-slate-100 md:pl-5')}>Kurs / taqım</th>
            <th scope="col" className={cn(headCell, 'border-b border-slate-300 bg-slate-100')}>Fənn və mövzu</th>
            <th scope="col" className={cn(headCell, 'w-[17rem] border-b border-slate-300 bg-slate-100')}>Müəllim</th>
            <th scope="col" className={cn(headCell, 'w-[9rem] border-b border-slate-300 bg-slate-100', !held && 'md:pr-5')}>Otaq</th>
            {held && <th scope="col" className={cn(headCell, 'w-[9.5rem] border-b border-slate-300 bg-slate-100 md:pr-5')}>Jurnal</th>}
          </tr>
        </thead>
        {groups.map(({ slot, sessions }) => {
          const phase = phaseOf(slot.start, slot.end);
          const span = minutesOf(slot.end) - minutesOf(slot.start);
          const progress = phase === 'now' && span > 0 ? (minutes - minutesOf(slot.start)) / span : 0;
          return (
            <tbody key={slot.key} className="max-md:block" data-testid="schedule-day-pair" data-phase={phase || undefined}>
              {/* A block row only sticks inside its parent, so on a phone the row itself is the sticky box. */}
              <tr className="max-md:sticky max-md:-top-4 max-md:z-[1] max-md:block">
                <th scope="colgroup" colSpan={held ? 5 : 4} className={cn('px-4 py-2.5 md:sticky md:-top-6 md:z-[1] text-left font-normal shadow-[inset_0_1px_0_var(--color-slate-200),inset_0_-1px_0_var(--color-slate-200)] max-md:relative max-md:block sm:px-5', phase === 'now' ? 'bg-live-soft' : 'bg-slate-50')}>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                      <Clock3 className={cn('h-4 w-4', phase === 'now' ? 'text-live' : 'text-brand')} aria-hidden="true" />
                      {slot.label}
                    </span>
                    {slot.time && <span className="text-sm font-semibold tabular-nums text-slate-700">{slot.time}</span>}
                    {phase === 'now' && <span className="live-pill" data-testid="schedule-pair-now"><span aria-hidden="true" className="live-dot" />İndi · bitməsinə {durationLabel(minutesOf(slot.end) - minutes)}</span>}
                    {phase === 'later' && slot.key === next?.slot.key && <span className="next-pill">Növbəti · {durationLabel(minutesOf(slot.start) - minutes)} sonra</span>}
                    {phase === 'done' && <span className="text-xs font-medium text-meta">Bitib</span>}
                    <span className="ml-auto text-xs font-medium text-meta">{count(sessions.length)} dərs</span>
                  </span>
                  {phase === 'now' && (
                    <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-live-border">
                      <span className="block h-full bg-live transition-[width] duration-700" style={{ width: `${Math.round(progress * 100)}%` }} />
                    </span>
                  )}
                </th>
              </tr>
              {sessions.map((session) => (
                <DayRow key={session.id} session={session} held={held} it={session.teams.some((item) => itPlatoons.has(`${session.course}|${item}`))} badge={badges.get(session.id) ?? null} onOpenTeam={onOpenTeam} onOpenTeacher={onOpenTeacher} />
              ))}
            </tbody>
          );
        })}
      </table>
    );
  }

  return (
    <>
      <Toolbar top={top} label="Günün seçimləri">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-[auto_minmax(0,11rem)_minmax(0,11rem)_minmax(0,1fr)] lg:items-end">
          <div className="col-span-2 lg:col-span-1">
            <span id={dateLabelId} className={labelClass}>Tarix</span>
            <div className="flex items-center gap-2">
              <button type="button" aria-label="Əvvəlki gün" data-testid="schedule-day-prev" className={iconButton} onClick={() => step(-1)}>
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="min-w-0 flex-1 sm:w-40 sm:flex-none">
                <DateField aria-labelledby={dateLabelId} data-testid="schedule-day-date" value={day} onChange={(value) => value && onDayChange(value)} className={workInput} />
              </div>
              <button type="button" aria-label="Növbəti gün" data-testid="schedule-day-next" className={iconButton} onClick={() => step(1)}>
                <ChevronRight className="h-4 w-4" />
              </button>
              <button type="button" data-testid="schedule-day-today" className={workButton} disabled={isToday} onClick={() => onDayChange(today)}>
                Bu gün
              </button>
            </div>
          </div>
          <label className="block min-w-0">
            <span className={labelClass}>Kurs</span>
            <Select aria-label="Günün kursu" data-testid="schedule-day-course" value={course} onChange={(event) => onFiltersChange({ ...filters, course: event.target.value })}>
              <option value="">Bütün kurslar</option>
              {index.courses.map((item) => <option key={item} value={item}>{courseLabel(item)}</option>)}
            </Select>
          </label>
          <label className="block min-w-0">
            <span className={labelClass}>Dərs növü</span>
            <Select aria-label="Dərs növü" data-testid="schedule-day-kind" value={kind} onChange={(event) => onFiltersChange({ ...filters, kind: event.target.value as DayFilters['kind'] })}>
              <option value="">Bütün növlər</option>
              {LESSON_KINDS.map((item) => <option key={item} value={item}>{LESSON_KIND_LABELS[item]}</option>)}
            </Select>
          </label>
          <label className="col-span-2 block min-w-0 lg:col-span-1">
            <span className={labelClass}>Axtarış</span>
            <span className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden="true" />
              <input
                type="text"
                value={query}
                onChange={(event) => onFiltersChange({ ...filters, query: event.target.value })}
                placeholder="Fənn, müəllim və ya otaq..."
                data-testid="schedule-day-search"
                autoComplete="off"
                spellCheck={false}
                className={cn(workInput, 'pl-9 pr-10')}
              />
              {query && (
                <button type="button" aria-label="Axtarışı təmizlə" onClick={() => onFiltersChange({ ...filters, query: '' })} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
                  <X className="h-4 w-4" />
                </button>
              )}
            </span>
          </label>
        </div>
      </Toolbar>

      <section className="work-surface" aria-labelledby={headingId}>
        <ContentHeader
          id={headingId}
          title={<>{dayTitle(day)}{isToday && <TodayPill />}</>}
          actions={filtered && visible.length > 0 && (
            <button type="button" onClick={() => onFiltersChange(NO_FILTERS)} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-brand-hover hover:bg-slate-50 hover:text-brand">
              <X className="h-3.5 w-3.5" />Filtrləri təmizlə
            </button>
          )}
        >
          {daySessions.length > 0 && (
            <p className="mt-1 text-xs leading-relaxed text-slate-600" data-testid="schedule-day-summary">
              {filtered && 'Seçimə uyğun: '}
              <b className="font-semibold text-slate-900">{count(shown.lessons)}</b> dərs
              {shown.platoonLessons !== shown.lessons && <> (taqımlar üzrə {count(shown.platoonLessons)})</>}
              {' · '}<b className="font-semibold text-slate-900">{count(shown.teams)}</b> taqım
              {' · '}<b className="font-semibold text-slate-900">{count(shown.teachers)}</b> müəllim
              {filtered && <> · gün ərzində cəmi {count(daySessions.length)} dərs</>}
            </p>
          )}
          <DayEvents date={day} course={course} />
          {isToday && daySessions.length > 0 && (
            <p className={cn('mt-2 inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-full border px-3 py-1 text-xs', current ? 'border-live-border bg-live-soft text-live-strong' : 'border-slate-200 bg-slate-50 text-slate-700')} data-testid="schedule-now" data-state={current ? 'now' : next ? 'next' : 'over'}>
              {current ? (
                <>
                  <span aria-hidden="true" className="live-dot mr-0.5" />
                  İndi: <b className="font-semibold">{current.slot.label}</b> · {current.slot.time} · bitməsinə {durationLabel(minutesOf(current.slot.end) - minutes)} · {count(current.sessions.length)} dərs gedir
                </>
              ) : next ? (
                <>
                  <Clock3 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  {dayGroups.some(({ slot }) => lessonPhase(slot.start, slot.end, minutes) === 'done') ? 'Fasilə' : 'Dərslər hələ başlamayıb'} · növbəti: <b className="font-semibold">{next.slot.label}</b>, {next.slot.start} ({durationLabel(minutesOf(next.slot.start) - minutes)} sonra)
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  Bu günün dərsləri bitib
                </>
              )}
            </p>
          )}
          {held && statuses && sides.written + sides.unwritten > 0 && (
            <div role="group" aria-label="Jurnalın vəziyyəti" className="mt-2.5 flex flex-wrap items-center gap-2" data-testid="schedule-journal-summary">
              <button
                type="button"
                aria-pressed={journal === 'written'}
                onClick={() => onFiltersChange({ ...filters, journal: journal === 'written' ? '' : 'written' })}
                className={cn(summaryChip, journal === 'written' ? 'border-success bg-success text-white' : 'border-success-border bg-success-soft text-success-strong hover:border-success')}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                {count(sides.written)} yazılıb
              </button>
              <button
                type="button"
                aria-pressed={journal === 'unwritten'}
                disabled={!sides.unwritten && journal !== 'unwritten'}
                onClick={() => onFiltersChange({ ...filters, journal: journal === 'unwritten' ? '' : 'unwritten' })}
                className={cn(summaryChip, 'disabled:cursor-default disabled:opacity-60', journal === 'unwritten' ? 'border-warning bg-warning text-white' : 'border-warning-border bg-warning-soft text-warning-strong hover:border-warning')}
              >
                <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                {count(sides.unwritten)} {isToday ? 'hələ yazılmayıb' : 'yazılmayıb'}
              </button>
              <span className="inline-flex items-center gap-2 text-xs text-meta">
                <span aria-hidden="true" className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-200">
                  <span className="block h-full rounded-full bg-success" style={{ width: `${Math.round((sides.written / (sides.written + sides.unwritten)) * 100)}%` }} />
                </span>
                {Math.floor((sides.written / (sides.written + sides.unwritten)) * 1000) / 10}% yazılıb
              </span>
            </div>
          )}
        </ContentHeader>
        {content}
      </section>
    </>
  );
}

// One lesson of the day. The cells carry the row's lines (separate borders keep the sticky pair
// headings intact); on a phone the row wraps: subject, then platoon, room and journal, then the teachers.
const dayCell = 'px-4 py-2.5 md:border-t md:border-slate-200 max-md:p-0';

function DayRow({ session, held, it, badge, onOpenTeam, onOpenTeacher }: { session: Session; held: boolean; it: boolean; badge: Badge | null; onOpenTeam: (course: string, team: string) => void; onOpenTeacher: (name: string) => void }) {
  const topics = [...new Set(session.topics.filter(Boolean))];
  return (
    <tr className="align-top transition-colors hover:bg-slate-50 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-1 max-md:border-t max-md:border-slate-200 max-md:px-4 max-md:py-3">
      <td className={cn(dayCell, 'max-md:order-2 md:pl-5')}>
        <button
          type="button"
          onClick={() => onOpenTeam(session.course, session.teams[0])}
          title={`${courseLabel(session.course)}, ${teamLabel(session.teams[0])}: həftəlik cədvəl`}
          className={cn(linkClass, 'inline-flex items-center gap-1.5 text-sm')}
        >
          <Users className="h-3.5 w-3.5 shrink-0 text-slate-500 md:hidden" aria-hidden="true" />
          {placeLabel(session.course, session.teams)}
        </button>
        {it && <ItTag className="ml-1.5 align-middle" />}
      </td>
      <td className={cn(dayCell, 'max-md:order-1 max-md:w-full')}>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-semibold text-slate-900">{session.subject || 'Fənn göstərilməyib'}</span>
          <KindTag kind={session.kind} />
          {session.ownTime && <span className="text-xs tabular-nums text-meta">{session.ownTime}</span>}
        </span>
        {topics.length > 0 && (
          // A joint lecture can be at a different topic in each platoon's journal: the first is shown,
          // the rest are counted and listed on hover.
          <span className="mt-0.5 block text-xs leading-relaxed text-slate-600" title={topics.length > 1 ? topics.join('\n') : undefined}>
            {topics[0]}
            {topics.length > 1 && <span className="text-meta"> (+{topics.length - 1})</span>}
          </span>
        )}
      </td>
      <td className={cn(dayCell, 'max-md:order-4 max-md:w-full')}>
        {session.teachers.length ? (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 md:block md:space-y-1">
            {session.teachers.map((teacher, position) => (
              <li key={`${teacher.name}-${position}`} className="flex min-w-0 flex-col items-start">
                <button type="button" onClick={() => onOpenTeacher(teacher.name)} title={`${teacher.name}: həftəlik cədvəl`} className={cn(linkClass, 'inline-flex items-center gap-1.5 text-sm')}>
                  <UserRound className="h-3.5 w-3.5 shrink-0 text-slate-500 md:hidden" aria-hidden="true" />
                  {teacher.name}
                </button>
                {teacher.replaces && <ReplacementNote>əvəz edir: {teacher.replaces}</ReplacementNote>}
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-meta">Müəllim göstərilməyib</span>
        )}
      </td>
      <td className={cn(dayCell, 'max-md:order-3', !held && 'md:pr-5')}>
        <Room room={session.room} />
      </td>
      {held && (
        <td className={cn(dayCell, 'max-md:order-3 md:pr-5')}>
          {badge ? <JournalBadge badge={badge} /> : <span className="text-xs text-slate-300 max-md:hidden" aria-hidden="true">—</span>}
        </td>
      )}
    </tr>
  );
}

// ---------------------------------------------------------------------------------------------
// Platoon view

function TeamView({ index, today, minutes, statuses, anchor, onAnchorChange, course, team, onChoose, onOpenTeacher, top }: {
  index: ScheduleIndex;
  today: string;
  minutes: number;
  statuses: JournalStatuses | null;
  anchor: string;
  onAnchorChange: (anchor: string) => void;
  course: string;
  team: string;
  onChoose: (course: string, team: string) => void;
  onOpenTeacher: (name: string) => void;
  top: ReactNode;
}) {
  const headingId = useId();
  const weekStart = weekStartOf(anchor);
  const weekEnd = addDays(weekStart, 6);
  const sessions = useMemo(() => index.byTeam.get(teamKey(course, team)) || [], [index, course, team]);
  const items = useMemo(() => sessions.filter((session) => session.date >= weekStart && session.date <= weekEnd).map((session) => ({ session })), [sessions, weekStart, weekEnd]);
  const subjects = useMemo(() => new Set(items.map(({ session }) => session.subject)).size, [items]);
  const title = `${courseLabel(course)}, ${teamLabel(team)}`;
  const courseTeams = index.teamsByCourse.get(course) || [];
  const platoonGroups = usePlatoonGroups(course, courseTeams);
  const itTeam = platoonGroups.some((group) => group.it && group.teams.includes(team));
  const exportWeek = () => {
    const pdfTitle = `${title}: həftəlik dərs cədvəli`;
    const table = weekTable(weekStart, items, ({ session }) => [
      session.subject || 'Fənn göstərilməyib',
      lessonLine(session),
      session.teachers.map((teacher) => (teacher.replaces ? `${teacher.name} (${teacher.replaces} əvəzinə)` : teacher.name)).join(', '),
      session.teams.length > 1 ? `Birgə: ${teamsLabel(session.teams)}` : '',
    ]);
    return exportTablePdf(
      { title: pdfTitle, subtitle: `${weekLabel(weekStart)} · ${count(items.length)} dərs · ${count(subjects)} fənn`, ...table, layout: 'week' },
      `${fileSlug(pdfTitle, 'cedvel')}_${weekStart}.pdf`,
    );
  };

  return (
    <>
      <Toolbar top={top} label="Taqımın seçimləri">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-[11rem_11rem_minmax(0,1fr)] lg:items-end">
          <label className="block min-w-0">
            <span className={labelClass}>Kurs</span>
            <Select aria-label="Taqımın kursu" data-testid="schedule-team-course" value={course} onChange={(event) => onChoose(event.target.value, '')}>
              {index.courses.map((item) => <option key={item} value={item}>{courseLabel(item)}</option>)}
            </Select>
          </label>
          <label className="block min-w-0">
            <span className={labelClass}>Taqım</span>
            <Select aria-label="Taqım" data-testid="schedule-team-team" value={team} onChange={(event) => onChoose(course, event.target.value)} className="select-grid">
              {courseTeams.every(isNumber) ? platoonOptions(platoonGroups) : courseTeams.map((item) => <option key={item} value={item}>{teamLabel(item)}</option>)}
            </Select>
          </label>
          <div className="col-span-2 min-w-0 lg:col-span-1 lg:justify-self-end">
            <span className={labelClass}>Həftə</span>
            <WeekNav weekStart={weekStart} today={today} onAnchorChange={onAnchorChange} />
          </div>
        </div>
      </Toolbar>

      <section className="work-surface overflow-hidden" aria-labelledby={headingId}>
        <ContentHeader id={headingId} title={<>{title}{itTeam && <ItTag />}</>} actions={items.length > 0 && <PdfButton onExport={exportWeek} />}>
          <p className="mt-1 text-xs leading-relaxed text-slate-600" data-testid="schedule-week-summary">
            {weekLabel(weekStart)} · bu həftə <b className="font-semibold text-slate-900">{count(items.length)}</b> dərs
            {items.length > 0 && <>{' · '}<b className="font-semibold text-slate-900">{count(subjects)}</b> fənn</>}
          </p>
        </ContentHeader>
        {items.length ? (
          <WeekGrid
            weekStart={weekStart}
            today={today}
            minutes={minutes}
            course={course}
            items={items}
            itemKey={({ session }) => session.id}
            caption={`${title}: ${weekLabel(weekStart)} həftəsinin dərsləri`}
            renderItem={({ session }) => (
              <LessonCard session={session} badge={weekBadge(session, today, minutes, statuses)}>
                {session.teachers.length ? session.teachers.map((teacher, position) => (
                  <div key={`${teacher.name}-${position}`} className="flex min-w-0 flex-col items-start">
                    <button type="button" onClick={() => onOpenTeacher(teacher.name)} title={`${teacher.name}: həftəlik cədvəl`} className={cn(linkClass, 'inline-flex items-start gap-1 text-xs leading-snug')}>
                      <UserRound className="mt-px h-3 w-3 shrink-0 text-slate-500" aria-hidden="true" />
                      {teacher.name}
                    </button>
                    {teacher.replaces && <ReplacementNote>əvəz edir: {teacher.replaces}</ReplacementNote>}
                  </div>
                )) : <span className="text-meta">Müəllim göstərilməyib</span>}
                {session.teams.length > 1 && <p className="text-[11px] text-meta">Birgə: {teamsLabel(session.teams)}</p>}
              </LessonCard>
            )}
          />
        ) : (
          <EmptyWeek sessions={sessions} weekStart={weekStart} onAnchorChange={onAnchorChange} who="taqımın" />
        )}
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Room view

// A platoon holds about this many cadets: a lesson's headcount against a room's seats is an estimate.
const PLATOON_SEATS = 25;
// Six days of three pairs.
const PAIRS_PER_WEEK = 18;

function RoomView({ index, today, minutes, anchor, onAnchorChange, room, onChoose, onOpenTeam, onOpenTeacher, top }: {
  index: ScheduleIndex;
  today: string;
  minutes: number;
  anchor: string;
  onAnchorChange: (anchor: string) => void;
  room: string;
  onChoose: (room: string) => void;
  onOpenTeam: (course: string, team: string) => void;
  onOpenTeacher: (name: string) => void;
  top: ReactNode;
}) {
  const headingId = useId();
  const rooms = useRooms();
  const info = useMemo(() => new Map(rooms.map((item) => [item.name, item])), [rooms]);
  const weekStart = weekStartOf(anchor);
  const weekSessions = useMemo(() => Array.from({ length: 7 }, (_, offset) => index.byDate.get(addDays(weekStart, offset)) || []).flat().filter((session) => session.room), [index, weekStart]);
  const used = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (const session of weekSessions) push(map, session.room, session);
    return map;
  }, [weekSessions]);
  // Two different lessons in one room at one time: the timetable's own conflicts.
  const conflicts = useMemo(() => {
    const slots = new Map<string, Session[]>();
    for (const session of weekSessions) push(slots, `${session.room}|${session.date}|${session.start}`, session);
    return [...slots.values()].filter((list) => list.length > 1);
  }, [weekSessions]);
  const crowded = useMemo(() => weekSessions.filter((session) => {
    const seats = info.get(session.room)?.capacity || 0;
    return seats > 0 && session.teams.length * PLATOON_SEATS > seats;
  }), [weekSessions, info]);
  const allNames = useMemo(() => [...new Set([...rooms.map((item) => item.name), ...used.keys()])], [rooms, used]);
  const kindOf = (name: string) => info.get(name)?.kind || '';
  const [kind, setKind] = useState(() => kindOf(room) || 'lecture');
  const listed = allNames.filter((name) => !kind || kindOf(name) === kind)
    .map((name) => ({ name, info: info.get(name), sessions: used.get(name) || [] }))
    .sort((a, b) => b.sessions.length - a.sessions.length || byText(a.name, b.name));
  const current = room && allNames.includes(room) ? room : listed[0]?.name || '';
  const items = (used.get(current) || []).map((session) => ({ session }));
  const pairsOf = (sessions: Session[]) => new Set(sessions.map((session) => `${session.date}|${session.start}`)).size;
  const roomTitle = (name: string) => info.get(name)?.title || name;

  return (
    <>
      <Toolbar top={top} label="Otağın seçimləri">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-[13rem_minmax(0,18rem)_minmax(0,1fr)] lg:items-end">
          <label className="block min-w-0">
            <span className={labelClass}>Otaq növü</span>
            <Select aria-label="Otaq növü" data-testid="schedule-room-kind" value={kind} onChange={(event) => { setKind(event.target.value); onChoose(''); }}>
              <option value="">Bütün otaqlar</option>
              {Object.entries(ROOM_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select>
          </label>
          <label className="block min-w-0">
            <span className={labelClass}>Otaq</span>
            <Select aria-label="Otaq" data-testid="schedule-room" value={current} onChange={(event) => onChoose(event.target.value)}>
              {listed.map((item) => <option key={item.name} value={item.name}>{roomTitle(item.name)}{item.info?.capacity ? ` · ${item.info.capacity} yer` : ''}</option>)}
            </Select>
          </label>
          <div className="col-span-2 min-w-0 lg:col-span-1 lg:justify-self-end">
            <span className={labelClass}>Həftə</span>
            <WeekNav weekStart={weekStart} today={today} onAnchorChange={onAnchorChange} />
          </div>
        </div>
      </Toolbar>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <section className="work-surface p-4 sm:p-5" aria-labelledby="room-load-title" data-testid="room-load">
          <h3 id="room-load-title" className="text-sm font-bold text-slate-900">Məşğulluq: {kind ? ROOM_KINDS[kind] : 'bütün otaqlar'}</h3>
          <p className="mt-1 text-xs text-slate-600">{weekLabel(weekStart)} · həftədə {PAIRS_PER_WEEK} cüt dərsdən neçəsi tutulub. Otağı seçin: həftəsi açılır.</p>
          <ul className="mt-3 max-h-72 space-y-1 overflow-auto pr-1">
            {listed.map((item) => {
              const pairs = pairsOf(item.sessions);
              const share = Math.min(100, Math.round((pairs / PAIRS_PER_WEEK) * 100));
              return (
                <li key={item.name}>
                  <button type="button" onClick={() => onChoose(item.name)} aria-pressed={item.name === current} className={cn('grid w-full grid-cols-[minmax(0,1fr)_7rem_3.5rem] items-center gap-3 rounded-lg px-2 py-1.5 text-left text-xs', item.name === current ? 'bg-brand-soft ring-1 ring-brand-muted' : 'hover:bg-slate-50')}>
                    <span className="min-w-0"><span className="block truncate font-semibold text-slate-900">{roomTitle(item.name)}</span><span className="text-[11px] text-meta">{item.info?.capacity ? `${item.info.capacity} yer` : 'yer sayı yoxdur'} · {count(item.sessions.length)} dərs</span></span>
                    <span aria-hidden="true" className="h-1.5 rounded-full bg-slate-100"><span className={cn('grow-x block h-full rounded-full', share >= 90 ? 'bg-warning' : 'bg-ramp-3')} style={{ width: `${share}%` }} /></span>
                    <span className="text-right font-semibold tabular-nums text-slate-900">{share}%</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="work-surface p-4 sm:p-5" aria-labelledby="room-issues-title" data-testid="room-issues">
          <h3 id="room-issues-title" className="text-sm font-bold text-slate-900">Cədvəlin yoxlanışı</h3>
          <p className="mt-1 text-xs text-slate-600">Bu həftə bütün otaqlar üzrə: eyni vaxtda iki dərs və taqımların yerə sığmaması (taqım ~{PLATOON_SEATS} nəfər).</p>
          {conflicts.length === 0 && crowded.length === 0 ? (
            <p className="mt-4 flex items-center gap-2 text-sm font-medium text-success"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />Toqquşma və sıxlıq yoxdur</p>
          ) : (
            <ul className="mt-3 max-h-72 space-y-2 overflow-auto pr-1 text-xs">
              {conflicts.map((list) => (
                <li key={`${list[0].room}-${list[0].date}-${list[0].start}`} className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-danger-strong">
                  <b className="font-semibold">{roomTitle(list[0].room)}</b> · {formatDate(list[0].date)}, {list[0].slot.label}: {list.map((session) => `${session.subject} (${courseLabel(session.course)}, ${teamsLabel(session.teams)})`).join(' və ')}
                </li>
              ))}
              {crowded.map((session) => (
                <li key={`crowd-${session.id}`} className="rounded-lg border border-warning-border bg-warning-soft px-3 py-2 text-warning-strong">
                  <b className="font-semibold">{roomTitle(session.room)}</b> ({info.get(session.room)?.capacity} yer) · {formatDate(session.date)}, {session.slot.label}: {session.subject}, {teamsLabel(session.teams)} — ~{session.teams.length * PLATOON_SEATS} nəfər
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="work-surface overflow-hidden" aria-labelledby={headingId}>
        <ContentHeader id={headingId} title={roomTitle(current) || 'Otaq'}>
          <p className="mt-1 text-xs leading-relaxed text-slate-600" data-testid="schedule-week-summary">
            {weekLabel(weekStart)} · bu həftə <b className="font-semibold text-slate-900">{count(items.length)}</b> dərs · {pairsOf(items.map(({ session }) => session))} / {PAIRS_PER_WEEK} cüt{info.get(current)?.capacity ? ` · ${info.get(current)?.capacity} yer` : ''}
          </p>
        </ContentHeader>
        {items.length ? (
          <WeekGrid
            weekStart={weekStart}
            today={today}
            minutes={minutes}
            items={items}
            itemKey={({ session }) => session.id}
            caption={`${roomTitle(current)}: ${weekLabel(weekStart)} həftəsinin dərsləri`}
            renderItem={({ session }) => (
              <LessonCard session={session}>
                <button type="button" onClick={() => onOpenTeam(session.course, session.teams[0])} className={cn(linkClass, 'text-xs')}>{courseLabel(session.course)}, {teamsLabel(session.teams)}</button>
                {session.teachers.map((teacher, position) => (
                  <button key={`${teacher.name}-${position}`} type="button" onClick={() => onOpenTeacher(teacher.name)} className={cn(linkClass, 'flex items-start gap-1 text-xs')}><UserRound className="mt-px h-3 w-3 shrink-0 text-slate-500" aria-hidden="true" />{teacher.name}</button>
                ))}
              </LessonCard>
            )}
          />
        ) : (
          <WorkspaceEmpty icon={DoorOpen} title="Bu həftə otaqda dərs yoxdur" description="Başqa otaq və ya həftə seçin." />
        )}
      </section>
    </>
  );
}

// A teacher's lessons from today on as a calendar file (.ics) for the phone.
function saveTeacherCalendar(teacher: TeacherInfo, today: string, rooms: Map<string, RoomInfo>) {
  return saveLessonCalendar(`Dərslər — ${teacher.name}`, `${fileSlug(teacher.name, 'muellim')}_ders-cedveli`, teacher.entries
    .filter(({ session, handedTo }) => !handedTo && session.date >= today)
    .map(({ session }) => ({
      id: session.id,
      date: session.date,
      start: session.start,
      end: session.end,
      summary: `${session.subject}${session.kind ? ` (${LESSON_KIND_LABELS[session.kind].toLocaleLowerCase('az')})` : ''}`,
      location: session.room ? rooms.get(session.room)?.title || session.room : undefined,
      description: `${courseLabel(session.course)}, ${teamsLabel(session.teams)}${session.topics[0] ? ` · ${session.topics[0]}` : ''}`,
    })));
}

// ---------------------------------------------------------------------------------------------
// Teacher view

// A field that suggests the timetable's teachers as one types (about 130 names: too many for a list).
function TeacherPicker({ teachers, selected, onSelect, labelledBy }: { teachers: TeacherInfo[]; selected?: TeacherInfo; onSelect: (key: string) => void; labelledBy: string }) {
  const [query, setQuery] = useState(selected?.name ?? '');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // A teacher chosen elsewhere (a name clicked in the day view, a suggestion below) shows in the field.
  useEffect(() => {
    setQuery(selected?.name ?? '');
  }, [selected]);

  const matches = useMemo(() => {
    const needle = fold(query.trim());
    if (!needle || query === selected?.name) return teachers;
    return teachers.filter((teacher) => teacher.folded.includes(needle));
  }, [teachers, query, selected]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const choose = (teacher: TeacherInfo) => {
    onSelect(teacher.key);
    setQuery(teacher.name);
    setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (open) setActive((current) => Math.min(current + 1, matches.length - 1));
      else setOpen(true);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) => Math.max(current - 1, 0));
    } else if (event.key === 'Enter') {
      if (open && matches[active]) {
        event.preventDefault();
        choose(matches[active]);
      }
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setQuery(selected?.name ?? '');
    }
  };

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden="true" />
      <input
        ref={inputRef}
        role="combobox"
        aria-labelledby={labelledBy}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[active] ? `${listId}-${active}` : undefined}
        value={query}
        placeholder="Müəllimin adını yazın..."
        autoComplete="off"
        spellCheck={false}
        data-testid="schedule-teacher-input"
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={(event) => {
          event.target.select();
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          setQuery(selected?.name ?? '');
        }}
        onKeyDown={onKeyDown}
        className={cn(workInput, 'pl-9 pr-10')}
      />
      {query && (
        <button
          type="button"
          aria-label="Yazını təmizlə"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setQuery('');
            setOpen(true);
            inputRef.current?.focus();
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        >
          <X className="h-4 w-4" />
        </button>
      )}
      {open && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
          {matches.length ? (
            <ul id={listId} ref={listRef} role="listbox" aria-label="Müəllimlər" className="max-h-72 overflow-y-auto p-1">
              {matches.map((teacher, position) => (
                <li
                  key={teacher.key}
                  id={`${listId}-${position}`}
                  data-index={position}
                  role="option"
                  aria-selected={selected?.key === teacher.key}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => position !== active && setActive(position)}
                  onClick={() => choose(teacher)}
                  className={cn(
                    'flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm pointer-coarse:py-3',
                    position === active && 'bg-slate-100',
                    selected?.key === teacher.key ? 'font-semibold text-brand' : 'text-slate-800',
                  )}
                >
                  <span className="min-w-0 truncate">{teacher.name}</span>
                  <span className="shrink-0 text-xs font-normal tabular-nums text-meta">{count(teacher.lessons)} dərs</span>
                </li>
              ))}
            </ul>
          ) : (
            <p id={listId} role="status" className="px-4 py-3 text-sm text-slate-600">Uyğun müəllim tapılmadı</p>
          )}
        </div>
      )}
    </div>
  );
}

// A pair is two academic hours.
const HOURS_PER_PAIR = 2;
const SHORT_WEEKDAYS = ['B.', 'B.e.', 'Ç.a.', 'Ç.', 'C.a.', 'C.', 'Ş.'];

// The teacher's week in figures: lessons and academic hours, the kinds of lessons and the days they
// fall on, and how far the semester's lessons have come. Lessons handed to a substitute are not theirs.
function TeacherLoad({ items, entries, weekStart, today, minutes }: { items: TeacherEntry[]; entries: TeacherEntry[]; weekStart: string; today: string; minutes: number }) {
  const taught = items.filter((entry) => !entry.handedTo);
  const untyped = taught.filter(({ session }) => !session.kind).length;
  const kinds = [
    ...LESSON_KINDS.map((kind) => ({ key: kind, label: LESSON_KIND_LABELS[kind], value: taught.filter(({ session }) => session.kind === kind).length })),
    ...(untyped ? [{ key: 'none', label: 'Növsüz', value: untyped }] : []),
  ];
  const kindMax = Math.max(1, ...kinds.map((item) => item.value));
  const days = Array.from({ length: 6 }, (_, offset) => addDays(weekStart, offset)).map((day) => ({ day, value: taught.filter(({ session }) => session.date === day).length }));
  const dayMax = Math.max(1, ...days.map((item) => item.value));
  const platoons = new Set(taught.flatMap(({ session }) => session.teams.map((team) => teamKey(session.course, team)))).size;
  const subjects = new Set(taught.map(({ session }) => session.subject)).size;
  // The semester the calendar is in now: autumn from July, spring from January.
  const [year, month] = today.split('-').map(Number);
  const autumn = month >= 7;
  const from = `${year}-${autumn ? '07-01' : '01-01'}`;
  const to = `${year}-${autumn ? '12-31' : '06-30'}`;
  const semester = entries.filter((entry) => !entry.handedTo && entry.session.date >= from && entry.session.date <= to);
  const done = semester.filter(({ session }) => session.date < today || (session.date === today && lessonPhase(session.start, session.end, minutes) === 'done')).length;
  const figures: Array<[key: string, label: string, value: number, hint?: string]> = [
    ['lessons', 'Dərs', taught.length],
    ['hours', 'Akademik saat', taught.length * HOURS_PER_PAIR, 'Hər dərs (cüt) 2 akademik saatdır'],
    ['platoons', 'Taqım', platoons],
    ['subjects', 'Fənn', subjects],
  ];

  return (
    <div className="grid gap-x-8 gap-y-5 border-b border-slate-200 px-4 py-4 sm:px-5 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_minmax(0,1fr)]" data-testid="teacher-load">
      <dl className="grid grid-cols-2 gap-2.5">
        {figures.map(([key, label, value, hint]) => (
          <div key={key} data-spotlight="" className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2" title={hint}>
            <dt className="text-[10px] font-bold uppercase tracking-wide text-meta">{label}</dt>
            <dd className="mt-0.5 text-xl font-bold tabular-nums text-slate-900" data-testid={`teacher-load-${key}`}>{count(value)}</dd>
          </div>
        ))}
      </dl>
      <div className="min-w-0">
        <p className={labelClass}>Dərs növləri</p>
        <ul className="space-y-1.5">
          {kinds.map((item) => (
            <li key={item.key} className="grid grid-cols-[6.5rem_minmax(0,1fr)_1.75rem] items-center gap-2 text-xs" title={`${item.label}: ${count(item.value)} dərs`}>
              <span className="truncate font-medium text-slate-700">{item.label}</span>
              <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-slate-100">
                <span className="grow-x block h-full rounded-full bg-ramp-3" style={{ width: `${(item.value / kindMax) * 100}%` }} />
              </span>
              <span className="text-right font-semibold tabular-nums text-slate-900">{count(item.value)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="min-w-0">
        <p className={labelClass}>Günlər üzrə</p>
        <ul className="flex h-[4.5rem] items-end gap-1.5">
          {days.map(({ day, value }) => (
            <li key={day} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${dayTitle(day)}: ${count(value)} dərs`}>
              <span className="sr-only">{dayTitle(day)}: {count(value)} dərs</span>
              <span aria-hidden="true" className="text-[10px] font-semibold tabular-nums text-slate-700">{value || ''}</span>
              <span aria-hidden="true" className={cn('grow-y w-full max-w-7 rounded-t-[4px]', value ? 'bg-ramp-3' : 'bg-slate-100')} style={{ height: `${value ? Math.max(8, (value / dayMax) * 40) : 3}px` }} />
              <span aria-hidden="true" className={cn('text-[10px]', day === today ? 'font-bold text-brand' : 'text-meta')}>{SHORT_WEEKDAYS[weekday(day)]}</span>
            </li>
          ))}
        </ul>
        {semester.length > 0 && (
          <div className="mt-3 text-xs text-slate-600" data-testid="teacher-semester">
            <p className="flex justify-between gap-2">
              <span>{autumn ? 'Payız' : 'Yaz'} semestri</span>
              <span className="tabular-nums"><b className="font-semibold text-slate-900">{count(done)}</b> / {count(semester.length)} dərs keçilib</span>
            </p>
            <span aria-hidden="true" className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-200">
              <span className="grow-x block h-full rounded-full bg-brand" style={{ width: `${(done / semester.length) * 100}%` }} />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function TeacherView({ index, today, minutes, statuses, anchor, onAnchorChange, teacher, onChoose, onOpenTeam, top }: {
  index: ScheduleIndex;
  today: string;
  minutes: number;
  statuses: JournalStatuses | null;
  anchor: string;
  onAnchorChange: (anchor: string) => void;
  teacher?: TeacherInfo;
  onChoose: (key: string) => void;
  onOpenTeam: (course: string, team: string) => void;
  top: ReactNode;
}) {
  const headingId = useId();
  const pickerLabelId = useId();
  const roomList = useRooms();
  const roomInfo = useMemo(() => new Map(roomList.map((item) => [item.name, item])), [roomList]);
  const weekStart = weekStartOf(anchor);
  const weekEnd = addDays(weekStart, 6);
  const items = useMemo(() => (teacher?.entries || []).filter(({ session }) => session.date >= weekStart && session.date <= weekEnd), [teacher, weekStart, weekEnd]);
  const taught = items.filter((entry) => !entry.handedTo);
  const handed = items.length - taught.length;
  const platoons = useMemo(() => new Set(items.filter((entry) => !entry.handedTo).flatMap(({ session }) => session.teams.map((team) => teamKey(session.course, team)))).size, [items]);
  // Until a teacher is chosen, the week's busiest teachers are offered as a starting point.
  const busiest = useMemo(() => {
    if (teacher) return [];
    return index.teachers
      .map((info) => ({ info, lessons: info.entries.filter((entry) => !entry.handedTo && entry.session.date >= weekStart && entry.session.date <= weekEnd).length }))
      .filter((item) => item.lessons > 0)
      .sort((left, right) => right.lessons - left.lessons || byText(left.info.name, right.info.name))
      .slice(0, 8);
  }, [index, teacher, weekStart, weekEnd]);
  const sessions = useMemo(() => (teacher?.entries || []).map(({ session }) => session), [teacher]);
  const exportWeek = (info: TeacherInfo) => {
    const pdfTitle = `${info.name}: həftəlik dərs cədvəli`;
    const table = weekTable(weekStart, items, (entry) => [
      entry.session.subject || 'Fənn göstərilməyib',
      lessonLine(entry.session),
      placeLabel(entry.session.course, entry.session.teams),
      entry.handedTo ? `${entry.handedTo} əvəz edir` : '',
      entry.teacher?.replaces ? `əvəz edir: ${entry.teacher.replaces}` : '',
    ]);
    return exportTablePdf(
      { title: pdfTitle, subtitle: `${weekLabel(weekStart)} · ${count(taught.length)} dərs · ${count(taught.length * HOURS_PER_PAIR)} akademik saat`, ...table, layout: 'week' },
      `${fileSlug(pdfTitle, 'cedvel')}_${weekStart}.pdf`,
    );
  };

  return (
    <>
      <Toolbar top={top} label="Müəllimin seçimləri">
        <div className="grid gap-3 lg:grid-cols-[minmax(0,26rem)_auto] lg:items-end lg:justify-between">
          <div className="min-w-0">
            <span id={pickerLabelId} className={labelClass}>Müəllim</span>
            <TeacherPicker teachers={index.teachers} selected={teacher} onSelect={onChoose} labelledBy={pickerLabelId} />
          </div>
          <div className="min-w-0">
            <span className={labelClass}>Həftə</span>
            <WeekNav weekStart={weekStart} today={today} onAnchorChange={onAnchorChange} />
          </div>
        </div>
      </Toolbar>

      <section className="work-surface overflow-hidden" aria-labelledby={headingId}>
        {!teacher ? (
          <div data-testid="schedule-teacher-prompt">
            <h3 id={headingId} className="sr-only">Müəllimin həftəlik cədvəli</h3>
            <WorkspaceEmpty
              icon={UserRound}
              title="Müəllimi seçin"
              description="Adın bir hissəsini yazın və siyahıdan seçin."
              action={busiest.length > 0 && (
                <div className="max-w-2xl">
                  <p className="mb-2 text-xs font-medium text-slate-600">Bu həftə ən çox dərsi olanlar:</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {busiest.map(({ info, lessons }) => (
                      <button key={info.key} type="button" onClick={() => onChoose(info.key)} className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:border-slate-400 hover:bg-slate-50">
                        {info.name}
                        <span className="font-normal tabular-nums text-meta">{lessons}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            />
          </div>
        ) : (
          <>
            <ContentHeader id={headingId} title={teacher.name} actions={<span className="flex flex-wrap gap-2">
              <button type="button" className={workButton} data-testid="schedule-teacher-ics" title="Bu gündən semestrin sonuna qədər dərslər telefonun təqviminə" onClick={() => {
                const saved = saveTeacherCalendar(teacher, today, roomInfo);
                toast.success(`${count(saved)} dərs təqvim faylına yazıldı`);
              }}><CalendarDays className="h-4 w-4" />Telefona (.ics)</button>
              {items.length > 0 && <PdfButton onExport={() => exportWeek(teacher)} />}
            </span>}>
              <p className="mt-1 text-xs leading-relaxed text-slate-600" data-testid="schedule-week-summary">
                {weekLabel(weekStart)} · bu həftə <b className="font-semibold text-slate-900">{count(taught.length)}</b> dərs
                {taught.length > 0 && <>{' · '}<b className="font-semibold text-slate-900">{count(platoons)}</b> taqım</>}
                {handed > 0 && <> · {count(handed)} dərsini başqa müəllim keçir</>}
              </p>
            </ContentHeader>
            {items.length > 0 && <TeacherLoad items={items} entries={teacher.entries} weekStart={weekStart} today={today} minutes={minutes} />}
            {items.length ? (
              <WeekGrid
                weekStart={weekStart}
                today={today}
                minutes={minutes}
                items={items}
                itemKey={(entry) => `${entry.session.id}${entry.handedTo ? '-handed' : ''}`}
                caption={`${teacher.name}: ${weekLabel(weekStart)} həftəsinin dərsləri`}
                renderItem={(entry) => {
                  const { session } = entry;
                  const colleagues = entry.handedTo ? [] : session.teachers.filter((item) => normalizePersonName(item.name) !== teacher.key).map((item) => item.name);
                  return (
                    <LessonCard session={session} muted={Boolean(entry.handedTo)} badge={entry.handedTo ? null : weekBadge(session, today, minutes, statuses)}>
                      <button type="button" onClick={() => onOpenTeam(session.course, session.teams[0])} title={`${courseLabel(session.course)}, ${teamLabel(session.teams[0])}: həftəlik cədvəl`} className={cn(linkClass, 'inline-flex items-start gap-1 text-xs leading-snug')}>
                        <Users className="mt-px h-3 w-3 shrink-0 text-slate-500" aria-hidden="true" />
                        {placeLabel(session.course, session.teams)}
                      </button>
                      {entry.handedTo && <ReplacementNote>{entry.handedTo} əvəz edir</ReplacementNote>}
                      {entry.teacher?.replaces && <ReplacementNote>əvəz edir: {entry.teacher.replaces}</ReplacementNote>}
                      {colleagues.length > 0 && <p className="text-[11px] text-meta">Birgə: {colleagues.join(', ')}</p>}
                    </LessonCard>
                  );
                }}
              />
            ) : (
              <EmptyWeek sessions={sessions} weekStart={weekStart} onAnchorChange={onAnchorChange} who="müəllimin" />
            )}
          </>
        )}
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------------------------

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Another screen (the quick search) opens the timetable on a platoon's or a teacher's week, or on a
// day. The timetable mounts afresh for it and takes the choice when it opens.
export type ScheduleFocus = { view: 'team'; course: string; team: string } | { view: 'teacher'; teacher: string } | { view: 'day'; date: string };
let pendingFocus: ScheduleFocus | null = null;

export function focusSchedule(focus: ScheduleFocus) {
  pendingFocus = focus;
}

export function ScheduleViewer({ schedule, scheduleStatus, role }: { schedule: ScheduleEntry[]; scheduleStatus: ScheduleStatus; role: Role }) {
  const index = useMemo(() => indexOf(schedule), [schedule]);
  // The Baku clock moves the "İndi" marks and, after midnight, the day itself.
  const now = useClock();
  const today = bakuToday(now);
  const minutes = bakuMinutes(now);
  // Read as the timetable opens and let go only once it is on screen: a first render that React
  // throws away (a part below still loading) runs the initializer again.
  const [focus] = useState(() => pendingFocus);
  useEffect(() => {
    if (focus && pendingFocus === focus) pendingFocus = null;
  }, [focus]);
  const [view, setView] = useState<View>(focus?.view || 'day');
  // One date drives all three views: the day shown, and the week around it.
  const [anchor, setAnchor] = useState(focus?.view === 'day' ? focus.date : today);
  const [filters, setFilters] = useState<DayFilters>(NO_FILTERS);
  const [teamChoice, setTeamChoice] = useState(focus?.view === 'team' ? { course: focus.course, team: focus.team } : { course: '', team: '' });
  const [teacherKey, setTeacherKey] = useState(focus?.view === 'teacher' ? normalizePersonName(focus.teacher) : '');
  const [roomChoice, setRoomChoice] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  // The journal marks of the day shown, or of the week's days up to today.
  const rangeFrom = view === 'day' ? anchor : weekStartOf(anchor);
  const rangeEnd = view === 'day' ? anchor : addDays(rangeFrom, 6);
  const statuses = useJournalStatuses(rangeFrom, rangeEnd < today ? rangeEnd : today, rangeFrom <= today);

  if (!index.dates.length) {
    if (scheduleStatus === 'loading') {
      return <section className="work-surface" data-testid="schedule-viewer"><WorkspaceEmpty loading title="Dərs cədvəli yüklənir" /></section>;
    }
    if (scheduleStatus === 'error') {
      return (
        <div data-testid="schedule-viewer">
          <WorkspaceNotice action={<button type="button" className={workButton} onClick={() => window.location.reload()}><RotateCcw className="h-4 w-4" />Səhifəni yenilə</button>}>
            Dərs cədvəli yüklənmədi. Bağlantını yoxlayıb səhifəni yeniləyin.
          </WorkspaceNotice>
        </div>
      );
    }
    return (
      <section className="work-surface" data-testid="schedule-viewer">
        <WorkspaceEmpty
          icon={CalendarDays}
          title="Cədvəldə hələ dərs yoxdur"
          description={role === 'admin'
            ? 'Dərs cədvəlini «Yükləmə və redaktə» bölməsindən yükləyin.'
            : 'Təhkim olunmuş kurslarınız üçün cədvəldə dərs yoxdur. Cədvəli «Yükləmə və redaktə» bölməsindən yükləyə bilərsiniz.'}
        />
      </section>
    );
  }

  // The platoon view opens on the platoon chosen last, else on the day's course, else on the first.
  const teamCourse = index.teamsByCourse.has(teamChoice.course) ? teamChoice.course : index.teamsByCourse.has(filters.course) ? filters.course : index.courses[0];
  const teamOptions = index.teamsByCourse.get(teamCourse) || [];
  const team = teamOptions.includes(teamChoice.team) ? teamChoice.team : teamOptions[0] || '';
  const teacher = index.teacherByKey.get(teacherKey);

  const openView = (next: View) => {
    setView(next);
    // A name clicked far down the day's list opens the week at the top of the page.
    requestAnimationFrame(() => {
      const root = rootRef.current;
      if (root && root.getBoundingClientRect().top < 0) root.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    });
  };
  const openTeam = (course: string, nextTeam: string) => {
    setTeamChoice({ course, team: nextTeam });
    openView('team');
  };
  const openTeacher = (name: string) => {
    setTeacherKey(normalizePersonName(name));
    openView('teacher');
  };

  const first = index.dates[0];
  const last = index.dates[index.dates.length - 1];
  const top = (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <ViewSwitch value={view} onChange={setView} />
      <p className="text-xs leading-relaxed text-meta max-sm:hidden" data-testid="schedule-scope">
        Cədvəl: {formatDate(first)} – {formatDate(last)} · {count(index.courses.length)} kurs · {count(index.teamCount)} taqım · {count(index.teacherCount)} müəllim
      </p>
    </div>
  );

  return (
    <div ref={rootRef} className="scroll-mt-4 space-y-4" data-testid="schedule-viewer" data-view={view}>
      {scheduleStatus === 'error' && <WorkspaceNotice>Cədvəlin son vəziyyəti yüklənmədi: göstərilən dərslər köhnə ola bilər.</WorkspaceNotice>}
      {view === 'day' && (
        <DayView index={index} today={today} minutes={minutes} statuses={statuses} day={anchor} onDayChange={setAnchor} filters={filters} onFiltersChange={setFilters} onOpenTeam={openTeam} onOpenTeacher={openTeacher} top={top} />
      )}
      {view === 'team' && (
        <TeamView index={index} today={today} minutes={minutes} statuses={statuses} anchor={anchor} onAnchorChange={setAnchor} course={teamCourse} team={team} onChoose={(course, nextTeam) => setTeamChoice({ course, team: nextTeam })} onOpenTeacher={openTeacher} top={top} />
      )}
      {view === 'teacher' && (
        <TeacherView index={index} today={today} minutes={minutes} statuses={statuses} anchor={anchor} onAnchorChange={setAnchor} teacher={teacher} onChoose={setTeacherKey} onOpenTeam={openTeam} top={top} />
      )}
      {view === 'room' && (
        <RoomView index={index} today={today} minutes={minutes} anchor={anchor} onAnchorChange={setAnchor} room={roomChoice} onChoose={setRoomChoice} onOpenTeam={openTeam} onOpenTeacher={openTeacher} top={top} />
      )}
    </div>
  );
}
