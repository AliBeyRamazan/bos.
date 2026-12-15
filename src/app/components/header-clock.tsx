import { Clock3 } from 'lucide-react';
import { PAIRS, bakuMinutes, dayClock, durationLabel, pairLabel, useClock } from '@/app/lib/academy-time';

// Baku time in the header and where the teaching day is: the pair on now with its minutes left, the
// next pair during a break. On a day without lessons, the time alone.
export function HeaderClock({ teachingDay }: { teachingDay: boolean }) {
  const now = useClock(15_000);
  const minutes = bakuMinutes(now);
  const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const clock = teachingDay ? dayClock(minutes) : null;
  let line = 'Bu gün dərs yoxdur';
  if (clock?.state === 'pair') line = `${pairLabel(clock.index)} · ${durationLabel(clock.endsIn)} qalıb`;
  else if (clock?.state === 'break') line = `Fasilə · ${pairLabel(clock.next)} saat ${PAIRS[clock.next][0]}`;
  else if (clock?.state === 'before') line = `Dərslər saat ${PAIRS[0][0]} başlayır`;
  else if (clock?.state === 'after') line = 'Bu günün dərsləri bitib';
  return (
    <div className="hidden min-w-0 items-center gap-2.5 px-1 text-left lg:flex" data-testid="header-clock" data-state={clock?.state || 'off'} title="Bakı vaxtı">
      {clock?.state === 'pair'
        ? <span aria-hidden="true" className="live-dot live-dot-on-dark" />
        : <Clock3 className="h-4 w-4 shrink-0 text-slate-300" aria-hidden="true" />}
      <span className="min-w-0">
        <span className="block text-sm font-semibold tabular-nums leading-tight text-white">{time}</span>
        <span className="block truncate text-[11px] leading-tight text-slate-300">{line}</span>
      </span>
    </div>
  );
}
