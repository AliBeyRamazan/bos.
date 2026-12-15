import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { KursantAnketi } from '@/app/components/kursant-anketi';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { fetchAlerts, type AlertsResponse } from '@/app/lib/alerts-api';
import { fetchPlatoonOverview, type PlatoonOverview } from '@/app/lib/statistics-api';
import { fetchStudentProfile, type StudentProfile } from '@/app/lib/students-api';
import { formatScheduleTeacherLabel } from '@/app/lib/schedule-teacher-label';
import { AttendanceRate } from '@/app/components/extract-shared';

// What a number on the home page opens: the risk group or the unfilled lessons of a course or
// platoon, or the cadets of one platoon.
export type Drill =
  | { kind: 'risk'; course: number; team?: number }
  | { kind: 'unfilled'; course: number; team?: number }
  | { kind: 'platoon'; course: number; team: number };

const th = 'px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700';
const place = (course: number, team?: number) => (team ? `${ordinal(course)} kurs, ${ordinal(team)} taqım` : `${ordinal(course)} kurs`);

// Opens a cadet's profile from any list on the home page.
export function useCadetProfile() {
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const open = async (studentId: number) => {
    try {
      setProfile(await fetchStudentProfile(studentId));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Profil yüklənmədi');
    }
  };
  const dialog = (
    <Dialog open={Boolean(profile)} onOpenChange={(value) => !value && setProfile(null)}>
      {profile && <KursantAnketi profile={profile} canRestore={false} restoring={false} onRestore={() => undefined} onClose={() => setProfile(null)} />}
    </Dialog>
  );
  return { open, dialog };
}

function CadetName({ id, name, number, onOpen }: { id: number; name: string; number: string; onOpen: (id: number) => void }) {
  return (
    <button type="button" onClick={() => onOpen(id)} className="text-left">
      <span className="block font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover">{name}</span>
      <span className="block text-xs text-meta">{number}</span>
    </button>
  );
}

export function DrillDialog({ drill, onClose }: { drill: Drill | null; onClose: () => void }) {
  const [alerts, setAlerts] = useState<AlertsResponse | null>(null);
  const [platoon, setPlatoon] = useState<PlatoonOverview | null>(null);
  const [error, setError] = useState('');
  const profile = useCadetProfile();

  useEffect(() => {
    if (!drill) return;
    let cancelled = false;
    setError('');
    setPlatoon(null);
    const load = drill.kind === 'platoon'
      ? fetchPlatoonOverview(drill.course, drill.team).then((data) => !cancelled && setPlatoon(data))
      : fetchAlerts().then((data) => !cancelled && setAlerts(data));
    load.catch((loadError) => !cancelled && setError(loadError instanceof Error ? loadError.message : 'Məlumat yüklənmədi'));
    return () => {
      cancelled = true;
    };
  }, [drill]);

  if (!drill) return null;
  const inScope = (row: { course: number; team: number }) => row.course === drill.course && (drill.team === undefined || row.team === drill.team);
  const title =
    drill.kind === 'risk' ? `Risk qrupu — ${place(drill.course, drill.team)}`
      : drill.kind === 'unfilled' ? `Doldurulmamış dərslər — ${place(drill.course, drill.team)}`
        : `${place(drill.course, drill.team)} — kursantlar`;

  let body: React.ReactNode = <p className="py-6 text-center text-sm text-slate-600">Yüklənir...</p>;
  if (error) body = <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</div>;
  else if (drill.kind === 'risk' && alerts) {
    const rows = alerts.risk.cadets.filter(inScope);
    body = rows.length === 0 ? <p className="py-6 text-center text-sm text-slate-600">Risk qrupunda kursant yoxdur.</p> : (
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-slate-100 shadow-[0_1px_0_var(--color-slate-300)]"><tr><th className={th}>Kursant</th><th className={th}>Taqım</th><th className={th}>Səbəb</th></tr></thead>
        <tbody className="divide-y divide-slate-200">
          {rows.map((cadet) => (
            <tr key={cadet.studentId} className="align-top">
              <td className="px-3 py-2"><CadetName id={cadet.studentId} name={cadet.studentName} number={cadet.studentNumber} onOpen={profile.open} /></td>
              <td className="whitespace-nowrap px-3 py-2 text-slate-700">{cadet.course}/{cadet.team}</td>
              <td className="px-3 py-2 text-slate-700">{cadet.reasons.join('; ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  } else if (drill.kind === 'unfilled' && alerts) {
    const rows = alerts.unfilled.lessons.filter(inScope);
    body = rows.length === 0 ? <p className="py-6 text-center text-sm text-slate-600">Doldurulmamış dərs yoxdur.</p> : (
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-slate-100 shadow-[0_1px_0_var(--color-slate-300)]"><tr><th className={th}>Tarix</th><th className={th}>Taqım</th><th className={th}>Fənn</th><th className={th}>Müəllim</th></tr></thead>
        <tbody className="divide-y divide-slate-200">
          {rows.map((lesson) => (
            <tr key={lesson.id}>
              <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-900">{formatDate(lesson.date)} <span className="text-meta">{lesson.startTime}</span></td>
              <td className="px-3 py-2 text-slate-700">{lesson.course}/{lesson.team}</td>
              <td className="px-3 py-2 text-slate-700">{lesson.subject}</td>
              <td className="px-3 py-2 text-slate-700">{formatScheduleTeacherLabel(lesson.teacher)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  } else if (drill.kind === 'platoon' && platoon) {
    body = (
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-slate-100 shadow-[0_1px_0_var(--color-slate-300)]">
          <tr><th className={th}>Kursant</th><th className={th}>Orta bal (100)</th><th className={th}>Davamiyyət</th><th className={th}>Diqqət</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {platoon.students.map((cadet) => (
            <tr key={cadet.studentId} className="align-top">
              <td className="px-3 py-2"><CadetName id={cadet.studentId} name={cadet.studentName} number={cadet.studentNumber} onOpen={profile.open} /></td>
              <td className="px-3 py-2 font-semibold text-slate-900">{cadet.averageScore ?? '—'}</td>
              <td className="px-3 py-2 text-slate-700">{cadet.attendanceRate === null ? '—' : <AttendanceRate rate={cadet.attendanceRate} />}</td>
              <td className={`px-3 py-2 ${cadet.riskReasons.length ? 'text-danger' : 'text-meta'}`}>{cadet.riskReasons.join('; ') || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <>
      <Dialog open onOpenChange={(value) => !value && onClose()}>
        <DialogContent className="max-h-[88vh] overflow-hidden rounded-2xl sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {drill.kind === 'platoon'
                ? 'Ən aşağı baldan yuxarıya. Kursantın adına basın — anketi açılır.'
                : drill.kind === 'risk'
                  ? 'Semestr imtahanına buraxılması təhlükədə olan kursantlar: imkanı qalmayan və ya indiki templə çatmayan. Adına basın — anketi açılır.'
                  : 'Keçirilmiş, amma davamiyyəti və qiyməti yazılmamış dərslər.'}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[62vh] overflow-auto rounded-xl border border-slate-200">{body}</div>
        </DialogContent>
      </Dialog>
      {profile.dialog}
    </>
  );
}
