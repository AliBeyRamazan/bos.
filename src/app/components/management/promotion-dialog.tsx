// "Yeni tədris ili": every course moves up one, after a look at what will happen. The preview shows
// each course and what it becomes (the last one graduates into the archive), the platoons moving with
// their cadets, the club members leaving. Each inspector is decided on one by one: goes up with their
// course, stays with the course number or is released. The year is typed to confirm; a backup is
// taken first where the server makes them.
import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, DatabaseBackup, GraduationCap, UserCog } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { workButton, workInput, workPrimary } from '@/app/components/workspace-ui';
import { fetchPromotionPreview, promoteCourses, type InspectorMove, type PromotionPreview, type PromotionResult } from '@/app/lib/students-api';
import { fetchBackupStatus, type BackupStatus } from '@/app/lib/system-api';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { formatCount } from '@/app/lib/format';

const MOVES: Array<[InspectorMove, string]> = [['follow', 'Kursu ilə keçir'], ['stay', 'Kurs nömrəsində qalır'], ['release', 'Kursdan ayrılır']];
const placesText = (assigned: Array<{ course: number; team: number }>) => assigned.map((item) => (item.team ? `${ordinal(item.course)} kurs, ${ordinal(item.team)} taqım` : `${ordinal(item.course)} kurs`)).join('; ') || 'təhkim yoxdur';

