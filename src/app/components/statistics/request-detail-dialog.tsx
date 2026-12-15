// The details of one teacher request, with approve, reject and delete.
import { Trash2, X } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import type { TeacherRequest } from '@/app/lib/request-api';
import { formatDate, formatDateTime } from '@backend/services/dates';
import { LESSON_KIND_LABELS, normalizeLessonKind } from '@backend/services/lessonKinds';
import { attendanceOptions } from '@/app/components/journal/model';

// Request records keep the ASCII values the journal stores ("Gozlemede", "Taqim 1", "Serbest isler");
// these only change how they are shown.
const REQUEST_STATUS_LABELS: Record<string, string> = {
  Gozlemede: 'Gözləmədə',
  Tesdiqlendi: 'Təsdiqləndi',
  Reddedildi: 'Rədd edildi',
};

export function requestStatusLabel(status?: string) {
  const value = String(status || '').trim() || 'Gozlemede';
  return REQUEST_STATUS_LABELS[value] || value;
}

export function requestTeamLabel(team?: string) {
  return String(team ?? '').replace(/^Taqim\b/, 'Taqım').replace('Taqım secilmeyib', 'Taqım seçilməyib');
}

export function requestSubjectLabel(subject?: string) {
  return subject === 'Fenn secilmeyib' ? 'Fənn seçilməyib' : subject || '-';
}

export function requestDateLabel(date?: string) {
  const value = String(date || '').trim();
  if (!value) return '-';
  if (value === 'Serbest isler') return 'Sərbəst işlər';
  return formatDate(value, value);
}

// The kind of lesson a request is for ("Mühazirə", "Seminar"...); older records call a seminar
// "Adi dərs", and requests sent before the kind was recorded have none ('').
export function requestLessonTypeLabel(lessonType?: string) {
  const value = String(lessonType || '').trim();
  if (!value) return '';
  if (value === 'Adi dərs') return LESSON_KIND_LABELS.seminar;
  const kind = normalizeLessonKind(value);
  return kind ? LESSON_KIND_LABELS[kind] : value;
}

// "8", "Qayıb", "Qeyd yoxdur": a correction's present or proposed value as the journal shows it.
function requestValueLabel(field: string, value?: string) {
  const text = String(value ?? '').trim();
  const status = attendanceOptions.find((option) => option.value === text);
  if (status) return status.label;
  if (text) return text;
  return field === 'grade' ? 'Qiymət yoxdur' : 'Qeyd yoxdur';
}

// What a correction changes: a grade, an attendance mark (older requests) or the whole journal
// cell, either a grade or an attendance status ("Qiymət/status: 8 → Qayıb").
export function requestChange(request: Pick<TeacherRequest, 'changeField' | 'currentValue' | 'proposedValue'>) {
  const field = String(request.changeField || '');
  if (!field) return null;
  return {
    label: field === 'grade' ? 'Qiymət' : field === 'attendance' ? 'Davamiyyət' : 'Qiymət/status',
    from: requestValueLabel(field, request.currentValue),
    to: requestValueLabel(field, request.proposedValue),
  };
}


const RESOLVER_ROLES: Record<string, string> = { admin: 'Rəhbərlik', inspector: 'İnspektor', teacher: 'Müəllim' };

// Who answered a request and when, as one line: "Nigar Əliyeva (İnspektor) · 24.10.2026 11:02".
export function requestDecisionLabel(request: TeacherRequest) {
  if (String(request.status || 'Gozlemede').trim() === 'Gozlemede') return '';
  const who = request.resolvedByName ? `${request.resolvedByName}${request.resolvedByRole ? ` (${RESOLVER_ROLES[request.resolvedByRole] || request.resolvedByRole})` : ''}` : '';
  return [who, request.resolvedAt ? formatDateTime(request.resolvedAt) : ''].filter(Boolean).join(' · ');
}

