// The timetable's rooms: the name the timetable writes, the full name, the kind (lecture hall,
// seminar room, shooting range...) and the seats, which the timetable's room view compares with the
// platoons a lesson brings together. Read by everyone, changed in the edit mode.
import { useEffect, useMemo, useState } from 'react';
import { DoorOpen, Plus, RotateCcw, Save, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ROOM_KINDS, fetchRooms, saveRooms, type Room } from '@/app/lib/rooms-api';
import { Select } from '@/app/components/ui/select';
import { workButton, workInput, workPrimary } from '@/app/components/workspace-ui';

type Row = Room & { key: number };
let nextKey = 0;
const withKeys = (rooms: Room[]): Row[] => rooms.map((room) => ({ ...room, key: (nextKey += 1) }));
const strip = (rows: Row[]): Room[] => rows.map(({ key: _key, ...room }) => room);

export function RoomsEditor({ editing }: { editing: boolean }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [saved, setSaved] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const load = (rooms: Room[]) => {
    setRows(withKeys(rooms));
    setSaved(JSON.stringify(rooms));
  };
  useEffect(() => {
    fetchRooms().then(load).catch((failure) => setError(failure instanceof Error ? failure.message : 'Otaqlar yüklənmədi'));
  }, []);

  const changed = rows !== null && JSON.stringify(strip(rows)) !== saved;
  const needle = query.trim().toLocaleLowerCase('az');
  const shown = useMemo(() => (rows || []).filter((row) => !needle || `${row.name} ${row.title}`.toLocaleLowerCase('az').includes(needle)), [rows, needle]);
  const update = (key: number, patch: Partial<Room>) => setRows((current) => (current || []).map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const save = async () => {
    if (!rows) return;
    setSaving(true);
    setError('');
    try {
      load(await saveRooms(strip(rows)));
      toast.success('Otaqlar yadda saxlanıldı');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Otaqlar saxlanılmadı');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="work-surface space-y-3 p-4 sm:p-5" data-testid="settings-rooms">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><DoorOpen className="h-4 w-4 text-brand" />Otaqlar</h4>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">Ad cədvəldə yazıldığı kimidir (məs. K1-T01, E-401). Yer sayı cədvəlin «Otaqlar» görünüşündə taqımların sayı ilə müqayisə edilir.</p>
        </div>
        <label className="relative block w-56"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input aria-label="Otaq axtarışı" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Otaq axtarışı" className={`${workInput} pl-9`} /></label>
      </div>
      {!rows ? <p className="text-sm text-slate-600">{error || 'Yüklənir...'}</p> : (
        <div className="max-h-[28rem] overflow-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="sticky top-0 bg-white text-left text-[11px] font-bold uppercase tracking-wide text-slate-600"><tr><th className="py-2 pr-2">Ad (cədvəldə)</th><th className="py-2 pr-2">Tam adı</th><th className="py-2 pr-2">Növ</th><th className="py-2 pr-2">Yer</th><th /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((row) => (
                <tr key={row.key} data-testid="room-row">
                  <td className="py-1 pr-2"><input aria-label="Otağın adı" disabled={!editing} value={row.name} onChange={(event) => update(row.key, { name: event.target.value })} className={workInput} /></td>
                  <td className="py-1 pr-2"><input aria-label={`${row.name}: tam adı`} disabled={!editing} value={row.title} onChange={(event) => update(row.key, { title: event.target.value })} className={workInput} /></td>
                  <td className="py-1 pr-2"><Select aria-label={`${row.name}: növ`} disabled={!editing} value={row.kind} onChange={(event) => update(row.key, { kind: event.target.value })} className={workInput}>{Object.entries(ROOM_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></td>
                  <td className="w-24 py-1 pr-2"><input aria-label={`${row.name}: yer sayı`} disabled={!editing} type="number" min={0} value={row.capacity} onChange={(event) => update(row.key, { capacity: Number(event.target.value) })} className={workInput} /></td>
                  <td className="py-1">{editing && <button type="button" onClick={() => setRows((current) => (current || []).filter((item) => item.key !== row.key))} className="rounded-lg p-2 text-slate-600 hover:bg-danger-soft hover:text-danger" aria-label={`${row.name || 'Otağı'} sil`}><Trash2 className="h-4 w-4" /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p className="py-3 text-sm text-slate-600">Otaq yoxdur.</p>}
        </div>
      )}
      {error && rows && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}
      {editing && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!rows} onClick={() => { setQuery(''); setRows((current) => [...withKeys([{ name: '', title: '', kind: 'seminar', capacity: 30 }]), ...(current || [])]); }} className={workButton}><Plus className="h-4 w-4" />Otaq əlavə et</button>
          <span className="ml-auto flex gap-2">
            <button type="button" disabled={!changed || saving} onClick={() => load(JSON.parse(saved))} className={workButton}><RotateCcw className="h-4 w-4" />Ləğv et</button>
            <button type="button" disabled={!changed || saving} onClick={() => void save()} className={workPrimary} data-testid="rooms-save"><Save className="h-4 w-4" />{saving ? 'Saxlanılır...' : 'Otaqları saxla'}</button>
          </span>
        </div>
      )}
    </section>
  );
}
