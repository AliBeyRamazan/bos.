// Timetable ownership is stored by account ID. Names are used only when importing an unlinked
// lesson, and remain labels afterwards. Unresolved names can be linked when accounts are imported
// later; a deleted/renamed account's already linked lessons never follow a reused name.
import { scheduleTeacherParts, scheduleTeacherTextMatches, teacherNameKeys } from './teacherNames.js';

type State = { teachers: Record<string, any>; schedule?: any[]; deletedArchive?: any[] };
const isTeacher = (teacher: any) => teacher && !teacher.isAdmin && !teacher.isInspector;

export function scheduleTeacherAccount(state: State, id: unknown) {
  if (typeof id !== 'string' || !Object.prototype.hasOwnProperty.call(state.teachers || {}, id)) return undefined;
  return state.teachers[id];
}

export function teachersNamedIn(state: State, text: unknown) {
  const candidates = Object.values(state.teachers || {}).filter((teacher) => isTeacher(teacher) && scheduleTeacherTextMatches(text, teacher));
  // Old data can contain duplicate names. Do not give the same lesson to both accounts.
  return candidates.filter((teacher) => !candidates.some((other) => other.id !== teacher.id &&
    teacherNameKeys(other).some((key) => teacherNameKeys(teacher).includes(key))));
}

export function teachersOfScheduleRow(state: State, row: any): any[] {
  if (!Array.isArray(row?.teacherIds)) return teachersNamedIn(state, row?.teacher);
  return [...new Set<string>(row.teacherIds)].flatMap((id) => {
    const teacher = scheduleTeacherAccount(state, id);
    return isTeacher(teacher) ? [teacher] : [];
  });
}

export function scheduleRowNamesTeacher(row: any, teacher: any) {
  return Boolean(teacher && (Array.isArray(row?.teacherIds)
    ? row.teacherIds.includes(String(teacher.id))
    : scheduleTeacherTextMatches(row?.teacher, teacher)));
}

export function scheduleRowsIncludingArchive(state: State) {
  return [...(state.schedule || []), ...(state.deletedArchive || []).flatMap((entry) => Array.isArray(entry?.data?.schedule) ? entry.data.schedule : [])];
}

export function linkScheduleTeachers(state: State, rows = scheduleRowsIncludingArchive(state)) {
  let changed = false;
  const cache = new Map<string, { ids: string[]; unresolved: string[] }>();
  const resolve = (text: unknown) => {
    const value = String(text || '');
    const hit = cache.get(value);
    if (hit) return hit;
    const ids = new Set<string>();
    const unresolved: string[] = [];
    for (const part of scheduleTeacherParts(value)) {
      const found = teachersNamedIn(state, part);
      if (!found.length) unresolved.push(part);
      found.forEach((teacher) => ids.add(String(teacher.id)));
    }
    const answer = { ids: [...ids], unresolved };
    cache.set(value, answer);
    return answer;
  };
  const link = (row: any, label: string, idsKey: string, unresolvedKey: string) => {
    if (!Array.isArray(row[idsKey])) {
      const found = resolve(row[label]);
      row[idsKey] = found.ids;
      if (found.unresolved.length) row[unresolvedKey] = found.unresolved;
      changed = true;
    } else if (Array.isArray(row[unresolvedKey]) && row[unresolvedKey].length) {
      const found = resolve(row[unresolvedKey].join(' / '));
      if (found.ids.length) {
        row[idsKey] = [...new Set([...row[idsKey], ...found.ids])];
        row[unresolvedKey] = found.unresolved;
        changed = true;
      }
    }
  };
  for (const row of rows) {
    link(row, 'teacher', 'teacherIds', 'unresolvedTeacherNames');
    if (row.replacedTeacher) link(row, 'replacedTeacher', 'replacedTeacherIds', 'unresolvedReplacedTeacherNames');
  }
  return changed;
}
