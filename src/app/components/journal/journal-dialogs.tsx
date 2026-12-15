// The dialogs of the electronic journal: saving, a correction request, a substitute teacher and a
// cadet's scores. They only show and collect values; the journal screen owns the state.
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { Select } from '@/app/components/ui/select';
import type { ScheduleEntry } from '@/app/components/schedule-upload';
import type { ReplacementTeacherOption } from '@/app/lib/request-api';
import type { StudentRow } from '@/app/lib/students-api';
import { formatScheduleTeacherLabel } from '@/app/lib/schedule-teacher-label';
import { ordinal } from '@backend/services/ordinals';
import { gradeTone } from '@/app/components/extract-shared';
import { attendanceOptions, formatDisplayDate } from '@/app/components/journal/model';

type OpenProps = { open: boolean; onOpenChange: (open: boolean) => void };

export type SaveSummary = {
  gradeCount: number; statusCount: number; blankCount: number; freeWorkCount: number; freeWorkClearedCount: number;
  // Free work: the cadets whose total is not a whole number 0–10 (nothing is saved until corrected).
  invalidNames: string[];
  // The lesson's exceptions by name: absences and failing grades, to check before the lock.
  exceptions: Array<{ name: string; value: string; tone: 'danger' | 'muted' }>;
};

// An error of a dialog is shown in it: the page behind the dimmed overlay cannot be read.
function DialogError({ message }: { message: string }) {
  if (!message) return null;
  return <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm font-medium text-danger-strong">{message}</p>;
}

