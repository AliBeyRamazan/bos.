// Leadership's read-only view of any platoon's journal: the grid the teacher fills, with every
// lesson shown as a past one. As in the teacher's journal, a subject has two journals: the graded
// one (seminars, practice and kollokviums on one grid, each day showing the cells of its own kind of
// lesson) and the lectures' one (attendance only). The records of a platoon and subject are read
// from the endpoints the teacher's journal reads and split into cells by the journal's own rules
// (journal/model.ts).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, CalendarCheck2, CalendarClock, CircleAlert, CircleCheck, GraduationCap, Layers, RefreshCw, UserCheck, UserRound, Users } from 'lucide-react';
import type { ScheduleEntry } from '@/app/components/schedule-upload';
import { Select } from '@/app/components/ui/select';
import { WorkspaceEmpty, WorkspaceNotice, workButton } from '@/app/components/workspace-ui';
import { JournalMatrixTable } from '@/app/components/journal/journal-tables';
import {
  JOURNAL_DATE_PAGE_SIZE,
  attendanceKind,
  cellValue,
  formatDisplayDate,
  gradeKind,
  gradedKindOfDay,
  isFreeWorkGrade,
  lessonCells,
  recordDay,
  type AttendanceRecord,
  type GradeRecord,
} from '@/app/components/journal/model';
import { useCadetProfile } from '@/app/components/overview-drilldown';
import { apiJson, onAuthRestored } from '@/app/lib/api';
import { bakuToday } from '@/app/lib/academy-time';
import { formatScheduleTeacherLabel } from '@/app/lib/schedule-teacher-label';
import { fetchStudents, type StudentRow } from '@/app/lib/students-api';
import { ordinal } from '@backend/services/ordinals';
import { lectureGroupLabel, lectureGroupsFor, platoonGroupsFor } from '@/app/lib/platoon-groups';
import { ItTag, platoonOptions, usePlatoonGroups } from '@/app/components/platoon-picker';
import { LESSON_KINDS, LESSON_KIND_LABELS, normalizeLessonKind, type LessonKind } from '@backend/services/lessonKinds';
import {
  consumeJournalPendingDate,
  getJournalPendingDate,
  setJournalPendingDate,
  setJournalViewerSelection,
  useJournalViewerSelection,
  type JournalViewerKind as Journal,
  type JournalViewerSelection as Selection,
} from '@/app/lib/session-store';

type ScheduleStatus = 'loading' | 'ready' | 'error';
type PlatoonRecords = { students: StudentRow[]; grades: GradeRecord[]; attendance: AttendanceRecord[] };

const JOURNALS: Journal[] = ['graded', 'lecture'];
const JOURNAL_LABELS: Record<Journal, string> = { graded: 'Qiymət jurnalı', lecture: 'Mühazirə' };

// The lesson overview opens a lesson here: its selection becomes the one this viewer opens with,
// on the page that holds the lesson's date.
export function focusJournalLesson(target: { course: number; team: number; subject: string; lecture: boolean; date: string }) {
  const selection: Selection = { course: String(target.course), team: String(target.team), subject: target.subject, journal: target.lecture ? 'lecture' : 'graded' };
  setJournalViewerSelection(selection);
  setJournalPendingDate({ key: `${selection.course}|${selection.team}|${selection.subject}|${selection.journal}`, date: target.date });
}

// No column matches this date, so the grid shows every lesson as a past one and none as today's
// editable column; the remaining props keep it read-only.
const NO_EDITABLE_DATE = '';
const NO_DRAFTS: Record<number, string> = {};
const EMPTY_GRADES: GradeRecord[] = [];
const EMPTY_ATTENDANCE: AttendanceRecord[] = [];
const EMPTY_TOPICS: Record<string, string> = {};
const ignoreDraft = () => undefined;

// The journal a timetable lesson belongs to, sorted as the teacher's journal sorts them
// (matchesLessonKind in elektron-jurnal.tsx): a lecture to the attendance-only journal, a seminar,
// practice or kollokvium to the graded one, and a lesson whose kind the timetable does not name to
// both. Lesson numbers ("Dərs 1–15") therefore agree with the teacher's pages.
const inJournal = (lesson: ScheduleEntry, journal: Journal) => {
  const kind = normalizeLessonKind(lesson.lessonKind);
  return !kind || (journal === 'lecture') === (kind === 'lecture');
};
const distinct = (values: string[]) => [...new Set(values.filter(Boolean))];
const byNumber = (left: string, right: string) => Number(left) - Number(right) || left.localeCompare(right, 'az');
const byName = (left: string, right: string) => left.localeCompare(right, 'az');
// "1-ci kurs", "15-ci taqım"; a value that is not a number stays as the timetable writes it.
const numbered = (value: string, noun: string) => (Number(value) ? `${ordinal(value)} ${noun}` : value);

