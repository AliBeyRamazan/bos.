// Course, lesson-type, platoon (or birləşmə) and subject pickers of the journal, in that order: the
// kind of lesson comes first, since a lecture is read to a birləşmə and the other kinds to one
// platoon. Each choice is reported to the screen, which asks about unsaved marks and resets the
// levels below.
import type { KeyboardEvent, PointerEvent } from 'react';
import { ChevronUp } from 'lucide-react';
import { Select } from '@/app/components/ui/select';
import { ordinal } from '@backend/services/ordinals';

// The journal of a lecture keeps attendance only; seminar, practice and kollokvium carry grades.
export type LessonType = 'lecture' | 'seminar' | 'practice' | 'kollokvium' | 'free-work';

// A teacher works with two kinds of lessons, a lecture and a seminar: the timetable's practice and
// kollokvium lessons read as seminars (their records keep the timetable's kind underneath, so the
// server's checks and the warnings still match the timetable).
export const LESSON_TYPE_LABELS: Record<LessonType, string> = {
  lecture: 'Mühazirə',
  seminar: 'Seminar',
  practice: 'Seminar',
  kollokvium: 'Seminar',
  'free-work': 'Sərbəst işlər',
};
const PICKER_TYPES: LessonType[] = ['seminar', 'lecture', 'free-work'];

// The label a teacher sees for a lesson of the timetable.
export function teacherKindLabel(kind: string | null | undefined) {
  return kind === 'lecture' ? 'Mühazirə' : 'Seminar';
}

// The list reports a change only. Picking the value already shown again is caught from the option's
// own events, which React passes up through the list's portal: the screen then goes back to today's
// lesson of these filters.
function reselectHandlers(value: string, onReselect?: () => void) {
  if (!onReselect || !value) return {};
  const pickedValue = (target: EventTarget) => (target instanceof Element ? target.closest('[role="option"]')?.getAttribute('data-value') : null);
  return {
    onPointerUp: (event: PointerEvent) => {
      if (pickedValue(event.target) === value) onReselect();
    },
    onKeyDown: (event: KeyboardEvent) => {
      if ((event.key === 'Enter' || event.key === ' ') && pickedValue(event.target) === value) onReselect();
    },
  };
}

export function JournalFilters({
  course, team, subject, lessonType, courseOptions, teamOptions, subjectOptions, saving, canCollapse, onCollapse,
  onCourseChange, onTeamChange, onSubjectChange, onLessonTypeChange, onReselect,
}: {
  course: string;
  team: string;
  subject: string;
  lessonType: LessonType;
  courseOptions: string[];
  /** Platoons, or birləşmə groups in lecture mode (value: the group's first platoon). */
  teamOptions: Array<{ value: string; label: string }>;
  subjectOptions: string[];
  saving: boolean;
  canCollapse: boolean;
  onCollapse: () => void;
  onCourseChange: (value: string) => void;
  onTeamChange: (value: string) => void;
  onSubjectChange: (value: string) => void;
  onLessonTypeChange: (value: LessonType) => void;
  /** The course, platoon or subject already chosen was picked again. */
  onReselect?: () => void;
}) {
  return (
    <div className="mb-0.5 shrink-0 rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
      {canCollapse && (
        <div className="mb-1 flex justify-end">
          <button
            type="button"
            aria-label="Yığ: seçimləri gizlət"
            onClick={onCollapse}
            className="inline-flex min-h-8 items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <ChevronUp className="h-3.5 w-3.5" /> Yığ
          </button>
        </div>
      )}
      <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
        <div {...reselectHandlers(course, onReselect)}>
          <label htmlFor="journal-course" className="mb-1 block text-xs font-medium text-slate-800">Kurs</label>
          <Select id="journal-course" value={course} disabled={saving} onChange={(event) => onCourseChange(event.target.value)} className="w-full rounded-lg border border-input px-3 py-2">
            <option value="">Kurs seçin</option>
            {courseOptions.map((option) => <option key={option} value={option}>{ordinal(option)} kurs</option>)}
          </Select>
        </div>
        <div>
          <label htmlFor="journal-date" className="mb-1 block text-xs font-medium text-slate-800">Dərs növü</label>
          <Select id="journal-date" value={lessonType === 'practice' || lessonType === 'kollokvium' ? 'seminar' : lessonType} onChange={(event) => onLessonTypeChange(event.target.value as LessonType)} className="w-full rounded-lg border border-input px-3 py-2" disabled={!course || saving}>
            {PICKER_TYPES.map((value) => (
              <option key={value} value={value}>{LESSON_TYPE_LABELS[value]}</option>
            ))}
          </Select>
        </div>
        <div {...reselectHandlers(team, onReselect)}>
          <label htmlFor="journal-team" className="mb-1 block text-xs font-medium text-slate-800">{lessonType === 'lecture' ? 'Birləşmə' : 'Taqım'}</label>
          <Select id="journal-team" value={team} onChange={(event) => onTeamChange(event.target.value)} className={`${lessonType === 'lecture' ? '' : 'select-grid '}w-full rounded-lg border border-input px-3 py-2`} disabled={!course || saving}>
            <option value="">{lessonType === 'lecture' ? 'Birləşmə seçin' : 'Taqım seçin'}</option>
            {teamOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
        </div>
        <div {...reselectHandlers(subject, onReselect)}>
          <label htmlFor="journal-subject" className="mb-1 block text-xs font-medium text-slate-800">Fənn</label>
          <Select id="journal-subject" value={subject} onChange={(event) => onSubjectChange(event.target.value)} className="w-full rounded-lg border border-input px-3 py-2" disabled={!team || saving}>
            <option value="">Fənn seçin</option>
            {subjectOptions.map((option) => <option key={option} value={option}>{option}</option>)}
          </Select>
        </div>
      </div>
    </div>
  );
}