export function RequestDetailDialog({ request, updatingId, deletingId, onClose, onUpdate, onDelete, readOnly = false }: {
  request: TeacherRequest | null;
  updatingId: number | null;
  deletingId: number | null;
  onClose: () => void;
  onUpdate: (request: TeacherRequest, status: 'Tesdiqlendi' | 'Reddedildi') => void;
  onDelete: (request: TeacherRequest) => void;
  // Only "Baxış" in Müəllim sorğuları: the request is read, not answered.
  readOnly?: boolean;
}) {
  // A request is answered once; the server refuses a second answer.
  const isPending = String(request?.status || 'Gozlemede').trim() === 'Gozlemede';
  const change = request ? requestChange(request) : null;
  const lessonType = requestLessonTypeLabel(request?.lessonType);
  return (
        <Dialog open={Boolean(request)} onOpenChange={(open) => !open && onClose()}>
          {request && (
            <DialogContent hideClose className="max-h-[calc(100dvh-2rem)] max-w-2xl grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-3xl border-slate-200 p-0 shadow-2xl">
              <DialogHeader className="flex-row items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4 text-left sm:px-6">
                <div>
                  <DialogTitle className="text-xl font-bold text-slate-900">Sorğu məlumatı</DialogTitle>
                  <DialogDescription className="mt-1 text-sm text-slate-600">Sorğunun bütün təfərrüatları</DialogDescription>
                </div>
                <button
                  type="button"
                  aria-label="Bağla"
                  onClick={onClose}
                  className="rounded-lg p-2 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-5 w-5" />
                </button>
              </DialogHeader>

              <div className="space-y-4 overflow-y-auto px-5 py-5 text-sm text-slate-800 sm:px-6">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div><span className="font-semibold text-slate-600">№:</span> {request.id}</div>
                  <div><span className="font-semibold text-slate-600">Müəllim:</span> {request.teacherName}</div>
                  <div><span className="font-semibold text-slate-600">Kurs:</span> {request.course}</div>
                  <div><span className="font-semibold text-slate-600">Taqım:</span> {requestTeamLabel(request.team)}</div>
                  <div><span className="font-semibold text-slate-600">Fənn:</span> {requestSubjectLabel(request.subject)}</div>
                  <div><span className="font-semibold text-slate-600">Tarix:</span> {requestDateLabel(request.date)}</div>
                  {/* A lecture and a seminar of the same day are separate lessons: the kind tells which. */}
                  {lessonType && <div><span className="font-semibold text-slate-600">Dərs növü:</span> {lessonType}</div>}
                  <div><span className="font-semibold text-slate-600">Göndərilmə vaxtı:</span> {formatDateTime(request.createdAt)}</div>
                  <div><span className="font-semibold text-slate-600">Status:</span> {requestStatusLabel(request.status)}</div>
                  {!isPending && requestDecisionLabel(request) && <div><span className="font-semibold text-slate-600">Qərar verib:</span> {requestDecisionLabel(request)}</div>}
                  {change && (
                  <div className="sm:col-span-2">
                    <span className="font-semibold text-slate-600">{change.label}:</span>{' '}
                    <b>{change.from}</b> <span aria-hidden="true">→</span><span className="sr-only">əvəzinə</span> <b className="text-brand">{change.to}</b>
                  </div>
                )}
                {request.unlockedGradeCount !== undefined && (
                    <div><span className="font-semibold text-slate-600">Açılan qiymət:</span> {request.unlockedGradeCount}</div>
                  )}
                </div>
                <div>
                  <div className="mb-1 font-semibold text-slate-600">Sorğu mətni</div>
                  <div className="whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-slate-50 px-3 py-3">{request.message}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 border-t border-slate-200 bg-slate-50 px-5 py-4 sm:flex sm:flex-wrap sm:justify-end sm:px-6">
                <button type="button" onClick={onClose} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 transition-colors hover:border-slate-400 hover:bg-slate-50">
                  Bağla
                </button>
                {!readOnly && <>
                <button
                  type="button"
                  aria-label="Təsdiqlə"
                  onClick={() => onUpdate(request, 'Tesdiqlendi')}
                  disabled={updatingId === request.id || !isPending}
                  className="rounded-xl bg-brand px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-hover active:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {updatingId === request.id ? 'Gözləyin...' : 'Təsdiqlə'}
                </button>
                <button
                  type="button"
                  aria-label="Rədd et"
                  onClick={() => onUpdate(request, 'Reddedildi')}
                  disabled={updatingId === request.id || !isPending}
                  className="rounded-xl border border-danger-border bg-white px-4 py-2 text-sm font-medium text-danger transition-colors hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Rədd et
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(request)}
                  disabled={deletingId === request.id}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-danger-border bg-white px-4 py-2 text-sm font-medium text-danger transition-colors hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Trash2 className="h-4 w-4" />
                  {deletingId === request.id ? 'Silinir...' : 'Sorğunu sil'}
                </button>
                </>}
              </div>
            </DialogContent>
          )}
        </Dialog>
  );
}
