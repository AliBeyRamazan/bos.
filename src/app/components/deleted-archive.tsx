import { WorkspaceMetric, WorkspaceEmpty, WorkspaceNotice, workButton } from '@/app/components/workspace-ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Eye, RotateCcw, Search, X, ArchiveRestore, BookOpen, Users, CalendarDays, Layers3, Loader2 } from 'lucide-react';
import {
  fetchDeletedArchive,
  fetchDeletedArchiveEntry,
  restoreDeletedArchiveEntry,
  type DeletedArchiveDetail,
  type DeletedArchiveEntry,
  type DeletedArchiveKind,
} from '@/app/lib/archive-api';
import { ConfirmDialog, type ConfirmDialogState } from '@/app/components/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/app/components/ui/dialog';
import { PaginationBar, usePagination } from '@/app/components/pagination';
import { ordinal } from '@backend/services/ordinals';
import { formatDate, formatDateTime } from '@backend/services/dates';
import { Select } from '@/app/components/ui/select';
import { formatCount } from '@/app/lib/format';
import { canEdit } from '@/app/leadership/sections';

const kindLabels: Record<DeletedArchiveKind, string> = {
  student: 'Kursant',
  students: 'Kursantlar',
  team: 'Taqım',
  subject: 'Fənn',
  kafedra: 'Kafedra',
};

function describeCounts(entry: DeletedArchiveEntry) {
  const parts = [
    entry.counts.students ? `${entry.counts.students} kursant` : '',
    entry.counts.subjects ? `${entry.counts.subjects} fənn` : '',
    entry.counts.grades ? `${entry.counts.grades} qiymət` : '',
    entry.counts.attendance ? `${entry.counts.attendance} davamiyyət` : '',
    entry.counts.schedule ? `${entry.counts.schedule} dərs` : '',
    entry.counts.notes ? `${entry.counts.notes} qeyd` : '',
  ].filter(Boolean);
  return parts.join(', ') || 'Əlavə qeyd yoxdur';
}

