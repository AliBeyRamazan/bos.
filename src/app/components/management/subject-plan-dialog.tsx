// A subject's MTP hours per course: lectures, seminars, practice and kollokvium, and the total (the
// sum unless more is written, e.g. an exam's consultation). "Tədris planı" in Hesabatlar compares
// them with the timetable.
import { useEffect, useState } from 'react';
import { ListChecks, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { Select } from '@/app/components/ui/select';
import { workButton, workInput, workPrimary } from '@/app/components/workspace-ui';
import { updateAdminSubjectPlan, type AdminSubject, type SubjectPlanRow } from '@/app/lib/admin-api';
import { allCourses } from '@/app/lib/academy-settings';
import { ordinal } from '@backend/services/ordinals';

const PARTS: Array<['lecture' | 'seminar' | 'practice' | 'kollokvium', string]> = [['lecture', 'Mühazirə'], ['seminar', 'Seminar'], ['practice', 'Təcrübə'], ['kollokvium', 'Kollokvium']];
const sumOf = (row: SubjectPlanRow) => PARTS.reduce((total, [part]) => total + (Number(row[part]) || 0), 0);

export function SubjectPlanDialog({ subject, onClose, onSaved }: { subject: AdminSubject | null; onClose: () => void; onSaved: () => void }) {
  const [rows, setRows] = useState<SubjectPlanRow[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!subject) return;
    setRows((subject.plan || []).map((row) => ({ ...row })));
    setError('');
  }, [subject]);
  if (!subject) return null;

  const free = allCourses().filter((course) => !rows.some((row) => row.course === course));
  const update = (index: number, patch: Partial<SubjectPlanRow>) => setRows((current) => current.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await updateAdminSubjectPlan(subject.id, rows.map((row) => ({ ...row, total: Math.max(Number(row.total) || 0, sumOf(row)) })));
      toast.success(`${subject.name}: MTP saatları saxlanıldı`);
      onSaved();
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Plan saxlanılmadı');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-3xl" data-testid="subject-plan-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ListChecks className="h-5 w-5 text-brand" />{subject.name}: MTP saatları</DialogTitle>
          <DialogDescription>Akademik saatlar (1 cüt dərs = 2 saat), hər kurs üçün. Cəmi hissələrin cəmindən az ola bilməz.</DialogDescription>
        </DialogHeader>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead className="text-left text-[11px] font-bold uppercase tracking-wide text-slate-600"><tr><th className="py-2 pr-2">Kurs</th>{PARTS.map(([, label]) => <th key={label} className="py-2 pr-2">{label}</th>)}<th className="py-2 pr-2">Cəmi</th><th /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row, index) => (
                <tr key={row.course}>
                  <td className="py-1.5 pr-2 font-semibold">{ordinal(row.course)} kurs</td>
                  {PARTS.map(([part, label]) => <td key={part} className="py-1.5 pr-2"><input aria-label={`${ordinal(row.course)} kurs: ${label}`} type="number" min={0} value={row[part]} onChange={(event) => update(index, { [part]: Number(event.target.value) })} className={workInput} /></td>)}
                  <td className="py-1.5 pr-2"><input aria-label={`${ordinal(row.course)} kurs: cəmi`} type="number" min={sumOf(row)} value={Math.max(Number(row.total) || 0, sumOf(row))} onChange={(event) => update(index, { total: Number(event.target.value) })} className={workInput} /></td>
                  <td className="py-1.5"><button type="button" onClick={() => setRows((current) => current.filter((_, at) => at !== index))} className="rounded-lg p-2 text-slate-600 hover:bg-danger-soft hover:text-danger" aria-label={`${ordinal(row.course)} kursu plandan çıxar`}><Trash2 className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <p className="py-3 text-sm text-slate-600">Planda kurs yoxdur.</p>}
        </div>
        {free.length > 0 && (
          <div className="flex items-center gap-2">
            <Select aria-label="Plana kurs" value="" onChange={(event) => event.target.value && setRows((current) => [...current, { course: Number(event.target.value), total: 0, lecture: 0, seminar: 0, practice: 0, kollokvium: 0 }].sort((a, b) => a.course - b.course))} className={`${workInput} w-48`}>
              <option value="">Kurs əlavə et...</option>
              {free.map((course) => <option key={course} value={course}>{ordinal(course)} kurs</option>)}
            </Select>
            <Plus className="h-4 w-4 text-slate-400" />
          </div>
        )}
        {error && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={saving} className={workButton}>Ləğv et</button>
          <button type="button" onClick={() => void save()} disabled={saving} className={workPrimary} data-testid="subject-plan-save">{saving ? 'Saxlanılır...' : 'Yadda saxla'}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
