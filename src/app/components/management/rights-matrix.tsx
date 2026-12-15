// Səlahiyyətlər as a table: the sections a role has, grouped as in the menu, each with "Yoxdur",
// "Baxış" and (where the section changes things) "Dəyişmə". Used for an account's own rights and for a
// position's template. `limit`: what the person editing holds; more than that cannot be given.
import { RIGHTS, LEVEL_LABELS, LEVEL_ORDER, roleRights, type Level, type RightGroup, type RightsMap, type UserRole } from '@backend/services/accessRights';

const GROUPS: Array<[RightGroup, string]> = [
  ['home', 'Əsas'],
  ['teaching', 'Tədris'],
  ['results', 'Nəticələr'],
  ['cadets', 'Kursantlar'],
  ['oversight', 'Nəzarət'],
  ['system', 'Hesabatlar'],
  ['management', 'İdarəetmə'],
];

export function rightsFor(role: UserRole, value: RightsMap | null | undefined): RightsMap {
  const most = roleRights(role);
  if (!value) return most;
  return Object.fromEntries(RIGHTS.map((right) => [right.key, LEVEL_ORDER[value[right.key] || 'none'] <= LEVEL_ORDER[most[right.key]] ? value[right.key] || 'none' : most[right.key]]));
}

export function RightsMatrix({ role, value, onChange, limit, label }: {
  role: UserRole;
  // null: everything the role has.
  value: RightsMap | null;
  // Absent: read only.
  onChange?: (next: RightsMap) => void;
  limit?: RightsMap | null;
  label: string;
}) {
  const current = rightsFor(role, value);
  const rights = RIGHTS.filter((right) => right.roles.includes(role));
  const allowed = (key: string, level: Level) => !limit || LEVEL_ORDER[level] <= LEVEL_ORDER[limit[key] || 'none'] || LEVEL_ORDER[level] <= LEVEL_ORDER[current[key]];
  const setAll = (level: Level) => onChange?.(Object.fromEntries(rights.map((right) => {
    const wanted: Level = level === 'edit' && !right.editable ? 'view' : level;
    return [right.key, allowed(right.key, wanted) ? wanted : current[right.key]];
  })));
  return (
    <div className="space-y-3" role="group" aria-label={label}>
      {onChange && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-semibold text-slate-700">Hamısı:</span>
          {(['edit', 'view', 'none'] as const).map((level) => (
            <button key={level} type="button" onClick={() => setAll(level)} className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50">{LEVEL_LABELS[level]}</button>
          ))}
        </div>
      )}
      {GROUPS.map(([group, groupLabel]) => {
        const items = rights.filter((right) => right.group === group);
        if (!items.length) return null;
        return (
          <div key={group}>
            <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-600">{groupLabel}</p>
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {items.map((right) => {
                const level = current[right.key];
                const levels: Level[] = right.editable ? ['none', 'view', 'edit'] : ['none', 'view'];
                return (
                  <li key={right.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                    <span className="min-w-0 text-sm text-slate-900">
                      {right.label}
                      {right.editable && right.edits && <span className="block text-[11px] text-slate-600">Dəyişmə: {right.edits}</span>}
                    </span>
                    {onChange ? (
                      <span role="radiogroup" aria-label={`${right.label}: səlahiyyət`} className="inline-flex shrink-0 rounded-lg border border-slate-300 bg-slate-50 p-0.5">
                        {levels.map((option) => (
                          <button
                            key={option}
                            type="button"
                            role="radio"
                            aria-checked={level === option}
                            disabled={!allowed(right.key, option)}
                            title={allowed(right.key, option) ? undefined : 'Özünüzdə olmayan səlahiyyəti vermək olmaz'}
                            onClick={() => onChange({ ...current, [right.key]: option })}
                            className={`rounded-md px-2 py-0.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${level === option ? (option === 'none' ? 'bg-slate-700 text-white' : 'bg-brand text-white') : 'text-slate-700 hover:bg-white'}`}
                          >
                            {LEVEL_LABELS[option]}
                          </button>
                        ))}
                      </span>
                    ) : (
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${level === 'none' ? 'bg-slate-100 text-slate-600' : level === 'view' ? 'bg-brand-soft text-brand' : 'bg-success-soft text-success-strong'}`}>{LEVEL_LABELS[level]}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/**
 * What the person editing may give, for the matrix's `limit`: their own level in the sections their
 * role has, anything in the others (another role's own work); null (no limit) for a technical
 * administrator.
 */
export function grantLimit(rights: RightsMap | null | undefined, role: UserRole | undefined, systemAdmin: boolean): RightsMap | null {
  if (systemAdmin || !rights || !role) return null;
  return Object.fromEntries(RIGHTS.map((right) => [right.key, right.roles.includes(role) ? rights[right.key] || 'none' : 'edit']));
}