// Deleted cadets, teams, subjects and kafedras with everything that belonged to them.
export function DeletedArchivePanel({ viewerRole = 'admin' }: { viewerRole?: 'admin' | 'teacher' | 'inspector' }) {
  // Bringing back needs "Dəyişmə" in Arxiv (Səlahiyyətlər).
  const canRestore = canEdit('archive');
  const [entries, setEntries] = useState<DeletedArchiveEntry[]>([]);
  const [kind, setKind] = useState<DeletedArchiveKind | ''>('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [detail, setDetail] = useState<DeletedArchiveDetail | null>(null);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmDialogState | null>(null);
  const [restoringId, setRestoringId] = useState('');
  const [detailLoadingId, setDetailLoadingId] = useState('');
  const generation = useRef(0);
  const detailGeneration = useRef(0);
  const pagination = usePagination(entries, 25, `${kind}|${query}|${entries.length}`);

  const load = async (nextKind = kind, nextQuery = query) => {
    const current = ++generation.current;
    try {
      setLoading(true);
      setError('');
      const response = await fetchDeletedArchive({ kind: nextKind, q: nextQuery });
      if (current === generation.current) setEntries(response.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)));
    } catch (loadError) {
      if (current !== generation.current) return;
      setEntries([]);
      setError(loadError instanceof Error ? loadError.message : 'Arxiv yüklənmədi');
    } finally {
      if (current === generation.current) setLoading(false);
    }
  };

  // Loaded once when the archive opens; later loads come from the filters and buttons.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    void loadRef.current('', '');
    return () => { generation.current += 1; detailGeneration.current += 1; };
  }, []);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void load();
  };

  const openDetail = async (entry: DeletedArchiveEntry) => {
    const current = ++detailGeneration.current;
    setDetailLoadingId(entry.id);
    try {
      setError('');
      const response = await fetchDeletedArchiveEntry(entry.id);
      if (current === detailGeneration.current) setDetail(response);
    } catch (detailError) {
      if (current === detailGeneration.current) setError(detailError instanceof Error ? detailError.message : 'Arxiv qeydi açılmadı');
    } finally { if (current === detailGeneration.current) setDetailLoadingId(''); }
  };

  const requestRestore = (entry: DeletedArchiveEntry) => {
    setConfirmRequest({
      title: 'Bərpa edilsin?',
      description: `${entry.title} — ${describeCounts(entry)} əvvəlki yerinə qaytarılacaq.`,
      confirmLabel: 'Bərpa et',
      onConfirm: async () => {
        setConfirmRequest(null);
        try {
          setRestoringId(entry.id);
          setError('');
          setMessage('');
          await restoreDeletedArchiveEntry(entry.id);
          setDetail(null);
          setMessage(`${entry.title} bərpa edildi`);
          await load();
        } catch (restoreError) {
          setError(restoreError instanceof Error ? restoreError.message : 'Bərpa alınmadı');
        } finally {
          setRestoringId('');
        }
      },
    });
  };

  return (
    <div className="space-y-5" data-testid="deleted-archive">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <WorkspaceMetric label="Arxiv qeydləri" value={entries.length} icon={Layers3} loading={loading && !entries.length} hint="Cari axtarış nəticələri" />
        <WorkspaceMetric label="Bərpa edilən kursantlar" value={entries.reduce((sum, entry) => sum + entry.counts.students, 0)} icon={Users} tone="blue" loading={loading && !entries.length} />
        <WorkspaceMetric label="Qiymət qeydləri" value={formatCount(entries.reduce((sum, entry) => sum + entry.counts.grades, 0))} icon={BookOpen} tone="blue" loading={loading && !entries.length} />
        <WorkspaceMetric label="Dərs qeydləri" value={entries.reduce((sum, entry) => sum + entry.counts.schedule, 0)} icon={CalendarDays} tone="violet" loading={loading && !entries.length} />
      </div>
      <p className="text-sm text-slate-600">
        {viewerRole === 'admin'
          ? 'Silinmiş kursantlar, taqımlar, fənlər və kafedralar qiymət və davamiyyət qeydləri ilə birlikdə burada saxlanılır və bərpa edilə bilər.'
          : 'Kursunuzdan silinmiş kursantlar və taqımlar qiymət və davamiyyət qeydləri ilə birlikdə burada saxlanılır və bərpa edilə bilər.'}
      </p>

      <form onSubmit={handleSubmit} className="work-surface flex flex-col gap-3 p-4 sm:p-5 md:flex-row md:items-end">
        <label className="block md:w-48">
          <span className="mb-1 block text-xs font-semibold text-slate-800">Növ</span>
          <Select
            value={kind}
            onChange={(event) => {
              const nextKind = event.target.value as DeletedArchiveKind | '';
              setKind(nextKind);
              void load(nextKind, query);
            }}
            className="w-full rounded-lg border border-input px-3 py-2.5 text-sm"
          >
            <option value="">Hamısı</option>
            {(viewerRole === 'admin' ? (Object.keys(kindLabels) as DeletedArchiveKind[]) : (['student', 'students', 'team'] as DeletedArchiveKind[])).map((value) => (
              <option key={value} value={value}>{kindLabels[value]}</option>
            ))}
          </Select>
        </label>
        <label className="block flex-1">
          <span className="mb-1 block text-xs font-semibold text-slate-800">Axtarış</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Ad, fənn, kafedra, silən şəxs"
            className="w-full rounded-lg border border-input bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring"
          />
        </label>
        <button type="submit" disabled={loading} className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-60">
          <Search className="h-4 w-4" />
          {loading ? 'Axtarılır...' : 'Axtar'}
        </button>
        <button type="button" className={workButton} disabled={loading} onClick={() => { setKind(''); setQuery(''); void load('', ''); }}>Təmizlə</button>
      </form>

      {error && <WorkspaceNotice>{error}</WorkspaceNotice>}
      {message && <WorkspaceNotice tone="success">{message}</WorkspaceNotice>}

      <div className="work-surface overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4"><div><h3 className="text-sm font-semibold text-slate-800">Silinmiş məlumatlar</h3><p className="mt-1 text-xs text-slate-600">Ən yeni əvvəl · {entries.length} qeyd</p></div><ArchiveRestore className="h-5 w-5 work-accent" /></div>
        <div className="overflow-auto">
          <table className="work-table min-w-[900px]">
            <thead className="bg-slate-100">
              <tr>
                <th className="px-4 py-3 text-left font-semibold text-slate-700">Növ</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-700">Nə silinib</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-700">Tərkibi</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-700">Silinmə vaxtı</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-700">Silən</th>
                <th className="px-4 py-3 text-right font-semibold text-slate-700">Əməliyyat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {pagination.pageRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-600">
                    <WorkspaceEmpty loading={loading} icon={ArchiveRestore} title="Arxivdə silinmiş məlumat yoxdur" description="Silinən məlumatlar əlaqəli qeydlərlə birlikdə burada görünəcək." />
                  </td>
                </tr>
              ) : pagination.pageRows.map((entry) => (
                <tr key={entry.id} className="hover:bg-slate-200">
                  <td className="px-4 py-3">
                    <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{kindLabels[entry.kind] || entry.kind}</span>
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-900">{entry.title}</td>
                  <td className="px-4 py-3 text-slate-700">{describeCounts(entry)}</td>
                  <td className="px-4 py-3 text-slate-700">{formatDateTime(entry.deletedAt)}</td>
                  <td className="px-4 py-3 text-slate-700">{entry.deletedByName || '-'}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => void openDetail(entry)} disabled={Boolean(detailLoadingId)} aria-label={`${entry.title} — bax`} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 hover:border-slate-400">
                        {detailLoadingId === entry.id ? <Loader2 className="h-3.5 w-3.5 animate-spin text-live" /> : <Eye className="h-3.5 w-3.5" />}
                        Bax
                      </button>
                      {canRestore && <button
                        type="button"
                        data-testid="deleted-archive-restore"
                        onClick={() => requestRestore(entry)}
                        disabled={Boolean(restoringId)}
                        className="inline-flex items-center gap-1 rounded-lg border border-transparent bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-60"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        {restoringId === entry.id ? 'Bərpa olunur...' : 'Bərpa et'}
                      </button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={pagination.page}
          pageCount={pagination.pageCount}
          total={pagination.total}
          start={pagination.start}
          pageSize={pagination.pageSize}
          onPageChange={pagination.setPage}
          label="Arxiv səhifələri"
        />
      </div>

      <Dialog open={Boolean(detail)} onOpenChange={(open) => !open && setDetail(null)}>
        {detail && (
          <DialogContent hideClose className="max-h-[90vh] max-w-4xl overflow-hidden rounded-xl p-0">
            <div className="flex items-start justify-between border-b border-slate-200 bg-white px-6 py-4">
              <div>
                <DialogTitle className="text-lg font-bold text-slate-900">{detail.title}</DialogTitle>
                <DialogDescription className="mt-1 text-sm text-slate-600">
                  {formatDateTime(detail.deletedAt)} — {detail.deletedByName || '-'}
                </DialogDescription>
              </div>
              <div className="flex items-center gap-2">
                {canRestore && <button
                  type="button"
                  onClick={() => requestRestore(detail)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-hover active:bg-brand-deep"
                >
                  <RotateCcw className="h-4 w-4" />
                  Bərpa et
                </button>}
                <button type="button" onClick={() => setDetail(null)} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900" aria-label="Bağla">
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="max-h-[calc(90vh-88px)] space-y-4 overflow-auto p-6 text-sm">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[['Kursant', detail.counts.students], ['Qiymət', detail.counts.grades], ['Davamiyyət', detail.counts.attendance], ['Dərs', detail.counts.schedule]].map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 bg-white p-3"><p className="text-xs text-slate-700">{label}</p><p className="mt-1 text-xl font-bold text-slate-900">{value}</p></div>)}</div>
              {(detail.data.students || []).length > 0 && (
                <div className="rounded-xl border border-slate-200">
                  <div className="border-b border-slate-200 px-4 py-2 font-semibold">Kursantlar</div>
                  <ul className="divide-y divide-slate-200">
                    {(detail.data.students || []).map((student) => (
                      <li key={student.id} className="px-4 py-2">
                        {student.surname} {student.name} — {ordinal(student.course)} kurs, {ordinal(student.team)} taqım ({student.studentNumber})
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {(detail.data.grades || []).length > 0 && (
                <div className="rounded-xl border border-slate-200">
                  <div className="border-b border-slate-200 px-4 py-2 font-semibold">Qiymətlər ({detail.data.grades?.length})</div>
                  <div className="max-h-72 overflow-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 border-b border-slate-300 bg-slate-100 text-slate-700">
                        <tr>
                          <th className="px-4 py-2 text-left">Tarix</th>
                          <th className="px-4 py-2 text-left">Kurs</th>
                          <th className="px-4 py-2 text-left">Fənn</th>
                          <th className="px-4 py-2 text-left">Qiymət</th>
                          <th className="px-4 py-2 text-left">Müəllim</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {(detail.data.grades || []).slice(0, 500).map((grade) => (
                          <tr key={grade.id}>
                            <td className="px-4 py-2">{formatDate(grade.date)}</td>
                            <td className="px-4 py-2">{grade.courseId || '-'}</td>
                            <td className="px-4 py-2">{grade.subject}</td>
                            <td className="px-4 py-2 font-semibold">{grade.grade}</td>
                            <td className="px-4 py-2">{grade.teacherName || grade.teacher || '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              {(['attendance', 'schedule'] as const).map((collection) => {
                const rows = detail.data[collection] || [];
                if (!rows.length) return null;
                return <section key={collection} className="overflow-hidden rounded-xl border border-slate-200"><h4 className="border-b border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold">{collection === 'attendance' ? 'Davamiyyət' : 'Dərs cədvəli'} ({rows.length})</h4><div className="max-h-64 overflow-auto"><table className="work-table min-w-[550px]"><thead><tr><th>Tarix</th><th>Fənn</th><th>{collection === 'attendance' ? 'Status' : 'Müəllim'}</th></tr></thead><tbody>{rows.slice(0, 500).map((row, index) => <tr key={row.id || index}><td>{formatDate(row.date)}</td><td>{row.subject || '—'}</td><td>{collection === 'attendance' ? row.status : row.teacherName || row.teacher || '—'}</td></tr>)}</tbody></table></div>{rows.length > 500 && <p className="px-4 py-2 text-xs text-slate-600">İlk 500 qeyd göstərilir. Bərpa bütün qeydləri əhatə edir.</p>}</section>;
              })}
            </div>
          </DialogContent>
        )}
      </Dialog>
      <ConfirmDialog request={confirmRequest} onOpenChange={(open) => !open && setConfirmRequest(null)} />
    </div>
  );
}
