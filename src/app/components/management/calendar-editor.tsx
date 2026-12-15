// The academic calendar in the edit mode: the oath, the days without lessons, field training,
// holidays and the midterm checks, each with its days, its courses (none: every course) and whether
// lessons stop. Saved as a whole; every screen reads the saved calendar from then on.
import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { fetchCalendarEvents, saveCalendarEvents, type CalendarEvent } from '@/app/lib/calendar-api';
import { allCourses } from '@/app/lib/academy-settings';
import { Select } from '@/app/components/ui/select';
import { workButton, workInput, workPrimary } from '@/app/components/workspace-ui';

const KINDS: Array<[string, string]> = [
  ['ders_yoxdur', 'Dərs keçirilmir / bayram'],
  ['andicme_merasimi', 'Andiçmə'],
  ['sehra_telimi', 'Səhra təlimi'],
  ['araliq_imtahani', 'Aralıq yoxlaması'],
  ['diger', 'Digər tədbir'],
];
type Row = CalendarEvent & { key: number };
let nextKey = 0;
const withKeys = (events: CalendarEvent[]): Row[] => events.map((event) => ({ ...event, key: (nextKey += 1) }));
const strip = (rows: Row[]): CalendarEvent[] => rows.map(({ key: _key, ...event }) => event);

export function CalendarEditor() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [saved, setSaved] = useState('');
  const [midterms, setMidterms] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = (events: CalendarEvent[]) => {
    setRows(withKeys(events));
    setSaved(JSON.stringify(events));
  };
  useEffect(() => {
    fetchCalendarEvents().then(load).catch((failure) => setError(failure instanceof Error ? failure.message : 'Təqvim yüklənmədi'));
  }, []);

  const changed = rows !== null && JSON.stringify(strip(rows)) !== saved;
  const shown = useMemo(() => (rows || []).filter((row) => midterms || row.kind !== 'araliq_imtahani'), [rows, midterms]);
  const midtermCount = (rows || []).filter((row) => row.kind === 'araliq_imtahani').length;
  const update = (key: number, patch: Partial<CalendarEvent>) => setRows((current) => (current || []).map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const save = async () => {
    if (!rows) return;
    setSaving(true);
    setError('');
    try {
      load(await saveCalendarEvents(strip(rows)));
      toast.success('Akademik təqvim yadda saxlanıldı');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Təqvim saxlanılmadı');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="work-surface space-y-4 p-4 sm:p-5" data-testid="calendar-editor">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-slate-900"><CalendarDays className="h-4 w-4 text-brand" />Akademik təqvim: redaktə</h3>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600">Kurs seçilməyibsə, tədbir bütün kurslar üçündür. «Dərs keçirilmir» işarəsi olan günlər cədvəldə və xəbərdarlıqlarda nəzərə alınır. Aralıq yoxlamaları «İmtahanlar»dakı idxalla da gəlir.</p>
        </div>
        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700"><input type="checkbox" checked={midterms} onChange={(event) => setMidterms(event.target.checked)} />Aralıq yoxlamalarını göstər ({midtermCount})</label>
      </div>
      {!rows ? <p className="text-sm text-slate-600">{error || 'Yüklənir...'}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="text-left text-[11px] font-bold uppercase tracking-wide text-slate-600">
              <tr><th className="py-2 pr-2">Ad</th><th className="py-2 pr-2">Başlanğıc</th><th className="py-2 pr-2">Son</th><th className="py-2 pr-2">Kurslar</th><th className="py-2 pr-2">Növ</th><th className="py-2 pr-2">Dərs keçirilmir</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((row) => (
                <tr key={row.key} data-testid="calendar-row">
                  <td className="py-1.5 pr-2"><input aria-label="Tədbirin adı" value={row.name} onChange={(event) => update(row.key, { name: event.target.value })} className={workInput} /></td>
                  <td className="py-1.5 pr-2"><input aria-label={`${row.name || 'Tədbir'}: başlanğıc`} type="date" value={row.start} onChange={(event) => update(row.key, { start: event.target.value, end: row.end && row.end >= event.target.value ? row.end : event.target.value })} className={workInput} /></td>
                  <td className="py-1.5 pr-2"><input aria-label={`${row.name || 'Tədbir'}: son`} type="date" value={row.end} onChange={(event) => update(row.key, { end: event.target.value })} className={workInput} /></td>
                  <td className="py-1.5 pr-2">
                    <span className="flex gap-1" role="group" aria-label={`${row.name || 'Tədbir'}: kurslar`}>
                      {allCourses().map((course) => {
                        const on = row.courses.includes(course);
                        return <button key={course} type="button" aria-pressed={on} onClick={() => update(row.key, { courses: on ? row.courses.filter((item) => item !== course) : [...row.courses, course].sort() })} className={`h-8 w-8 rounded-lg border text-xs font-semibold ${on ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>{course}</button>;
                      })}
                    </span>
                  </td>
                  <td className="py-1.5 pr-2"><Select aria-label={`${row.name || 'Tədbir'}: növ`} value={row.kind} onChange={(event) => update(row.key, { kind: event.target.value })} className={workInput}>{KINDS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></td>
                  <td className="py-1.5 pr-2 text-center"><input aria-label={`${row.name || 'Tədbir'}: dərs keçirilmir`} type="checkbox" checked={row.blocksLessons} onChange={(event) => update(row.key, { blocksLessons: event.target.checked })} /></td>
                  <td className="py-1.5"><button type="button" onClick={() => setRows((current) => (current || []).filter((item) => item.key !== row.key))} className="rounded-lg p-2 text-slate-600 hover:bg-danger-soft hover:text-danger" aria-label={`${row.name || 'Tədbiri'} sil`}><Trash2 className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && rows && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!rows} onClick={() => setRows((current) => [...withKeys([{ name: '', start: '', end: '', courses: [], kind: 'ders_yoxdur', blocksLessons: true }]), ...(current || [])])} className={workButton} data-testid="calendar-add"><Plus className="h-4 w-4" />Tədbir əlavə et</button>
        <span className="ml-auto flex gap-2">
          <button type="button" disabled={!changed || saving} onClick={() => rows && load(JSON.parse(saved))} className={workButton}><RotateCcw className="h-4 w-4" />Ləğv et</button>
          <button type="button" disabled={!changed || saving} onClick={() => void save()} className={workPrimary} data-testid="calendar-save"><Save className="h-4 w-4" />{saving ? 'Saxlanılır...' : 'Yadda saxla'}</button>
        </span>
      </div>
    </section>
  );
}
