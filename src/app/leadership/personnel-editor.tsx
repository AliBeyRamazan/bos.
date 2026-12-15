// Texniki panel → Vəzifələr və rütbələr: the ranks the account forms offer, and the positions with
// the rights their holders get (a template; nothing set: the role's every section). A position in use
// can be renamed (its holders follow) but not deleted; a new position chooses its role once.
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, BadgeCheck, Briefcase, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { workButton, workInput, workPrimary } from '@/app/components/workspace-ui';
import { Select } from '@/app/components/ui/select';
import { RightsMatrix, rightsFor } from '@/app/components/management/rights-matrix';
import { fetchSystemPersonnel, saveSystemPersonnel, type PersonnelState } from '@/app/lib/system-api';
import { DEFAULT_RANKS } from '@backend/services/personnel';
import type { RightsMap, UserRole } from '@backend/services/accessRights';

type Draft = { id: number; name: string; role: UserRole; rights: RightsMap | null; was?: string };
const ROLE_GROUPS: Array<[UserRole, string]> = [['admin', 'Rəhbərlik'], ['inspector', 'İnspektor'], ['teacher', 'Müəllim']];
let nextId = 1;
const draftsOf = (state: PersonnelState): Draft[] => state.positions.map((item) => ({ id: nextId++, name: item.name, role: item.role, rights: item.rights, was: item.name }));
const snapshot = (ranks: string[], positions: Draft[]) => JSON.stringify({ ranks, positions: positions.map(({ name, role, rights }) => ({ name, role, rights })) });

function Card({ icon: Icon, title, hint, children, testId }: { icon: typeof Briefcase; title: string; hint: string; children: React.ReactNode; testId: string }) {
  return (
    <section className="work-surface p-4 sm:p-5" data-testid={testId}>
      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Icon className="h-4 w-4 text-brand" />{title}</h3>
      <p className="mb-4 mt-1 text-xs leading-relaxed text-slate-600">{hint}</p>
      {children}
    </section>
  );
}

