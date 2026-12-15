// "Dərs cədvəlim": a teacher's own week, day by day: the pair's time, the subject and its kind, the
// platoon, the room and the MTP topic; a past lesson whose journal is not written yet is marked and
// opens in the journal.
import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, NotebookPen } from 'lucide-react';
import { WorkspaceEmpty, WorkspaceIntro, workButton } from '@/app/components/workspace-ui';
import type { ScheduleEntry } from '@/app/components/schedule-upload';
import { formatDisplayDate } from '@/app/components/journal/model';
import { fetchAlerts } from '@/app/lib/alerts-api';
import { bakuToday, weekdayOf } from '@/app/lib/academy-time';
import { ordinal } from '@backend/services/ordinals';
import { LESSON_KIND_LABELS, normalizeLessonKind } from '@backend/services/lessonKinds';

const addDays = (day: string, count: number) => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
};
const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));

export type JournalOpen = { course: string; team: string; subject: string; date: string };

export function MySchedule({ schedule, onOpenJournal }: { schedule: ScheduleEntry[]; onOpenJournal: (lesson: JournalOpen) => void }) {
  const today = bakuToday();
  const [monday, setMonday] = useState(() => mondayOf(today));
  const [unfilled, setUnfilled] = useState<Set<string>>(new Set());
  useEffect(() => {
    let alive = true;
    fetchAlerts().then((alerts) => alive && setUnfilled(new Set(alerts.unfilled.lessons.map((lesson) => lesson.id)))).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const days = useMemo(() => Array.from({ length: 6 }, (_, index) => addDays(monday, index)), [monday]);
  const byDay = useMemo(() => {
    const map = new Map<string, ScheduleEntry[]>();
    for (const lesson of schedule) {
      const day = String(lesson.date).slice(0, 10);
      if (day < days[0] || day > days[days.length - 1]) continue;
      map.set(day, [...(map.get(day) || []), lesson]);
    }
    for (const list of map.values()) list.sort((left, right) => String(left.startTime || '').localeCompare(String(right.startTime || '')));
    return map;
  }, [schedule, days]);
  const weekCount = days.reduce((sum, day) => sum + (byDay.get(day)?.length || 0), 0);

  return (
    <div className="workspace-content space-y-5" data-testid="my-schedule">
      <WorkspaceIntro
        title="Dərs cədvəlim"
        eyebrow="Müəllim"
        icon={CalendarDays}
        description="Həftənin dərsləri: vaxt, fənn, taqım, otaq və mövzu. Yazılmamış jurnal qeyd olunur."
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setMonday(addDays(monday, -7))} aria-label="Əvvəlki həftə" className={workButton}><ChevronLeft className="h-4 w-4" /></button>
        <span className="min-w-[13rem] text-center text-sm font-semibold text-slate-900" data-testid="my-schedule-week">{formatDisplayDate(days[0])} – {formatDisplayDate(days[days.length - 1])}</span>
        <button type="button" onClick={() => setMonday(addDays(monday, 7))} aria-label="Növbəti həftə" className={workButton}><ChevronRight className="h-4 w-4" /></button>
        {monday !== mondayOf(today) && <button type="button" onClick={() => setMonday(mondayOf(today))} className={workButton}>Bu həftə</button>}
        <span className="ml-auto text-xs text-slate-600">{weekCount} dərs</span>
      </div>
      {weekCount === 0 ? (
        <WorkspaceEmpty icon={CalendarDays} title="Bu həftə dərsiniz yoxdur" description="Başqa həftəni seçin." />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {days.map((day) => {
            const lessons = byDay.get(day) || [];
            if (!lessons.length) return null;
            return (
              <section key={day} className={`work-surface p-4 ${day === today ? 'ring-2 ring-brand/40' : ''}`} data-testid="my-schedule-day">
                <h3 className="mb-2 text-sm font-bold text-slate-900">{weekdayOf(day)}, {formatDisplayDate(day)}{day === today && <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-[11px] font-semibold text-white">bu gün</span>}</h3>
                <ul className="space-y-2">
                  {lessons.map((lesson) => {
                    const kind = normalizeLessonKind(lesson.lessonKind);
                    const notWritten = Boolean(lesson.id && unfilled.has(String(lesson.id)));
                    return (
                      <li key={String(lesson.id || `${lesson.startTime}-${lesson.course}-${lesson.team}`)} className="rounded-xl border border-slate-200 px-3 py-2">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-sm font-semibold tabular-nums text-slate-900">{lesson.startTime}–{lesson.endTime}</span>
                          <span className="text-xs text-slate-600">{lesson.room ? `Otaq ${lesson.room}` : ''}</span>
                        </div>
                        <p className="mt-0.5 text-sm text-slate-900">{lesson.subject}{kind && <span className="text-slate-600"> · {LESSON_KIND_LABELS[kind]}</span>}</p>
                        <p className="text-xs text-slate-600">{ordinal(Number(lesson.course))} kurs, {ordinal(Number(lesson.team))} taqım{lesson.topic ? ` · ${lesson.topic}` : ''}</p>
                        {(notWritten || day <= today) && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            {notWritten && <span className="rounded-md bg-warning-soft px-1.5 py-0.5 text-[11px] font-semibold text-warning-strong">Jurnal yazılmayıb</span>}
                            <button type="button" onClick={() => onOpenJournal({ course: String(lesson.course), team: String(lesson.team), subject: lesson.subject, date: String(lesson.date).slice(0, 10) })} className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline"><NotebookPen className="h-3.5 w-3.5" />Jurnalda aç</button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
