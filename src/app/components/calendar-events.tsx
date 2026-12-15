// The academic calendar on screen: a day's events above its lessons, a chip under a week's day and
// the coming events on the home page. Days that stop lessons are in amber; the rest in navy.
import { CalendarDays, CalendarOff, ClipboardCheck, Flag, Tent, type LucideIcon } from 'lucide-react';
import { eventCourses, eventsOn, useCalendarEvents, type CalendarEvent } from '@/app/lib/calendar-api';
import { cn } from '@/app/components/ui/utils';
import { formatDate } from '@backend/services/dates';

const ICONS: Record<string, LucideIcon> = {
  andicme_merasimi: Flag,
  ders_yoxdur: CalendarOff,
  sehra_telimi: Tent,
  araliq_imtahani: ClipboardCheck,
};
const iconOf = (event: CalendarEvent) => ICONS[event.kind] || CalendarDays;
const tone = (event: CalendarEvent) => (event.blocksLessons && event.kind !== 'araliq_imtahani'
  ? 'border-warning-border bg-warning-soft text-warning-strong'
  : 'border-brand-muted bg-brand-soft text-brand');
const span = (event: CalendarEvent) => (event.end > event.start ? `${formatDate(event.start)} — ${formatDate(event.end)}` : formatDate(event.start));
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

// Midterm checks of several courses on one day read as one event.
function merged(events: CalendarEvent[]) {
  const map = new Map<string, CalendarEvent>();
  for (const event of events) {
    const key = `${event.start}|${event.end}|${event.name}|${event.kind}`;
    const current = map.get(key);
    if (!current) map.set(key, { ...event, courses: [...event.courses] });
    else if (current.courses.length && event.courses.length) current.courses = [...new Set([...current.courses, ...event.courses])].sort();
    else current.courses = [];
  }
  return [...map.values()];
}

export function DayEvents({ date, course }: { date: string; course?: string }) {
  const events = merged(eventsOn(useCalendarEvents(), date, course));
  if (!events.length) return null;
  return (
    <ul className="mt-2.5 flex flex-wrap gap-2" aria-label="Akademik təqvim" data-testid="schedule-day-events">
      {events.map((event) => {
        const Icon = iconOf(event);
        return (
          <li key={`${event.start}-${event.name}-${event.courses.join()}`} className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs', tone(event))}>
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <b className="font-semibold">{event.name}</b>
            <span className="opacity-80">· {eventCourses(event)}{event.end > event.start ? ` · ${span(event)}` : ''}</span>
          </li>
        );
      })}
    </ul>
  );
}

// A short mark under a day of the week grid.
export function WeekDayEvents({ date, course }: { date: string; course?: string }) {
  const events = merged(eventsOn(useCalendarEvents(), date, course));
  if (!events.length) return null;
  return (
    <span className="mt-1.5 flex flex-col gap-1">
      {events.map((event) => {
        const Icon = iconOf(event);
        return (
          <span key={`${event.name}-${event.courses.join()}`} title={`${event.name} · ${eventCourses(event)}`} className={cn('inline-flex max-w-full items-center gap-1 truncate rounded-md border px-1.5 py-0.5 text-[10px] font-semibold', tone(event))}>
            <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{event.name}</span>
          </span>
        );
      })}
    </span>
  );
}

