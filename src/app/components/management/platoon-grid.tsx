// The platoons of a course as cards: how many cadets each holds against the limit of 25, the one
// chosen, and (in the edit mode) taking a platoon away or adding the next one. Also the dialog that
// moves chosen cadets to another platoon, with each platoon's room.
import { useState } from 'react';
import { ArrowRightLeft, Plus, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { Select } from '@/app/components/ui/select';
import { workInput } from '@/app/components/workspace-ui';
import { ordinal } from '@backend/services/ordinals';
import { onAcademySettings } from '@backend/services/academySettings';

// The academy's platoons hold at most 25 cadets.
// A platoon holds 25 cadets unless the academy set another number (İdarəetmə → Tənzimləmələr).
export let PLATOON_LIMIT = 25;
onAcademySettings((settings) => {
  PLATOON_LIMIT = settings.rules.platoonLimit;
});

export type PlatoonCount = { course: number; team: number; count: number };

function fill(count: number) {
  if (count > PLATOON_LIMIT) return { bar: 'bg-danger', text: 'text-danger-strong', note: `${count - PLATOON_LIMIT} artıq` };
  if (count === 0) return { bar: 'bg-slate-300', text: 'text-meta', note: 'boş' };
  if (count === PLATOON_LIMIT) return { bar: 'bg-success', text: 'text-success-strong', note: 'dolu' };
  return { bar: 'bg-brand', text: 'text-slate-700', note: `${PLATOON_LIMIT - count} yer` };
}

export function PlatoonGrid({ course, teams, counts, selected, onSelect, editing, onAdd, onRemove, itTeams }: {
  course: number;
  teams: number[];
  counts: PlatoonCount[];
  selected: number;
  onSelect: (team: number) => void;
  editing: boolean;
  onAdd: () => void;
  onRemove: (team: number) => void;
  itTeams?: Set<number>;
}) {
  const countOf = (team: number) => counts.find((item) => item.course === course && item.team === team)?.count ?? 0;
  return (
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6 2xl:grid-cols-8" role="group" aria-label={`${ordinal(course)} kursun taqımları`} data-testid="platoon-grid">
      {teams.map((team) => {
        const count = countOf(team);
        const look = fill(count);
        const chosen = team === selected;
        return (
          <div key={team} className={`group relative rounded-xl border bg-white transition ${chosen ? 'border-brand ring-2 ring-brand/20' : 'border-slate-200 hover:border-slate-400'}`}>
            <button type="button" onClick={() => onSelect(team)} aria-pressed={chosen} className="block w-full p-2.5 text-left" aria-label={`${ordinal(team)} taqım: ${count} kursant`} data-testid={`platoon-${team}`}>
              <span className="flex items-center justify-between gap-1 text-xs font-semibold text-slate-700">{ordinal(team)} taqım{itTeams?.has(team) && <span className="rounded bg-brand-soft px-1 text-[10px] text-brand">İT</span>}</span>
              <span className="mt-1 flex items-baseline gap-1"><span className="text-xl font-bold tabular-nums text-slate-900">{count}</span><span className="text-[11px] text-meta">/ {PLATOON_LIMIT}</span></span>
              <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-slate-100"><span className={`block h-full rounded-full ${look.bar}`} style={{ width: `${Math.min(100, (count / PLATOON_LIMIT) * 100)}%` }} /></span>
              <span className={`mt-1 block text-[11px] ${look.text}`}>{look.note}</span>
            </button>
            {editing && (
              <button type="button" onClick={() => onRemove(team)} title="Taqımı sil" aria-label={`${ordinal(team)} taqımı sil`} className="absolute right-1.5 bottom-1.5 hidden rounded-md p-1 text-slate-500 hover:bg-danger-soft hover:text-danger group-hover:block">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        );
      })}
      {editing && (
        <button type="button" onClick={onAdd} className="flex min-h-[92px] flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-300 text-xs font-semibold text-slate-600 hover:border-slate-500 hover:text-slate-900" data-testid="platoon-add">
          <Plus className="h-4 w-4" />{ordinal(Math.max(0, ...teams) + 1)} taqım
        </button>
      )}
    </div>
  );
}

export function MoveDialog({ open, names, from, courses, counts, onClose, onMove }: {
  open: boolean;
  // The cadets to move, for the title.
  names: string[];
  from: { course: number; team: number };
  courses: Array<{ course: number; teams: number[] }>;
  counts: PlatoonCount[];
  onClose: () => void;
  onMove: (course: number, team: number) => Promise<void>;
}) {
  const [course, setCourse] = useState(from.course);
  const [team, setTeam] = useState(0);
  const [moving, setMoving] = useState(false);
  const teams = courses.find((item) => item.course === course)?.teams || [];
  const countOf = (value: number) => counts.find((item) => item.course === course && item.team === value)?.count ?? 0;
  const after = team ? countOf(team) + names.length : 0;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-2xl" data-testid="move-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ArrowRightLeft className="h-5 w-5 text-brand" />Başqa taqıma köçür</DialogTitle>
          <DialogDescription>
            {names.length === 1 ? names[0] : `${names.length} kursant`} · indi {ordinal(from.course)} kurs, {ordinal(from.team)} taqım. Qiymət və davamiyyət verildiyi taqımda qalır.
          </DialogDescription>
        </DialogHeader>
        <label className="block text-xs font-semibold text-slate-700">Kurs
          <Select aria-label="Köçürüləcək kurs" value={String(course)} onChange={(event) => { setCourse(Number(event.target.value)); setTeam(0); }} className={`${workInput} mt-1`}>
            {courses.map((item) => <option key={item.course} value={item.course}>{ordinal(item.course)} kurs</option>)}
          </Select>
        </label>
        <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6" role="radiogroup" aria-label="Köçürüləcək taqım">
          {teams.map((value) => {
            const same = course === from.course && value === from.team;
            const count = countOf(value);
            return (
              <button key={value} type="button" role="radio" aria-checked={team === value} disabled={same} onClick={() => setTeam(value)} className={`rounded-lg border px-2 py-1.5 text-left text-xs ${team === value ? 'border-brand bg-brand text-white' : same ? 'border-slate-200 bg-slate-100 text-meta' : 'border-slate-300 bg-white hover:border-slate-500'}`}>
                <span className="block font-semibold">{ordinal(value)} taqım</span>
                <span className={team === value ? 'text-white/80' : count >= PLATOON_LIMIT ? 'text-danger-strong' : 'text-slate-600'}>{count} / {PLATOON_LIMIT}</span>
              </button>
            );
          })}
        </div>
        {team > 0 && after > PLATOON_LIMIT && <p role="alert" className="rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-sm text-warning-strong">Köçürmədən sonra {ordinal(team)} taqımda {after} kursant olacaq: həddi {PLATOON_LIMIT}-dir.</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-slate-50">Ləğv et</button>
          <button type="button" disabled={!team || moving} onClick={async () => { setMoving(true); try { await onMove(course, team); } finally { setMoving(false); } }} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50" data-testid="move-submit">
            {moving ? 'Köçürülür...' : team ? `${ordinal(team)} taqıma köçür` : 'Taqım seçin'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
