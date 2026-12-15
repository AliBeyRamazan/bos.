// Səlahiyyətlər: what each account may open and change, section by section. The account's role
// (Rəhbərlik, İnspektor, Müəllim) still decides whose data it sees (everything, its courses, its own
// lessons) and the sections a role has at all; the rights only narrow that: a section the role has
// can be closed ("Yoxdur"), or opened for reading only ("Baxış") where it also changes things
// ("Dəyişmə"). Nothing set means everything the role has.
//
// The rights come from the account's vəzifə (a position in the Texniki panel's catalog may carry a
// template, personnel.ts) unless the account has its own ("fərdi"). Pure: the server evaluates them
// through security/accessControl.ts, the web client reads the same list for the menu and buttons.
import type { UserRole } from '../security/roleTokens.js';
export type { UserRole };

export type Level = 'none' | 'view' | 'edit';
export type RightsMap = Record<string, Level>;

export type RightGroup = 'home' | 'teaching' | 'results' | 'cadets' | 'oversight' | 'system' | 'management';

export type Right = {
  key: string;
  label: string;
  group: RightGroup;
  // The roles that have this section at all.
  roles: UserRole[];
  // Whether the section also changes things (otherwise it is read only, "Baxış" at most).
  editable: boolean;
  // What "Dəyişmə" allows, in a few words.
  edits?: string;
};

const MANAGERS: UserRole[] = ['admin', 'inspector'];

export const RIGHTS: Right[] = [
  { key: 'dashboard', label: 'Əsas səhifə', group: 'home', roles: MANAGERS, editable: false },

  { key: 'journal', label: 'Elektron jurnal', group: 'teaching', roles: ['teacher'], editable: true, edits: 'qiymət və davamiyyət yazmaq' },
  { key: 'my-schedule', label: 'Dərs cədvəlim', group: 'teaching', roles: ['teacher'], editable: false },
  { key: 'admission', label: 'Giriş balları', group: 'teaching', roles: ['teacher', 'inspector'], editable: false },
  { key: 'my-requests', label: 'Sorğularım', group: 'teaching', roles: ['teacher'], editable: true, edits: 'sorğu göndərmək' },
  { key: 'journals', label: 'Jurnallar', group: 'teaching', roles: MANAGERS, editable: false },
  { key: 'schedule', label: 'Dərs cədvəli', group: 'teaching', roles: MANAGERS, editable: true, edits: 'cədvəli yükləmək və dəyişmək' },
  { key: 'teachers', label: 'Müəllimlər', group: 'teaching', roles: MANAGERS, editable: false },

  { key: 'grades', label: 'Qiymətlər', group: 'results', roles: MANAGERS, editable: false },
  { key: 'attendance', label: 'Davamiyyət', group: 'results', roles: MANAGERS, editable: false },
  { key: 'free-work', label: 'Sərbəst işlər', group: 'results', roles: MANAGERS, editable: false },
  { key: 'exams', label: 'İmtahanlar', group: 'results', roles: MANAGERS, editable: true, edits: 'balları, sxemləri və komissiyanı yazmaq' },
  { key: 'weekly', label: 'Həftəlik məlumat', group: 'results', roles: MANAGERS, editable: false },

  { key: 'courses', label: 'Kurslar və taqımlar', group: 'cadets', roles: MANAGERS, editable: false },
  { key: 'student-search', label: 'Kursant axtarışı', group: 'cadets', roles: MANAGERS, editable: true, edits: 'kursantın qeydlərini və ailə vəziyyətini yazmaq' },
  { key: 'clubs', label: 'Dərnəklər', group: 'cadets', roles: ['admin'], editable: true, edits: 'dərnək və üzvləri dəyişmək' },
  { key: 'archive', label: 'Arxiv', group: 'cadets', roles: MANAGERS, editable: true, edits: 'silinmişi bərpa etmək' },

  { key: 'alerts', label: 'Xəbərdarlıqlar', group: 'oversight', roles: MANAGERS, editable: false },
  { key: 'requests', label: 'Müəllim sorğuları', group: 'oversight', roles: ['inspector'], editable: true, edits: 'sorğulara cavab vermək' },
  { key: 'audit', label: 'Əməliyyat jurnalı', group: 'oversight', roles: ['admin'], editable: false },

  { key: 'reports', label: 'Hesabatlar', group: 'system', roles: MANAGERS, editable: false },

  // İdarəetmə, tab by tab (the page opens when any of them does); leadership's only, inspectors have
  // no İdarəetmə (the owner's decision).
  { key: 'management.overview', label: 'Ümumi baxış', group: 'management', roles: ['admin'], editable: false },
  { key: 'management.students', label: 'Kursantlar və taqımlar', group: 'management', roles: ['admin'], editable: true, edits: 'kursant və taqım əlavə etmək, köçürmək, silmək' },
  { key: 'management.accounts', label: 'Giriş hesabları', group: 'management', roles: ['admin'], editable: true, edits: 'hesab yaratmaq, şifrə, səlahiyyət vermək' },
  { key: 'management.catalog', label: 'Kafedralar və fənlər', group: 'management', roles: ['admin'], editable: true, edits: 'kafedra, fənn və tədris planı' },
  { key: 'management.calendar', label: 'Akademik təqvim', group: 'management', roles: ['admin'], editable: true, edits: 'təqvimi dəyişmək' },
  { key: 'management.settings', label: 'Tənzimləmələr', group: 'management', roles: ['admin'], editable: true, edits: 'dərs saatları, qaydalar, yeni tədris ili' },
];

