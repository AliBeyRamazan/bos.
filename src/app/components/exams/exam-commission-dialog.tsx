// Who signs an exam record sheet: the commission's chair and members, the subject's teacher (from
// the timetable) and the head of the kafedra. Kept on the server for each subject, so the next sheet
// of the same subject is filled in already, on any computer (this browser's copy while offline).
import { useEffect, useMemo, useState } from 'react';
import { FileText, Users } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { useSchedule } from '@/app/components/platoon-picker';
import { workButton, workInput, workPrimary } from '@/app/components/workspace-ui';
import type { Commission } from '@/app/components/exams/exam-protocol';
import { fetchExamCommission, saveExamCommission } from '@/app/lib/exams-api';

const storageKey = (subject: string) => `exam-commission:${subject}`;

function remembered(subject: string): Partial<Commission> {
  try {
    return JSON.parse(localStorage.getItem(storageKey(subject)) || '{}') as Partial<Commission>;
  } catch {
    return {};
  }
}

export function ExamCommissionDialog({ open, course, team, subject, onCancel, onConfirm }: {
  open: boolean;
  course: string;
  team: string;
  subject: string;
  onCancel: () => void;
  onConfirm: (commission: Commission) => void;
}) {
  const schedule = useSchedule();
  // The platoon's teacher of the subject in the timetable, a seminar's before a lecture's.
  const teacher = useMemo(() => {
    const lessons = schedule.filter((item) => String(item.course) === course && String(item.team) === team && item.subject === subject);
    const graded = lessons.filter((item) => item.lessonKind !== 'lecture');
    return String((graded[0] || lessons[0])?.teacher || '').split(' / ')[0].trim();
  }, [schedule, course, team, subject]);
  const [form, setForm] = useState<Commission>({ chair: '', members: ['', ''], teacher: '', head: '' });

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const fill = (saved: Partial<Commission>) => setForm({
      chair: saved.chair || '',
      members: [saved.members?.[0] || '', saved.members?.[1] || ''],
      teacher: teacher || saved.teacher || '',
      head: saved.head || '',
    });
    fill(remembered(subject));
    fetchExamCommission(subject).then((stored) => alive && stored && fill({ ...remembered(subject), ...stored })).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open, subject, teacher]);

  const confirm = () => {
    const commission = { ...form, chair: form.chair.trim(), members: form.members.map((name) => name.trim()), teacher: form.teacher.trim(), head: form.head.trim() };
    try {
      localStorage.setItem(storageKey(subject), JSON.stringify(commission));
    } catch {
      // the server keeps them too
    }
    // The sheet does not wait for the server: a failed save leaves this browser's copy.
    saveExamCommission(subject, { chair: commission.chair, members: commission.members, head: commission.head }).catch(() => undefined);
    onConfirm(commission);
  };

  const field = (label: string, value: string, onChange: (value: string) => void, hint?: string) => (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold text-slate-800">{label}</span>
      <input value={value} onChange={(event) => onChange(event.target.value)} maxLength={80} placeholder="Soyadı, adı" className={workInput} />
      {hint && <span className="mt-1 block text-[11px] text-meta">{hint}</span>}
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="sm:max-w-lg" data-testid="exam-commission-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Users className="h-5 w-5 text-brand" aria-hidden="true" />İmtahan komissiyası</DialogTitle>
          <DialogDescription>{subject}: adlar cədvəldə imza xətlərinin altında yazılır. Boş saxlanılan xəttə əl ilə yazılır.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {field('Komissiyanın sədri', form.chair, (chair) => setForm((current) => ({ ...current, chair })))}
          {field('Kafedra rəisi', form.head, (head) => setForm((current) => ({ ...current, head })))}
          {field('Komissiya üzvü', form.members[0], (name) => setForm((current) => ({ ...current, members: [name, current.members[1]] })))}
          {field('Komissiya üzvü', form.members[1], (name) => setForm((current) => ({ ...current, members: [current.members[0], name] })))}
          <div className="sm:col-span-2">{field('Müəllim', form.teacher, (value) => setForm((current) => ({ ...current, teacher: value })), teacher ? 'Dərs cədvəlindən götürülüb' : undefined)}</div>
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className={workButton} onClick={onCancel}>Ləğv et</button>
          <button type="button" className={workPrimary} onClick={confirm} data-testid="exam-commission-confirm"><FileText className="h-4 w-4" />Cədvəli hazırla</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
