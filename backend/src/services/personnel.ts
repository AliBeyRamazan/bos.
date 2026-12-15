// Vəzifələr və rütbələr: the lists the account forms choose from, kept by technical administrators
// in the Texniki panel (state.personnel). A position (vəzifə) belongs to one role and may carry the
// rights its holders get (a template, accessRights.ts): change the template and every account of that
// position without rights of its own follows. Pure: the server and the web client read the same module.
import { normalizeRights, type RightsMap, type UserRole } from './accessRights.js';

export type Position = {
  name: string;
  role: UserRole;
  // null: every right of the role.
  rights: RightsMap | null;
};
export type Personnel = { ranks: string[]; positions: Position[] };

// The police's special ranks, from the highest; "mülki işçi" for the civilian staff.
export const DEFAULT_RANKS = [
  'polis general-polkovniki',
  'polis general-leytenantı',
  'polis general-mayoru',
  'polis polkovniki',
  'polis polkovnik-leytenantı',
  'polis mayoru',
  'polis kapitanı',
  'polis baş leytenantı',
  'polis leytenantı',
  'polis kiçik leytenantı',
  'polis baş serjantı',
  'polis serjantı',
  'polis kiçik serjantı',
  'polis sıravisi',
  'mülki işçi',
];

const position = (name: string, role: UserRole, rights: RightsMap | null = null): Position => ({ name, role, rights });

export const DEFAULT_POSITIONS: Position[] = [
  position('Akademiyanın rəisi', 'admin'),
  position('Akademiya rəisinin birinci müavini', 'admin'),
  position('Akademiya rəisinin tədris işləri üzrə müavini', 'admin'),
  position('Akademiya rəhbərliyi', 'admin'),
  position('Tədris şöbəsinin rəisi', 'admin'),
  // An example of a narrowed position: the education department reads everything, changes nothing
  // and has no İdarəetmə or audit log.
  position('Tədris şöbəsinin əməkdaşı', 'admin', {
    dashboard: 'view', journals: 'view', schedule: 'view', teachers: 'view', grades: 'view', attendance: 'view',
    'free-work': 'view', exams: 'view', weekly: 'view', courses: 'view', 'student-search': 'view', clubs: 'view',
    archive: 'view', alerts: 'view', audit: 'none', reports: 'view',
    'management.overview': 'none', 'management.students': 'none', 'management.accounts': 'none',
    'management.catalog': 'none', 'management.calendar': 'none', 'management.settings': 'none',
  }),
  position('Administrator', 'admin'),
  position('Fakültə rəisi', 'inspector'),
  position('Kurs rəisi', 'inspector'),
  position('Tədris üzrə inspektor', 'inspector'),
  position('İnspektor', 'inspector'),
  position('Kafedra rəisi', 'teacher'),
  position('Kafedra rəisinin müavini', 'teacher'),
  position('Professor', 'teacher'),
  position('Dosent', 'teacher'),
  position('Baş müəllim', 'teacher'),
  position('Müəllim', 'teacher'),
];

export class PersonnelError extends Error {}

const ROLES: UserRole[] = ['admin', 'inspector', 'teacher'];
const MAX_RANKS = 60;
const MAX_POSITIONS = 200;
const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
// "Kurs rəisi" and "kurs  rəisi" are one name.
export const personnelKey = (value: unknown) => text(value, 200).toLocaleLowerCase('az');

/**
 * The lists as stored, or the defaults where none is. `strict` (a change sent from the panel) refuses
 * an empty name, a name twice or a position without a role; reading the database drops them.
 */
export function normalizePersonnel(raw: unknown, strict = false): Personnel {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const fail = (message: string) => {
    if (strict) throw new PersonnelError(message);
  };

  let ranks = DEFAULT_RANKS;
  if (Array.isArray(source.ranks)) {
    const seen = new Set<string>();
    ranks = [];
    for (const item of source.ranks.slice(0, MAX_RANKS + 1)) {
      const name = text(item, 80);
      if (!name) {
        fail('Rütbənin adı boş ola bilməz');
        continue;
      }
      if (seen.has(personnelKey(name))) {
        fail(`«${name}» rütbəsi iki dəfə yazılıb`);
        continue;
      }
      seen.add(personnelKey(name));
      ranks.push(name);
    }
    if (ranks.length > MAX_RANKS) fail(`Ən çoxu ${MAX_RANKS} rütbə olar`);
    ranks = ranks.slice(0, MAX_RANKS);
  }

  let positions = DEFAULT_POSITIONS;
  if (Array.isArray(source.positions)) {
    const seen = new Set<string>();
    positions = [];
    for (const item of source.positions.slice(0, MAX_POSITIONS + 1)) {
      const name = text(item?.name, 120);
      const role = ROLES.includes(item?.role) ? (item.role as UserRole) : null;
      if (!name || !role) {
        fail('Hər vəzifənin adı və rolu (rəhbərlik, inspektor, müəllim) olmalıdır');
        continue;
      }
      if (seen.has(personnelKey(name))) {
        fail(`«${name}» vəzifəsi iki dəfə yazılıb`);
        continue;
      }
      seen.add(personnelKey(name));
      positions.push({ name, role, rights: normalizeRights(item?.rights, role) });
    }
    if (positions.length > MAX_POSITIONS) fail(`Ən çoxu ${MAX_POSITIONS} vəzifə olar`);
    positions = positions.slice(0, MAX_POSITIONS);
  }

  return { ranks, positions };
}

/** The position an account holds: by its vəzifə's name, when the position is for its role. */
export function positionOf(personnel: Personnel, title: unknown, role: UserRole) {
  const key = personnelKey(title);
  if (!key) return null;
  return personnel.positions.find((item) => item.role === role && personnelKey(item.name) === key) || null;
}
