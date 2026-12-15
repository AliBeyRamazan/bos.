// "Sorğularım": the teacher's own correction and hand-over requests with their answers: what was
// asked, who decided and when, and the decider's note. A pending request may be withdrawn while the
// substitute has written nothing in the lesson.
import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ArrowRightLeft, CheckCircle2, Clock3, Edit3, RefreshCw, Send, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { fetchTeacherRequests, deleteTeacherRequest, type TeacherRequest } from '@/app/lib/request-api';
import { correctionValueLabel } from '@/app/components/journal/journal-dialogs';
import { formatDisplayDate } from '@/app/components/journal/model';
import { weekdayOf } from '@/app/lib/academy-time';
import { ConfirmDialog, type ConfirmDialogState } from '@/app/components/confirm-dialog';
import { WorkspaceEmpty, WorkspaceIntro, WorkspaceNotice } from '@/app/components/workspace-ui';
import { formatDateTime } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import { canEdit } from '@/app/leadership/sections';

type Filter = 'all' | 'Gozlemede' | 'Tesdiqlendi' | 'Reddedildi';

const STATUS: Record<string, { label: string; icon: typeof Clock3; className: string }> = {
  Gozlemede: { label: 'Gözləmədə', icon: Clock3, className: 'border-warning-border bg-warning-soft text-warning-strong' },
  Tesdiqlendi: { label: 'Təsdiqləndi', icon: CheckCircle2, className: 'border-success-border bg-success-soft text-success-strong' },
  Reddedildi: { label: 'Rədd edildi', icon: XCircle, className: 'border-danger-border bg-danger-soft text-danger-strong' },
};
const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'all', label: 'Hamısı' },
  { key: 'Gozlemede', label: 'Gözləmədə' },
  { key: 'Tesdiqlendi', label: 'Təsdiqləndi' },
  { key: 'Reddedildi', label: 'Rədd edildi' },
];

const numberIn = (value: unknown) => String(value ?? '').match(/\d+/)?.[0] || '';
const place = (request: TeacherRequest) => [numberIn(request.course) && `${ordinal(numberIn(request.course))} kurs`, numberIn(request.team) && `${ordinal(numberIn(request.team))} taqım`].filter(Boolean).join(', ');
// The cadet's name is the start of a correction's message ("Abbasov Sadiq: 8 → Qayıb. Səbəb: …").
const cadetOf = (request: TeacherRequest) => (request.message.includes(':') ? request.message.split(':')[0].trim() : '');
const reasonOf = (request: TeacherRequest) => {
  const marker = request.requestType === 'grade-edit' ? 'Səbəb: ' : 'Qeyd: ';
  const at = request.message.indexOf(marker);
  return at >= 0 ? request.message.slice(at + marker.length).trim() : '';
};

