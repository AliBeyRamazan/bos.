// The two tables of the electronic journal: the free-work answers and the lesson grid (one column
// per lesson date, the chosen date editable). They show and report values; the screen saves them.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronRight, Keyboard, Lock } from 'lucide-react';
import { Select } from '@/app/components/ui/select';
import { ordinal } from '@backend/services/ordinals';
import type { StudentRow } from '@/app/lib/students-api';
import {
  FREE_WORK_QUESTION_COUNT,
  answersFromTotal,
  attendanceOptions,
  createEmptyFreeWorkAnswers,
  formatDisplayDate,
  freeWorkQuickValue,
  isGradeLocked,
  shortAttendance,
  type AttendanceRecord,
  type GradeRecord,
} from '@/app/components/journal/model';

type RowLayout = {
  students: StudentRow[];
  jumpStudentId: string;
};

// The table fills the rest of the screen: its height comes from the page layout (from md up a flex
// column down to the bottom of the window; below, where the page scrolls, it is measured from its
// top down to the bottom of the screen), never from its rows. The rows are then sized so the whole
// platoon is in view: taller on a big screen, shorter on a small one; only below the minimum row
// does the table scroll. Because the box size does not depend on the row size, measuring cannot loop.
const MIN_ROW_HEIGHT = 18;
// A fingertip is wider than a 20 px row: on touch screens the rows stay this tall and the table
// scrolls instead, so a tap cannot open the neighbour's list.
const MIN_TOUCH_ROW_HEIGHT = 40;
const MAX_ROW_HEIGHT = 48;
// Below md the header stacks above the table and the page scrolls to it; the box takes this share
// of the screen until it is measured. A swipe past the table's end carries on to the page (vertical
// overscroll is held only from md up, where the page does not scroll); a sideways swipe never
// becomes "back".
const BOX_CLASS = 'h-[70dvh] min-h-[240px] overflow-auto overscroll-x-contain md:h-auto md:min-h-0 md:flex-1 md:overscroll-y-contain';
// Tailwind's md breakpoint: from here the page layout gives the box its height.
const PAGE_LAYOUT_SIZES = '(min-width: 48rem)';

// The nearest ancestor that scrolls vertically (the page's main area), else the document.
function scrollParentOf(element: HTMLElement) {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
  }
  return document.documentElement;
}
// Widths of the number and name columns. Phones get narrow ones, and there only the name column
// stays in place while the rest scrolls, so the lessons are not squeezed between sticky columns.
const LEAD_COLUMNS = '[--jr-no:32px] [--jr-name:120px] sm:[--jr-no:48px] sm:[--jr-name:200px]';

