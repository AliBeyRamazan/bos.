// How a course's platoons sit together, as the teachers' journal and the timetable see them: the
// birləşmə (lecture group) of each platoon, and the platoons of the İT specialization, whose own
// curriculum marks its subjects "[İT]" (the İT ixtisası profile of the timetable project).
import type { ScheduleEntry } from '@/app/components/schedule-upload';
import { ordinal } from '@backend/services/ordinals';

/** A subject of the İT specialization: "Bulud texnologiyaları [İT]". */
export const isItSubject = (subject: unknown) => /\[\s*[İI]T\s*\]/u.test(String(subject || ''));

const byNumber = (left: string, right: string) => Number(left) - Number(right);

// The lecture groups (birləşmə) of a course: the platoons that sit the same lectures (subject, day
// and time) together. The most frequent grouping wins, so a one-off joint lecture does not split
// a group; each platoon belongs to one group.
export function lectureGroupsFor(schedule: ScheduleEntry[], course: string) {
  const bySlot = new Map<string, Set<string>>();
  for (const item of schedule) {
    if (item.course !== course || item.lessonKind !== 'lecture') continue;
    const key = `${item.date}|${item.startTime || ''}|${item.subject}`;
    bySlot.set(key, (bySlot.get(key) || new Set<string>()).add(item.team));
  }
  const counts = new Map<string, number>();
  for (const teams of bySlot.values()) {
    const key = [...teams].sort(byNumber).join(',');
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const taken = new Set<string>();
  const groups: string[][] = [];
  for (const [key] of [...counts].sort((left, right) => right[1] - left[1] || right[0].split(',').length - left[0].split(',').length)) {
    const teams = key.split(',').filter((team) => !taken.has(team));
    if (!teams.length) continue;
    teams.forEach((team) => taken.add(team));
    groups.push(teams);
  }
  return groups.sort((left, right) => Number(left[0]) - Number(right[0]));
}

/** "1–4-cü taqımlar", "13, 15-ci taqımlar" or "21-ci taqım". */
export function lectureGroupLabel(teams: string[]) {
  if (teams.length === 1) return `${ordinal(Number(teams[0]))} taqım`;
  const numbers = teams.map(Number);
  const consecutive = numbers.every((value, index) => index === 0 || value === numbers[index - 1] + 1);
  return consecutive
    ? `${numbers[0]}–${ordinal(numbers[numbers.length - 1])} taqımlar`
    : `${numbers.slice(0, -1).join(', ')}, ${ordinal(numbers[numbers.length - 1])} taqımlar`;
}

// The platoons of the İT specialization: most of their lessons are subjects marked [İT].
export function itPlatoonsFor(schedule: ScheduleEntry[], course: string) {
  const counts = new Map<string, { it: number; all: number }>();
  for (const item of schedule) {
    if (item.course !== course) continue;
    const entry = counts.get(item.team) || { it: 0, all: 0 };
    entry.all += 1;
    if (isItSubject(item.subject)) entry.it += 1;
    counts.set(item.team, entry);
  }
  return new Set([...counts].filter(([, entry]) => entry.it * 2 > entry.all).map(([team]) => team));
}

// key: "b:1,2,3,4" for a birləşmə, "it:21,22" for the İT platoons together.
export type PlatoonGroup = { key: string; label: string; teams: string[]; it: boolean };

export function buildPlatoonGroups(lectureGroups: string[][], it: Set<string>, teams: string[]): PlatoonGroup[] {
  const known = new Set(teams);
  const placed = new Set<string>();
  const groups: PlatoonGroup[] = [];
  const add = (members: string[]) => {
    members.forEach((team) => placed.add(team));
    groups.push({ key: `b:${members.join(',')}`, label: lectureGroupLabel(members), teams: members, it: false });
  };
  for (const group of lectureGroups) {
    const general = group.filter((team) => known.has(team) && !it.has(team) && !placed.has(team));
    if (general.length) add(general);
  }
  for (const team of teams) if (!placed.has(team) && !it.has(team)) add([team]);
  groups.sort((left, right) => Number(left.teams[0]) - Number(right.teams[0]));
  const itTeams = teams.filter((team) => it.has(team)).sort(byNumber);
  if (itTeams.length) groups.push({ key: `it:${itTeams.join(',')}`, label: `İT: ${lectureGroupLabel(itTeams)}`, teams: itTeams, it: true });
  return groups;
}

// A course's platoons as the journal sees them: the birləşmələr of the general platoons in order,
// then the İT platoons together; a platoon the timetable reads no lecture to stays on its own.
export function platoonGroupsFor(schedule: ScheduleEntry[], course: string, teams: string[]): PlatoonGroup[] {
  return buildPlatoonGroups(lectureGroupsFor(schedule, course), itPlatoonsFor(schedule, course), teams);
}
