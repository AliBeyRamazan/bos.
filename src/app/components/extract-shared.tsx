// Pieces shared by the extract screens (grades, attendance, free work): field styles, sortable
// column headers, the PDF / Excel menu, the grade scale and the course / platoon choice that the
// three screens share.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Download, FileDown, FileText, TriangleAlert } from 'lucide-react';
import { ordinal } from '@backend/services/ordinals';
import type { ExamOptionsResponse, SemesterRange } from '@/app/lib/exams-api';
import { Select } from '@/app/components/ui/select';
import { platoonOptions, unitName, unitOf, usePlatoonGroups } from '@/app/components/platoon-picker';
import { fileSlug } from '@/app/lib/download';
import {
  setExtractScope,
  useExtractScopeValue,
  useResultsPeriod,
  type ExtractScope,
} from '@/app/lib/session-store';
import { gradeBandIndex, gradeBandRange, onAcademySettings } from '@backend/services/academySettings';

export const inputClass = 'w-full rounded-xl border border-input bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring';
export const labelClass = 'mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-800';
export const th = 'px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700';

export type SortDir = 'asc' | 'desc';

export function SortableTh({ label, active, dir, onClick, hint, align = 'left' }: { label: string; active: boolean; dir: SortDir; onClick: () => void; hint?: string; align?: 'left' | 'right' }) {
  const Icon = !active ? ArrowUpDown : dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={align === 'right' ? th.replace('text-left', 'text-right') : th} aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'} title={hint}>
      <button type="button" onClick={onClick} className={`inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide hover:text-slate-800 ${active ? 'text-slate-800' : ''}`}>
        {label}
        <Icon className={`h-3.5 w-3.5 ${active ? 'text-brand' : 'text-slate-600'}`} />
      </button>
    </th>
  );
}

/** Closes a pop-up menu on a click anywhere outside the element holding the ref, or on Escape. */
export function useDismiss<T extends HTMLElement = HTMLDivElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) closeRef.current();
    };
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && closeRef.current();
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return ref;
}

export function ExportMenu({ label, disabled, onExport }: { label: string; disabled?: boolean; onExport: (format: 'pdf' | 'excel') => void }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const run = (format: 'pdf' | 'excel') => {
    setOpen(false);
    onExport(format);
  };
  return (
    <div ref={ref} className="relative" data-print-hide="">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={disabled}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 hover:border-slate-400 disabled:opacity-50"
      >
        <FileDown className="h-4 w-4" /> {label}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1.5 w-44 rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
          <button type="button" role="menuitem" onClick={() => run('pdf')} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100">
            <FileText className="h-4 w-4 text-slate-600" /> PDF faylı
          </button>
          <button type="button" role="menuitem" onClick={() => run('excel')} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100">
            <Download className="h-4 w-4 text-slate-600" /> Excel faylı
          </button>
        </div>
      )}
    </div>
  );
}

export type Period = 'daily' | 'weekly' | 'monthly' | 'half-year' | 'custom';
export const PERIODS: Array<{ key: Period; label: string }> = [
  { key: 'daily', label: 'Bu gün' },
  { key: 'weekly', label: 'Bu həftə' },
  { key: 'monthly', label: 'Bu ay' },
  { key: 'half-year', label: 'Semestr' },
  { key: 'custom', label: 'Xüsusi aralıq' },
];

const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** The dates of a period counted from today (weeks start on Monday). The semester is the one of
 *  the uploaded schedule when given, the calendar half-year otherwise. */
export function periodRange(period: Exclude<Period, 'custom'>, semester?: SemesterRange | null, today = new Date()) {
  const year = today.getFullYear();
  const month = today.getMonth();
  if (period === 'daily') return { from: iso(today), to: iso(today) };
  if (period === 'weekly') {
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return { from: iso(monday), to: iso(sunday) };
  }
  if (period === 'monthly') return { from: iso(new Date(year, month, 1)), to: iso(new Date(year, month + 1, 0)) };
  if (semester) return { from: semester.startDate, to: semester.endDate };
  return month <= 5 ? { from: `${year}-01-01`, to: `${year}-06-30` } : { from: `${year}-07-01`, to: `${year}-12-31` };
}