export function PromotionDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [preview, setPreview] = useState<PromotionPreview | null>(null);
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [moves, setMoves] = useState<Record<string, InspectorMove>>({});
  const [year, setYear] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<PromotionResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setMoves({});
    setYear('');
    setError('');
    setResult(null);
    fetchPromotionPreview().then(setPreview).catch((failure) => setError(failure instanceof Error ? failure.message : 'Baxış yüklənmədi'));
    fetchBackupStatus().then(setBackup).catch(() => setBackup(null));
  }, [open]);

  const alreadyDone = preview?.lastPromotionYear === preview?.year;
  const undecided = preview ? preview.inspectors.filter((item) => !moves[item.id]).length : 0;
  const ready = Boolean(preview) && !alreadyDone && undecided === 0 && year.trim() === String(preview?.year);

  const run = async () => {
    if (!preview) return;
    setWorking(true);
    setError('');
    try {
      setResult(await promoteCourses({ year: Number(year), inspectors: moves }));
      onDone();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Kurslar keçirilmədi');
    } finally {
      setWorking(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !working && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl sm:max-w-3xl" data-testid="promotion-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><GraduationCap className="h-5 w-5 text-brand" />Yeni tədris ili</DialogTitle>
          <DialogDescription>Bütün kurslar bir pillə keçirilir; son kurs məzun olur və bütün qiymətləri ilə arxivə köçür.</DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-3" data-testid="promotion-done">
            <p className="flex items-center gap-2 rounded-xl border border-success-border bg-success-soft px-3 py-2 text-sm font-semibold text-success-strong"><CheckCircle2 className="h-4 w-4" />Kurslar keçirildi: {formatCount(result.promoted)} kursant növbəti kursda, {formatCount(result.graduated)} məzun arxivdə.</p>
            {result.backup?.ok && <p className="text-xs text-slate-600">Əvvəlcə ehtiyat nüsxə alındı: {result.backup.file}</p>}
            {result.inspectors.length > 0 && (
              <ul className="space-y-1 text-sm">
                {result.inspectors.map((item) => <li key={item.name}><b>{item.name}</b>: {item.before} <ArrowRight className="inline h-3.5 w-3.5" /> {item.after}</li>)}
              </ul>
            )}
            <div className="rounded-xl border border-info-border bg-info-soft p-3 text-sm text-slate-900">
              <p className="font-semibold">İndi:</p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-5">
                <li>«Kursantlar və taqımlar»da 1-ci kursa taqımlar əlavə edin və yeni kursantların siyahısını fayldan idxal edin.</li>
                <li>«Dərs cədvəli»ndə yeni tədris ilinin cədvəlini yükləyin.</li>
                <li>Ayrılan inspektorlara «Giriş hesabları»nda yeni kurs təhkim edin.</li>
              </ol>
            </div>
            <div className="flex justify-end"><button type="button" onClick={onClose} className={workPrimary}>Bağla</button></div>
          </div>
        ) : !preview ? (
          error ? <p role="alert" className="text-sm text-danger-strong">{error}</p> : <p className="text-sm text-slate-600">Yüklənir...</p>
        ) : (
          <div className="space-y-5">
            {alreadyDone && <p role="alert" className="rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-sm text-warning-strong">Kurslar {ordinal(preview.year)} ildə artıq keçirilib. Təkrar keçirmə kursantları iki pillə irəli aparardı.</p>}
            {!alreadyDone && !preview.due && <p className="rounded-xl border border-info-border bg-info-soft px-3 py-2 text-sm text-slate-900">Keçid günü: {formatDate(preview.promotionDate)}. Kursları bu gündən əvvəl də keçirmək olar.</p>}

            <section>
              <h4 className="mb-2 text-sm font-bold text-slate-900">Kurslar</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="promotion-courses">
                  <thead className="text-left text-[11px] font-bold uppercase tracking-wide text-slate-600"><tr><th className="py-1.5 pr-3">İndi</th><th className="py-1.5 pr-3">Kursant</th><th className="py-1.5 pr-3">Taqımlar</th><th className="py-1.5">Olacaq</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.courses.map((item) => (
                      <tr key={item.course}>
                        <td className="py-1.5 pr-3 font-semibold">{ordinal(item.course)} kurs</td>
                        <td className="py-1.5 pr-3 tabular-nums">{formatCount(item.students)}</td>
                        <td className="py-1.5 pr-3 text-slate-700">{item.platoons.length}</td>
                        <td className="py-1.5">{item.becomes ? `${ordinal(item.becomes)} kurs (taqımları ilə)` : <span className="font-semibold text-brand">Məzun · arxivə</span>}</td>
                      </tr>
                    ))}
                    <tr><td className="py-1.5 pr-3 text-slate-600">Yeni qəbul</td><td className="py-1.5 pr-3">—</td><td className="py-1.5 pr-3">—</td><td className="py-1.5">1-ci kurs (taqımsız: sonra əlavə edilir)</td></tr>
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-slate-600">
                {formatCount(preview.graduates)} kursant məzun olur.{preview.clubMembersGraduating ? ` Onlar ${formatCount(preview.clubMembersGraduating)} dərnək üzvlüyündən çıxır.` : ''}
                {preview.limitedTeachers ? ` Kursla məhdudlaşdırılmış ${preview.limitedTeachers} müəllim öz kurslarında qalır (fənn hər il eyni kursda keçilir).` : ''}
              </p>
            </section>

            {preview.inspectors.length > 0 && (
              <section data-testid="promotion-inspectors">
                <h4 className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-900"><UserCog className="h-4 w-4 text-brand" />İnspektorlar <span className="text-xs font-normal text-slate-600">— hər biri üçün seçin</span></h4>
                <ul className="space-y-2">
                  {preview.inspectors.map((inspector) => (
                    <li key={inspector.id} className="rounded-xl border border-slate-200 p-3">
                      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2"><span className="font-semibold text-slate-900">{inspector.name}</span><span className="text-xs text-slate-600">indi: {placesText(inspector.assigned)}</span></div>
                      <div role="radiogroup" aria-label={`${inspector.name}: tədris ilində`} className="flex flex-wrap gap-1.5">
                        {MOVES.map(([key, label]) => (
                          <button key={key} type="button" role="radio" aria-checked={moves[inspector.id] === key} onClick={() => setMoves((current) => ({ ...current, [inspector.id]: key }))} className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${moves[inspector.id] === key ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{label}</button>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="rounded-xl border border-slate-200 p-3">
              <p className="flex items-center gap-2 text-sm font-semibold text-slate-900"><DatabaseBackup className="h-4 w-4 text-brand" />Ehtiyat nüsxə</p>
              <p className="mt-1 text-xs text-slate-600">
                {backup?.demo ? 'Demo rejimi: məlumatlar bu brauzerdədir, server nüsxəsi yoxdur.'
                  : backup?.configured ? `Keçirmədən dərhal əvvəl yeni nüsxə alınacaq${backup.lastBackupAt ? ` (sonuncu: ${formatDate(backup.lastBackupAt)})` : ''}. Alınmasa, kurslar keçirilmir.`
                    : 'Serverdə gecəlik ehtiyat nüsxə qurulmayıb: keçirmədən əvvəl əl ilə nüsxə alın.'}
              </p>
            </section>

            {!alreadyDone && (
              <label className="block text-sm font-semibold text-slate-800">Təsdiq üçün ili yazın: {preview.year}
                <input aria-label="Təsdiq üçün il" value={year} onChange={(event) => setYear(event.target.value)} inputMode="numeric" maxLength={4} className={`${workInput} mt-1 max-w-[10rem]`} />
              </label>
            )}
            {error && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {undecided > 0 && !alreadyDone && <span className="mr-auto text-xs text-warning-strong">{undecided} inspektor üçün seçim edilməyib</span>}
              <button type="button" onClick={onClose} disabled={working} className={workButton}>Ləğv et</button>
              <button type="button" onClick={() => void run()} disabled={!ready || working} className={workPrimary} data-testid="promotion-run">{working ? 'Keçirilir...' : 'Kursları keçir'}</button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
