// What the timetable says about the catalogue: for each subject, who teaches it, in which platoons and
// in how many lessons; for each account, the subjects it teaches. Teachers are matched by their full
// name as the timetable writes it (a substitute's "(… əvəzinə)" note left out); a name without an
// account is kept as written.
import { subjectKey } from '@backend/utils/subjectKey';
import { REPLACEMENT_NOTE, normalizePersonName, teacherNameKeys } from '@backend/services/teacherNames';

export type SubjectUse = { teachers: Set<string>; unknownTeachers: Set<string>; platoons: Set<string>; lessons: number };
type Lesson = { subject: string; teacher: string; teacherIds?: string[]; unresolvedTeacherNames?: string[]; course: string | number; team: string | number };
type Account = { id: string; name: string; surname: string };

export function catalogUse(schedule: Lesson[], accounts: Account[]) {
  const accountByName = new Map<string, Account>();
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  for (const account of accounts) for (const key of teacherNameKeys(account)) accountByName.set(key, account);
  const bySubject = new Map<string, SubjectUse>();
  const subjectsOf = new Map<string, Set<string>>();
  for (const lesson of schedule) {
    const key = subjectKey(String(lesson.subject || ''));
    if (!key) continue;
    let use = bySubject.get(key);
    if (!use) {
      use = { teachers: new Set(), unknownTeachers: new Set(), platoons: new Set(), lessons: 0 };
      bySubject.set(key, use);
    }
    use.lessons += 1;
    use.platoons.add(`${lesson.course}|${lesson.team}`);
    const names = Array.isArray(lesson.teacherIds)
      ? lesson.teacherIds
      : String(lesson.teacher || '').replace(REPLACEMENT_NOTE, '').split(/[/,;]|\s+və\s+/u).map((part) => part.trim()).filter(Boolean);
    for (const unknown of lesson.unresolvedTeacherNames || []) use.unknownTeachers.add(unknown);
    for (const written of names) {
      const account = Array.isArray(lesson.teacherIds) ? accountById.get(written) : accountByName.get(normalizePersonName(written));
      if (!account) {
        use.unknownTeachers.add(written);
        continue;
      }
      use.teachers.add(account.id);
      const subjects = subjectsOf.get(account.id) || new Set<string>();
      subjects.add(String(lesson.subject));
      subjectsOf.set(account.id, subjects);
    }
  }
  return { bySubject, subjectsOf };
}

export const subjectUse = (uses: Map<string, SubjectUse>, subject: string) => uses.get(subjectKey(subject));