function useCoarsePointer() {
  const [coarse, setCoarse] = useState(() => window.matchMedia('(pointer: coarse)').matches);
  useEffect(() => {
    const query = window.matchMedia('(pointer: coarse)');
    const update = () => setCoarse(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return coarse;
}

function useFitRows(rowCount: number) {
  const ref = useRef<HTMLDivElement>(null);
  const coarse = useCoarsePointer();
  const minRow = coarse ? MIN_TOUCH_ROW_HEIGHT : MIN_ROW_HEIGHT;
  const rows = Math.max(1, rowCount);
  const [fit, setFit] = useState({ row: 26, extra: 0 });
  // Measured before the first paint, then whenever the box, the header row (it loses "Boşlara İE"
  // once the day is saved), the screen or what stands above the table changes size.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const scroller = scrollParentOf(box);
    const measure = () => {
      // Below md no flex column reaches the box: it gets the height from its top down to the bottom
      // of the scrolling area (a hair short of the edge), so the grid ends at the bottom of the
      // screen there too. The top does not depend on the box's own height, so this cannot loop.
      if (window.matchMedia(PAGE_LAYOUT_SIZES).matches) box.style.height = '';
      else {
        const top = box.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
        box.style.height = `${Math.max(0, scroller.clientHeight - top - 8)}px`;
      }
      const head = box.querySelector('thead')?.getBoundingClientRect().height ?? 30;
      // A pixel to spare against rounding, so a fitted table never shows a scrollbar.
      const space = Math.floor(box.clientHeight - head) - 1;
      const natural = Math.floor(space / rows);
      const row = Math.max(minRow, Math.min(MAX_ROW_HEIGHT, natural));
      // Whole-pixel rows leave up to a pixel per row unused: the last rows take one more each, so the
      // table ends at the bottom of the box instead of above a blank band.
      const extra = row === natural ? space - row * rows : 0;
      setFit((current) => (current.row === row && current.extra === extra ? current : { row, extra }));
    };
    measure();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    observer.observe(box);
    const head = box.querySelector('thead');
    if (head) observer.observe(head);
    observer.observe(scroller);
    // The page's content: it grows and shrinks with the filters and notices above the table.
    const content = scroller === document.documentElement ? document.body : scroller.firstElementChild;
    if (content) observer.observe(content);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [rows, minRow]);
  const { row, extra } = fit;
  // Text and controls follow the row: 12 px text in the smallest rows, 13 px from 20 px rows, up to
  // 17 px in tall ones (15 px on touch screens, whose rows are tall for the finger, not for reading).
  const font = row < 20 ? 12 : Math.min(coarse ? 15 : 17, Math.max(13, Math.round(row * 0.45)));
  const style = {
    '--jr-font': `${font}px`,
    // Row numbers and past marks: a step smaller, never under 12 px.
    '--jr-font-sm': `${Math.max(12, font - 1)}px`,
    // A control fills its row but for a hair (on touch screens, neighbours stay a finger apart).
    '--jr-ctl': `${Math.max(16, Math.min(36, row - (coarse ? 8 : 2)))}px`,
  } as CSSProperties;
  return { ref, style, minRow, heightOf: (line: number) => row + (line >= rows - extra ? 1 : 0) };
}

export function FreeWorkTable({
  students, jumpStudentId, answersById, quickById, disabled, onAnswerChange, onQuickChange, onQuickApply,
}: RowLayout & {
  answersById: Record<number, string[]>;
  quickById: Record<number, string>;
  disabled: boolean;
  onAnswerChange: (studentId: number, answerIndex: number, value: string) => void;
  onQuickChange: (studentId: number, value: string) => void;
  onQuickApply: (studentId: number) => void;
}) {
  const { ref, style, heightOf } = useFitRows(students.length);
  const head = 'sticky top-0 border-b border-slate-300 bg-slate-100 py-2 text-xs font-semibold';
  return (
    <div ref={ref} style={style} className={BOX_CLASS}>
      {/* The header and the number and name columns stay in view while the answers scroll (zoomed in,
          on a tablet), so a score is never typed without seeing whose row it is. The ten answer
          columns share the width, at least 60 px each, so the table fits from 1024 px up. */}
      <table className={`w-full min-w-[calc(var(--jr-no)+var(--jr-name)+712px)] table-fixed border-separate border-spacing-0 text-[length:var(--jr-font)] leading-tight ${LEAD_COLUMNS}`}>
        <colgroup>
          <col className="w-[var(--jr-no)]" />
          <col className="w-[var(--jr-name)]" />
          {Array.from({ length: FREE_WORK_QUESTION_COUNT }, (_, index) => <col key={index} />)}
          <col className="w-28" />
        </colgroup>
        <thead className="text-slate-700">
          <tr>
            <th className={`${head} z-30 px-2 text-left sm:left-0 sm:px-3`}>№</th>
            <th className={`${head} left-0 z-30 border-r px-3 text-left sm:left-[var(--jr-no)]`}>Soyad Ad</th>
            {Array.from({ length: FREE_WORK_QUESTION_COUNT }, (_, index) => (
              <th key={`free-work-head-${index + 1}`} className={`${head} z-20 px-1 text-center`}>
                Sual {index + 1}
              </th>
            ))}
            <th className={`${head} z-20 px-2 text-center`}>Ümumi bal <span className="mt-0.5 block text-xs font-medium text-slate-600">bal yazın və Enter basın</span></th>
          </tr>
        </thead>
        <tbody>
          {students.map((student, index) => {
            const answers = answersById[student.id] || createEmptyFreeWorkAnswers();
            const quickInvalid = answersFromTotal(quickById[student.id]) === 'invalid';
            const jumped = jumpStudentId === String(student.id);
            // Zebra and hover as in the lesson grid, so a row is easy to follow across the wide table.
            const rowBackground = jumped ? 'bg-brand-muted' : index % 2 ? 'bg-slate-100' : 'bg-white';
            const stickyBackground = jumped ? rowBackground : `${rowBackground} group-hover:bg-slate-200`;
            return (
              <tr key={student.id} id={`journal-student-${student.id}`} style={{ height: heightOf(index) }} className={`group ${rowBackground} ${jumped ? '' : 'hover:bg-slate-200'}`}>
                <td className={`border-b border-slate-200 px-2 py-0 text-[length:var(--jr-font-sm)] text-meta sm:sticky sm:left-0 sm:z-10 sm:px-3 ${jumped ? 'shadow-[inset_3px_0_0_var(--color-brand)]' : ''} ${stickyBackground}`}>{index + 1}</td>
                <td className={`sticky left-0 z-10 truncate border-b border-r border-slate-200 border-r-slate-300 px-3 py-0 text-slate-900 sm:left-[var(--jr-no)] ${stickyBackground}`}>{student.surname} {student.name}</td>
                {answers.map((answer, answerIndex) => (
                  <td key={`${student.id}-free-work-${answerIndex + 1}`} className="border-b border-slate-200 px-1 py-0 text-center">
                    <input
                      id={`journal-free-work-${student.id}-${answerIndex + 1}`}
                      aria-label={`${student.surname} ${student.name}: sərbəst iş üzrə ${ordinal(answerIndex + 1)} sualın balı (0 və ya 1)`}
                      type="number"
                      disabled={disabled}
                      min="0"
                      max="1"
                      step="1"
                      value={answer}
                      onChange={(event) => onAnswerChange(student.id, answerIndex, event.target.value)}
                      className="mx-auto block h-[var(--jr-ctl)] w-12 rounded-lg border border-input bg-white px-1 py-0 text-center text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring disabled:border-slate-200 disabled:bg-slate-100 disabled:text-meta"
                      // A dash, not a grey "0": an empty box is no answer (a cadet with only empty boxes
                      // has not handed the work in), while a typed 0 is saved as a score.
                      placeholder="–"
                    />
                  </td>
                ))}
                <td className="border-b border-slate-200 px-2 py-0 text-center">
                  <input
                    aria-label={`${student.surname} ${student.name}: sürətli sərbəst iş balı, 0-dan 10-a qədər, Enter ilə bölüşdür`}
                    type="number"
                    disabled={disabled}
                    min="0"
                    max={FREE_WORK_QUESTION_COUNT}
                    step="1"
                    value={quickById[student.id] ?? freeWorkQuickValue(answers)}
                    onChange={(event) => onQuickChange(student.id, event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return;
                      event.preventDefault();
                      onQuickApply(student.id);
                    }}
                    onBlur={() => onQuickApply(student.id)}
                    aria-invalid={quickInvalid}
                    title={quickInvalid ? `0-dan ${FREE_WORK_QUESTION_COUNT}-a qədər tam ədəd yazın` : undefined}
                    placeholder="–"
                    className={`mx-auto block h-[var(--jr-ctl)] w-20 rounded-xl border bg-white px-2 py-0 text-center text-[length:var(--jr-font)] font-semibold text-slate-900 shadow-sm outline-hidden placeholder:font-normal placeholder:text-meta focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:border-slate-200 disabled:bg-slate-100 disabled:text-meta ${
                      quickInvalid ? 'border-danger' : 'border-input hover:border-slate-600 focus-visible:border-ring'
                    }`}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// The narrowest a past lesson column gets before the grid scrolls sideways (the widest mark,
// "Ezam.", still fits; the date drops its year), and the width of the editable column of the
// chosen date (from the sm breakpoint up; phones use 136 px: keep it in step with the grid's classes).
const HISTORY_DATE_COLUMN_MIN_WIDTH = 64;
export const CURRENT_DATE_COLUMN_WIDTH = 168;

// A past lesson's date in its column head: the year goes when the column is too narrow for it
// (the page buttons above the grid show the year).
function PastLessonDate({ date }: { date: string }) {
  const label = formatDisplayDate(date);
  const yearAt = label.lastIndexOf('.');
  return (
    <span className="@container block">
      <span className="whitespace-nowrap">{label.slice(0, yearAt)}<span className="@max-[62px]:hidden">{label.slice(yearAt)}</span></span>
    </span>
  );
}

// The horizontal scroll that puts the chosen lesson's column, or the newest lesson's on a day
// without one, at the grid's right edge. Measured from the column after it: the chosen column
// sticks to the right edge while the grid scrolls, so its own box does not show where it sits.
function alignedScrollLeft(box: HTMLElement) {
  const heads = [...box.querySelectorAll<HTMLElement>('thead th[data-lesson-slot]')];
  const dated = heads.filter((head) => head.dataset.date);
  const target = dated.find((head) => head.dataset.current !== undefined) || dated[dated.length - 1];
  if (!target) return 0;
  const next = heads[heads.indexOf(target) + 1];
  const right = next ? next.getBoundingClientRect().left - box.getBoundingClientRect().left + box.scrollLeft : box.scrollWidth;
  return Math.max(0, Math.min(box.scrollWidth - box.clientWidth, Math.round(right - box.clientWidth)));
}

// A past lesson's cell is coloured by what it shows: a failing grade (0–4) in red, a passing one in
// ink, "İE" quietly, QB as a red chip, the other absences as an outlined chip, nothing as a dash.
function pastCellTone(grade: number | null, status: string | undefined) {
  if (grade !== null) return Number(grade) < 5 ? 'font-bold text-danger' : 'font-semibold text-slate-900';
  if (!status) return 'text-meta';
  if (status === 'iştirak edir') return 'font-normal text-slate-600';
  if (status === 'qayıb') return 'border border-danger bg-danger-soft font-bold text-danger';
  return 'border border-slate-400 bg-white font-semibold text-slate-700';
}

// Today's select follows the same rules, and keeps them once the day is saved and the select is
// locked (disabled): a failing grade and QB stay red, the other absences outlined; the rest of a
// locked select turns grey. The disabled: classes replace the select's own grey disabled look.
function currentCellTone(value: string) {
  const locked = 'disabled:border-slate-200 disabled:bg-slate-100';
  if (value === '') return `border-input bg-white font-normal text-meta ${locked}`;
  if (value === 'qayıb') return 'border-danger bg-danger-soft font-bold text-danger hover:border-danger disabled:border-danger disabled:bg-danger-soft disabled:text-danger';
  if (value === 'iştirak edir') return `border-input bg-white font-normal text-slate-600 ${locked} disabled:text-slate-600`;
  if (/^\d+$/.test(value)) {
    return Number(value) < 5
      ? `border-input bg-white font-bold text-danger ${locked} disabled:text-danger`
      : `border-input bg-white font-semibold text-slate-900 ${locked} disabled:text-slate-700`;
  }
  return 'border-input bg-white font-semibold text-slate-700 disabled:border-slate-400 disabled:bg-white disabled:text-slate-700';
}

// Typing in today's column: a digit is a grade ("1" then "0" makes 10), a letter the status that
// begins with it (İ, Q, E, M, X; X again moves on from Xəstə to Xidmət), Backspace clears; Enter and
// the arrows go to the next or previous cadet. Space still opens the list.
export const JOURNAL_KEYS_HINT = 'Klaviatura: rəqəm — qiymət (1 və 0 — 10), İ — iştirak edir, Q — qayıb, E — ezamiyyət, M — məzuniyyət, X — xəstə / xidmət, Backspace — sil; Enter və ↑ ↓ — növbəti kursant';
// How long "1" waits for a "0" to make 10 (and a letter for its repeat): long enough for a teacher
// who looks for the key; a 0 later than that on the same cell is a 0.
const KEY_REPEAT_MS = 5000;

function statusesForLetter(key: string) {
  const letter = key.toLocaleLowerCase('az').replace('ı', 'i');
  return attendanceOptions.filter((option) => option.value.toLocaleLowerCase('az').startsWith(letter));
}

// Precomputed lookups so row cells never linearly scan attendanceOptions or reallocate grade option arrays.
const ATTENDANCE_LABELS = new Map<string, string>(attendanceOptions.map((option) => [option.value, option.label]));
const GRADE_SELECT_OPTIONS = Array.from({ length: 11 }, (_, grade) => String(grade));

// A line of the grid's body: a lecture platoon's heading, or a cadet (numbered within the platoon).
type GridLine =
  | { kind: 'team'; team: number; count: number; open: boolean }
  | { kind: 'student'; student: StudentRow; index: number };

const JournalTeamRow = memo(function JournalTeamRow({
  team,
  count,
  open,
  marked,
  rowHeight,
  columnCount,
  onToggle,
}: {
  team: number;
  count: number;
  open: boolean;
  marked: number;
  rowHeight: number | undefined;
  columnCount: number;
  onToggle: (team: number) => void;
}) {
  return (
    <tr style={{ height: rowHeight }}>
      <td colSpan={columnCount} className="border-y border-slate-300 bg-slate-100 p-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => onToggle(team)}
          // Text the size of the names: the base button style (16 px, line 24 px) would
          // push the line past its fitted row height and the grid would scroll.
          className="sticky left-0 flex h-full w-full max-w-[100vw] items-center gap-2 px-3 text-left text-[length:calc(var(--jr-font)+2px)] font-semibold leading-none text-brand hover:bg-slate-200"
        >
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          {ordinal(team)} taqım
          <span className="font-normal text-meta">· {count} kursant</span>
          {marked > 0 && <span className="font-normal text-slate-700">· bu dərsdə {marked} qeyd</span>}
        </button>
      </td>
    </tr>
  );
});

const JournalStudentRow = memo(function JournalStudentRow({
  student,
  index,
  rowHeight,
  jumped,
  showTeam,
  dateColumns,
  editableDate,
  lockedDate,
  emptySlots,
  attendanceOnly,
  saving,
  journalLocked,
  draftValue,
  gradeIndex,
  attendanceIndex,
  pendingCells,
  onOpenStudent,
  onDraftChange,
  onCellKey,
}: {
  student: StudentRow;
  index: number;
  rowHeight: number | undefined;
  jumped: boolean;
  showTeam: boolean;
  dateColumns: string[];
  editableDate: string;
  lockedDate: string;
  emptySlots: number;
  attendanceOnly: boolean;
  saving: boolean;
  journalLocked: boolean;
  draftValue: string;
  gradeIndex: Map<string, GradeRecord>;
  attendanceIndex: Map<string, AttendanceRecord>;
  pendingCells: Set<string> | undefined;
  onOpenStudent: (student: StudentRow) => void;
  onDraftChange: (studentId: number, value: string) => void;
  onCellKey: (studentId: number, event: KeyboardEvent) => void;
}) {
  // Zebra by the cadet's place in the list (platoon lines sit between the rows).
  const rowBackground = jumped ? 'bg-brand-muted' : index % 2 ? 'bg-slate-100' : 'bg-white';
  // The sticky cells keep the row colour, on hover too.
  const stickyBackground = jumped ? rowBackground : `${rowBackground} group-hover:bg-slate-200`;
  const studentKeyPrefix = `${Number(student.id)}|`;

  return (
    <tr id={`journal-student-${student.id}`} style={{ height: rowHeight }} className={`group ${rowBackground} ${jumped ? '' : 'hover:bg-slate-200'}`}>
      <td className={`border-b border-r border-slate-200 px-2 py-0 text-[length:var(--jr-font-sm)] text-meta sm:sticky sm:left-0 sm:z-20 sm:px-3 ${jumped ? 'shadow-[inset_3px_0_0_var(--color-brand)]' : ''} ${stickyBackground}`}>{index + 1}</td>
      <td className={`sticky left-0 z-20 truncate border-b border-r border-slate-200 border-r-slate-300 px-2 py-0 font-medium text-slate-800 sm:left-[var(--jr-no)] ${stickyBackground}`}>
        {/* Out of the Tab order: Tab goes from one cadet's cell to the next. */}
        <button type="button" tabIndex={-1} className="text-left text-[length:calc(var(--jr-font)+2px)] leading-none hover:underline" onClick={() => onOpenStudent(student)}>{student.surname} {student.name}</button>
        {showTeam && <span title={`${ordinal(student.team)} taqım`} className="ml-1.5 rounded border border-slate-300 bg-slate-100 px-1 py-px align-middle text-xs font-semibold leading-none text-slate-700">T{student.team}</span>}
      </td>
      {dateColumns.map((date) => {
        const isCurrentDate = date === editableDate;
        const lockedColumn = date === lockedDate;
        const cellKey = `${studentKeyPrefix}${date}`;
        const gradeRecord = gradeIndex.get(cellKey);
        const attendanceRecord = attendanceIndex.get(cellKey);
        const gradeLocked = isGradeLocked(gradeRecord ?? null);
        const cellLocked = gradeLocked || Boolean(attendanceRecord?.lockedAt) || journalLocked;
        const pending = pendingCells?.has(`${date}|${student.id}`);
        const draftLabel = draftValue ? ATTENDANCE_LABELS.get(draftValue) || draftValue : '';
        return (
          <td
            key={`${student.id}-${date}`}
            className={`border-b border-r px-1.5 py-0 text-center ${isCurrentDate ? 'border-l-2 border-l-brand border-b-brand-soft bg-brand-muted sm:sticky sm:right-0 sm:z-10 sm:shadow-[-6px_0_10px_-9px_rgba(15,23,42,0.45)]' : lockedColumn ? 'border-slate-200 bg-brand-soft' : 'border-slate-200'}`}
          >
            {lockedColumn ? (
              // The saved lesson reads like the lessons before it; it changes through a correction request.
              <span
                id={`journal-grade-${student.id}-${date}`}
                data-value={draftValue}
                aria-disabled="true"
                aria-label={`${student.surname} ${student.name}: ${draftLabel || 'qeyd yoxdur'} (yadda saxlanılıb)`}
                title={pending ? 'Düzəliş sorğusu təsdiq gözləyir' : 'Yadda saxlanılıb. Dəyişiklik üçün düzəliş sorğusu göndərin.'}
                className={`relative inline-flex min-w-[36px] items-center justify-center rounded-md px-1.5 py-0 text-[length:var(--jr-font-sm)] ${pastCellTone(/^\d+$/.test(draftValue) ? Number(draftValue) : null, /^\d+$/.test(draftValue) ? undefined : draftValue || undefined)}`}
              >
                {/^\d+$/.test(draftValue) ? draftValue : draftValue ? shortAttendance(draftValue) : '-'}
                {pending && <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-warning" />}
              </span>
            ) : isCurrentDate && cellLocked ? (
              // A saved cell is a value, not a list: it changes through a correction request.
              <span
                id={`journal-grade-${student.id}-${date}`}
                data-value={draftValue}
                aria-disabled="true"
                aria-label={`${student.surname} ${student.name}: ${draftLabel || 'qeyd yoxdur'} (yadda saxlanılıb)`}
                title="Yadda saxlanılıb. Dəyişiklik üçün düzəliş sorğusu göndərin."
                className={`inline-flex min-w-[36px] items-center justify-center gap-1 rounded-md px-1.5 py-0 text-[length:var(--jr-font)] ${pastCellTone(/^\d+$/.test(draftValue) ? Number(draftValue) : null, /^\d+$/.test(draftValue) ? undefined : draftValue || undefined)}`}
              >
                {/^\d+$/.test(draftValue) ? draftValue : draftLabel || '—'}
                {pending && <span className="h-1.5 w-1.5 rounded-full bg-warning" title="Düzəliş sorğusu təsdiq gözləyir" />}
              </span>
            ) : isCurrentDate ? (
              <div className="flex items-center justify-center gap-1" onKeyDownCapture={(event) => onCellKey(student.id, event)}>
                <span aria-hidden="true" className="hidden w-5 shrink-0 text-right text-[length:var(--jr-font-sm)] font-semibold tabular-nums text-meta sm:block">{index + 1}</span>
                <Select
                  id={`journal-grade-${student.id}-${date}`}
                  aria-label={`${student.surname} ${student.name}: ${attendanceOnly ? 'davamiyyət statusu' : 'qiymət və ya davamiyyət statusu'}`}
                  value={draftValue}
                  onChange={(event) => onDraftChange(student.id, event.target.value)}
                  disabled={saving}
                  className={`select-grid h-[var(--jr-ctl)] w-full max-w-[128px] min-w-0 flex-nowrap whitespace-nowrap rounded-md border px-2 py-0 text-[length:var(--jr-font)] shadow-none [&_svg]:h-3 [&_svg]:w-3 ${currentCellTone(draftValue)}`}
                >
                  <option value="">—</option>
                  {!attendanceOnly && GRADE_SELECT_OPTIONS.map((grade) => <option key={grade} value={grade}>{grade}</option>)}
                  {attendanceOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </Select>
              </div>
            ) : (
              <span
                className={`relative inline-flex min-w-[36px] items-center justify-center rounded-md px-1.5 py-0 text-[length:var(--jr-font-sm)] ${pastCellTone(gradeRecord && !attendanceOnly ? gradeRecord.grade : null, attendanceRecord?.status)}`}
                title={pending ? 'Düzəliş sorğusu təsdiq gözləyir' : undefined}
              >
                {gradeRecord && !attendanceOnly ? gradeRecord.grade : attendanceRecord?.status ? shortAttendance(attendanceRecord.status) : '-'}
                {pending && <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-warning" aria-label="Düzəliş sorğusu gözləyir" />}
              </span>
            )}
          </td>
        );
      })}
      {Array.from({ length: emptySlots }, (_, emptyIndex) => <td key={`empty-${emptyIndex}`} aria-hidden="true" className="border-b border-r border-slate-200 p-0" />)}
    </tr>
  );
});

export function JournalMatrixTable({
  students, jumpStudentId, dateColumns, selectedDate, grades, attendance, drafts,
  saving, journalLocked, readOnly = false, onOpenStudent, onDraftChange, attendanceOnly = false, showTeam = false, onMarkBlankPresent,
  slotCount = 0, topics = {}, unfilledDates, onOpenDate, pendingCells,
}: RowLayout & {
  dateColumns: string[];
  /** The MTP topic of a lesson day ("Mövzu 3.1"): its number shows under the date. */
  topics?: Record<string, string>;
  /** The lesson places of a page: the dates fill the first ones, the rest are empty columns. */
  slotCount?: number;
  selectedDate: string;
  /** Not used: the table sizes its columns itself (see below). */
  minWidth?: number;
  grades: GradeRecord[];
  attendance: AttendanceRecord[];
  drafts: Record<number, string>;
  saving: boolean;
  journalLocked: boolean;
  /** Inspectors and leadership: every column is shown as saved, nothing is entered. */
  readOnly?: boolean;
  /** Held lessons of this journal with nothing saved: their heads are marked and open the lesson. */
  unfilledDates?: Set<string>;
  onOpenDate?: (date: string) => void;
  /** "date|studentId" of cells with a correction request waiting for approval. */
  pendingCells?: Set<string>;
  onOpenStudent: (student: StudentRow) => void;
  onDraftChange: (studentId: number, value: string) => void;
  /** Fills every empty cell of the editable column with "iştirak edir". */
  onMarkBlankPresent?: () => void;
  /** A lecture: attendance only, no grades. */
  attendanceOnly?: boolean;
  /** Several platoons on one page (a lecture's birləşmə): each platoon is a line that opens and
   *  closes its cadets on a click. Saving covers every cadet, folded or not. */
  showTeam?: boolean;
}) {
  const gradeIndex = useMemo(() => {
    const map = new Map<string, GradeRecord>();
    for (const item of grades) {
      if (String(item.note?.entryType || '') === 'free-work') continue;
      const key = `${Number(item.studentId)}|${item.date}`;
      if (!map.has(key)) map.set(key, item);
    }
    return map;
  }, [grades]);

  const attendanceIndex = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const item of attendance) {
      const key = `${Number(item.studentId)}|${item.date}`;
      if (!map.has(key)) map.set(key, item);
    }
    return map;
  }, [attendance]);

  const teams = useMemo(
    () => [...new Set(students.map((student) => Number(student.team)))].sort((a, b) => a - b),
    [students],
  );
  const teamsKey = teams.join(',');
  const [openTeams, setOpenTeams] = useState<Set<number>>(() => new Set());
  const toggleTeam = useCallback((team: number) => setOpenTeams((current) => {
    const next = new Set(current);
    if (next.has(team)) next.delete(team);
    else next.add(team);
    return next;
  }), []);
  const jumpedTeam = useMemo(
    () => students.find((student) => String(student.id) === jumpStudentId)?.team,
    [students, jumpStudentId],
  );
  const lines: GridLine[] = useMemo(() => {
    if (!showTeam) return students.map((student, index) => ({ kind: 'student' as const, student, index }));
    const byTeam = new Map<number, StudentRow[]>();
    for (const student of students) {
      const team = Number(student.team);
      const list = byTeam.get(team);
      if (list) list.push(student);
      else byTeam.set(team, [student]);
    }
    return teams.flatMap((team) => {
      const teamStudents = byTeam.get(team) || [];
      const open = openTeams.has(team);
      return [
        { kind: 'team' as const, team, count: teamStudents.length, open },
        ...(open ? teamStudents.map((student, index) => ({ kind: 'student' as const, student, index })) : []),
      ];
    });
  }, [showTeam, teams, students, openTeams]);
  const { ref, style, minRow, heightOf } = useFitRows(lines.length);

  const lastKey = useRef<{ key: string; at: number; studentId: number } | null>(null);
  const editableIds = useMemo(
    () => lines.flatMap((line) => (line.kind === 'student' ? [line.student.id] : [])),
    [lines],
  );
  const draftsRef = useRef(drafts);
  const editableIdsRef = useRef(editableIds);
  useLayoutEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);
  useLayoutEffect(() => {
    editableIdsRef.current = editableIds;
  }, [editableIds]);

  const focusCell = useCallback((studentId: number, step: number) => {
    const ids = editableIdsRef.current;
    // The next cadet whose cell takes input (a locked cell is plain text and is passed over).
    for (let position = ids.indexOf(studentId) + step; position >= 0 && position < ids.length; position += step) {
      const target = document.getElementById(`journal-grade-${ids[position]}-${selectedDate}`);
      if (target && target.tagName === 'BUTTON' && !(target as HTMLButtonElement).disabled) {
        target.focus();
        return;
      }
    }
  }, [selectedDate]);
  const onCellKey = useCallback((studentId: number, event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const { key } = event;
    const now = Date.now();
    const last = lastKey.current && lastKey.current.studentId === studentId && now - lastKey.current.at < KEY_REPEAT_MS ? lastKey.current : null;
    let handled = true;
    if (key === 'Enter' || key === 'ArrowDown') focusCell(studentId, 1);
    else if (key === 'ArrowUp') focusCell(studentId, -1);
    else if (key === 'Backspace' || key === 'Delete') onDraftChange(studentId, '');
    else if (/^[0-9]$/.test(key) && !attendanceOnly) {
      const value = last?.key === '1' && key === '0' ? '10' : key;
      onDraftChange(studentId, value);
      lastKey.current = { key: value === '10' ? '' : key, at: now, studentId };
      event.preventDefault();
      event.stopPropagation();
      return;
    } else if (key.length === 1 && statusesForLetter(key).length) {
      const matches = statusesForLetter(key);
      const letter = key.toLocaleLowerCase('az');
      const current = matches.findIndex((option) => option.value === draftsRef.current[studentId]);
      const next = last?.key === letter && current >= 0 ? matches[(current + 1) % matches.length] : matches[0];
      onDraftChange(studentId, next.value);
      lastKey.current = { key: letter, at: now, studentId };
    } else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, [focusCell, attendanceOnly, onDraftChange]);

  // The platoons a lecture opens with: all of them when every cadet fits on the screen, otherwise
  // the first one, or the platoon of a cadet opened from a warning. So the grid is in use from the
  // start instead of four folded lines over an empty box. Chosen again only for another birləşmə,
  // so the platoons the teacher opened stay open.
  const studentCount = students.length;
  useLayoutEffect(() => {
    if (!showTeam) return;
    const lectureTeams = teamsKey ? teamsKey.split(',').map(Number) : [];
    const box = ref.current;
    const space = box ? box.clientHeight - (box.querySelector('thead')?.getBoundingClientRect().height ?? 0) : 0;
    const fitsAll = (lectureTeams.length + studentCount) * minRow <= space;
    setOpenTeams(new Set(jumpedTeam !== undefined ? [Number(jumpedTeam)] : fitsAll ? lectureTeams : lectureTeams.slice(0, 1)));
  }, [showTeam, teamsKey, studentCount, minRow, jumpedTeam, ref]);

  // The newest lessons are the ones a teacher checks: where the grid has to scroll sideways, it
  // opens with today's column (or the newest lesson's) at its right edge, the lessons before it to
  // its left and empty places after it off-screen, and stays there while the window or the zoom
  // changes, until the teacher scrolls elsewhere.
  const datesKey = dateColumns.join(',');
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    pinned.current = true;
    box.scrollLeft = alignedScrollLeft(box);
  }, [datesKey, ref]);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const onScroll = () => {
      pinned.current = Math.abs(box.scrollLeft - alignedScrollLeft(box)) <= 2;
    };
    const observer = new ResizeObserver(() => {
      if (pinned.current) box.scrollLeft = alignedScrollLeft(box);
    });
    box.addEventListener('scroll', onScroll, { passive: true });
    observer.observe(box);
    return () => {
      box.removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }, [ref]);

  // A page always shows all its lesson places, so the grid fills the width evenly: the past lessons
  // and the empty places of lessons still to come share what the number, the name and the wider
  // editable column leave, down to a minimum below which the grid scrolls sideways.
  // The chosen lesson's column takes input while it is open; once saved it is a lesson column like
  // the others, only tinted blue, with a lock.
  const editableDate = !readOnly && !journalLocked ? selectedDate : '';
  const lockedDate = !readOnly && journalLocked ? selectedDate : '';
  const emptySlots = Math.max(0, slotCount - dateColumns.length);
  const hasCurrent = dateColumns.includes(editableDate);
  const sharedColumns = dateColumns.length - (hasCurrent ? 1 : 0) + emptySlots;
  const minWidth = `calc(var(--jr-no) + var(--jr-name) + ${sharedColumns * HISTORY_DATE_COLUMN_MIN_WIDTH}px + ${hasCurrent ? 'var(--jr-now)' : '0px'})`;
  const columnCount = 2 + dateColumns.length + emptySlots;
  const blankCount = useMemo(
    () => students.filter((student) => !drafts[student.id]).length,
    [students, drafts],
  );
  const showMarkBlank = Boolean(onMarkBlankPresent) && !saving && !journalLocked && !readOnly && blankCount > 0;
  // Today's marks other than "iştirak edir" of a folded platoon, so nothing marked is hidden.
  const markedByTeam = useMemo(() => {
    const counts = new Map<number, number>();
    if (!showTeam) return counts;
    for (const student of students) {
      const value = drafts[student.id];
      if (!value || value === 'iştirak edir') continue;
      const team = Number(student.team);
      counts.set(team, (counts.get(team) || 0) + 1);
    }
    return counts;
  }, [showTeam, students, drafts]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={ref} style={style} className={BOX_CLASS}>
        <table
          className={`w-full table-fixed border-separate border-spacing-0 text-[length:var(--jr-font)] leading-tight ${LEAD_COLUMNS} [--jr-now:136px] sm:[--jr-now:168px]`}
          style={{ minWidth }}
        >
          <colgroup>
            <col className="w-[var(--jr-no)]" />
            <col className="w-[var(--jr-name)]" />
            {dateColumns.map((date) => (date === editableDate ? <col key={date} className="w-[var(--jr-now)]" /> : <col key={date} />))}
            {Array.from({ length: emptySlots }, (_, index) => <col key={`empty-${index}`} />)}
          </colgroup>
          <thead className="text-slate-700">
            <tr>
              <th className="sticky top-0 z-30 border-b border-r border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold sm:left-0 sm:px-3">№</th>
              <th className="sticky left-0 top-0 z-30 border-b border-r border-slate-300 bg-slate-100 px-3 py-1.5 text-left text-xs font-semibold sm:left-[var(--jr-no)]">Soyad Ad</th>
              {dateColumns.map((date) => (date === lockedDate ? (
                <th
                  key={date}
                  data-lesson-slot=""
                  data-date={date}
                  data-current=""
                  className="sticky top-0 z-20 border-b border-r border-brand-muted bg-brand-muted px-1 py-1 text-center text-xs font-semibold text-brand"
                >
                  <PastLessonDate date={date} />
                  {/* The lock under the date, beside the topic: the date keeps the whole width. */}
                  <span className="mt-0.5 flex items-center justify-center gap-1 text-[10px] font-medium leading-tight" data-testid="journal-locked" title="Yadda saxlanılıb və bağlanıb">
                    <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                    <span className="sr-only">Bağlıdır</span>
                    {topics[date] && <span title={topics[date]}>{topics[date].replace(/^Mövzu\s/u, 'M ').replace(/^Kollokvium\s/u, 'K ')}</span>}
                  </span>
                </th>
              ) : date === editableDate ? (
                <th
                  key={date}
                  data-lesson-slot=""
                  data-date={date}
                  data-current=""
                  className="sticky top-0 z-20 border-b border-r border-brand bg-brand px-2 py-1 text-center text-xs font-semibold text-white sm:right-0 sm:z-30 sm:shadow-[-5px_0_12px_-8px_rgba(15,23,42,0.5)]"
                >
                  <span className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
                    {formatDisplayDate(date)}
                    {topics[date] && <span className="rounded bg-white/15 px-1.5 py-px text-[11px] font-semibold" data-testid="journal-topic">{topics[date]}</span>}
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-200" title={JOURNAL_KEYS_HINT} data-testid="journal-filled-count">
                      <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />{students.length - blankCount}/{students.length}
                      <span className="sr-only">kursant qeyd olunub. {JOURNAL_KEYS_HINT}</span>
                    </span>
                    {showMarkBlank && (
                      <button
                        type="button"
                        onClick={onMarkBlankPresent}
                        title="Heç nə seçilməyən kursantlara «İştirak edir» yazılsın"
                        className="h-8 shrink-0 rounded-md border border-white/30 px-2 text-[13px] font-semibold leading-none text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring-on-dark"
                      >
                        Boşlara İE
                      </button>
                    )}
                  </span>
                </th>
              ) : (
                <th
                  key={date}
                  data-lesson-slot=""
                  data-date={date}
                  data-unfilled={unfilledDates?.has(date) ? '' : undefined}
                  className={`sticky top-0 z-20 border-b border-r px-1 py-1 text-center text-xs font-semibold ${unfilledDates?.has(date) ? 'border-warning-border bg-warning-soft text-warning-strong' : 'border-slate-300 bg-slate-100 text-slate-700'}`}
                >
                  {unfilledDates?.has(date) && onOpenDate ? (
                    // A held lesson with nothing saved: the head opens it to be filled in.
                    // The head's own type, not the base button's (16 px): the date reads like its neighbours'.
                    <button type="button" onClick={() => onOpenDate(date)} title="Bu dərsin jurnalı doldurulmayıb: aç və doldur" className="w-full rounded text-xs font-semibold leading-tight hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring">
                      <PastLessonDate date={date} />
                      <span className="mt-0.5 block text-[10px] font-bold leading-tight">Doldur</span>
                    </button>
                  ) : (
                    <>
                      <PastLessonDate date={date} />
                      {topics[date] && <span className="mt-0.5 block text-[10px] font-medium leading-tight text-slate-600" title={topics[date]}>{topics[date].replace(/^Mövzu\s/u, 'M ').replace(/^Kollokvium\s/u, 'K ')}</span>}
                    </>
                  )}
                </th>
              )))}
              {/* The places of lessons still to come on this page: no date until the lesson is held. */}
              {Array.from({ length: emptySlots }, (_, index) => (
                <th key={`empty-${index}`} data-lesson-slot="" aria-hidden="true" className="sticky top-0 z-20 border-b border-r border-slate-300 bg-slate-100 p-0" />
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((line, position) => {
              if (line.kind === 'team') {
                return (
                  <JournalTeamRow
                    key={`team-${line.team}`}
                    team={line.team}
                    count={line.count}
                    open={line.open}
                    marked={markedByTeam.get(line.team) || 0}
                    rowHeight={heightOf(position)}
                    columnCount={columnCount}
                    onToggle={toggleTeam}
                  />
                );
              }
              const { student, index } = line;
              return (
                <JournalStudentRow
                  key={student.id}
                  student={student}
                  index={index}
                  rowHeight={heightOf(position)}
                  jumped={jumpStudentId === String(student.id)}
                  showTeam={showTeam}
                  dateColumns={dateColumns}
                  editableDate={editableDate}
                  lockedDate={lockedDate}
                  emptySlots={emptySlots}
                  attendanceOnly={attendanceOnly}
                  saving={saving}
                  journalLocked={journalLocked}
                  draftValue={drafts[student.id] || ''}
                  gradeIndex={gradeIndex}
                  attendanceIndex={attendanceIndex}
                  pendingCells={pendingCells}
                  onOpenStudent={onOpenStudent}
                  onDraftChange={onDraftChange}
                  onCellKey={onCellKey}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