// The 10-point scale, the same colours on every screen: only qeyri-kafi is marked (danger),
// the passing bands are neutral and told apart by their names.
export type GradeBand = 'fail' | 'satisfactory' | 'good' | 'excellent';
// The bands' grades are the academy's scale (Texniki panel; by default 0–4, 5–6, 7–8, 9–10): a live
// binding, rebuilt when the settings change.
const BAND_STYLES: Array<{ key: GradeBand; label: string; chip: string; tone: string }> = [
  { key: 'fail', label: 'Qeyri-kafi', chip: 'border-danger-border bg-danger-soft text-danger-strong', tone: 'text-danger' },
  { key: 'satisfactory', label: 'Kafi', chip: 'border-slate-300 bg-slate-100 text-slate-700', tone: 'text-slate-900' },
  { key: 'good', label: 'Yaxşı', chip: 'border-slate-300 bg-slate-100 text-slate-700', tone: 'text-slate-900' },
  { key: 'excellent', label: 'Əla', chip: 'border-slate-300 bg-slate-100 text-slate-700', tone: 'text-slate-900' },
];
const buildBands = () => BAND_STYLES.map((band, index) => ({ ...band, range: gradeBandRange(index as 0 | 1 | 2 | 3) }));
export let GRADE_BANDS: Array<{ key: GradeBand; label: string; range: string; chip: string; tone: string }> = buildBands();
onAcademySettings(() => {
  GRADE_BANDS = buildBands();
});
/** An average falls into a band by its rounded value: 4.3 is qeyri-kafi, 4.5 counts as 5. */
export function gradeBand(score: number): GradeBand {
  return BAND_STYLES[gradeBandIndex(score)].key;
}
const bandInfo = (score: number) => GRADE_BANDS.find((band) => band.key === gradeBand(score))!;
export const gradeChip = (score: number) => bandInfo(score).chip;
export const gradeTone = (score: number) => bandInfo(score).tone;

// An attendance rate (%), the same on every screen: below 85 in red with a down arrow, below 95
// in amber with a warning triangle (so it is not told by colour alone), otherwise plain ink.
// Attendance thresholds of every screen: a warning below 90%, an alarm below 85%. Above 90% a rate
// is normal and is not marked (most platoons sit at 93–96%; marking them all hid the real cases).
// The academy may set its own (İdarəetmə → Tənzimləmələr); live bindings, so every screen reads them.
export let ATTENDANCE_WARN_BELOW = 90;
export let ATTENDANCE_ALERT_BELOW = 85;
onAcademySettings((settings) => {
  ATTENDANCE_WARN_BELOW = settings.rules.attendanceWarnBelow;
  ATTENDANCE_ALERT_BELOW = settings.rules.attendanceAlarmBelow;
});
export const rateTone = (rate: number) => (rate < ATTENDANCE_ALERT_BELOW ? 'text-danger' : rate < ATTENDANCE_WARN_BELOW ? 'text-warning-strong' : 'text-slate-900');
export function RateIcon({ rate }: { rate: number }) {
  if (rate < ATTENDANCE_ALERT_BELOW) return <ArrowDown className="mr-0.5 inline-block size-3.5" aria-hidden="true" />;
  if (rate < ATTENDANCE_WARN_BELOW) return <TriangleAlert className="mr-0.5 inline-block size-3.5" aria-hidden="true" />;
  return null;
}
/** A rate with its colour and icon, for a cell or a line of text; a low rate is semibold. */
export function AttendanceRate({ rate }: { rate: number }) {
  return <span className={`${rate < ATTENDANCE_WARN_BELOW ? 'font-semibold ' : ''}${rateTone(rate)}`}><RateIcon rate={rate} />{rate}%</span>;
}

// The course and platoon chosen on one extract screen stay chosen on the others (and after a
// reload of the page). An empty platoon means every platoon of the course.
export type { ExtractScope };