// The coming events, today's first: when, what, for whom and in how many days.
export function UpcomingEvents({ today, limit = 5, course }: { today: string; limit?: number; course?: number }) {
  const all = useCalendarEvents();
  const events = merged(all.filter((event) => event.end >= today && (!course || event.courses.length === 0 || event.courses.includes(course)))).slice(0, limit);
  return (
    <section className="work-surface p-4 sm:p-5" aria-labelledby="upcoming-events-title" data-testid="upcoming-events">
      <h2 id="upcoming-events-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><CalendarDays className="h-4 w-4 text-brand" aria-hidden="true" />Akademik təqvim</h2>
      <p className="mt-1 text-xs text-slate-600">Elektron cədvəlin təqvimindən: yaxın tədbirlər və dərs olmayan günlər.</p>
      {events.length === 0 ? (
        <p className="mt-4 text-sm text-slate-600">Semestrin sonuna qədər tədbir qalmayıb.</p>
      ) : (
        <ol className="mt-3 divide-y divide-slate-100">
          {events.map((event) => {
            const Icon = iconOf(event);
            const inDays = daysBetween(today, event.start);
            const [, month, day] = event.start.split('-');
            return (
              <li key={`${event.start}-${event.name}-${event.courses.join()}`} className="flex items-center gap-3 py-2.5">
                <span className={cn('flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl border leading-none', tone(event))}>
                  <b className="text-base tabular-nums">{Number(day)}</b>
                  <span className="mt-0.5 text-[10px] font-semibold uppercase">{MONTHS[Number(month) - 1]}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900"><Icon className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" /><span className="truncate">{event.name}</span></span>
                  <span className="mt-0.5 block text-xs text-slate-600">{eventCourses(event)} · {span(event)}{event.blocksLessons && event.kind !== 'araliq_imtahani' ? ' · dərs keçirilmir' : ''}</span>
                </span>
                <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums', inDays <= 0 ? 'bg-live-soft text-live-strong' : 'bg-slate-100 text-slate-700')}>
                  {inDays < 0 ? 'Davam edir' : inDays === 0 ? 'Bu gün' : inDays === 1 ? 'Sabah' : `${inDays} gün sonra`}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

const MONTHS = ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avq', 'sen', 'okt', 'noy', 'dek'];

// The whole calendar by month, for İdarəetmə: past events dimmed, the current one marked.
export function CalendarOverview({ today }: { today: string }) {
  const events = merged(useCalendarEvents());
  const months = new Map<string, CalendarEvent[]>();
  for (const event of events) months.set(event.start.slice(0, 7), [...(months.get(event.start.slice(0, 7)) || []), event]);
  const stops = events.filter((event) => event.blocksLessons && event.kind !== 'araliq_imtahani');
  return (
    <div className="space-y-5" data-testid="calendar-overview">
      <section className="work-surface p-4 sm:p-5">
        <h3 className="flex items-center gap-2 text-base font-bold text-slate-900"><CalendarDays className="h-4 w-4 text-brand" aria-hidden="true" />Akademik təqvim</h3>
        <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600">Andiçmə, dərs keçirilməyən günlər, səhra təlimi və aralıq yoxlamaları. Cədvəl və əsas səhifə bu tədbirləri göstərir; rəhbərlik «Redaktə et» ilə dəyişir.</p>
        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[['Tədbirlər', events.length], ['Dərs keçirilmir', stops.length], ['Aralıq yoxlamaları', events.filter((event) => event.kind === 'araliq_imtahani').length], ['Qarşıda', events.filter((event) => event.end >= today).length]].map(([label, value]) => (
            <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5"><dt className="text-[11px] text-slate-600">{label}</dt><dd className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{value}</dd></div>
          ))}
        </dl>
      </section>
      {events.length === 0 ? <p className="work-surface p-5 text-sm text-slate-600">Təqvimdə tədbir yoxdur.</p> : (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {[...months.entries()].map(([month, list]) => (
            <section key={month} className="work-surface p-4" aria-label={`${MONTH_NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`}>
              <h4 className="text-sm font-bold text-slate-900">{MONTH_NAMES[Number(month.slice(5)) - 1]} <span className="font-normal text-meta">{month.slice(0, 4)}</span></h4>
              <ol className="mt-2 divide-y divide-slate-100">
                {list.map((event) => {
                  const Icon = iconOf(event);
                  const past = event.end < today;
                  const now = event.start <= today && today <= event.end;
                  return (
                    <li key={`${event.start}-${event.name}-${event.courses.join()}`} className={cn('flex items-start gap-2.5 py-2', past && 'opacity-60')}>
                      <span className={cn('mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border', tone(event))}><Icon className="h-3.5 w-3.5" aria-hidden="true" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-slate-900">{event.name}</span>
                        <span className="block text-xs text-slate-600">{span(event)} · {eventCourses(event)}</span>
                      </span>
                      {now ? <span className="shrink-0 rounded-full bg-live-soft px-2 py-0.5 text-[11px] font-semibold text-live-strong">İndi</span> : past ? <span className="shrink-0 text-[11px] text-meta">Keçib</span> : null}
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

const MONTH_NAMES = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'İyun', 'İyul', 'Avqust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