export function SavePreviewDialog({
  open, onOpenChange, course, groupLabel, subject, lessonLabel, date, studentCount, isFreeWorkMode, attendanceOnly, summary, onConfirm,
}: OpenProps & {
  course: string;
  /** "1-ci taqım", or a lecture's "Birləşmə: 1–4-cü taqımlar". */
  groupLabel: string;
  subject: string;
  /** Seminar, Mühazirə, Kollokvium...: the lesson is saved as this kind. */
  lessonLabel: string;
  date: string;
  studentCount: number;
  isFreeWorkMode: boolean;
  attendanceOnly: boolean;
  summary: SaveSummary;
  onConfirm: () => void;
}) {
  // One save per opening: a double click must not send every cadet twice.
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    if (open) setConfirmed(false);
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold text-slate-900">Jurnalı yadda saxlamağa əminsiniz?</DialogTitle>
          <DialogDescription>{ordinal(course)} kurs · {groupLabel} · {subject} · {lessonLabel} · {formatDisplayDate(date)}</DialogDescription>
        </DialogHeader>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
          {isFreeWorkMode ? <>
            {summary.invalidNames.length > 0 ? (
              <p role="alert" className="font-semibold text-danger-strong">
                Bu kursantların ümumi balı 0-dan 10-a qədər tam ədəd deyil: {summary.invalidNames.join(', ')}. Düzəldin, sonra yadda saxlayın.
              </p>
            ) : (
              <p className="font-semibold text-slate-900">{summary.freeWorkCount} kursantın sərbəst iş balı yadda saxlanacaq</p>
            )}
            {summary.freeWorkClearedCount > 0 && <p className="mt-2 font-medium text-warning-strong">{summary.freeWorkClearedCount} kursantın əvvəl yazılmış balı silinəcək.</p>}
          </> : <>
            <p className="font-semibold text-slate-900">{studentCount} kursant üzrə qeyd göndəriləcək</p>
            <p className="mt-2">{attendanceOnly ? `${summary.statusCount} davamiyyət statusu` : `${summary.gradeCount} qiymət · ${summary.statusCount} davamiyyət statusu`}</p>
            {summary.blankCount > 0 && <p className="mt-1 font-medium text-warning-strong">{summary.blankCount} boş xana avtomatik «İE · İştirak edir» kimi saxlanacaq.</p>}
            {/* What is worth a second look before the lesson locks: who was absent, who failed. */}
            {summary.exceptions.length > 0 && (
              <ul className="mt-3 max-h-40 space-y-1 overflow-auto" data-testid="save-exceptions">
                {summary.exceptions.map((item) => (
                  <li key={item.name} className="flex items-center justify-between gap-3">
                    <span className="truncate text-slate-800">{item.name}</span>
                    <span className={`shrink-0 rounded-md border px-1.5 text-xs font-semibold ${item.tone === 'danger' ? 'border-danger-border bg-danger-soft text-danger-strong' : 'border-slate-300 bg-white text-slate-700'}`}>{item.value}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 rounded-lg border border-warning-border bg-warning-soft px-3 py-2 font-medium text-warning-strong">Yadda saxladıqdan sonra jurnal bağlanır. Sonradan dəyişiklik yalnız «Düzəliş sorğusu» ilə mümkündür.</p>
          </>}
        </div>
        <DialogFooter className="mt-4 flex gap-2">
          <button type="button" onClick={() => onOpenChange(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50">Xeyr, geri qayıt</button>
          <button
            type="button"
            disabled={confirmed || (isFreeWorkMode && summary.invalidNames.length > 0)}
            onClick={() => {
              if (confirmed) return;
              setConfirmed(true);
              onOpenChange(false);
              onConfirm();
            }}
            className="rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover active:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-60"
          >
            Bəli, yadda saxla
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// 'cell' requests set the whole journal cell: a grade (the cadet was present) or a status.
export type EditField = 'grade' | 'attendance' | 'cell';

// "8", "Qayıb", "Qeyd yoxdur": how a present or proposed value reads in the request.
export function correctionValueLabel(field: EditField | string | undefined, value: string | undefined | null) {
  const text = String(value ?? '').trim();
  const status = attendanceOptions.find((option) => option.value === text);
  if (status) return status.label;
  if (text) return text;
  return field === 'grade' ? 'Qiymət yoxdur' : 'Qeyd yoxdur';
}

// What else a whole-cell change does: a status takes the grade away, a grade means the cadet was present.
function cellChangeEffect(currentValue: string, proposedValue: string) {
  const isStatus = (value: string) => attendanceOptions.some((option) => option.value === value);
  const isGrade = (value: string) => /^\d+$/.test(value);
  if (isGrade(currentValue) && isStatus(proposedValue)) return `Qiymət silinəcək, davamiyyət «${correctionValueLabel('cell', proposedValue)}» olacaq.`;
  if (isGrade(proposedValue) && !isGrade(currentValue)) return 'Qiymət yazılacaq, davamiyyət «İştirak edir» olacaq.';
  return '';
}

export function EditRequestDialog({
  open, onOpenChange, lessons, lessonDate, onLessonDateChange, students, studentId, onStudentChange, attendanceOnly,
  proposedValue, onProposedValueChange, currentValue, message, onMessageChange, messageMaxLength, error, submitting, onSubmit,
}: OpenProps & {
  /** The lessons held so far, newest first: the correction is for one of them. */
  lessons: Array<{ date: string; label: string }>;
  lessonDate: string;
  onLessonDateChange: (value: string) => void;
  students: Array<Pick<StudentRow, 'id' | 'name' | 'surname'>>;
  studentId: string;
  onStudentChange: (value: string) => void;
  /** A lecture keeps attendance only: no grades to propose. */
  attendanceOnly: boolean;
  proposedValue: string;
  onProposedValueChange: (value: string) => void;
  /** What the cadet's cell of that lesson shows now (null until a cadet and a lesson are chosen). */
  currentValue: string | null;
  message: string;
  onMessageChange: (value: string) => void;
  messageMaxLength: number;
  error: string;
  submitting: boolean;
  onSubmit: () => void;
}) {
  const valueLabel = attendanceOnly ? 'status' : 'qiymət / status';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The fields scroll, the buttons stay in view on a low screen. */}
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col gap-0 overflow-hidden rounded-3xl p-0">
        <DialogHeader className="shrink-0 px-6 pb-3 pt-6">
          <DialogTitle className="text-xl font-bold text-slate-900">Düzəliş sorğusu</DialogTitle>
          <DialogDescription>Kursantı, dərsi və yeni {valueLabel} seçin, düzəlişin səbəbini yazın və sorğunu rəhbərliyə göndərin.</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-6 pb-4">
          <div>
            <label htmlFor="journal-edit-request-student" className="mb-1 block text-sm font-semibold text-slate-800">Kursant</label>
            <Select id="journal-edit-request-student" value={studentId} onChange={(event) => onStudentChange(event.target.value)} className="w-full rounded-xl border border-input px-3 py-2.5">
              <option value="">Kursant seçin</option>
              {students.map((student) => <option key={student.id} value={student.id}>{student.surname} {student.name}</option>)}
            </Select>
          </div>
          <div>
            <label htmlFor="journal-edit-request-lesson" className="mb-1 block text-sm font-semibold text-slate-800">Dərs</label>
            <Select id="journal-edit-request-lesson" value={lessonDate} onChange={(event) => onLessonDateChange(event.target.value)} className="w-full rounded-xl border border-input px-3 py-2.5">
              {lessons.map((lesson) => <option key={lesson.date} value={lesson.date}>{lesson.label}</option>)}
            </Select>
          </div>
          {currentValue !== null && (
            <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
              Hazırkı {valueLabel}: <b className="text-slate-900">{correctionValueLabel('cell', currentValue)}</b>
            </p>
          )}
          <div>
            <label htmlFor="journal-edit-request-value" className="mb-1 block text-sm font-semibold text-slate-800">Yeni {valueLabel}</label>
            <Select id="journal-edit-request-value" value={proposedValue} onChange={(event) => onProposedValueChange(event.target.value)} className="w-full rounded-xl border border-input px-3 py-2.5">
              <option value="">Seçin</option>
              {!attendanceOnly && Array.from({ length: 11 }, (_, grade) => <option key={grade} value={String(grade)}>{grade}</option>)}
              {attendanceOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
          </div>
          {currentValue !== null && proposedValue && (
            <p className="rounded-xl border border-info-border bg-info-soft px-3 py-2 text-sm font-semibold text-info-strong">
              {correctionValueLabel('cell', currentValue)} <span aria-hidden="true">→</span><span className="sr-only">əvəzinə</span> {correctionValueLabel('cell', proposedValue)}
              {cellChangeEffect(currentValue, proposedValue) && <span className="mt-1 block text-xs font-normal text-slate-700">{cellChangeEffect(currentValue, proposedValue)}</span>}
            </p>
          )}
          <div>
            <label htmlFor="journal-edit-request-message" className="mb-1 block text-sm font-semibold text-slate-800">Qısa səbəb</label>
            <textarea
              id="journal-edit-request-message"
              value={message}
              maxLength={messageMaxLength}
              onChange={(event) => onMessageChange(event.target.value)}
              placeholder="Məsələn: qiymət səhv daxil edilmişdi"
              className="w-full resize-none rounded-xl border border-input bg-white text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring px-4 py-3"
              rows={3}
            />
          </div>
        </div>
        <div className="shrink-0 space-y-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
          <DialogError message={error} />
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => onOpenChange(false)} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-slate-900 transition-colors hover:border-slate-400 hover:bg-slate-50">
              Ləğv et
            </button>
            <button type="button" onClick={onSubmit} disabled={submitting} className="rounded-xl bg-brand px-4 py-2 text-white transition-colors hover:bg-brand-hover active:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-60">
              {submitting ? 'Göndərilir...' : 'Göndər'}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ReplacementRequestDialog({
  open, onOpenChange, lesson, groupLabel, teachers, teacherId, onTeacherChange, note, onNoteChange, noteMaxLength, error, submitting, onSubmit,
}: OpenProps & {
  lesson: ScheduleEntry | null;
  /** "Taqım 1", or a lecture's "Birləşmə: 1–4-cü taqımlar": every platoon of it is handed over. */
  groupLabel: string;
  teachers: ReplacementTeacherOption[];
  teacherId: string;
  onTeacherChange: (value: string) => void;
  note: string;
  onNoteChange: (value: string) => void;
  noteMaxLength: number;
  error: string;
  submitting: boolean;
  onSubmit: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto rounded-3xl">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold text-slate-900">Əvəzedici müəllim sorğusu</DialogTitle>
          <DialogDescription>Dərs dərhal seçdiyiniz həmkara keçir və onun jurnalında açılır; inspektor sorğuya sonra baxıb təsdiq edir.</DialogDescription>
        </DialogHeader>

        {lesson && (
          <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
            <div><span className="font-semibold">Dərs:</span> {lesson.subject}</div>
            <div><span className="font-semibold">Tarix:</span> {formatDisplayDate(lesson.date)}</div>
            <div><span className="font-semibold">Qrup:</span> {ordinal(lesson.course)} kurs / {groupLabel}</div>
            <div><span className="font-semibold">Müəllim:</span> {formatScheduleTeacherLabel(lesson.teacher, lesson.replacedTeacher)}</div>
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label htmlFor="journal-replacement-teacher" className="mb-2 block text-sm font-semibold text-slate-800">Əvəzedici müəllim</label>
            <Select
              id="journal-replacement-teacher"
              value={teacherId}
              onChange={(event) => onTeacherChange(event.target.value)}
              disabled={teachers.length === 0}
              className="w-full rounded-xl border border-input px-4 py-2.5 disabled:bg-slate-100"
            >
              <option value="">Müəllim seçin</option>
              {teachers.map((teacher) => (
                <option key={teacher.id} value={teacher.id}>
                  {teacher.fullName || `${teacher.name} ${teacher.surname}`.trim()}{teacher.title && teacher.title !== 'Müəllim' ? ` · ${teacher.title}` : ''}
                </option>
              ))}
            </Select>
            {teachers.length === 0 && (
              <p className="mt-2 text-sm text-warning-strong">Kafedranızda bu dərsi apara biləcək başqa müəllim yoxdur.</p>
            )}
          </div>

          <div>
            <label htmlFor="journal-replacement-note" className="mb-2 block text-sm font-semibold text-slate-800">Qeyd</label>
            <textarea
              id="journal-replacement-note"
              value={note}
              maxLength={noteMaxLength}
              onChange={(event) => onNoteChange(event.target.value)}
              placeholder="Təhvil səbəbini və ya əlavə qeydi yazın"
              className="w-full resize-none rounded-xl border border-input bg-white text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring px-4 py-3"
              rows={4}
            />
          </div>
          <DialogError message={error} />
        </div>

        <DialogFooter className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
            className="flex-1 rounded-xl border border-slate-300 bg-white text-slate-900 hover:border-slate-400 hover:bg-slate-50 px-4 py-2 transition-colors disabled:opacity-60"
          >
            Ləğv et
          </button>
          <button
            type="button"
            onClick={onSubmit}
            disabled={submitting || !teacherId}
            className="flex-1 rounded-xl bg-brand px-4 py-2 text-white transition-colors hover:bg-brand-hover active:bg-brand-deep disabled:opacity-60"
          >
            {submitting ? 'Göndərilir...' : 'Təsdiqə göndər'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type StudentScore = {
  average?: number | null;
  preExamTotal?: number;
  preExamMax?: number;
  midtermScores?: Array<number | null>;
} | null;

export function StudentScoreDialog({ student, subject, loading, score, error, onClose }: {
  student: Pick<StudentRow, 'name' | 'surname' | 'course' | 'team'> | null;
  subject: string;
  loading: boolean;
  score: StudentScore;
  /** The scores could not be loaded: said here, not as "no result yet". */
  error: string;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(student)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle>{student ? `${student.surname} ${student.name}` : 'Kursant'}</DialogTitle>
          <DialogDescription>{student ? `${ordinal(student.course)} kurs · ${ordinal(student.team)} taqım · ${subject}` : ''}</DialogDescription>
        </DialogHeader>
        {loading ? <p className="py-5 text-sm text-slate-600">Qiymətlər hesablanır...</p> : error ? <DialogError message={error} /> : score ? (
          <div className="grid grid-cols-2 gap-3 py-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-700">Orta qiymət</p><p className={`mt-1 text-xl font-bold ${score.average == null ? 'text-slate-900' : gradeTone(score.average)}`}>{score.average ?? '—'}</p></div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-700">İmtahana giriş balı</p><p className="mt-1 text-xl font-bold text-slate-900">{score.preExamTotal} / {score.preExamMax}</p></div>
            <div className="col-span-2 rounded-xl border border-slate-200 p-3">
              <p className="text-xs font-semibold text-slate-700">Aralıq imtahanlar</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {score.midtermScores?.length
                  ? score.midtermScores.map((value, index) => <span key={index} className="rounded-lg border border-brand-muted bg-brand-soft px-3 py-1.5 text-sm text-brand">{ordinal(index + 1)} aralıq: <b>{value ?? 'verilməyib'}</b></span>)
                  : <span className="text-sm text-slate-600">Bu fənn üzrə imtahan nəticəsi yoxdur.</span>}
              </div>
            </div>
          </div>
        ) : <p className="py-4 text-sm text-slate-600">Bu fənn üzrə nəticə hələ yoxdur.</p>}
      </DialogContent>
    </Dialog>
  );
}