// The cadets, grades and attendance of one platoon in one subject, from the endpoints the teacher's
// journal reads. Both journals come at once: switching between them needs no new request.
async function fetchPlatoonRecords(course: string, team: string, subject: string): Promise<PlatoonRecords> {
  const query = { course, team, subject };
  const [students, grades, attendance] = await Promise.all([
    fetchStudents({ course: Number(course), team: Number(team) }),
    apiJson<GradeRecord[]>('/grades', { query, fallback: 'Qiymətlər yüklənmədi' }),
    apiJson<AttendanceRecord[]>('/attendance', { query, fallback: 'Davamiyyət yüklənmədi' }),
  ]);
  return {
    students: Array.isArray(students) ? students : [],
    grades: Array.isArray(grades) ? grades : [],
    attendance: Array.isArray(attendance) ? attendance : [],
  };
}

function Field({ id, label, className = '', children }: { id: string; label: string; className?: string; children: ReactNode }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className="mb-1.5 block text-xs font-semibold text-slate-800">{label}</label>
      {children}
    </div>
  );
}

const selectClass = 'w-full rounded-lg border border-input px-3 py-2.5 text-sm';

// Choosing a journal without drop-downs: a tile per course, then the course's platoons, then the
// platoon's subjects with the lessons held so far.
function QuickPicker({ schedule, today, course, team, onCourse, onTeam, onSubject }: {
  schedule: ScheduleEntry[];
  today: string;
  course: string;
  team: string;
  onCourse: (course: string) => void;
  onTeam: (team: string) => void;
  onSubject: (subject: string) => void;
}) {
  const courses = useMemo(() => {
    const byCourse = new Map<string, { teams: Set<string>; subjects: Set<string> }>();
    for (const lesson of schedule) {
      const entry = byCourse.get(lesson.course) || { teams: new Set<string>(), subjects: new Set<string>() };
      entry.teams.add(lesson.team);
      entry.subjects.add(lesson.subject);
      byCourse.set(lesson.course, entry);
    }
    return [...byCourse.entries()].sort(([left], [right]) => Number(left) - Number(right));
  }, [schedule]);
  const teams = useMemo(
    () => distinct(schedule.filter((lesson) => lesson.course === course).map((lesson) => lesson.team)).sort(byNumber),
    [schedule, course],
  );
  const subjects = useMemo(() => {
    const held = new Map<string, number>();
    for (const lesson of schedule) {
      if (lesson.course !== course || lesson.team !== team) continue;
      held.set(lesson.subject, (held.get(lesson.subject) || 0) + (recordDay(lesson.date) <= today ? 1 : 0));
    }
    return [...held.entries()].sort(([left], [right]) => left.localeCompare(right, 'az'));
  }, [schedule, course, team, today]);

  const step = !course ? 'course' : !team ? 'team' : 'subject';
  const back = step === 'team' ? () => onCourse('') : step === 'subject' ? () => onTeam('') : null;
  return (
    <section className="work-surface p-5 sm:p-6" data-testid="journal-picker">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">{step === 'course' ? 'Kursu seçin' : step === 'team' ? `${numbered(course, 'kurs')}: taqımı seçin` : `${numbered(course, 'kurs')}, ${numbered(team, 'taqım')}: fənni seçin`}</h3>
          <p className="mt-0.5 text-xs text-slate-600">Taqımın jurnalı müəllimin gördüyü kimi açılır. Jurnal yalnız baxış üçündür.</p>
        </div>
        {back && <button type="button" onClick={back} className={workButton}><ArrowLeft className="h-4 w-4" />Geri</button>}
      </div>
      {step === 'course' && (
        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {courses.map(([value, entry]) => (
            <button key={value} type="button" onClick={() => onCourse(value)} data-spotlight="" className="lift group flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 text-left hover:border-brand">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl work-tint"><GraduationCap className="h-5 w-5" /></span>
              <span className="min-w-0">
                <span className="block text-base font-bold text-slate-900">{numbered(value, 'kurs')}</span>
                <span className="block text-xs text-meta">{entry.teams.size} taqım · {entry.subjects.size} fənn</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {step === 'team' && (
        // The platoons in their birləşmə, as the teacher's journal groups the lectures; the İT
        // specialization's platoons, with their own curriculum, apart.
        <div className="mt-5 grid gap-x-5 gap-y-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="journal-picker-groups">
          {platoonGroupsFor(schedule, course, teams).map((group) => (
            <div key={group.key} role="group" aria-label={group.it ? 'İT ixtisası' : group.teams.length > 1 ? `Birləşmə: ${group.label}` : group.label}>
              <p className={`mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] ${group.it ? 'text-brand' : 'text-meta'}`}>{group.it ? 'İT ixtisası' : group.teams.length > 1 ? `Birləşmə: ${group.label}` : 'Ayrıca taqım'}</p>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {group.teams.map((value) => (
                  <button key={value} type="button" onClick={() => onTeam(value)} data-spotlight="" className={`lift rounded-xl border px-2 py-2.5 text-sm font-semibold text-slate-900 hover:border-brand ${group.it ? 'border-brand-muted bg-brand-soft/60' : 'border-slate-200 bg-white'}`}>
                    {numbered(value, 'taqım')}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {step === 'subject' && (
        <div className="mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {subjects.map(([value, held]) => (
            <button key={value} type="button" onClick={() => onSubject(value)} data-spotlight="" className="lift flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left hover:border-brand">
              <span className="min-w-0 text-sm font-semibold text-slate-900">{value}</span>
              <span className="shrink-0 text-xs tabular-nums text-meta">{held} dərs</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function JournalViewer({ schedule, scheduleStatus }: { schedule: ScheduleEntry[]; scheduleStatus: ScheduleStatus }) {
  const [selection, setSelection] = useJournalViewerSelection();
  const [today] = useState(() => bakuToday());
  const [chosenPage, setChosenPage] = useState<{ key: string; page: number } | null>(null);
  const [loaded, setLoaded] = useState<{ key: string; records?: PlatoonRecords; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const profile = useCadetProfile();
  const profileOpenRef = useRef(profile.open);
  profileOpenRef.current = profile.open;
  const handleOpenStudent = useCallback((student: StudentRow) => {
    void profileOpenRef.current(student.id);
  }, []);

  // Each level offers what the timetable has under the levels above it. A choice the timetable no
  // longer has (it was reloaded meanwhile) counts as not made.
  const courseOptions = useMemo(() => distinct(schedule.map((lesson) => lesson.course)).sort(byNumber), [schedule]);
  const course = courseOptions.includes(selection.course) ? selection.course : '';
  const courseLessons = useMemo(() => (course ? schedule.filter((lesson) => lesson.course === course) : []), [schedule, course]);
  const teamOptions = useMemo(() => distinct(courseLessons.map((lesson) => lesson.team)).sort(byNumber), [courseLessons]);
  const team = teamOptions.includes(selection.team) ? selection.team : '';
  const platoonGroups = usePlatoonGroups(course, teamOptions);
  const itTeam = platoonGroups.some((group) => group.it && group.teams.includes(team));
  const platoonLessons = useMemo(() => (team ? courseLessons.filter((lesson) => lesson.team === team) : []), [courseLessons, team]);
  const subjectOptions = useMemo(() => distinct(platoonLessons.map((lesson) => lesson.subject)).sort(byName), [platoonLessons]);
  const subject = subjectOptions.includes(selection.subject) ? selection.subject : '';
  const subjectLessons = useMemo(() => (subject ? platoonLessons.filter((lesson) => lesson.subject === subject) : []), [platoonLessons, subject]);

  // The lesson days of each journal (one column per day, as in the teacher's journal), oldest first.
  const daysByJournal = useMemo(() => {
    const days: Record<Journal, Set<string>> = { graded: new Set<string>(), lecture: new Set<string>() };
    for (const lesson of subjectLessons) {
      const day = recordDay(lesson.date);
      if (!day) continue;
      for (const option of JOURNALS) if (inJournal(lesson, option)) days[option].add(day);
    }
    return { graded: [...days.graded].sort(), lecture: [...days.lecture].sort() };
  }, [subjectLessons]);
  const journalOptions = useMemo(() => JOURNALS.filter((option) => daysByJournal[option].length > 0), [daysByJournal]);
  // A choice is offered only when the platoon has both journals of the subject; one opens straight away.
  const journal: Journal | '' = selection.journal && journalOptions.includes(selection.journal)
    ? selection.journal
    : journalOptions.length === 1 ? journalOptions[0] : '';
  const heldCount = (option: Journal) => daysByJournal[option].filter((day) => day <= today).length;

  // Lessons held so far, today's included, as the teacher's journal shows them; and the next one.
  const journalDays = useMemo(() => (journal ? daysByJournal[journal] : []), [daysByJournal, journal]);
  const heldDays = useMemo(() => journalDays.filter((day) => day <= today), [journalDays, today]);
  const nextDay = journalDays.find((day) => day > today) || '';
  const journalLessons = useMemo(() => (journal ? subjectLessons.filter((lesson) => inJournal(lesson, journal)) : []), [subjectLessons, journal]);

  // The kinds of lesson on the grid (those held so far, else those still to come), named above it.
  const gridKinds = useMemo(() => {
    const held = journalLessons.filter((lesson) => recordDay(lesson.date) <= today);
    const kinds = new Set((held.length ? held : journalLessons).map((lesson) => normalizeLessonKind(lesson.lessonKind) || 'seminar'));
    return LESSON_KINDS.filter((kind) => kinds.has(kind));
  }, [journalLessons, today]);

  // Who teaches these lessons, the one with the most lessons first. A co-taught lesson names each
  // teacher; a handed-over one reads "Substitute (Teacher əvəzinə)".
  const teachers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const lesson of journalLessons) {
      for (const name of formatScheduleTeacherLabel(lesson.teacher).split(' / ')) {
        const label = name.trim();
        if (label) counts.set(label, (counts.get(label) || 0) + 1);
      }
    }
    return [...counts].sort((left, right) => right[1] - left[1] || byName(left[0], right[0])).map(([name]) => name);
  }, [journalLessons]);

  // A lecture is read to the platoon's birləşmə at once, and its journal holds every platoon of it,
  // as in the teacher's journal; the graded journal is the platoon's own.
  const lectureTeams = useMemo(
    () => (journal === 'lecture' && course && team ? lectureGroupsFor(schedule, course).find((group) => group.includes(team)) || [team] : [team]),
    [journal, schedule, course, team],
  );
  const teamsKey = lectureTeams.join(',');
  const jointLecture = journal === 'lecture' && lectureTeams.length > 1;
  const requestKey = course && team && subject ? `${course}|${teamsKey}|${subject}|${attempt}` : '';
  useEffect(() => {
    if (!course || !team || !subject) return;
    const key = `${course}|${teamsKey}|${subject}|${attempt}`;
    let cancelled = false;
    Promise.all(teamsKey.split(',').map((item) => fetchPlatoonRecords(course, item, subject)))
      .then((parts) => ({
        students: parts.flatMap((part) => part.students),
        grades: parts.flatMap((part) => part.grades),
        attendance: parts.flatMap((part) => part.attendance),
      }))
      .then((records) => {
        if (!cancelled) setLoaded({ key, records });
      })
      .catch((error) => {
        if (!cancelled) setLoaded({ key, error: error instanceof Error ? error.message : 'Jurnal məlumatları yüklənmədi' });
      });
    return () => {
      cancelled = true;
    };
  }, [course, team, teamsKey, subject, attempt]);
  // Signed in again after the session ran out: the journal is read again.
  useEffect(() => onAuthRestored(() => setAttempt((value) => value + 1)), []);
  const current = requestKey && loaded?.key === requestKey ? loaded : null;
  const records = current?.records || null;

  const students = useMemo(
    () => (records?.students || [])
      .filter((student) => Number(student.course) === Number(course) && teamsKey.split(',').includes(String(student.team)))
      .sort((left, right) => Number(left.team) - Number(right.team) || byName(`${left.surname} ${left.name}`, `${right.surname} ${right.name}`)),
    [records, course, teamsKey]
  );

  // What each lesson day shows. The lecture journal: the day's lecture attendance. The graded
  // journal: the grades and attendance of the day's own kind of lesson, which is the kind its saved
  // records carry, else the timetable's (gradedKindOfDay), as the teacher's journal reads a day.
  const grid = useMemo(() => {
    if (!records || !journal) return null;
    const scheduledKinds = new Map<string, Array<string | undefined>>();
    for (const lesson of subjectLessons) {
      const day = recordDay(lesson.date);
      scheduledKinds.set(day, [...(scheduledKinds.get(day) || []), lesson.lessonKind]);
    }
    const savedKinds = new Map<string, Set<LessonKind>>();
    const addSaved = (date: string, kind: LessonKind) => {
      const day = recordDay(date);
      savedKinds.set(day, (savedKinds.get(day) || new Set<LessonKind>()).add(kind));
    };
    for (const grade of records.grades) {
      const kind = isFreeWorkGrade(grade) ? null : gradeKind(grade);
      if (kind) addSaved(grade.date, kind);
    }
    for (const record of records.attendance) {
      const kind = attendanceKind(record);
      if (kind !== 'lecture') addSaved(record.date, kind);
    }
    const kindOfDay = (day: string): LessonKind => (journal === 'lecture'
      ? 'lecture'
      : gradedKindOfDay(scheduledKinds.get(day) || [], [...(savedKinds.get(day) || [])]) || 'seminar');

    const roster = new Set(students.map((student) => Number(student.id)));
    const grades: GradeRecord[] = [];
    const attendance: AttendanceRecord[] = [];
    const unmarked: string[] = [];
    // A cadet's cell counts once: present when it holds a grade or "iştirak edir".
    const totals = { cells: 0, present: 0, gradeSum: 0, gradeCount: 0 };
    for (const day of heldDays) {
      let marked = false;
      for (const [studentId, cell] of lessonCells(records.grades, records.attendance, day, kindOfDay(day))) {
        // The grid looks a day's records up by their exact date.
        if (cell.grade) grades.push({ ...cell.grade, date: day });
        if (cell.attendance) attendance.push({ ...cell.attendance, date: day });
        if (!roster.has(studentId) || !cellValue(cell)) continue;
        marked = true;
        totals.cells += 1;
        if (cell.grade || cell.attendance?.status === 'iştirak edir') totals.present += 1;
        const value = Number(cell.grade?.grade);
        if (cell.grade && Number.isFinite(value)) {
          totals.gradeSum += value;
          totals.gradeCount += 1;
        }
      }
      if (!marked) unmarked.push(day);
    }
    return { grades, attendance, unmarked, totals };
  }, [records, journal, subjectLessons, heldDays, students]);

  // Like the warnings, only the days before today count as unfilled: today's lesson may still be on.
  // Without cadets on the list there is nothing to tell.
  const marksKnown = Boolean(grid) && students.length > 0;
  const unfilledDays = marksKnown && grid ? grid.unmarked.filter((day) => day < today) : [];
  const todayUnmarked = marksKnown && Boolean(grid?.unmarked.includes(today));

  // Fifteen lessons to a page, numbered as in the teacher's journal. Leadership only reads, so the
  // page that opens is the newest one with marks: a page holding only today's still empty lesson
  // would show next to nothing. A page picked by hand stays while the selection does.
  const selectionKey = `${course}|${team}|${subject}|${journal}`;
  const pageCount = Math.max(1, Math.ceil(heldDays.length / JOURNAL_DATE_PAGE_SIZE));
  const lastMarked = grid ? heldDays.map((day) => !grid.unmarked.includes(day)).lastIndexOf(true) : -1;
  const openingPage = lastMarked >= 0 ? Math.floor(lastMarked / JOURNAL_DATE_PAGE_SIZE) : pageCount - 1;
  const page = chosenPage?.key === selectionKey ? Math.min(chosenPage.page, pageCount - 1) : openingPage;
  const pageDays = (index: number) => heldDays.slice(index * JOURNAL_DATE_PAGE_SIZE, (index + 1) * JOURNAL_DATE_PAGE_SIZE);
  const visibleDateColumns = useMemo(
    () => heldDays.slice(page * JOURNAL_DATE_PAGE_SIZE, (page + 1) * JOURNAL_DATE_PAGE_SIZE),
    [heldDays, page],
  );

  // A lesson opened from the overview: its page, once the lesson days are known.
  useEffect(() => {
    const pending = getJournalPendingDate();
    if (!pending || pending.key !== selectionKey) return;
    const index = heldDays.indexOf(pending.date);
    if (index < 0) return;
    setChosenPage({ key: selectionKey, page: Math.floor(index / JOURNAL_DATE_PAGE_SIZE) });
    consumeJournalPendingDate(selectionKey);
  }, [selectionKey, heldDays]);

  // A timetable already on screen stays usable when a later refresh of it fails.
  if (!courseOptions.length) {
    if (scheduleStatus === 'loading') {
      return <section className="work-surface"><WorkspaceEmpty title="Dərs cədvəli yüklənir" loading /></section>;
    }
    if (scheduleStatus === 'error') {
      return (
        <WorkspaceNotice action={<button type="button" onClick={() => window.location.reload()} className={workButton}><RefreshCw className="h-4 w-4" /> Səhifəni yenilə</button>}>
          Dərs cədvəli yüklənmədi, ona görə jurnallar açılmır.
        </WorkspaceNotice>
      );
    }
    return (
      <section className="work-surface">
        <WorkspaceEmpty icon={CalendarClock} title="Dərs cədvəli boşdur" description="Cədvəl yükləndikdən sonra taqımların jurnalları burada açılacaq." />
      </section>
    );
  }

  const ready = Boolean(course && team && subject && journal);
  // The grid's place keeps its full height while the records load, so the page does not jump.
  const fullHeight = ready && heldDays.length > 0;
  const lecture = journal === 'lecture';
  const kindWords = lecture ? 'mühazirə' : gridKinds.map((kind) => LESSON_KIND_LABELS[kind].toLocaleLowerCase('az')).join(' və ya ');
  const centered = (node: ReactNode) => <div className="flex min-h-0 flex-1 flex-col justify-center">{node}</div>;

  let content: ReactNode;
  if (!course || !team || !subject) {
    content = (
      <QuickPicker
        schedule={schedule}
        today={today}
        course={course}
        team={team}
        onCourse={(value) => setSelection({ course: value, team: '', subject: '', journal: '' })}
        onTeam={(value) => setSelection((previous) => ({ ...previous, team: value, subject: '', journal: '' }))}
        onSubject={(value) => setSelection((previous) => ({ ...previous, subject: value, journal: '' }))}
      />
    );
  } else if (!journal) {
    content = (
      <section className="work-surface">
        <WorkspaceEmpty
          icon={Layers}
          title="Dərs növünü seçin"
          description="Bu fəndən taqımda həm qiymət yazılan dərslər (seminar, təcrübə, kollokvium), həm də mühazirələr keçirilir; hər birinin öz jurnalı var."
          action={(
            <div className="flex flex-wrap justify-center gap-2">
              {journalOptions.map((option) => (
                <button key={option} type="button" onClick={() => setSelection((previous) => ({ ...previous, journal: option }))} className={workButton}>
                  {JOURNAL_LABELS[option]}
                  <span className="font-normal text-meta">{heldCount(option)} dərs</span>
                </button>
              ))}
            </div>
          )}
        />
      </section>
    );
  } else {
    let body: ReactNode;
    if (!heldDays.length) {
      body = (
        <WorkspaceEmpty
          icon={CalendarClock}
          title={`Bu fəndən hələ ${kindWords} keçirilməyib`}
          description={nextDay ? `Növbəti dərs: ${formatDisplayDate(nextDay)}.` : undefined}
        />
      );
    } else if (!current) {
      body = centered(<WorkspaceEmpty title="Jurnal yüklənir" loading />);
    } else if (current.error) {
      body = (
        <div className="p-4">
          <WorkspaceNotice action={<button type="button" onClick={() => setAttempt((value) => value + 1)} className={workButton}><RefreshCw className="h-4 w-4" /> Yenidən yüklə</button>}>
            {current.error}
          </WorkspaceNotice>
        </div>
      );
    } else if (!students.length) {
      body = centered(<WorkspaceEmpty icon={Users} title="Bu taqımda kursant tapılmadı" description="Kursantlar «İdarəetmə» bölməsində taqıma əlavə olunur." />);
    } else {
      body = (
        <JournalMatrixTable
          students={students}
          jumpStudentId=""
          dateColumns={visibleDateColumns}
          topics={EMPTY_TOPICS}
          slotCount={JOURNAL_DATE_PAGE_SIZE}
          selectedDate={NO_EDITABLE_DATE}
          grades={grid?.grades || EMPTY_GRADES}
          attendance={grid?.attendance || EMPTY_ATTENDANCE}
          drafts={NO_DRAFTS}
          saving={false}
          journalLocked
          readOnly
          onOpenStudent={handleOpenStudent}
          onDraftChange={ignoreDraft}
          attendanceOnly={lecture}
          showTeam={jointLecture}
        />
      );
    }

    content = (
      // Below md the grid sizes its box from its top down to the bottom of the nearest scrolling
      // box. Measured against the page, whose header and filters fill a phone's first screen, it
      // would get its 240 px minimum; this card is that scrolling box instead, one screen tall
      // between the app header and the bottom bar, and the grid fills it under the card's header.
      // From md up the grid holds vertical overscroll because the teacher's page does not scroll
      // there; this page does, so a wheel over the grid (the box holding the table) moves the page.
      <section
        className={`work-surface flex min-h-0 flex-col overflow-hidden md:flex-1 md:[&_div:has(>table)]:overscroll-y-auto ${fullHeight ? 'max-md:h-[calc(100dvh-9.75rem)] max-md:overflow-y-auto' : ''}`}
        aria-label="Taqımın jurnalı"
        data-testid="journal-viewer-grid"
      >
        <header className="flex shrink-0 flex-col gap-3 border-b border-slate-200 px-4 py-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                {numbered(course, 'kurs')} <span className="px-1 text-meta">/</span> {jointLecture ? `Birləşmə: ${lectureGroupLabel(lectureTeams)}` : numbered(team, 'taqım')} <span className="px-1 text-meta">/</span> {subject}
              </h3>
              {itTeam && <ItTag />}
              {/* The kinds of lesson on the grid; the lecture journal keeps attendance only. */}
              <span className="shrink-0 rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700" data-testid="journal-viewer-kinds">
                {lecture ? 'Mühazirə' : gridKinds.map((kind) => LESSON_KIND_LABELS[kind]).join(' · ')}
              </span>
            </div>
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600" data-testid="journal-viewer-summary">
              {teachers.length > 0 && (
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <UserRound className="h-3.5 w-3.5 shrink-0 text-meta" />
                  <span>{teachers.length > 1 ? 'Müəllimlər' : 'Müəllim'}: <span className="font-semibold text-slate-800">{teachers.join(', ')}</span></span>
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <CalendarCheck2 className="h-3.5 w-3.5 shrink-0 text-meta" />
                <span><span className="font-semibold text-slate-800">{heldDays.length}</span> dərs keçirilib</span>
              </span>
              {students.length > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 shrink-0 text-meta" />
                  <span><span className="font-semibold text-slate-800">{students.length}</span> kursant</span>
                </span>
              )}
              {!lecture && grid && grid.totals.gradeCount > 0 && (
                <span className="inline-flex items-center gap-1.5" title="Bu jurnalda yazılmış qiymətlərin ortası (10 bal üzrə)">
                  <GraduationCap className="h-3.5 w-3.5 shrink-0 text-meta" />
                  <span>orta qiymət <span className="font-semibold text-slate-800">{(grid.totals.gradeSum / grid.totals.gradeCount).toFixed(1)}</span></span>
                </span>
              )}
              {grid && grid.totals.cells > 0 && (
                <span className="inline-flex items-center gap-1.5" title="Qeyd olunmuş dərslərdə iştirak payı">
                  <UserCheck className="h-3.5 w-3.5 shrink-0 text-meta" />
                  <span>davamiyyət <span className="font-semibold text-slate-800">{Math.round((grid.totals.present / grid.totals.cells) * 1000) / 10}%</span></span>
                </span>
              )}
              {unfilledDays.length > 0 && (
                <span className="inline-flex items-center gap-1.5 font-semibold text-warning-strong" title={`Doldurulmayan dərslər: ${unfilledDays.map(formatDisplayDate).join(', ')}`}>
                  <CircleAlert className="h-3.5 w-3.5 shrink-0 text-warning" />
                  {unfilledDays.length} dərs doldurulmayıb
                </span>
              )}
              {marksKnown && heldDays.length > 0 && !unfilledDays.length && !todayUnmarked && (
                <span className="inline-flex items-center gap-1.5 font-semibold text-success-strong">
                  <CircleCheck className="h-3.5 w-3.5 shrink-0 text-success" />
                  Hamısı doldurulub
                </span>
              )}
              {todayUnmarked && (
                <span className="inline-flex items-center gap-1.5">
                  <CalendarClock className="h-3.5 w-3.5 shrink-0 text-meta" />
                  Bugünkü dərs hələ yazılmayıb
                </span>
              )}
            </p>
          </div>
          {fullHeight && pageCount > 1 && (
            <div className="inline-flex flex-wrap gap-1 self-start rounded-lg border border-slate-200 bg-white p-0.5 xl:self-auto" role="group" aria-label="Jurnal dərsləri üzrə hissələr">
              {Array.from({ length: pageCount }, (_, index) => {
                const days = pageDays(index);
                const range = days.length > 1 ? `${formatDisplayDate(days[0])} – ${formatDisplayDate(days[days.length - 1])}` : days.length ? formatDisplayDate(days[0]) : '';
                return (
                  <button
                    key={index}
                    type="button"
                    onClick={() => setChosenPage({ key: selectionKey, page: index })}
                    aria-pressed={page === index}
                    className={`flex min-w-[148px] flex-col items-start rounded-md px-2.5 py-1 text-left transition-colors ${page === index ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`}
                  >
                    <span className="text-xs font-semibold">Dərs {index * JOURNAL_DATE_PAGE_SIZE + 1}–{(index + 1) * JOURNAL_DATE_PAGE_SIZE}</span>
                    <span className={`mt-0.5 text-xs font-medium ${page === index ? 'text-slate-200' : 'text-meta'}`}>{range}</span>
                  </button>
                );
              })}
            </div>
          )}
        </header>
        {body}
      </section>
    );
  }

  return (
    // From md up the page scrolls in the main area: with the grid open, the filters and the grid
    // take the main area's full height (the window minus the 4.125rem header and the 3rem padding),
    // so the grid sizes its rows to the platoon as in the teacher's journal. `isolate` keeps the
    // grid's sticky headers under the phone's fixed bottom bar.
    <div className={`isolate flex flex-col gap-4 ${fullHeight ? 'md:h-[calc(100dvh-7.125rem)] md:min-h-[560px]' : ''}`} data-testid="journal-viewer">
      <section className="work-surface shrink-0 p-3 sm:p-4" aria-label="Jurnal seçimi">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,0.8fr)_minmax(0,1.6fr)_minmax(0,1fr)]">
          <Field id="journal-viewer-course" label="Kurs">
            <Select
              id="journal-viewer-course"
              data-testid="journal-viewer-course"
              value={course}
              onChange={(event) => setSelection({ course: event.target.value, team: '', subject: '', journal: '' })}
              className={selectClass}
            >
              <option value="">Kurs seçin</option>
              {courseOptions.map((option) => <option key={option} value={option}>{numbered(option, 'kurs')}</option>)}
            </Select>
          </Field>
          <Field id="journal-viewer-team" label="Taqım">
            <Select
              id="journal-viewer-team"
              data-testid="journal-viewer-team"
              value={team}
              onChange={(event) => setSelection((previous) => ({ ...previous, team: event.target.value, subject: '', journal: '' }))}
              disabled={!course}
              className={`select-grid ${selectClass}`}
            >
              <option value="">Taqım seçin</option>
              {platoonOptions(platoonGroups)}
            </Select>
          </Field>
          <Field id="journal-viewer-subject" label="Fənn" className="max-sm:col-span-2">
            <Select
              id="journal-viewer-subject"
              data-testid="journal-viewer-subject"
              value={subject}
              onChange={(event) => setSelection((previous) => ({ ...previous, subject: event.target.value, journal: '' }))}
              disabled={!team}
              className={selectClass}
            >
              <option value="">Fənn seçin</option>
              {subjectOptions.map((option) => <option key={option} value={option}>{option}</option>)}
            </Select>
          </Field>
          <Field id="journal-viewer-kind" label="Dərs növü" className="max-sm:col-span-2">
            {/* A real choice only when the platoon has both journals; otherwise it names the one open. */}
            <Select
              id="journal-viewer-kind"
              data-testid="journal-viewer-kind"
              value={journal}
              onChange={(event) => setSelection((previous) => ({ ...previous, journal: event.target.value as Journal | '' }))}
              disabled={journalOptions.length < 2}
              title={journalOptions.length === 1 ? 'Bu fəndən taqımın yalnız bu jurnalı var' : undefined}
              className={selectClass}
            >
              <option value="">Dərs növü seçin</option>
              {journalOptions.map((option) => <option key={option} value={option}>{JOURNAL_LABELS[option]}</option>)}
            </Select>
          </Field>
        </div>
      </section>
      {content}
      {profile.dialog}
    </div>
  );
}
