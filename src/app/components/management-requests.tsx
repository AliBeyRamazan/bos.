import { useMemo, useState } from 'react';
import { Check, CheckCircle2, Clock3, Inbox, MessageSquare, RefreshCw, Search, Trash2, XCircle } from 'lucide-react';
import type { TeacherRequest } from '@/app/lib/request-api';
import { academyDay, academyTime, formatDate } from '@backend/services/dates';
import { PaginationBar, usePagination } from '@/app/components/pagination';
import { InitialsAvatar, WorkspaceEmpty, WorkspaceMetric, WorkspaceNotice, workButton, workInput } from '@/app/components/workspace-ui';
import { requestChange, requestLessonTypeLabel } from '@/app/components/statistics/request-detail-dialog';

const statuses = [['', 'Hamısı'], ['Gozlemede', 'Gözləmədə'], ['Tesdiqlendi', 'Təsdiqləndi'], ['Reddedildi', 'Rədd edildi']] as const;
const statusClass: Record<string, string> = { Gozlemede: 'border-warning-border bg-warning-soft text-warning-strong', Tesdiqlendi: 'border-success-border bg-success-soft text-success-strong', Reddedildi: 'border-danger-border bg-danger-soft text-danger-strong' };
const kinds = [['', 'Bütün növlər'], ['grade-edit', 'Qiymət düzəlişi'], ['replacement-teacher', 'Əvəzedici müəllim']] as const;
const kindOf = (row: TeacherRequest) => (row.requestType === 'replacement-teacher' ? 'replacement-teacher' : 'grade-edit');
// A span of time in words: "45 dəq", "5 saat", "2 gün".
const spanLabel = (ms: number) => {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} dəq`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} saat` : `${Math.round(hours / 24)} gün`;
};
const elapsed = (from?: string, to?: string) => {
  const start = Date.parse(String(from || ''));
  const end = to ? Date.parse(to) : Date.now();
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
};
const dateLabel = (value: string) => { const date = String(value || ''); return /^\d{4}-\d{2}-\d{2}$/.test(date) ? formatDate(date) : date.replace('Serbest isler', 'Sərbəst işlər') || '—'; };

