// What the "Müəllimlər" page reads about each teacher besides the records: how the journal is kept,
// how the teacher grades against the same courses, the load, and the same by kafedra.
import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowLeftRight, BookOpenCheck, CalendarDays, CheckCircle2, ListChecks, X } from 'lucide-react';
import { fetchTeacherPlan, type TeacherActivityResponse, type TeacherPlanResponse } from '@/app/lib/statistics-api';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/app/components/ui/dialog';
import { InitialsAvatar, workButton } from '@/app/components/workspace-ui';
import { SortableTh, gradeTone, rateTone, type SortDir } from '@/app/components/extract-shared';
import { cn } from '@/app/components/ui/utils';
import { formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import { LESSON_KIND_LABELS, normalizeLessonKind } from '@backend/services/lessonKinds';
import { kafedraLabel, formatCount } from '@/app/lib/format';
import { gradeBandRange } from '@backend/services/academySettings';

export type TeacherRow = TeacherActivityResponse['teacherSummary'][number];
type KafedraRow = TeacherActivityResponse['kafedraSummary'][number];
export type LessonRow = TeacherActivityResponse['lessonActivities'][number];
export type JournalTarget = { course: number; team: number; subject: string; lecture: boolean; date: string };

const count = (value: number) => formatCount(value);
const cell = 'px-4 py-3 text-sm text-slate-700';

// The share of held lessons with a written journal, floored to a tenth so 99.96% does not read as 100%.
export const journalRate = (held: number, filled: number) => (held ? Math.floor((filled / held) * 1000) / 10 : null);

// The rate with a bar; below 95% amber and below 85% red, with a mark so it is not told by colour alone.
export function JournalRate({ held, filled }: { held: number; filled: number }) {
  const rate = journalRate(held, filled);
  if (rate === null) return <span className="text-meta">—</span>;
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap" title={`Jurnalı yazılıb: ${count(filled)} / ${count(held)} keçirilmiş dərs`}>
      <span aria-hidden="true" className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-slate-200">
        <span className={cn('grow-x block h-full rounded-full', rate < 85 ? 'bg-danger' : rate < 95 ? 'bg-warning' : 'bg-success')} style={{ width: `${rate}%` }} />
      </span>
      <span className={cn('inline-flex items-center gap-1 text-sm font-semibold tabular-nums', rateTone(rate))}>
        {rate < 95 && <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
        {rate}%
      </span>
    </span>
  );
}

// A teacher's average lesson grade and how far it is from the average of the same courses.
export function GradeAverage({ average, course }: { average: number | null; course: number | null }) {
  if (average === null) return <span className="text-meta">—</span>;
  const delta = course === null ? 0 : Math.round((average - course) * 10) / 10;
  return (
    <span className="inline-flex items-baseline gap-1.5 tabular-nums" title={course === null ? undefined : `Eyni kursların ortası: ${course.toFixed(1)}`}>
      <b className={cn('text-sm font-semibold', gradeTone(average))}>{average.toFixed(1)}</b>
      {delta !== 0 && <span className="text-xs text-meta">{delta > 0 ? '+' : '−'}{Math.abs(delta).toFixed(1)}</span>}
    </span>
  );
}

// "2-ci kurs: 1, 3, 5-ci taqımlar" for each course of a teacher's platoons ("2/1").
function platoonLines(platoons: string[]) {
  const byCourse = new Map<string, string[]>();
  for (const platoon of platoons) {
    const [course, team] = platoon.split('/');
    byCourse.set(course, [...(byCourse.get(course) || []), team]);
  }
  return [...byCourse.entries()].map(([course, teams]) => {
    const sorted = teams.sort((left, right) => Number(left) - Number(right));
    const last = sorted[sorted.length - 1];
    return { course: `${ordinal(course)} kurs`, teams: sorted.length === 1 ? `${ordinal(last)} taqım` : `${sorted.slice(0, -1).join(', ')}, ${ordinal(last)} taqımlar` };
  });
}

type KafedraSort = 'kafedra' | 'teachers' | 'heldLessons' | 'rate' | 'unfilled' | 'gradeAverage';

function kafedraValue(row: KafedraRow, key: KafedraSort) {
  if (key === 'kafedra') return row.kafedra;
  if (key === 'rate') return journalRate(row.heldLessons, row.filledLessons);
  if (key === 'unfilled') return row.heldLessons - row.filledLessons;
  return row[key];
}

// The kafedras side by side; choosing one narrows the teachers' table to it.
export function KafedraTable({ rows, selected, onSelect }: { rows: KafedraRow[]; selected: string; onSelect: (kafedra: string) => void }) {
  // The weakest journals first.
  const [sort, setSort] = useState<{ key: KafedraSort; dir: SortDir }>({ key: 'rate', dir: 'asc' });
  const sorted = useMemo(() => [...rows].sort((left, right) => {
    const a = kafedraValue(left, sort.key);
    const b = kafedraValue(right, sort.key);
    // A kafedra without held lessons or grades goes last whichever way the column is sorted.
    if (a === null || b === null) return a === b ? left.kafedra.localeCompare(right.kafedra, 'az') : a === null ? 1 : -1;
    const order = typeof a === 'number' ? a - Number(b) : String(a).localeCompare(String(b), 'az');
    return (sort.dir === 'asc' ? order : -order) || left.kafedra.localeCompare(right.kafedra, 'az');
  }), [rows, sort]);
  const header = (label: string, key: KafedraSort, numeric = false) => (
    <SortableTh label={label} active={sort.key === key} dir={sort.dir} align={numeric ? 'right' : 'left'} onClick={() => setSort((current) => ({ key, dir: current.key === key && current.dir === 'asc' ? 'desc' : 'asc' }))} />
  );
  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm" aria-label="Kafedralar üzrə" data-testid="kafedra-summary">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Kafedralar üzrə <span className="ml-1.5 text-xs font-normal text-meta">{count(rows.length)} kafedra</span></h3>
          <p className="mt-1 text-xs text-slate-600">Kafedranı seçin: müəllimlərin cədvəli ona görə süzülür.</p>
        </div>
        {selected && (
          <button type="button" onClick={() => onSelect('')} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-brand-hover hover:bg-slate-50 hover:text-brand">
            <X className="h-3.5 w-3.5" />Bütün kafedralar
          </button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b border-slate-300 bg-slate-100">
            <tr>
              {header('Kafedra', 'kafedra')}
              {header('Müəllimlər', 'teachers', true)}
              {header('Keçirilmiş dərslər', 'heldLessons', true)}
              {header('Jurnal', 'rate')}
              {header('Yazılmayıb', 'unfilled', true)}
              {header('Orta qiymət', 'gradeAverage', true)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {sorted.map((row) => {
              const chosen = selected === row.kafedra;
              const unfilled = row.heldLessons - row.filledLessons;
              return (
                <tr key={row.kafedra} className={chosen ? 'bg-brand-muted' : 'hover:bg-slate-50'}>
                  <td className={cn(cell, chosen && 'shadow-[inset_3px_0_0_var(--color-brand)]')}>
                    <button type="button" aria-pressed={chosen} onClick={() => onSelect(chosen ? '' : row.kafedra)} className="text-left font-semibold text-brand-hover hover:text-brand hover:underline">
                      {kafedraLabel(row.kafedra)}
                    </button>
                  </td>
                  <td className={cn(cell, 'text-right tabular-nums')}>{count(row.teachers)}</td>
                  <td className={cn(cell, 'text-right tabular-nums')}>{count(row.heldLessons)}</td>
                  <td className={cell}><JournalRate held={row.heldLessons} filled={row.filledLessons} /></td>
                  <td className={cn(cell, 'text-right font-semibold tabular-nums', unfilled ? 'text-slate-900' : 'text-meta')}>{count(unfilled)}</td>
                  <td className={cn(cell, 'text-right')}><GradeAverage average={row.gradeAverage} course={null} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// The lesson grades by value, 0 to 10: one bar each, qeyri-kafi (0–4) in red.
function GradeHistogram({ distribution }: { distribution: number[] }) {
  const total = distribution.reduce((sum, value) => sum + value, 0);
  const max = Math.max(1, ...distribution);
  return (
    <figure className="mt-4" data-testid="teacher-card-grades">
      <figcaption className="sr-only">Qiymətlərin bölgüsü</figcaption>
      <ul className="flex h-28 items-end gap-1">
        {distribution.map((value, grade) => (
          <li key={grade} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${grade} bal: ${count(value)} qiymət${total ? ` (${Math.round((value / total) * 100)}%)` : ''}`}>
            <span className="sr-only">{grade} bal: {count(value)} qiymət</span>
            <span aria-hidden="true" className="text-[10px] font-semibold tabular-nums text-slate-600">{value || ''}</span>
            <span aria-hidden="true" className={cn('grow-y w-full rounded-t-[4px]', value ? (grade <= 4 ? 'bg-danger' : 'bg-ramp-3') : 'bg-slate-100')} style={{ height: `${value ? Math.max(4, (value / max) * 72) : 2}px`, animationDelay: `${grade * 30}ms` }} />
            <span aria-hidden="true" className="text-[10px] tabular-nums text-meta">{grade}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-600"><span aria-hidden="true" className="h-2 w-2 rounded-sm bg-danger" />qeyri-kafi ({gradeBandRange(0)})</p>
    </figure>
  );
}

const sectionTitle = 'text-[11px] font-bold uppercase tracking-wide text-slate-800';

// The teacher's subjects: the hours of the MTP for their platoons and lecture groups next to the
// hours the timetable gives them and those already held; then the lessons handed or taken over.
function TeacherPlan({ name }: { name: string }) {
  const [data, setData] = useState<TeacherPlanResponse | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    setData(null);
    setError('');
    fetchTeacherPlan(name).then((response) => alive && setData(response)).catch((failure) => alive && setError(failure instanceof Error ? failure.message : 'Yüklənmədi'));
    return () => {
      alive = false;
    };
  }, [name]);
  if (error) return <p className="mt-2 text-sm text-danger">{error}</p>;
  if (!data) return <p className="mt-2 text-sm text-meta">Hesablanır...</p>;
  const planned = data.rows.reduce((sum, row) => sum + (row.planned?.total || 0), 0);
  const scheduled = data.rows.reduce((sum, row) => sum + row.scheduled.total, 0);
  const held = data.rows.reduce((sum, row) => sum + row.held.total, 0);
  return (
    <>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center" data-testid="teacher-card-plan">
        {[['Taqımlarının MTP saatı', planned], ['Müəllimin cədvəldə', scheduled], ['Keçilib', held]].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 px-2 py-2.5"><p className="text-[11px] text-meta">{label}</p><p className="text-lg font-bold tabular-nums text-slate-900">{count(Number(value))}</p><p className="text-[10px] text-slate-600">saat</p></div>
        ))}
      </div>
      <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
        {data.rows.map((row) => {
          // The platoons' MTP may be shared with other teachers of the subject: the teacher's part of it.
          const part = row.planned?.total ? Math.round((row.scheduled.total / row.planned.total) * 100) : null;
          const share = row.scheduled.total ? Math.min(100, Math.round((row.held.total / row.scheduled.total) * 100)) : 0;
          return (
            <li key={`${row.course}-${row.subject}`} className="px-3 py-2.5">
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 text-sm font-medium text-slate-900">{row.subject}<span className="block text-[11px] font-normal text-meta">{ordinal(row.course)} kurs · {row.platoons ? `${row.platoons} taqım` : ''}{row.platoons && row.lectureGroups ? ', ' : ''}{row.lectureGroups ? `${row.lectureGroups} mühazirə birləşməsi` : ''}</span></p>
                <p className="shrink-0 text-right text-xs tabular-nums text-slate-700"><b className="font-semibold text-slate-900">{row.held.total}</b> / {row.scheduled.total} saat{row.planned && <span className="block text-[11px] text-meta" title="Taqımlarının MTP saatlarından müəllimin cədvəldəki payı; qalanını başqa müəllimlər keçə bilər">MTP {row.planned.total} · payı {part}%</span>}</p>
              </div>
              <span aria-hidden="true" className="mt-1.5 block h-1 overflow-hidden rounded-full bg-slate-100" title="Cədvəldəki saatlarından keçilən"><span className="grow-x block h-full rounded-full bg-ramp-3" style={{ width: `${share}%` }} /></span>
            </li>
          );
        })}
      </ul>
      <p className={cn(sectionTitle, 'mt-5 flex items-center gap-1.5')}><ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />Əvəzetmələr</p>
      {data.replacements.length === 0 && data.requests.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">Əvəzetmə olmayıb.</p>
      ) : (
        <ul className="mt-2 space-y-1.5 text-xs" data-testid="teacher-card-replacements">
          {data.replacements.map((item, index) => (
            <li key={`r-${index}`} className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2">
              <span className={cn('mt-0.5 shrink-0 rounded px-1.5 py-px text-[10px] font-semibold', item.role === 'gave' ? 'bg-warning-soft text-warning-strong' : 'bg-brand-soft text-brand')}>{item.role === 'gave' ? 'Verib' : 'Əvəz edib'}</span>
              <span className="text-slate-700">{formatDate(item.date)} · {item.subject}, {ordinal(item.course)} kurs, {ordinal(item.team)} taqım · {item.role === 'gave' ? `keçirən: ${item.other}` : `əvəzinə: ${item.other}`}</span>
            </li>
          ))}
          {data.requests.map((item, index) => (
            <li key={`q-${index}`} className="flex items-start gap-2 rounded-lg border border-slate-200 px-3 py-2">
              <span className="mt-0.5 shrink-0 rounded bg-slate-100 px-1.5 py-px text-[10px] font-semibold text-slate-700">Sorğu</span>
              <span className="text-slate-700">{/^\d{4}-\d{2}-\d{2}$/.test(item.date) ? formatDate(item.date) : String(item.date || '').replace('Serbest isler', 'Sərbəst işlər')} · {item.subject}, {item.course}, {String(item.team || '').replace(/Taqim/g, 'Taqım').replace(/taqim/g, 'taqım')} · {item.asked ? `əvəzedici: ${item.other || '—'}` : `istəyən: ${item.other}`} · {item.status === 'Gozlemede' ? 'gözləmədə' : item.status === 'Tesdiqlendi' ? 'təsdiqlənib' : 'rədd edilib'}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// One teacher on a page of its own beside the table: the journal and its missing lessons, the
// grading against the same courses, the load and the platoons.
export function TeacherCard({ teacher, lessons, onClose, onOpenSchedule, onOpenJournal, onShowRecords }: {
  teacher: TeacherRow | null;
  // The teacher's lessons in the chosen period.
  lessons: LessonRow[];
  onClose: () => void;
  onOpenSchedule?: (teacher: string) => void;
  onOpenJournal?: (lesson: JournalTarget) => void;
  onShowRecords: () => void;
}) {
  const [allMissing, setAllMissing] = useState(false);
  const missing = useMemo(() => lessons.filter((lesson) => lesson.filled === false).sort((left, right) => String(right.date).localeCompare(String(left.date))), [lessons]);
  const shownMissing = allMissing ? missing : missing.slice(0, 6);
  const rate = teacher ? journalRate(teacher.heldLessons, teacher.filledLessons) : null;
  const delta = teacher?.gradeAverage !== null && teacher?.gradeAverage !== undefined && teacher.courseAverage !== null ? Math.round((teacher.gradeAverage - teacher.courseAverage) * 10) / 10 : null;

  return (
    <Dialog open={Boolean(teacher)} onOpenChange={(open) => { if (!open) { setAllMissing(false); onClose(); } }}>
      <DialogContent
        hideClose
        data-testid="teacher-card"
        className="left-auto right-0 top-0 h-dvh max-h-dvh w-full max-w-full translate-x-0 translate-y-0 content-start gap-0 overflow-y-auto rounded-none border-y-0 border-r-0 p-0 duration-300 data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-xl"
      >
        {teacher && (
          <>
            <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 px-5 py-4 backdrop-blur-md sm:px-6">
              <div className="flex items-start gap-3.5">
                <InitialsAvatar name={teacher.teacher} className="h-12 w-12 rounded-2xl text-sm" />
                <div className="min-w-0 flex-1">
                  <DialogTitle className="text-lg font-bold leading-tight text-slate-900">{teacher.teacher}</DialogTitle>
                  <DialogDescription className="mt-1 text-xs text-slate-600">{[teacher.kafedra ? kafedraLabel(teacher.kafedra) : 'Kafedra göstərilməyib', teacher.username].filter(Boolean).join(' · ')}</DialogDescription>
                </div>
                <button type="button" onClick={onClose} aria-label="Bağla" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="mt-3.5 flex flex-wrap gap-2">
                {onOpenSchedule && (
                  <button type="button" className={workButton} onClick={() => onOpenSchedule(teacher.teacher)} data-testid="teacher-card-schedule">
                    <CalendarDays className="h-4 w-4" />Həftəlik cədvəl
                  </button>
                )}
                <button type="button" className={workButton} onClick={onShowRecords}>
                  <ListChecks className="h-4 w-4" />Qeydlərə bax
                </button>
              </div>
            </div>

            <div className="space-y-7 px-5 py-5 sm:px-6">
              <section aria-label="Jurnal intizamı" data-testid="teacher-card-journal">
                <p className={sectionTitle}>Jurnal intizamı</p>
                {rate === null ? (
                  <p className="mt-2 text-sm text-slate-600">Seçilmiş dövrdə keçirilmiş dərs yoxdur.</p>
                ) : (
                  <>
                    <div className="mt-2 flex items-end justify-between gap-3">
                      <p className={cn('text-3xl font-bold tabular-nums leading-none', rateTone(rate))}>{rate}%</p>
                      <p className="text-right text-xs text-slate-600">Jurnalı yazılıb: <b className="font-semibold text-slate-900">{count(teacher.filledLessons)}</b> / {count(teacher.heldLessons)} keçirilmiş dərs</p>
                    </div>
                    <span aria-hidden="true" className="mt-2.5 block h-2 overflow-hidden rounded-full bg-slate-200">
                      <span className={cn('grow-x block h-full rounded-full', rate < 85 ? 'bg-danger' : rate < 95 ? 'bg-warning' : 'bg-success')} style={{ width: `${rate}%` }} />
                    </span>
                    {missing.length ? (
                      <div className="mt-4">
                        <p className="text-xs font-semibold text-slate-800">Yazılmamış dərslər · {count(missing.length)}</p>
                        <ul className="mt-2 divide-y divide-slate-200 rounded-xl border border-slate-200" data-testid="teacher-card-missing">
                          {shownMissing.map((lesson, index) => {
                            const kind = normalizeLessonKind(lesson.lessonKind);
                            return (
                              <li key={`${lesson.date}-${lesson.course}-${lesson.team}-${lesson.subject}-${index}`} className="flex items-center gap-3 px-3 py-2.5">
                                <AlertCircle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-medium text-slate-900">{lesson.subject}{kind && <span className="ml-1.5 text-xs font-normal text-meta">{LESSON_KIND_LABELS[kind]}</span>}</p>
                                  <p className="text-xs tabular-nums text-slate-600">{lesson.date ? formatDate(lesson.date) : '—'}{lesson.startTime && `, ${lesson.startTime}`} · {ordinal(lesson.course)} kurs, {ordinal(lesson.team)} taqım</p>
                                </div>
                                {onOpenJournal && lesson.date && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenJournal({ course: Number(lesson.course), team: Number(lesson.team), subject: lesson.subject, lecture: kind === 'lecture', date: lesson.date as string })}
                                    className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-brand-hover hover:bg-slate-100 hover:text-brand"
                                    aria-label={`${lesson.date ? formatDate(lesson.date) : ''}, ${lesson.subject}: jurnalda aç`}
                                  >
                                    <BookOpenCheck className="h-3.5 w-3.5" />Jurnalda aç
                                  </button>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                        {missing.length > 6 && (
                          <button type="button" onClick={() => setAllMissing((value) => !value)} className="mt-2 text-xs font-semibold text-brand-hover hover:text-brand">
                            {allMissing ? 'Daha az göstər' : `Hamısını göstər (${count(missing.length)})`}
                          </button>
                        )}
                      </div>
                    ) : (
                      <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-success"><CheckCircle2 className="h-4 w-4" />Keçirilmiş dərslərin hamısının jurnalı yazılıb.</p>
                    )}
                  </>
                )}
              </section>

              <section aria-label="Qiymətləndirmə">
                <p className={sectionTitle}>Qiymətləndirmə</p>
                {teacher.gradeAverage === null ? (
                  <p className="mt-2 text-sm text-slate-600">Seçilmiş dövrdə dərs qiyməti yoxdur.</p>
                ) : (
                  <>
                    <div className="mt-2 grid grid-cols-2 gap-3">
                      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
                        <p className="text-[11px] font-medium text-meta">Orta qiyməti</p>
                        <p className={cn('mt-0.5 text-2xl font-bold tabular-nums', gradeTone(teacher.gradeAverage))}>{teacher.gradeAverage.toFixed(1)}</p>
                        <p className="text-[11px] text-slate-600">{count(teacher.lessonGradeCount)} dərs qiyməti</p>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-3">
                        <p className="text-[11px] font-medium text-meta">Eyni kursların ortası</p>
                        <p className="mt-0.5 text-2xl font-bold tabular-nums text-slate-900">{teacher.courseAverage === null ? '—' : teacher.courseAverage.toFixed(1)}</p>
                        <p className="text-[11px] text-slate-600">bütün müəllimlərin qiymətləri</p>
                      </div>
                    </div>
                    {teacher.courseAverage !== null && (
                      <div className="mt-4" aria-hidden="true">
                        <div className="relative h-2 rounded-full bg-slate-100">
                          <span className="absolute top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-slate-500" style={{ left: `${teacher.courseAverage * 10}%` }} />
                          <span className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-brand shadow" style={{ left: `${teacher.gradeAverage * 10}%` }} />
                        </div>
                        <div className="mt-1 flex justify-between text-[10px] tabular-nums text-meta"><span>0</span><span>5</span><span>10</span></div>
                      </div>
                    )}
                    {delta !== null && (
                      <p className="mt-2 text-xs text-slate-700" data-testid="teacher-card-delta">
                        {Math.abs(delta) < 0.5
                          ? 'Qiymətləri eyni kursların ortasına yaxındır.'
                          : `Eyni kursların ortasından ${Math.abs(delta).toFixed(1)} bal ${delta > 0 ? 'yüksək' : 'aşağı'} qiymət verir.`}
                      </p>
                    )}
                    <GradeHistogram distribution={teacher.gradeDistribution} />
                  </>
                )}
              </section>

              <section aria-label="Plan və cədvəl">
                <p className={sectionTitle}>Plan və cədvəl</p>
                <TeacherPlan name={teacher.teacher} />
              </section>

              <section aria-label="Dərs yükü">
                <p className={sectionTitle}>Dərs yükü</p>
                <div className="mt-2 grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3" data-testid="teacher-card-week">
                    <p className="text-[11px] font-medium text-meta">Bu həftə</p>
                    <p className="mt-0.5 text-2xl font-bold tabular-nums text-slate-900">{count(teacher.load.week)} <span className="text-sm font-medium text-meta">dərs</span></p>
                    <p className="text-[11px] text-slate-600">{count(teacher.load.week * 2)} akademik saat</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-3">
                    <p className="text-[11px] font-medium text-meta">Semestr</p>
                    <p className="mt-0.5 text-2xl font-bold tabular-nums text-slate-900">{count(teacher.load.semesterHeld)} <span className="text-sm font-medium text-meta">/ {count(teacher.load.semester)}</span></p>
                    <span aria-hidden="true" className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-slate-200">
                      <span className="grow-x block h-full rounded-full bg-brand" style={{ width: `${teacher.load.semester ? (teacher.load.semesterHeld / teacher.load.semester) * 100 : 0}%` }} />
                    </span>
                    <p className="mt-1 text-[11px] text-slate-600">dərs keçilib</p>
                  </div>
                </div>
                {teacher.load.platoons.length > 0 && (
                  <dl className="mt-4 space-y-1.5 text-sm">
                    {platoonLines(teacher.load.platoons).map((line) => (
                      <div key={line.course} className="flex gap-2">
                        <dt className="w-20 shrink-0 font-semibold text-slate-900">{line.course}</dt>
                        <dd className="text-slate-700">{line.teams}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {teacher.subjects.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-1.5">
                    {teacher.subjects.map((subject) => <span key={subject} className="rounded-md border border-slate-300 bg-slate-100 px-2 py-1 text-[11px] leading-relaxed text-slate-700">{subject}</span>)}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
