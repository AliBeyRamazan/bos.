// The account form's rütbə and vəzifə as lists from the Texniki panel, and its səlahiyyətlər: the
// position's (its template, or the whole role) or the account's own.
import { Select } from '@/app/components/ui/select';
import { workInput } from '@/app/components/workspace-ui';
import { RightsMatrix, grantLimit, rightsFor } from '@/app/components/management/rights-matrix';
import { positionFor } from '@/app/lib/personnel';
import { accountRightsNow, systemAccessNow } from '@/app/leadership/sections';
import type { Personnel } from '@backend/services/personnel';
import type { RightsMap, UserRole } from '@backend/services/accessRights';

const ROLE_NAMES: Record<UserRole, string> = { admin: 'rəhbərlik', inspector: 'inspektor', teacher: 'müəllim' };

export function RankSelect({ value, onChange, ranks, disabled, label = 'Rütbə' }: { value: string; onChange: (value: string) => void; ranks: string[]; disabled?: boolean; label?: string }) {
  const known = !value || ranks.includes(value);
  return (
    <label className="block text-xs font-semibold text-slate-700">{label}
      <Select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} className={`${workInput} mt-1`}>
        <option value="">Rütbəsiz</option>
        {!known && <option value={value}>{value} (siyahıda yoxdur)</option>}
        {ranks.map((rank) => <option key={rank} value={rank}>{rank}</option>)}
      </Select>
    </label>
  );
}

/** The positions of the role; a vəzifə written before the list (or for another role) stays choosable. */
export function PositionSelect({ value, onChange, personnel, role, disabled, label = 'Vəzifə' }: { value: string; onChange: (value: string) => void; personnel: Personnel; role: UserRole; disabled?: boolean; label?: string }) {
  const positions = personnel.positions.filter((item) => item.role === role);
  const matched = positionFor(personnel, value, role);
  const known = !value || Boolean(matched);
  return (
    <label className="block text-xs font-semibold text-slate-700">{label}
      <Select aria-label={label} value={matched?.name ?? value} onChange={(event) => onChange(event.target.value)} disabled={disabled} className={`${workInput} mt-1`}>
        {!value && <option value="">Vəzifə seçin</option>}
        {!known && <option value={value}>{value} (siyahıda yoxdur)</option>}
        {positions.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
      </Select>
    </label>
  );
}

/** The role's usual position for a new account: the one named like the role, else the first. */
export function defaultPosition(personnel: Personnel, role: UserRole) {
  const usual = { admin: 'Administrator', inspector: 'İnspektor', teacher: 'Müəllim' }[role];
  return positionFor(personnel, usual, role)?.name || personnel.positions.find((item) => item.role === role)?.name || usual;
}

/**
 * Səlahiyyətlər: "Vəzifəyə görə" shows what the position gives (read only), "Fərdi" the account's own
 * table. `rights` null is the position's.
 */
export function RightsChooser({ role, title, personnel, rights, onChange, disabled }: {
  role: UserRole;
  title: string;
  personnel: Personnel;
  rights: RightsMap | null;
  onChange: (rights: RightsMap | null) => void;
  disabled?: boolean;
}) {
  const position = positionFor(personnel, title, role);
  const template = position?.rights ?? null;
  const own = rights !== null;
  const limit = grantLimit(accountRightsNow(), 'admin', systemAccessNow());
  return (
    <div className="space-y-3" data-testid="rights-chooser">
      <div role="radiogroup" aria-label="Səlahiyyətlərin mənbəyi" className="inline-flex rounded-xl border border-slate-300 bg-slate-50 p-1">
        <button type="button" role="radio" aria-checked={!own} disabled={disabled} onClick={() => onChange(null)} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${!own ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-white'}`}>Vəzifəyə görə</button>
        <button type="button" role="radio" aria-checked={own} disabled={disabled} onClick={() => onChange(rightsFor(role, template))} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${own ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-white'}`}>Fərdi</button>
      </div>
      <p className="text-xs leading-relaxed text-slate-600">
        {own
          ? 'Bu hesabın öz səlahiyyətləri: vəzifənin səlahiyyəti dəyişsə də, bunlar qalır.'
          : position
            ? template
              ? `«${position.name}» vəzifəsinin səlahiyyətləri (Texniki paneldə dəyişir).`
              : `«${position.name}» vəzifəsi ${ROLE_NAMES[role]} rolunun bütün bölmələrini açır.`
            : `Vəzifə siyahıda yoxdur: ${ROLE_NAMES[role]} rolunun bütün bölmələri açıqdır.`}
      </p>
      <RightsMatrix role={role} value={own ? rights : template} onChange={own && !disabled ? (next) => onChange(next) : undefined} limit={limit} label="Səlahiyyətlər" />
    </div>
  );
}