export const MANAGEMENT_RIGHTS = RIGHTS.filter((right) => right.group === 'management').map((right) => right.key);

const RIGHT_BY_KEY = new Map(RIGHTS.map((right) => [right.key, right]));
export const rightOf = (key: string) => RIGHT_BY_KEY.get(key);

export const LEVEL_ORDER: Record<Level, number> = { none: 0, view: 1, edit: 2 };
export const LEVEL_LABELS: Record<Level, string> = { none: 'Yoxdur', view: 'Baxış', edit: 'Dəyişmə' };
const lower = (left: Level, right: Level): Level => (LEVEL_ORDER[left] <= LEVEL_ORDER[right] ? left : right);

/** The rights a role has when nothing narrows them: each of its sections at the most it allows. */
export function roleRights(role: UserRole): RightsMap {
  return Object.fromEntries(RIGHTS.map((right) => [right.key, right.roles.includes(role) ? (right.editable ? 'edit' : 'view') : 'none']));
}

/**
 * A rights map as stored: every section of the role with a valid level, never above what the role
 * allows; null for none sent. A section missing from the map is closed: rights written before a new
 * section existed do not open it.
 */
export function normalizeRights(raw: unknown, role: UserRole): RightsMap | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const most = roleRights(role);
  return Object.fromEntries(RIGHTS.filter((right) => right.roles.includes(role)).map((right) => {
    const value = source[right.key];
    const level: Level = value === 'edit' || value === 'view' || value === 'none' ? value : 'none';
    return [right.key, lower(level, most[right.key])];
  }));
}

/** The rights in effect: the role's, narrowed by the template (the account's own or its position's). */
export function effectiveRights(role: UserRole, template: RightsMap | null | undefined): RightsMap {
  const most = roleRights(role);
  if (!template) return most;
  return Object.fromEntries(RIGHTS.map((right) => [right.key, lower(most[right.key], template[right.key] || 'none')]));
}

export function hasRight(rights: RightsMap | null | undefined, key: string, level: Exclude<Level, 'none'> = 'view') {
  return LEVEL_ORDER[rights?.[key] || 'none'] >= LEVEL_ORDER[level];
}

/**
 * Whoever holds `held` (with the role `heldRole`) may give `wanted`: none of the holder's sections is
 * more open in `wanted`. The sections the holder's role does not have at all (a teacher's own journal
 * for an admin) are another role's work, not more power.
 */
export function rightsWithin(wanted: RightsMap, held: RightsMap, heldRole: UserRole) {
  return RIGHTS.every((right) => !right.roles.includes(heldRole) || LEVEL_ORDER[wanted[right.key] || 'none'] <= LEVEL_ORDER[held[right.key] || 'none']);
}

/** "Qiymətlər: Baxış; İdarəetmə → Giriş hesabları: Yoxdur" — the sections narrowed from the role's, for the audit log. */
export function describeRights(role: UserRole, template: RightsMap | null | undefined) {
  if (!template) return 'rolun bütün səlahiyyətləri';
  const most = roleRights(role);
  const narrowed = RIGHTS.filter((right) => right.roles.includes(role) && (template[right.key] || 'none') !== most[right.key])
    .map((right) => `${right.group === 'management' ? `İdarəetmə → ${right.label}` : right.label}: ${LEVEL_LABELS[template[right.key] || 'none']}`);
  return narrowed.length ? narrowed.join('; ') : 'rolun bütün səlahiyyətləri';
}
