// The timetable as context for every screen that names platoons, so each platoon list shows the
// course as the teachers' journal does: platoons in their birləşmə (lecture group), the İT
// specialization's platoons apart and marked "İT".
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { ScheduleEntry } from '@/app/components/schedule-upload';
import { buildPlatoonGroups, itPlatoonsFor, lectureGroupLabel, platoonGroupsFor, type PlatoonGroup } from '@/app/lib/platoon-groups';
import { ordinal } from '@backend/services/ordinals';
import { cn } from '@/app/components/ui/utils';

export interface ScheduleMeta {
  platoons: Array<{ course: string; team: string }>;
  itPlatoons: string[];
  lectureGroupsByCourse: Record<string, string[][]>;
  teachers: Array<{ name: string; subjects: string[] }>;
  lessonDays: string[];
  today: string;
  todayLessonsCount: number;
  todayPairCounts: Record<string, number>;
}

const ScheduleContext = createContext<ScheduleEntry[]>([]);
const ScheduleMetaContext = createContext<ScheduleMeta | null>(null);

export function ScheduleProvider({ schedule, meta = null, children }: { schedule: ScheduleEntry[]; meta?: ScheduleMeta | null; children: ReactNode }) {
  return (
    <ScheduleContext.Provider value={schedule}>
      <ScheduleMetaContext.Provider value={meta}>{children}</ScheduleMetaContext.Provider>
    </ScheduleContext.Provider>
  );
}

export const useSchedule = () => useContext(ScheduleContext);

// The course's platoons by birləşmə, the İT platoons together last.
export function usePlatoonGroups(course: string | number | undefined, teams: Array<string | number>) {
  const schedule = useSchedule();
  const meta = useContext(ScheduleMetaContext);
  const key = teams.map(String).join(',');
  return useMemo(() => {
    if (!course) return [];
    const courseStr = String(course);
    const teamList = key ? key.split(',') : [];
    if (schedule.length === 0 && meta) {
      const itForCourse = new Set(
        meta.itPlatoons
          .filter((item) => item.startsWith(`${courseStr}|`))
          .map((item) => item.slice(courseStr.length + 1)),
      );
      return buildPlatoonGroups(meta.lectureGroupsByCourse[courseStr] || [], itForCourse, teamList);
    }
    return platoonGroupsFor(schedule, courseStr, teamList);
  }, [schedule, meta, course, key]);
}

// The İT platoons of every course: "1|21".
export function useItPlatoons() {
  const schedule = useSchedule();
  const meta = useContext(ScheduleMetaContext);
  return useMemo(() => {
    if (schedule.length === 0 && meta) return new Set(meta.itPlatoons);
    const courses = [...new Set(schedule.map((entry) => entry.course))];
    return new Set(courses.flatMap((course) => [...itPlatoonsFor(schedule, course)].map((team) => `${course}|${team}`)));
  }, [schedule, meta]);
}

// The "İT" mark beside a platoon of the İT specialization.
export function ItTag({ className }: { className?: string }) {
  return <span title="İT ixtisası taqımı" className={cn('inline-flex shrink-0 items-center rounded border border-brand-muted bg-brand-soft px-1 text-[10px] font-bold leading-4 text-brand', className)}>İT</span>;
}

// A unit of the extracts: a birləşmə ("b:1,2,3,4") or the İT platoons together ("it:21,22").
export type Unit = { key: string; teams: number[]; it: boolean; label: string };

export function unitOf(value: string): Unit | null {
  const match = /^(b|it):(\d+(?:,\d+)*)$/.exec(value);
  if (!match) return null;
  const teams = match[2].split(',').map(Number);
  const it = match[1] === 'it';
  const label = lectureGroupLabel(teams.map(String));
  return { key: value, teams, it, label: it ? `İT: ${label}` : label };
}

// "birləşmə: 1–4-cü taqımlar", "İT: 21–22-ci taqımlar".
export const unitName = (unit: Unit) => (unit.it ? unit.label : `birləşmə: ${unit.label}`);

/**
 * The options of a platoon drop-down in the journal's sections: each birləşmə with its platoons, the
 * platoons that sit no lecture together, then the İT specialization. With `units`, a section opens
 * with the option of its whole birləşmə (value "b:…" / "it:…"). A function, not a component: the
 * site's Select reads its <option>s from the elements it is given.
 */
export function platoonOptions(groups: PlatoonGroup[], units = false) {
  return groups.map((group) => {
    const section = group.it ? 'İT ixtisası' : group.teams.length > 1 ? `Birləşmə: ${group.label}` : 'Ayrıca taqımlar';
    return (
      <optgroup key={group.key} label={section}>
        {units && group.teams.length > 1 && <option value={group.key}>{group.label}</option>}
        {group.teams.map((team) => <option key={team} value={team}>{`${ordinal(team)} taqım${group.it ? ' · İT' : ''}`}</option>)}
      </optgroup>
    );
  });
}