function writeScopeToAddress(value: ExtractScope) {
  const [path, current = ''] = window.location.hash.split('?');
  if (!path.startsWith('#/')) return;
  // Other choices in the address (the period) stay.
  const query = new URLSearchParams(current);
  query.set('kurs', value.course);
  if (value.team) query.set('taqim', value.team);
  else query.delete('taqim');
  const next = `${path}?${query.toString()}`;
  if (window.location.hash !== next) window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${next}`);
}

// A platoon, or a unit (birləşmə, the İT platoons) whose platoons are all the course's.
const scopeFits = (value: ExtractScope | null, options: ExamOptionsResponse): value is ExtractScope => {
  if (!value || !options.courses.includes(Number(value.course))) return false;
  const teams = options.teamsByCourse[value.course] || [];
  if (value.team === '') return true;
  const unit = unitOf(value.team);
  return unit ? unit.teams.every((team) => teams.includes(team)) : teams.includes(Number(value.team));
};

/** The results screens' shared period; "custom" (own dates) stays a screen's own. */
export function useSharedPeriod(): [Exclude<Period, 'custom'>, (next: Period) => void] {
  const [value, writePeriod] = useResultsPeriod();
  return [value, (next: Period) => { if (next !== 'custom') writePeriod(next); }];
}

/** Chooses the course (and platoon) of every results screen from elsewhere, e.g. a course card of the home page. */
export function chooseExtractScope(course: string, team = '') {
  setExtractScope({ course, team });
}

export function useExtractScope(options: ExamOptionsResponse | null) {
  const current = useExtractScopeValue();
  const fits = Boolean(options) && scopeFits(current, options!);
  // A choice this account cannot see (another login, a removed platoon) falls back to the first platoon.
  useEffect(() => {
    if (!options || fits) return;
    const course = options.courses[0];
    if (course) setExtractScope({ course: String(course), team: String(options.teamsByCourse[String(course)]?.[0] ?? '') });
  }, [options, fits]);
  const course = fits ? current!.course : '';
  const team = fits ? current!.team : '';
  // The screen showing the choice puts it in the address.
  useEffect(() => {
    if (course) writeScopeToAddress({ course, team });
  }, [course, team]);
  const unit = useMemo(() => unitOf(team), [team]);
  const courseTeams = options && course ? options.teamsByCourse[course] || [] : [];
  // The platoons the extract covers: one, a unit's, or (null) every platoon of the course.
  const teamList = useMemo(() => (unit ? unit.teams : team ? [Number(team)] : null), [unit, team]);
  return {
    course,
    /** '' (every platoon), a platoon ("3") or a unit ("b:1,2,3,4", "it:21,22"). */
    team,
    unit,
    teamList,
    /** The one platoon chosen, if one is. */
    teamNumber: !unit && team ? Number(team) : undefined,
    /** Every platoon of the course. */
    allTeams: Boolean(course) && team === '',
    /** More than one platoon: the whole course or a unit. */
    manyTeams: Boolean(course) && (team === '' || Boolean(unit)),
    teams: courseTeams,
    /** The subjects of the chosen platoons. */
    subjects: !options || !course
      ? []
      : [...new Set((teamList || courseTeams).flatMap((item) => options.subjectsByTeam[`${course}-${item}`] || []))].sort((a, b) => a.localeCompare(b, 'az')),
    semester: options && course ? options.semesterByCourse?.[course] ?? options.semester : null,
    setCourse: (next: string) => setExtractScope({ course: next, team: team === '' ? '' : String(options?.teamsByCourse[next]?.[0] ?? '') }),
    setTeam: (next: string) => setExtractScope({ course, team: next }),
    /** Both at once (another screen opens the extract on a platoon). */
    choose: (nextCourse: string, nextTeam: string) => setExtractScope({ course: nextCourse, team: nextTeam }),
  };
}
export type ExtractScopeState = ReturnType<typeof useExtractScope>;

/** "1-ci kurs, 3-cü taqım", "1-ci kurs, birləşmə: 1–4-cü taqımlar" or "1-ci kurs, bütün taqımlar". */
export const scopeLabel = (value: ExtractScopeState) =>
  `${ordinal(Number(value.course))} kurs, ${value.unit ? unitName(value.unit) : value.team ? `${ordinal(Number(value.team))} taqım` : 'bütün taqımlar'}`;
export const scopeFileName = (value: ExtractScopeState) =>
  `${value.course}-kurs_${value.unit ? fileSlug(value.unit.label, 'birlesme') : value.team ? `${value.team}-taqim` : 'butun-taqimlar'}`;


/** The course and platoon fields; `label` names them for screen readers ("Qiymət çıxarışı kursu").
 *  The platoons come in their birləşmə, each section opening with the whole birləşmə. */
export function ScopeFields({ options, value, label }: { options: ExamOptionsResponse | null; value: ExtractScopeState; label: string }) {
  const groups = usePlatoonGroups(value.course, value.teams);
  return (
    <>
      <label className="block">
        <span className={labelClass}>Kurs</span>
        <Select aria-label={`${label} kursu`} value={value.course} onChange={(event) => value.setCourse(event.target.value)} className={inputClass}>
          {(options?.courses || []).map((course) => <option key={course} value={course}>{ordinal(course)} kurs</option>)}
        </Select>
      </label>
      <label className="block">
        <span className={labelClass}>Taqım</span>
        <Select aria-label={`${label} taqımı`} value={value.team} onChange={(event) => value.setTeam(event.target.value)} className={`${inputClass} select-grid`}>
          <option value="">Bütün taqımlar</option>
          {platoonOptions(groups, true)}
        </Select>
      </label>
    </>
  );
}
