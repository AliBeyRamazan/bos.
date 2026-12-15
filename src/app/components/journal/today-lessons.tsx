// "Bu gün": the teacher's lessons of the day by time, the one going on now marked, each opening its
// journal with one click. Shown in the journal's header and on its empty page.
import { useEffect, useRef, useState } from 'react';
import { CalendarClock, ChevronDown } from 'lucide-react';
import type { ScheduleEntry } from '@/app/components/schedule-upload';
import { teacherKindLabel } from '@/app/components/journal/journal-filters';
import { ordinal } from '@backend/services/ordinals';

export type TodayLesson = ScheduleEntry & { place: string };

export function lessonState(lesson: ScheduleEntry, now: string) {
  if (lesson.startTime && lesson.endTime && lesson.startTime <= now && now < lesson.endTime) return 'now';
  if (lesson.endTime && lesson.endTime <= now) return 'held';
  return 'coming';
}

// "1-ci kurs, 5-ci taqım", or the birləşmə of a lecture.
export function lessonPlace(lesson: ScheduleEntry, lectureGroup?: string) {
  return `${ordinal(lesson.course)} kurs, ${lesson.lessonKind === 'lecture' && lectureGroup ? `birləşmə ${lectureGroup}` : `${ordinal(lesson.team)} taqım`}`;
}

export function TodayLessonsList({ lessons, now, openKey, onOpen }: { lessons: TodayLesson[]; now: string; openKey?: string; onOpen: (lesson: TodayLesson) => void }) {
  return (
    <ul className="space-y-1" data-testid="today-lessons">
      {lessons.map((lesson) => {
        const state = lessonState(lesson, now);
        const key = `${lesson.course}|${lesson.team}|${lesson.subject}|${lesson.date}`;
        const open = key === openKey;
        return (
          <li key={`${lesson.id || key}|${lesson.startTime}`}>
            <button
              type="button"
              onClick={() => onOpen(lesson)}
              aria-current={open ? 'true' : undefined}
              className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors ${open ? 'border-brand-muted bg-brand-soft' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'}`}
            >
              <span className={`w-24 shrink-0 tabular-nums ${state === 'held' ? 'text-meta' : 'font-semibold text-slate-900'}`}>{lesson.startTime}{lesson.endTime ? `–${lesson.endTime}` : ''}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-slate-900">{lesson.subject}</span>
                <span className="block truncate text-xs text-slate-600">{teacherKindLabel(lesson.lessonKind)} · {lesson.place}</span>
              </span>
              {state === 'now' && <span className="live-pill"><span className="live-dot" />indi</span>}
              {state === 'coming' && <span className="next-pill">gözlənilir</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// The header's button: "Bu gün · 3 dərs", opening the same list.
export function TodayLessonsMenu({ lessons, now, openKey, onOpen }: { lessons: TodayLesson[]; now: string; openKey?: string; onOpen: (lesson: TodayLesson) => void }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!boxRef.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  if (!lessons.length) return null;
  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-900 shadow-sm transition-colors hover:border-slate-400 hover:bg-slate-50"
      >
        <CalendarClock className="h-4 w-4" />Bu gün · {lessons.length} dərs
        <ChevronDown className={`h-4 w-4 text-slate-600 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div role="region" aria-label="Bu günün dərsləri" className="absolute right-0 top-full z-[80] mt-1.5 w-[min(26rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
          <p className="px-1 pb-1.5 text-xs font-semibold uppercase tracking-wide text-meta">Bu günün dərsləri</p>
          <TodayLessonsList lessons={lessons} now={now} openKey={openKey} onOpen={(lesson) => { setOpen(false); onOpen(lesson); }} />
        </div>
      )}
    </div>
  );
}