export function PersonnelEditor() {
  const [state, setState] = useState<PersonnelState | null>(null);
  const [ranks, setRanks] = useState<string[]>([]);
  const [positions, setPositions] = useState<Draft[]>([]);
  const [base, setBase] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [newRank, setNewRank] = useState('');
  const [newPosition, setNewPosition] = useState<{ name: string; role: UserRole }>({ name: '', role: 'admin' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const take = (next: PersonnelState) => {
    const drafts = draftsOf(next);
    setState(next);
    setRanks(next.ranks);
    setPositions(drafts);
    setBase(snapshot(next.ranks, drafts));
  };
  useEffect(() => {
    fetchSystemPersonnel().then(take).catch((failure) => setError(failure instanceof Error ? failure.message : 'Yüklənmədi'));
  }, []);
  if (!state) return <p className="work-surface p-4 text-sm text-slate-600">{error || 'Yüklənir...'}</p>;

  const changed = snapshot(ranks, positions) !== base;
  const holders = (draft: Draft) => (draft.was ? state.holders[draft.was] || 0 : 0);
  const moveRank = (index: number, by: number) => {
    const next = [...ranks];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    setRanks(next);
  };
  const addRank = () => {
    const name = newRank.replace(/\s+/g, ' ').trim();
    if (!name) return;
    if (ranks.some((rank) => rank.toLocaleLowerCase('az') === name.toLocaleLowerCase('az'))) {
      toast.error('Bu rütbə siyahıda var');
      return;
    }
    setRanks([...ranks, name]);
    setNewRank('');
  };
  const addPosition = () => {
    const name = newPosition.name.replace(/\s+/g, ' ').trim();
    if (!name) return;
    if (positions.some((item) => item.name.toLocaleLowerCase('az') === name.toLocaleLowerCase('az'))) {
      toast.error('Bu vəzifə siyahıda var');
      return;
    }
    const draft: Draft = { id: nextId++, name, role: newPosition.role, rights: null };
    setPositions([...positions, draft]);
    setOpen(draft.id);
    setNewPosition({ ...newPosition, name: '' });
  };
  const patch = (id: number, change: Partial<Draft>) => setPositions(positions.map((item) => (item.id === id ? { ...item, ...change } : item)));
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const saved = await saveSystemPersonnel({ ranks, positions: positions.map(({ name, role, rights, was }) => ({ name, role, rights, ...(was ? { was } : {}) })) });
      take(saved);
      toast.success('Vəzifələr və rütbələr yadda saxlanıldı');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Saxlanılmadı');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card icon={BadgeCheck} title="Rütbələr" hint="Hesab yaradılanda və dəyişəndə «Rütbə» siyahısında bu sıra ilə görünür. Hesablarda yazılmış rütbə siyahıdan silinsə də hesabda qalır." testId="system-ranks">
          <ol className="space-y-1.5">
            {ranks.map((rank, index) => (
              // By place: the key stays while the name is typed, so the field keeps the cursor.
              <li key={index} className="flex items-center gap-1.5">
                <input aria-label={`Rütbə ${index + 1}`} value={rank} onChange={(event) => setRanks(ranks.map((item, at) => (at === index ? event.target.value : item)))} className={`${workInput} py-1.5`} />
                <button type="button" title="Yuxarı" disabled={index === 0} onClick={() => moveRank(index, -1)} className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
                <button type="button" title="Aşağı" disabled={index === ranks.length - 1} onClick={() => moveRank(index, 1)} className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
                <button type="button" title="Siyahıdan sil" onClick={() => setRanks(ranks.filter((_, at) => at !== index))} className="rounded-lg p-1.5 text-slate-600 hover:bg-danger-soft hover:text-danger"><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ol>
          <form className="mt-3 flex gap-2" onSubmit={(event) => { event.preventDefault(); addRank(); }}>
            <input aria-label="Yeni rütbə" placeholder="Yeni rütbə, məs. polis giziri" value={newRank} onChange={(event) => setNewRank(event.target.value)} className={workInput} />
            <button type="submit" className={workButton}><Plus className="h-4 w-4" />Əlavə et</button>
          </form>
          <button type="button" onClick={() => setRanks(DEFAULT_RANKS)} className="mt-2 text-xs font-semibold text-brand hover:underline">Standart siyahını qaytar</button>
        </Card>

        <Card icon={Briefcase} title="Vəzifələr və onların səlahiyyətləri" hint="Hər vəzifə bir rola aiddir. Vəzifənin səlahiyyətləri onu tutan bütün hesablara keçir (öz «fərdi» səlahiyyəti olanlardan başqa). Hesabı olan vəzifənin adını dəyişmək olar, silmək olmaz." testId="system-positions">
          {ROLE_GROUPS.map(([role, label]) => (
            <div key={role} className="mb-4 last:mb-0">
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-600">{label}</p>
              <ul className="space-y-1.5">
                {positions.filter((item) => item.role === role).map((item) => {
                  const count = holders(item);
                  return (
                    <li key={item.id} className="rounded-xl border border-slate-200">
                      <div className="flex flex-wrap items-center gap-2 px-2 py-1.5">
                        <input aria-label="Vəzifənin adı" value={item.name} onChange={(event) => patch(item.id, { name: event.target.value })} className={`${workInput} min-w-[12rem] flex-1 py-1.5`} />
                        <span className="text-xs text-slate-600">{count} hesab</span>
                        <button type="button" aria-expanded={open === item.id} onClick={() => setOpen(open === item.id ? null : item.id)} className={`rounded-lg border px-2 py-1 text-xs font-semibold ${item.rights ? 'border-warning-border bg-warning-soft text-warning-strong' : 'border-slate-300 bg-white text-slate-700'}`}>
                          {item.rights ? 'Məhdud səlahiyyət' : 'Bütün bölmələr'}
                        </button>
                        <button type="button" title={count ? 'Bu vəzifədə hesab var: əvvəlcə hesabları başqa vəzifəyə keçirin' : 'Vəzifəni sil'} disabled={count > 0} onClick={() => setPositions(positions.filter((other) => other.id !== item.id))} className="rounded-lg p-1.5 text-slate-600 hover:bg-danger-soft hover:text-danger disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
                      </div>
                      {open === item.id && (
                        <div className="border-t border-slate-200 p-3">
                          <label className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-800">
                            <input type="checkbox" checked={item.rights !== null} onChange={(event) => patch(item.id, { rights: event.target.checked ? rightsFor(item.role, null) : null })} />
                            Bu vəzifənin səlahiyyətlərini məhdudlaşdır
                          </label>
                          <RightsMatrix role={item.role} value={item.rights} onChange={item.rights ? (rights) => patch(item.id, { rights }) : undefined} label={`${item.name}: səlahiyyətlər`} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <form className="mt-4 flex flex-wrap gap-2 border-t border-slate-200 pt-4" onSubmit={(event) => { event.preventDefault(); addPosition(); }}>
            <input aria-label="Yeni vəzifə" placeholder="Yeni vəzifə, məs. Kafedra rəisi" value={newPosition.name} onChange={(event) => setNewPosition({ ...newPosition, name: event.target.value })} className={`${workInput} min-w-[12rem] flex-1`} />
            <Select aria-label="Yeni vəzifənin rolu" value={newPosition.role} onChange={(event) => setNewPosition({ ...newPosition, role: event.target.value as UserRole })} className={`${workInput} w-auto`}>
              {ROLE_GROUPS.map(([role, label]) => <option key={role} value={role}>{label}</option>)}
            </Select>
            <button type="submit" className={workButton}><Plus className="h-4 w-4" />Əlavə et</button>
          </form>
          {state.ownRights > 0 && <p className="mt-3 text-xs text-slate-600">{state.ownRights} hesabın öz (fərdi) səlahiyyəti var: vəzifənin dəyişikliyi onlara təsir etmir.</p>}
        </Card>
      </div>

      {error && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}
      {/* The bar comes with the first change, so it covers nothing before. */}
      {changed && <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-sm backdrop-blur">
        <span className="mr-auto text-xs font-semibold text-warning-strong">Yadda saxlanmamış dəyişikliklər var</span>
        <button type="button" onClick={() => take(state)} disabled={!changed || saving} className={workButton}><RotateCcw className="h-4 w-4" />Ləğv et</button>
        <button type="button" onClick={() => void save()} disabled={!changed || saving} className={workPrimary} data-testid="personnel-save"><Save className="h-4 w-4" />{saving ? 'Saxlanılır...' : 'Yadda saxla'}</button>
      </div>}
    </div>
  );
}
