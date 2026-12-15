// Which courses and platoons an account looks after, picked instead of typed: a course's chip takes
// the whole course (platoons added later included), its platoons can be taken one by one instead.
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { ordinal } from '@backend/services/ordinals';

export type Assignment = { course: number; team: number };

const chip = (active: boolean) =>
  `rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${active ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50'}`;

export function assignmentText(value: Assignment[]) {
  if (value.length === 0) return 'Təhkim yoxdur';
  const byCourse = new Map<number, number[]>();
  for (const item of value) byCourse.set(item.course, [...(byCourse.get(item.course) || []), item.team]);
  return [...byCourse].sort(([a], [b]) => a - b).map(([course, teams]) =>
    teams.includes(0) ? `${ordinal(course)} kurs (bütün taqımlar)` : `${ordinal(course)} kurs: ${teams.sort((a, b) => a - b).map(ordinal).join(', ')} taqım`
  ).join('; ');
}

export function CourseAssignment({ value, onChange, courses, disabled = false }: {
  value: Assignment[];
  onChange: (value: Assignment[]) => void;
  courses: Array<{ course: number; teams: number[] }>;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const whole = (course: number) => value.some((item) => item.course === course && item.team === 0);
  const hasTeam = (course: number, team: number) => value.some((item) => item.course === course && item.team === team);
  const toggleCourse = (course: number) => {
    const rest = value.filter((item) => item.course !== course);
    onChange(whole(course) ? rest : [...rest, { course, team: 0 }].sort((a, b) => a.course - b.course || a.team - b.team));
  };
  const toggleTeam = (course: number, team: number) => {
    const rest = value.filter((item) => !(item.course === course && (item.team === team || item.team === 0)));
    onChange(hasTeam(course, team) ? rest : [...rest, { course, team }].sort((a, b) => a.course - b.course || a.team - b.team));
  };
  return (
    <div className="space-y-2" data-testid="course-assignment">
      <div className="flex flex-wrap gap-2">
        {courses.map(({ course, teams }) => {
          const picked = value.filter((item) => item.course === course && item.team !== 0).length;
          return (
            <span key={course} className="inline-flex items-center gap-1">
              <button type="button" disabled={disabled} aria-pressed={whole(course)} onClick={() => toggleCourse(course)} className={chip(whole(course))} data-testid={`assign-course-${course}`}>
                {ordinal(course)} kurs{picked > 0 ? ` · ${picked} taqım` : ''}
              </button>
              {teams.length > 0 && (
                <button type="button" disabled={disabled} aria-expanded={open === course} aria-label={`${ordinal(course)} kursun taqımları`} onClick={() => setOpen(open === course ? null : course)} className="rounded-full border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-50">
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open === course ? 'rotate-180' : ''}`} />
                </button>
              )}
            </span>
          );
        })}
      </div>
      {open !== null && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
          <p className="mb-1.5 text-[11px] text-slate-600">{whole(open) ? `${ordinal(open)} kursun hamısı seçilib; bir taqım seçsəniz, yalnız seçilən taqımlar qalır.` : `${ordinal(open)} kursun taqımları:`}</p>
          <div className="flex flex-wrap gap-1.5">
            {(courses.find((item) => item.course === open)?.teams || []).map((team) => (
              <button key={team} type="button" disabled={disabled} aria-pressed={hasTeam(open, team)} onClick={() => toggleTeam(open, team)} className={chip(hasTeam(open, team))}>
                {team}
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="text-xs text-slate-600">{assignmentText(value)}</p>
    </div>
  );
}
