// A cadet's family situation in the profile: full or incomplete family, a relative's guardianship
// and a short note, which leadership and the course's inspector see and keep up to date.
import { useState } from 'react';
import { HeartHandshake, Pencil, Save, X } from 'lucide-react';
import { toast } from 'sonner';
import { Select } from '@/app/components/ui/select';
import { cn } from '@/app/components/ui/utils';
import { workButton, workInput, workPrimary } from '@/app/components/workspace-ui';
import { updateStudentFamily } from '@/app/lib/students-api';
import { formatDate } from '@backend/services/dates';
import {
  FAMILY_STATUSES, FAMILY_STATUS_LABELS, GUARDIANS, GUARDIAN_LABELS, familyLabel, guardianLabel, isIncomplete, isUnderGuardianship, type Family,
} from '@backend/services/family';

const chip = 'inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-semibold';

// Header marks: only what calls for attention.
export function FamilyBadges({ family }: { family?: Family | null }) {
  return (
    <>
      {isIncomplete(family) && <span className={cn(chip, 'bg-warning-soft text-warning-strong')} data-testid="family-badge">{family?.status === 'valideynsiz' ? 'Valideynsiz' : 'Natamam ailə'}</span>}
      {isUnderGuardianship(family) && <span className={cn(chip, 'bg-warning-soft text-warning-strong')}>Himayədə</span>}
    </>
  );
}

export function FamilyCard({ studentId, family, editable, onSaved }: {
  studentId: number;
  family?: Family | null;
  editable: boolean;
  onSaved: (family: Family | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState({ familyStatus: family?.status || '', guardian: family?.guardian || '', familyNote: family?.note || '' });
  const attention = isIncomplete(family) || isUnderGuardianship(family);

  const start = () => {
    setDraft({ familyStatus: family?.status || '', guardian: family?.guardian || '', familyNote: family?.note || '' });
    setEditing(true);
  };
  const save = async () => {
    try {
      setSaving(true);
      onSaved(await updateStudentFamily(studentId, draft));
      setEditing(false);
      toast.success('Ailə vəziyyəti yadda saxlanıldı');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Yadda saxlanmadı');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={cn('rounded-lg border p-4', attention ? 'border-warning-border bg-warning-soft/40' : 'border-slate-200 bg-white')} aria-labelledby="family-title" data-testid="family-card">
      <div className="flex items-start justify-between gap-3">
        <h3 id="family-title" className="flex items-center gap-2 text-sm font-bold text-slate-900"><HeartHandshake className={cn('h-4 w-4', attention ? 'text-warning' : 'text-brand')} aria-hidden="true" />Sosial vəziyyət</h3>
        {editable && !editing && <button type="button" onClick={start} className={cn(workButton, 'h-8 px-2.5 text-xs')}><Pencil className="h-3.5 w-3.5" />Düzəlt</button>}
      </div>
      {editing ? (
        <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.5fr)_auto] md:items-end">
          <label className="block min-w-0">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-700">Ailə vəziyyəti</span>
            <Select aria-label="Ailə vəziyyəti" value={draft.familyStatus} onChange={(event) => setDraft((current) => ({ ...current, familyStatus: event.target.value }))} className={workInput}>
              <option value="">Qeyd edilməyib</option>
              {FAMILY_STATUSES.map((status) => <option key={status} value={status}>{FAMILY_STATUS_LABELS[status]}</option>)}
            </Select>
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-700">Himayədədir</span>
            <Select aria-label="Himayə" value={draft.guardian} onChange={(event) => setDraft((current) => ({ ...current, guardian: event.target.value }))} className={workInput}>
              <option value="">Xeyr</option>
              {GUARDIANS.map((guardian) => <option key={guardian} value={guardian}>{GUARDIAN_LABELS[guardian].replace(/^./, (letter) => letter.toLocaleUpperCase('az'))} yanında</option>)}
            </Select>
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-700">Qeyd</span>
            <input aria-label="Ailə haqqında qeyd" maxLength={300} value={draft.familyNote} onChange={(event) => setDraft((current) => ({ ...current, familyNote: event.target.value }))} placeholder="Məs: valideynləri xaricdə işləyir" className={workInput} />
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={() => setEditing(false)} disabled={saving} className={workButton} aria-label="Ləğv et"><X className="h-4 w-4" /></button>
            <button type="button" onClick={() => void save()} disabled={saving} className={workPrimary}><Save className="h-4 w-4" />{saving ? 'Saxlanılır...' : 'Yadda saxla'}</button>
          </div>
        </div>
      ) : (
        <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-3">
          <div><dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">Ailə</dt><dd className={cn('mt-0.5 text-sm font-semibold', isIncomplete(family) ? 'text-warning-strong' : 'text-slate-900')}>{familyLabel(family) || 'Qeyd edilməyib'}</dd></div>
          <div><dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">Himayə</dt><dd className={cn('mt-0.5 text-sm font-semibold', isUnderGuardianship(family) ? 'text-warning-strong' : 'text-slate-900')}>{guardianLabel(family) || 'Yoxdur'}</dd></div>
          <div><dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">Qeyd</dt><dd className="mt-0.5 text-sm text-slate-800">{family?.note || '—'}{family?.updatedAt && <span className="mt-0.5 block text-[11px] text-meta">Yenilənib: {formatDate(family.updatedAt.slice(0, 10))}</span>}</dd></div>
        </dl>
      )}
    </section>
  );
}