export function MyRequests() {
  const [requests, setRequests] = useState<TeacherRequest[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [refresh, setRefresh] = useState(0);
  const [confirm, setConfirm] = useState<ConfirmDialogState | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError('');
    fetchTeacherRequests()
      .then((rows) => { if (!cancelled) setRequests(rows); })
      .catch((failure) => { if (!cancelled) setError(failure instanceof Error ? failure.message : 'Sorğular yüklənmədi'); });
    return () => { cancelled = true; };
  }, [refresh]);

  const sorted = useMemo(
    () => [...(requests || [])].sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt))),
    [requests]
  );
  const counts = useMemo(() => {
    const result: Record<Filter, number> = { all: sorted.length, Gozlemede: 0, Tesdiqlendi: 0, Reddedildi: 0 };
    for (const request of sorted) if (request.status in result) result[request.status as Filter] += 1;
    return result;
  }, [sorted]);
  const shown = filter === 'all' ? sorted : sorted.filter((request) => request.status === filter);

  const withdraw = (request: TeacherRequest) => setConfirm({
    title: 'Sorğu geri götürülsün?',
    description: request.requestType === 'replacement-teacher'
      ? 'Dərs sizə qayıdacaq və jurnalını özünüz dolduracaqsınız.'
      : 'Düzəliş sorğusu silinəcək; jurnaldakı qeyd olduğu kimi qalacaq.',
    confirmLabel: 'Geri götür',
    cancelLabel: 'Saxla',
    destructive: true,
    onConfirm: async () => {
      setConfirm(null);
      try {
        await deleteTeacherRequest(request.id);
        toast.success('Sorğu geri götürüldü.');
        setRefresh((value) => value + 1);
      } catch (failure) {
        toast.error(failure instanceof Error ? failure.message : 'Sorğu geri götürülmədi');
      }
    },
  });

  return (
    <div className="workspace-content space-y-5" data-testid="my-requests">
      <WorkspaceIntro
        title="Sorğularım"
        eyebrow="Müəllim"
        icon={Send}
        description="Göndərdiyiniz düzəliş və əvəzedici müəllim sorğuları, onlara verilən cavab və qeyd."
        actions={<button type="button" onClick={() => setRefresh((value) => value + 1)} className="work-button inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-900 shadow-sm hover:bg-slate-50"><RefreshCw className="h-4 w-4" />Yenilə</button>}
      />
      <div role="group" aria-label="Sorğuların statusu" className="flex flex-wrap gap-1.5">
        {FILTERS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={`work-tab inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-semibold ${filter === key ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            {label}<span className={`text-xs ${filter === key ? 'text-slate-200' : 'text-meta'}`}>{counts[key]}</span>
          </button>
        ))}
      </div>

      {error && <WorkspaceNotice action={<button type="button" onClick={() => setRefresh((value) => value + 1)} className="font-semibold underline">Yenidən yoxla</button>}>{error}</WorkspaceNotice>}
      {!requests && !error ? (
        <WorkspaceEmpty loading title="" />
      ) : !shown.length ? (
        <WorkspaceEmpty icon={Send} title={sorted.length ? 'Bu statusda sorğu yoxdur' : 'Hələ sorğu göndərməmisiniz'} description="Düzəliş sorğusu və əvəzedici müəllim jurnalın yuxarısındakı düymələrlə göndərilir." />
      ) : (
        <ul className="space-y-2">
          {shown.map((request) => {
            const status = STATUS[request.status] || STATUS.Gozlemede;
            const StatusIcon = status.icon;
            const correction = request.requestType === 'grade-edit';
            const reason = reasonOf(request);
            return (
              <li key={request.id} className="data-in rounded-xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="my-request">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                      {correction ? <Edit3 className="h-4 w-4 text-brand" /> : <ArrowRightLeft className="h-4 w-4 text-brand" />}
                      {correction ? 'Düzəliş sorğusu' : 'Əvəzedici müəllim'}
                      <span className="font-normal text-slate-600">· {request.subject}{request.lessonType ? ` (${request.lessonType === 'Mühazirə' ? 'Mühazirə' : 'Seminar'})` : ''}</span>
                    </p>
                    <p className="mt-1 text-sm text-slate-700">
                      {weekdayOf(request.date)}, {formatDisplayDate(String(request.date).slice(0, 10))}{request.startTime ? ` · ${request.startTime}` : ''} · {place(request)}
                    </p>
                  </div>
                  <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${status.className}`}><StatusIcon className="h-3.5 w-3.5" />{status.label}</span>
                </div>
                {correction ? (
                  <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                    {cadetOf(request) && <span className="font-semibold text-slate-900">{cadetOf(request)}:</span>}
                    <span className="rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">{correctionValueLabel('cell', request.currentValue)}</span>
                    <ArrowRight className="h-4 w-4 text-meta" aria-label="dəyişir" />
                    <span className="rounded-md border border-brand-muted bg-brand-soft px-2 py-0.5 font-semibold text-brand">{correctionValueLabel('cell', request.proposedValue)}</span>
                  </p>
                ) : (
                  <p className="mt-3 text-sm text-slate-700">Dərs <b className="text-slate-900">{request.targetTeacherName || 'həmkar'}</b> müəllimə təhvil verildi.</p>
                )}
                {reason && <p className="mt-2 text-sm text-slate-600">{correction ? 'Səbəb' : 'Qeyd'}: {reason}</p>}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-xs text-meta">
                  <span>
                    Göndərilib: {formatDateTime(request.createdAt)}
                    {request.resolvedAt && <> · {status.label}: {formatDateTime(request.resolvedAt)}{request.resolvedByName ? ` (${request.resolvedByName})` : ''}</>}
                  </span>
                  {request.status === 'Gozlemede' && canEdit('my-requests') && (
                    <button type="button" onClick={() => withdraw(request)} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50">Geri götür</button>
                  )}
                </div>
                {request.resolutionNote && <p className="mt-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700"><b>Cavab:</b> {request.resolutionNote}</p>}
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog request={confirm} onOpenChange={(open) => !open && setConfirm(null)} />
    </div>
  );
}