export function ManagementRequests({ requests, loading, error, updatingId, deletingId, onRefresh, onOpen, onUpdate, onDelete, scope, readOnly = false }: {
  // Whose requests these are: the whole academy or the inspector's courses.
  scope: string;
  requests: TeacherRequest[]; loading: boolean; error: string; updatingId: number | null; deletingId: number | null;
  onRefresh: () => Promise<void>; onOpen: (request: TeacherRequest) => void; onUpdate: (request: TeacherRequest, status: 'Tesdiqlendi' | 'Reddedildi') => void; onDelete: (request: TeacherRequest) => void;
  // Only "Baxış" in Müəllim sorğuları: no answering or deleting.
  readOnly?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('az');
    return requests.filter((row) => (!status || row.status === status) && (!kind || kindOf(row) === kind) && (!needle || [row.teacherName, row.subject, row.message, row.course, row.team, requestLessonTypeLabel(row.lessonType)].join(' ').toLocaleLowerCase('az').includes(needle)))
      // Waiting requests first, the longest waiting at the top; answered ones newest first.
      .sort((a, b) => Number(b.status === 'Gozlemede') - Number(a.status === 'Gozlemede') || (a.status === 'Gozlemede' ? String(a.createdAt || '').localeCompare(String(b.createdAt || '')) : String(b.createdAt || '').localeCompare(String(a.createdAt || ''))));
  }, [requests, query, status, kind]);
  const pagination = usePagination(filtered, 25, `${query}|${status}|${kind}`);
  const counts = (key: string) => requests.filter((row) => row.status === key).length;
  // How long answers take: the mean over answered requests that record their answer time.
  const answerTimes = requests.filter((row) => row.status !== 'Gozlemede').map((row) => elapsed(row.createdAt, row.resolvedAt)).filter((value): value is number => value !== null && Boolean(value));
  const meanAnswer = answerTimes.length ? spanLabel(answerTimes.reduce((sum, value) => sum + value, 0) / answerTimes.length) : null;
  const oldestPending = Math.max(0, ...requests.filter((row) => row.status === 'Gozlemede').map((row) => elapsed(row.createdAt) || 0));
  return <div className="space-y-5">
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <WorkspaceMetric label="Bütün sorğular" value={requests.length} icon={MessageSquare} loading={loading && !requests.length} hint={scope} />
      <WorkspaceMetric label="Baxılmasını gözləyir" value={counts('Gozlemede')} icon={Clock3} tone="amber" loading={loading && !requests.length} hint={oldestPending ? `ən köhnəsi gözləyir: ${spanLabel(oldestPending)}` : 'Əvvəlcə bu sorğulara baxın'} />
      <WorkspaceMetric label="Təsdiqlənib" value={counts('Tesdiqlendi')} icon={CheckCircle2} tone="emerald" loading={loading && !requests.length} hint={meanAnswer ? `orta cavab müddəti ${meanAnswer}` : undefined} />
      <WorkspaceMetric label="Rədd edilib" value={counts('Reddedildi')} icon={XCircle} tone="danger" loading={loading && !requests.length} />
    </div>
    {error && <WorkspaceNotice>{error}</WorkspaceNotice>}
    <section className="work-surface overflow-hidden" aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4"><div><h3 className="flex items-center gap-2 text-base font-semibold text-slate-900"><Inbox className="h-4 w-4 work-accent" />Sorğular</h3><p className="mt-1 text-xs text-slate-600">Müəllimlərin düzəliş və əvəzetmə sorğuları</p></div><button type="button" onClick={() => void onRefresh()} disabled={loading} className={workButton}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-live' : ''}`} />Yenilə</button></div>
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 px-5 py-4 xl:flex-row xl:items-center">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sorğu statusu">{statuses.map(([key, label]) => <button key={key} type="button" onClick={() => setStatus(key)} aria-pressed={status === key} className={`rounded-lg px-3 py-2 text-xs font-semibold ${status === key ? 'work-selected' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`}>{label}<span className={`ml-1.5 ${status === key ? 'text-slate-200' : 'text-meta'}`}>{key ? counts(key) : requests.length}</span></button>)}</div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sorğunun növü">{kinds.map(([key, label]) => <button key={key} type="button" onClick={() => setKind(key)} aria-pressed={kind === key} className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${kind === key ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}>{label}<span className={`ml-1.5 ${kind === key ? 'text-white/80' : 'text-meta'}`}>{key ? requests.filter((row) => kindOf(row) === key).length : requests.length}</span></button>)}</div>
        <label className="relative block xl:w-72"><span className="sr-only">Sorğularda axtarış</span><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Müəllim, fənn, sorğu..." className={`${workInput} pl-9`} /></label>
      </div>
      {!filtered.length ? <WorkspaceEmpty loading={loading} icon={Inbox} title="Sorğu tapılmadı" description={status || query ? 'Başqa status seçin və ya axtarış sözünü dəyişin.' : 'Müəllimlərdən daxil olan sorğular burada görünəcək.'} /> : <div className="overflow-auto"><table className="work-table min-w-[1040px]">
        <thead><tr><th>Müəllim</th><th>Kurs / taqım</th><th>Fənn / dərs tarixi</th><th>Sorğu</th><th>Göndərildi</th><th>Status</th><th>Əməliyyat</th></tr></thead>
        <tbody>{pagination.pageRows.map((request) => {
          const busy = updatingId === request.id || deletingId === request.id;
          const lessonType = requestLessonTypeLabel(request.lessonType);
          const change = request.requestType === 'replacement-teacher' ? null : requestChange(request);
          return <tr key={request.id} className="align-top">
            <td><div className="flex items-center gap-2.5"><InitialsAvatar name={request.teacherName} /><span className="max-w-[180px] font-semibold text-slate-800">{request.teacherName}</span></div></td>
            <td className="whitespace-nowrap text-slate-700">{request.course}<p className="mt-1 text-xs text-meta">{String(request.team || '—').replace(/Taqim/g, 'Taqım').replace(/taqim/g, 'taqım')}</p></td>
            <td className="max-w-[190px]"><span className="font-medium text-slate-700">{request.subject}</span><p className="mt-1 text-xs text-meta">{dateLabel(request.date)}{lessonType && ` · ${lessonType}`}</p></td>
            <td className="max-w-[250px]"><button type="button" onClick={() => onOpen(request)} className="line-clamp-2 text-left leading-relaxed text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover">{request.message}</button>{change && <p className="mt-1 text-xs text-slate-700">{change.label}: <b className="font-semibold text-slate-900">{change.from}</b> <span aria-hidden="true">→</span><span className="sr-only">əvəzinə</span> <b className="font-semibold text-brand">{change.to}</b></p>}<span className="mt-1 inline-block text-[10px] text-meta">{request.requestType === 'replacement-teacher' ? 'Əvəzedici müəllim' : 'Qiymət düzəlişi'}</span></td>
            <td className="whitespace-nowrap text-xs text-meta">{formatDate(academyDay(request.createdAt))}<p className="mt-1 text-meta">{academyTime(request.createdAt)}</p></td>
            <td><span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-1 text-[10px] font-semibold ${statusClass[request.status] || 'border-slate-300 bg-slate-100 text-slate-700'}`}>{statuses.find(([key]) => key === request.status)?.[1] || request.status}</span>{(() => {
              const waited = request.status === 'Gozlemede' ? elapsed(request.createdAt) : elapsed(request.createdAt, request.resolvedAt);
              if (waited === null || (request.status !== 'Gozlemede' && !request.resolvedAt)) return null;
              const late = request.status === 'Gozlemede' && waited > 2 * 86_400_000;
              return <p className={`mt-1.5 whitespace-nowrap text-[11px] ${late ? 'font-semibold text-warning-strong' : 'text-meta'}`}>{request.status === 'Gozlemede' ? `gözləyir: ${spanLabel(waited)}` : `${spanLabel(waited)} ərzində cavablandı`}</p>;
            })()}</td>
            <td>{!readOnly && <div className="flex items-center gap-1.5"><button type="button" aria-label="Təsdiqlə" title="Təsdiqlə" disabled={busy || request.status !== 'Gozlemede'} onClick={() => onUpdate(request, 'Tesdiqlendi')} className="rounded-lg border border-brand bg-brand p-2 text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-30"><Check className="h-4 w-4" /></button><button type="button" aria-label="Rədd et" title="Rədd et" disabled={busy || request.status !== 'Gozlemede'} onClick={() => onUpdate(request, 'Reddedildi')} className="rounded-lg border border-danger-border bg-white p-2 text-danger hover:bg-danger-soft disabled:opacity-30"><XCircle className="h-4 w-4" /></button><button type="button" aria-label="Sorğunu sil" title="Sil" disabled={busy} onClick={() => onDelete(request)} className="rounded-lg p-2 text-slate-600 hover:bg-danger-soft hover:text-danger disabled:opacity-30"><Trash2 className="h-4 w-4" /></button></div>}</td>
          </tr>;
        })}</tbody>
      </table></div>}
      <PaginationBar {...pagination} onPageChange={pagination.setPage} label="Sorğular səhifələri" />
    </section>
  </div>;
}
