import { kafedraLabel } from '@/app/lib/format';
import { useEffect, useMemo, useState } from 'react';
import { normalizeLessonKind, type LessonKind } from '@backend/services/lessonKinds';
import { Upload, FileText, CheckCircle, XCircle, Trash2, Pencil, Save, X, RefreshCw, AlertTriangle } from 'lucide-react';
import { apiJson, apiRequest } from '@/app/lib/api';
import { fetchStudentsMeta } from '@/app/lib/students-api';
import { ConfirmDialog, type ConfirmDialogState } from '@/app/components/confirm-dialog';
import { PaginationBar, usePagination } from '@/app/components/pagination';
import { scheduleTeacherTextMatches } from '@backend/services/teacherNames';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { DateField } from '@/app/components/ui/date-field';
import { Select } from '@/app/components/ui/select';
import { formatScheduleTeacherLabel } from '@/app/lib/schedule-teacher-label';
import { allCourses } from '@/app/lib/academy-settings';

export interface ScheduleEntry {
  id?: string;
  date: string;
  course: string;
  team: string;
  subject: string;
  topic?: string;
  teacher: string;
  teacherIds?: string[];
  unresolvedTeacherNames?: string[];
  replacedTeacher?: string;
  replacedTeacherIds?: string[];
  kafedra: string;
  time?: string;
  classroom?: string;
  startTime?: string;
  endTime?: string;
  room?: string;
  // Lecture, seminar, practice or kollokvium, when the timetable names it.
  lessonKind?: LessonKind;
}

interface ScheduleUploadProps {
  onScheduleLoaded: (schedule: ScheduleEntry[]) => void;
  existingSchedule: ScheduleEntry[];
  // Inspectors upload and edit the schedule of their own courses only.
  viewerRole?: 'admin' | 'teacher' | 'inspector';
}

type ScheduleTeacherOption = { id: string; fullName: string; kafedra: string };

// Colours of the fields of an edited schedule row (palette: form controls).
const fieldColors =
  'border-input bg-white text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring';

function splitFullName(fullName: string) {
  const [name = '', ...rest] = fullName.split(' ');
  return { name, surname: rest.join(' ') };
}

type BackendScheduleRow = {
  teacherIds?: string[];
  unresolvedTeacherNames?: string[];
  replacedTeacherIds?: string[];
  id?: string;
  date: string;
  course: number;
  team: number;
  subject: string;
  topic?: string | null;
  teacher: string;
  room?: string | null;
  startTime?: string;
  endTime?: string;
  lessonKind?: string | null;
  replacedTeacher?: string | null;
};

function countTeachers(rows: ScheduleEntry[]) {
  return new Set(rows.map((row) => String(row.teacher || '').trim()).filter(Boolean)).size;
}

function mapBackendSchedule(rows: BackendScheduleRow[]): ScheduleEntry[] {
  return rows.map((row) => ({
    id: row.id ? String(row.id) : undefined,
    date: String(row.date || ''),
    course: String(row.course || ''),
    team: String(row.team || ''),
    subject: String(row.subject || ''),
    topic: String(row.topic || ''),
    teacher: String(row.teacher || ''),
    teacherIds: row.teacherIds,
    unresolvedTeacherNames: row.unresolvedTeacherNames,
    replacedTeacherIds: row.replacedTeacherIds,
    // The rows replace the site's timetable, so they keep what the journal reads: the kind of
    // lesson and the teacher a replacement took it from.
    replacedTeacher: row.replacedTeacher ? String(row.replacedTeacher) : undefined,
    lessonKind: normalizeLessonKind(row.lessonKind),
    kafedra: '',
    time: row.startTime && row.endTime ? `${row.startTime}-${row.endTime}` : '',
    classroom: String(row.room || ''),
    startTime: row.startTime ? String(row.startTime) : '',
    endTime: row.endTime ? String(row.endTime) : '',
    room: String(row.room || ''),
  }));
}

export function ScheduleUpload({ onScheduleLoaded, existingSchedule, viewerRole = 'admin' }: ScheduleUploadProps) {
  const [selectedCourse, setSelectedCourse] = useState('1');
  const [courseOptions, setCourseOptions] = useState<number[]>(viewerRole === 'admin' ? allCourses() : []);
  const [teacherOptions, setTeacherOptions] = useState<ScheduleTeacherOption[]>([]);
  const [unmatchedTeachers, setUnmatchedTeachers] = useState<string[]>([]);
  // Hand-overs of lessons in the uploaded range that no new row matches (another hour or subject):
  // the substitute no longer has those lessons, so leadership sees them here.
  const [unmatchedHandovers, setUnmatchedHandovers] = useState<Array<{ requestId: number | string; course: number | string; team: number | string; subject: string; date: string; startTime?: string; teacher?: string; substitute?: string }>>([]);
  const [uploadStatus, setUploadStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [uploadMessage, setUploadMessage] = useState('');
  const [uploading, setUploading] = useState(false);
  const [deletingCourse, setDeletingCourse] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savingRow, setSavingRow] = useState(false);
  const [deletingRowId, setDeletingRowId] = useState<string | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmDialogState | null>(null);
  const [draftRow, setDraftRow] = useState({
    date: '',
    team: '',
    startTime: '',
    endTime: '',
    subject: '',
    topic: '',
    teacher: '',
    room: '',
  });

  useEffect(() => {
    let cancelled = false;
    // Courses this user may manage (all four for admins, the assigned ones for an inspector).
    void fetchStudentsMeta()
      .then((meta) => {
        if (cancelled || !meta?.availableCourses?.length) return;
        setCourseOptions(meta.availableCourses);
        setSelectedCourse((current) => (meta.availableCourses.includes(Number(current)) ? current : String(meta.availableCourses[0])));
      })
      .catch(() => undefined);
    // Teacher accounts, so names in the schedule are picked exactly as written in the account.
    void apiJson<ScheduleTeacherOption[]>('/schedule/teachers')
      .then((rows) => {
        if (!cancelled && Array.isArray(rows)) setTeacherOptions(rows);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const teacherNameMatches = (text: string) =>
    teacherOptions.some((teacher) => scheduleTeacherTextMatches(text, splitFullName(teacher.fullName)));

  const selectedCourseRows = useMemo(() => {
    return existingSchedule
      .filter((item) => String(item.course) === selectedCourse)
      .sort((left, right) => {
        const leftKey = `${left.date} ${left.startTime || left.time || ''} ${left.team}`;
        const rightKey = `${right.date} ${right.startTime || right.time || ''} ${right.team}`;
        return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
      });
  }, [existingSchedule, selectedCourse]);

  const selectableCourseRowIds = useMemo(() => {
    return selectedCourseRows
      .map((row) => String(row.id || ''))
      .filter(Boolean);
  }, [selectedCourseRows]);

  const selectableCourseRowIdSet = useMemo(
    () => new Set(selectableCourseRowIds),
    [selectableCourseRowIds],
  );

  const selectedCourseRowIds = useMemo(() => {
    return selectedRowIds.filter((id) => selectableCourseRowIdSet.has(id));
  }, [selectableCourseRowIdSet, selectedRowIds]);

  const selectedCourseRowIdSet = useMemo(
    () => new Set(selectedCourseRowIds),
    [selectedCourseRowIds],
  );

  const allSelectableRowsSelected =
    selectableCourseRowIds.length > 0 && selectedCourseRowIds.length === selectableCourseRowIds.length;

  const pagination = usePagination(selectedCourseRows, 50, selectedCourse);

  const reloadSchedule = async () => {
    setRefreshing(true);
    try {
      const scheduleRows = await apiJson<BackendScheduleRow[]>('/schedule', {
        query: { compact: 1 },
        fallback: 'Cədvəl yenilənmədi',
      });
      const mappedRows = mapBackendSchedule(Array.isArray(scheduleRows) ? scheduleRows : []);
      onScheduleLoaded(mappedRows);
      setSelectedRowIds([]);
      return mappedRows;
    } finally {
      setRefreshing(false);
    }
  };

  const handleManualRefresh = async () => {
    setUploadStatus('idle');
    setUploadMessage('');

    try {
      await reloadSchedule();
      setUploadStatus('success');
      setUploadMessage('Cədvəl yeniləndi');
    } catch (error) {
      setUploadStatus('error');
      setUploadMessage(error instanceof Error ? error.message : 'Cədvəl yenilənmədi');
    }
  };

  const startEditRow = (row: ScheduleEntry) => {
    setEditingId(String(row.id || ''));
    if (row.id) {
      setSelectedRowIds([String(row.id)]);
    }
    setDraftRow({
      date: row.date || '',
      team: row.team || '',
      startTime: row.startTime || (row.time?.split('-')[0] || ''),
      endTime: row.endTime || (row.time?.split('-')[1] || ''),
      subject: row.subject || '',
      topic: row.topic || '',
      teacher: row.teacher || '',
      room: row.room || row.classroom || '',
    });
    setUploadStatus('idle');
    setUploadMessage('');
  };

  const cancelEdit = () => {
    setEditingId(null);
  };

  const saveRowEdit = async () => {
    if (!editingId) return;

    try {
      setSavingRow(true);
      setUploadStatus('idle');
      setUploadMessage('');

      const response = await apiRequest(`/schedule/${editingId}`, {
        method: 'PUT',
        json: {
          course: Number(selectedCourse),
          team: Number(draftRow.team),
          date: draftRow.date,
          startTime: draftRow.startTime,
          endTime: draftRow.endTime,
          subject: draftRow.subject,
          topic: draftRow.topic,
          teacher: draftRow.teacher,
          // Keep the stored identity when editing another field. A newly selected account is
          // submitted by ID; free text remains available for timetable names awaiting an account.
          teacherIds: (() => {
            const original = existingSchedule.find((row) => row.id === editingId);
            if (original?.teacher === draftRow.teacher) return original.teacherIds;
            const selected = teacherOptions.find((option) => option.fullName === draftRow.teacher);
            return selected ? [selected.id] : undefined;
          })(),
          room: draftRow.room,
        },
        fallback: 'Düzəliş alınmadı',
      });

      const saved = await response.json().catch(() => ({}));
      const mappedSaved = saved?.id ? mapBackendSchedule([saved])[0] : null;
      const nextSchedule = existingSchedule.map((row) => {
        if (String(row.id || '') !== editingId) return row;
        if (mappedSaved) {
          return { ...mappedSaved, kafedra: row.kafedra || mappedSaved.kafedra };
        }
        return {
          ...row,
          course: String(selectedCourse),
          team: String(draftRow.team),
          date: draftRow.date,
          startTime: draftRow.startTime,
          endTime: draftRow.endTime,
          time: draftRow.startTime && draftRow.endTime ? `${draftRow.startTime}-${draftRow.endTime}` : row.time,
          subject: draftRow.subject,
          topic: draftRow.topic,
          teacher: draftRow.teacher,
          room: draftRow.room,
          classroom: draftRow.room,
        };
      });
      onScheduleLoaded(nextSchedule);
      setSelectedRowIds([]);
      setEditingId(null);
      setUploadStatus('success');
      setUploadMessage(
        saved?.teacherMatched === false
          ? `Cədvəl sətri yeniləndi. Diqqət: "${draftRow.teacher}" adlı müəllim hesabı tapılmadı, bu dərs heç kimin jurnalında görünməyəcək.`
          : 'Cədvəl sətri yeniləndi'
      );
    } catch (error) {
      setUploadStatus('error');
      setUploadMessage(error instanceof Error ? error.message : 'Düzəliş alınmadı');
    } finally {
      setSavingRow(false);
    }
  };

  const confirmTeacherDistribution = async () => {
    try {
      setUploadStatus('idle');
      setUploadMessage('');
      const rows = await reloadSchedule();
      const courseRows = (rows || selectedCourseRows).filter((row) => String(row.course) === selectedCourse);
      const teacherCount = countTeachers(courseRows);
      setUploadStatus('success');
      setUploadMessage(
        teacherCount > 0
          ? `${ordinal(selectedCourse)} kursun cədvəli ${teacherCount} müəllim üzrə bölüşdürüldü`
          : `${ordinal(selectedCourse)} kursun cədvəli yeniləndi`
      );
    } catch (error) {
      setUploadStatus('error');
      setUploadMessage(error instanceof Error ? error.message : 'Cədvəlin bölüşdürülməsi yoxlanılmadı');
    }
  };

  const deleteRow = async (rowId?: string) => {
    if (!rowId) return;

    try {
      setDeletingRowId(rowId);
      setUploadStatus('idle');
      setUploadMessage('');

      await apiRequest(`/schedule/${rowId}`, {
        method: 'DELETE',
        fallback: 'Sətir silinmədi',
      });

      onScheduleLoaded(existingSchedule.filter((row) => String(row.id || '') !== rowId));
      setSelectedRowIds((current) => current.filter((id) => id !== rowId));
      setUploadStatus('success');
      setUploadMessage('Cədvəl sətri silindi');
    } catch (error) {
      setUploadStatus('error');
      setUploadMessage(error instanceof Error ? error.message : 'Sətir silinmədi');
    } finally {
      setDeletingRowId(null);
    }
  };

  const toggleRowSelection = (rowId?: string) => {
    if (!rowId) return;
    const normalizedId = String(rowId);
    setSelectedRowIds((current) =>
      current.includes(normalizedId)
        ? current.filter((item) => item !== normalizedId)
        : [...current, normalizedId]
    );
  };

  const toggleSelectAllRows = () => {
    setSelectedRowIds((current) => {
      if (allSelectableRowsSelected) {
        return current.filter((id) => !selectableCourseRowIdSet.has(id));
      }
      const merged = new Set([...current, ...selectableCourseRowIds]);
      return Array.from(merged);
    });
  };

  const deleteSelectedRows = async () => {
    if (selectedCourseRowIds.length === 0) return;

    try {
      setBulkDeleting(true);
      setUploadStatus('idle');
      setUploadMessage('');

      const rowIds = [...selectedCourseRowIds];
      const deletedIds: string[] = [];
      const missingIds: string[] = [];
      const BATCH_SIZE = 5000;

      for (let offset = 0; offset < rowIds.length; offset += BATCH_SIZE) {
        const chunk = rowIds.slice(offset, offset + BATCH_SIZE);
        const result = await apiJson<{
          success?: boolean;
          deletedCount?: number;
          deletedIds?: string[];
          missingIds?: string[];
        }>('/schedule/batch-delete', {
          method: 'POST',
          json: { ids: chunk },
          fallback: 'Seçilən sətirlər silinmədi',
        });
        if (Array.isArray(result?.deletedIds)) deletedIds.push(...result.deletedIds);
        if (Array.isArray(result?.missingIds)) missingIds.push(...result.missingIds);
      }

      const removedSet = new Set(deletedIds.length || missingIds.length ? [...deletedIds, ...missingIds] : rowIds);
      const deletedCount = deletedIds.length;
      onScheduleLoaded(existingSchedule.filter((row) => !removedSet.has(String(row.id || ''))));
      setSelectedRowIds((current) => current.filter((id) => !removedSet.has(id)));
      setEditingId(null);

      setUploadStatus('success');
      setUploadMessage(
        deletedCount === 1
          ? 'Seçilən 1 sətir silindi'
          : `Seçilən ${deletedCount} sətir silindi`
      );
    } catch (error) {
      setUploadStatus('error');
      setUploadMessage(error instanceof Error ? error.message : 'Seçilən sətirlər silinmədi');
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      setUploading(true);
      setUploadStatus('idle');
      setUploadMessage('');
      setUnmatchedTeachers([]);

      const form = new FormData();
      form.append('file', file);
      form.append('course', selectedCourse);

      const uploadResponse = await apiRequest('/schedule/upload', {
        method: 'POST',
        body: form,
        fallback: 'Yükləmə alınmadı',
      });

      const payload = await uploadResponse.json().catch(() => ({}));
      await reloadSchedule();
      setUnmatchedTeachers(Array.isArray(payload?.unmatchedTeachers) ? payload.unmatchedTeachers : []);
      setUnmatchedHandovers(Array.isArray(payload?.unmatchedHandovers) ? payload.unmatchedHandovers : []);

      const importedCount = Number(payload?.importedCount || 0);
      const teacherCount = Number(payload?.teacherCount || 0);
      const countSuffix = [
        importedCount > 0 ? `${importedCount} sətir` : '',
        teacherCount > 0 ? `${teacherCount} müəllim` : '',
      ].filter(Boolean).join(', ');
      setUploadStatus('success');
      setUploadMessage(
        countSuffix
          ? `${ordinal(selectedCourse)} kursun cədvəli yükləndi və müəllimlərə görə bölüşdürüldü (${countSuffix})`
          : `${ordinal(selectedCourse)} kursun cədvəli yükləndi və müəllimlərə görə bölüşdürüldü`
      );
    } catch (error) {
      setUploadStatus('error');
      setUploadMessage(error instanceof Error ? error.message : 'Yükləmə alınmadı');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteSelectedCourse = async () => {
    try {
      setDeletingCourse(true);
      setUploadStatus('idle');
      setUploadMessage('');

      const deleteResponse = await apiRequest(`/schedule/course/${selectedCourse}`, {
        method: 'DELETE',
        fallback: 'Silinmə alınmadı',
      });

      const payload = await deleteResponse.json().catch(() => ({}));
      await reloadSchedule();

      setUploadStatus('success');
      setUploadMessage(
        payload?.message || `${ordinal(selectedCourse)} kursun cədvəli silindi`
      );
    } catch (error) {
      setUploadStatus('error');
      setUploadMessage(error instanceof Error ? error.message : 'Silinmə alınmadı');
    } finally {
      setDeletingCourse(false);
    }
  };

  const requestDeleteCourse = () => {
    setConfirmRequest({
      title: `${ordinal(selectedCourse)} kursun cədvəli silinsin?`,
      description: `Bu əməliyyat ${ordinal(selectedCourse)} kursa aid ${selectedCourseRows.length} cədvəl sətrini siləcək.`,
      confirmLabel: 'Cədvəli sil',
      destructive: true,
      onConfirm: async () => {
        setConfirmRequest(null);
        await handleDeleteSelectedCourse();
      },
    });
  };

  const requestDeleteSelectedRows = () => {
    const selectedCount = selectedCourseRowIds.length;
    if (selectedCount === 0) return;
    setConfirmRequest({
      title: 'Seçilmiş sətirlər silinsin?',
      description: `${selectedCount} cədvəl sətri geri qaytarılmadan silinəcək.`,
      confirmLabel: 'Sətirləri sil',
      destructive: true,
      onConfirm: async () => {
        setConfirmRequest(null);
        await deleteSelectedRows();
      },
    });
  };

  const requestDeleteRow = (rowId?: string) => {
    if (!rowId) return;
    setConfirmRequest({
      title: 'Cədvəl sətri silinsin?',
      description: 'Seçilmiş dərs sətri cədvəldən silinəcək.',
      confirmLabel: 'Sətri sil',
      destructive: true,
      onConfirm: async () => {
        setConfirmRequest(null);
        await deleteRow(rowId);
      },
    });
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3 mb-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand ring-1 ring-brand-muted">
            <Upload className="h-5 w-5" />
          </span>
          <div>
            <h3 className="text-lg font-bold text-slate-900">Cədvəl yükləmə</h3>
            <p className="text-xs text-slate-600">Dərs cədvəlini fayldan sistemə əlavə edin</p>
          </div>
        </div>
        <p className="mb-4 text-sm text-slate-600">JSON və ya DOCX cədvəl faylı birbaşa sistemə yüklənir.</p>

        <div className="flex flex-col md:flex-row md:items-end gap-3">
          <div className="w-full md:w-56">
            <label htmlFor="schedule-upload-course" className="block text-sm text-slate-800 mb-2">Kurs</label>
            <Select
              id="schedule-upload-course"
              value={selectedCourse}
              onChange={(e) => setSelectedCourse(e.target.value)}
              className="w-full px-3 py-3 border border-input rounded-lg text-sm"
              disabled={uploading}
            >
              {courseOptions.map((course) => (
                <option key={course} value={String(course)}>{ordinal(course)} kurs</option>
              ))}
            </Select>
          </div>

          {/* sr-only (not hidden) keeps the file input reachable with Tab; the label shows the focus. */}
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-brand px-5 py-3 font-medium text-white shadow-sm transition-colors hover:bg-brand-hover active:bg-brand-deep focus-within:outline-2 focus-within:outline-solid focus-within:outline-offset-2 focus-within:outline-ring">
            <FileText className="w-5 h-5" />
            {uploading ? 'Yüklənir...' : 'Cədvəl faylı seç'}
            <input type="file" accept=".json,.docx" onChange={handleFileUpload} className="sr-only" disabled={uploading} />
          </label>

          <button
            type="button"
            onClick={requestDeleteCourse}
            disabled={deletingCourse || uploading || selectedCourseRows.length === 0}
            className="inline-flex items-center gap-2 rounded-xl border border-danger-border bg-white px-5 py-3 font-medium text-danger transition-colors hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Trash2 className="w-5 h-5" />
            {deletingCourse ? 'Silinir...' : 'Yalnız bu kursun cədvəlini sil'}
          </button>
        </div>

        {uploadStatus === 'success' && (
          <div className="mt-4 p-4 bg-success-soft border border-success-border rounded-lg flex items-center gap-3">
            <CheckCircle className="w-5 h-5 text-success flex-shrink-0" />
            <span className="text-sm font-medium text-success-strong">{uploadMessage}</span>
          </div>
        )}

        {uploadStatus === 'error' && (
          <div className="mt-4 p-4 bg-danger-soft border border-danger-border rounded-lg flex items-center gap-3">
            <XCircle className="w-5 h-5 text-danger flex-shrink-0" />
            <span className="text-sm font-medium text-danger-strong">{uploadMessage}</span>
          </div>
        )}

        {unmatchedTeachers.length > 0 && (
          <div className="mt-4 rounded-lg border border-warning-border bg-warning-soft p-4 text-sm text-slate-900" data-testid="schedule-unmatched-teachers">
            <p className="flex items-center gap-2 font-semibold text-warning-strong">
              <AlertTriangle className="h-4 w-4 text-warning" />
              Bu adlarla müəllim hesabı tapılmadı ({unmatchedTeachers.length})
            </p>
            <p className="mt-1 text-xs">
              Dərs müəllimin jurnalına yalnız cədvəldəki ad və soyad hesabdakı ilə hərfi-hərfinə eyni olduqda düşür. Hesabda adı düzəldin və ya cədvəldə müəllimi siyahıdan seçin.
            </p>
            <ul className="mt-2 list-disc pl-5 text-xs">
              {unmatchedTeachers.map((name) => <li key={name}>{name}</li>)}
            </ul>
          </div>
        )}

        {unmatchedHandovers.length > 0 && (
          <div className="mt-4 rounded-lg border border-warning-border bg-warning-soft p-4 text-sm text-slate-900" data-testid="schedule-unmatched-handovers">
            <p className="flex items-center gap-2 font-semibold text-warning-strong">
              <AlertTriangle className="h-4 w-4 text-warning" />
              Yeni cədvəldə tapılmayan təhvil verilmiş dərslər ({unmatchedHandovers.length})
            </p>
            <p className="mt-1 text-xs">Bu dərslər yeni cədvəldə başqa saatda və ya başqa adla gəlir: əvəzedici müəllim onları artıq görmür. Lazım olsa, müəllim təhvili yenidən versin.</p>
            <ul className="mt-2 list-disc pl-5 text-xs">
              {unmatchedHandovers.map((item) => (
                <li key={String(item.requestId)}>{formatDate(String(item.date).slice(0, 10))}{item.startTime ? ` ${item.startTime}` : ''} · {ordinal(item.course)} kurs, {ordinal(item.team)} taqım · {item.subject}{item.teacher ? ` · ${item.teacher}` : ''}{item.substitute ? ` → ${item.substitute}` : ''}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-4 text-xs text-meta">
          Seçilən kurs üzrə cədvəl sətri: {selectedCourseRows.length}
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-3 mb-4 md:flex-row md:items-start md:justify-between">
          <div>
            <h4 className="text-lg font-bold text-slate-900">Yüklənən cədvəlin nəticəsi</h4>
            <p className="text-sm text-slate-600">Cədvəlin sistemdə necə yerləşdiyini yoxlayın və lazım olduqda düzəliş edin.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void (editingId ? saveRowEdit() : confirmTeacherDistribution())}
              disabled={savingRow || uploading || refreshing || (!editingId && selectedCourseRows.length === 0)}
              className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-hover active:bg-brand-deep disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
              title={editingId ? 'Redaktə olunan sətri yadda saxla' : 'Cədvəli yenilə və müəllimlərə görə bölüşdürüldüyünü yoxla'}
            >
              <Save className="w-4 h-4" />
              {savingRow
                ? 'Saxlanılır...'
                : editingId
                  ? 'Yadda saxla'
                  : 'Müəllimlərə bölüşdür'}
            </button>
            <button
              type="button"
              onClick={cancelEdit}
              disabled={!editingId || savingRow}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50 hover:border-slate-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <X className="w-4 h-4" />
              Ləğv et
            </button>
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              disabled={refreshing}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 hover:bg-slate-50 hover:border-slate-400 disabled:opacity-60"
            >
              <RefreshCw className="w-4 h-4" />
              {refreshing ? 'Yenilənir...' : 'Yenilə'}
            </button>
            <button
              type="button"
              onClick={requestDeleteSelectedRows}
              disabled={selectedCourseRowIds.length === 0 || bulkDeleting || savingRow}
              className="inline-flex items-center gap-2 rounded-lg border border-danger-border bg-white px-4 py-2 text-sm font-medium text-danger hover:bg-danger-soft disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-meta"
            >
              <Trash2 className="w-4 h-4" />
              {bulkDeleting
                ? 'Seçilənlər silinir...'
                : selectedCourseRowIds.length > 0
                  ? `Seçilənləri sil (${selectedCourseRowIds.length})`
                  : 'Seçilənləri sil'}
            </button>
          </div>
        </div>

        {selectedCourseRows.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={allSelectableRowsSelected}
                onChange={toggleSelectAllRows}
                className="h-4 w-4 rounded border-input accent-brand"
              />
              <span>Hamısını seç</span>
            </label>
            <span>Seçilən sətir: {selectedCourseRowIds.length}</span>
            {editingId && <span>"Yadda saxla" düyməsi redaktə olunan sətri saxlayır.</span>}
          </div>
        )}

        {selectedCourseRows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-600">
            Bu kurs üzrə hələ cədvəl yoxdur.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="min-w-[1180px] w-full text-sm">
              <thead className="border-b border-slate-300 bg-slate-100">
                <tr className="text-left text-slate-700">
                  <th className="px-3 py-3 w-12">
                    <input
                      type="checkbox"
                      checked={allSelectableRowsSelected}
                      onChange={toggleSelectAllRows}
                      className="h-4 w-4 rounded border-input accent-brand"
                      aria-label="Hamısını seç"
                    />
                  </th>
                  <th className="px-3 py-3">Tarix</th>
                  <th className="px-3 py-3">Taqım</th>
                  <th className="px-3 py-3">Saat</th>
                  <th className="px-3 py-3">Fənn</th>
                  <th className="px-3 py-3">Mövzu</th>
                  <th className="px-3 py-3">Müəllim</th>
                  <th className="px-3 py-3">Otaq</th>
                  <th className="px-3 py-3 w-[170px]">Əməliyyat</th>
                </tr>
              </thead>
              <tbody>
                {pagination.pageRows.map((row) => {
                  const isEditing = editingId === row.id;
                  const isSelected = row.id ? selectedCourseRowIdSet.has(String(row.id)) : false;
                  return (
                    <tr key={row.id || `${row.date}-${row.team}-${row.subject}-${row.time}`} className="border-t border-slate-200 align-top">
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleRowSelection(row.id)}
                          disabled={!row.id}
                          className="h-4 w-4 rounded border-input accent-brand"
                          aria-label="Sətri seç"
                        />
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {isEditing ? (
                          <DateField
                            aria-label="Tarix"
                            value={draftRow.date}
                            onChange={(value) => setDraftRow((current) => ({ ...current, date: value }))}
                            className={`w-full min-w-[9rem] rounded-md border px-2 py-1.5 ${fieldColors}`}
                          />
                        ) : formatDate(row.date, row.date)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {isEditing ? (
                          <input
                            type="number"
                            min="1"
                            value={draftRow.team}
                            onChange={(e) => setDraftRow((current) => ({ ...current, team: e.target.value }))}
                            className={`w-20 rounded-md border px-2 py-1.5 ${fieldColors}`}
                          />
                        ) : row.team}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {isEditing ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="time"
                              value={draftRow.startTime}
                              onChange={(e) => setDraftRow((current) => ({ ...current, startTime: e.target.value }))}
                              className={`rounded-md border px-2 py-1.5 ${fieldColors}`}
                            />
                            <span className="text-meta">-</span>
                            <input
                              type="time"
                              value={draftRow.endTime}
                              onChange={(e) => setDraftRow((current) => ({ ...current, endTime: e.target.value }))}
                              className={`rounded-md border px-2 py-1.5 ${fieldColors}`}
                            />
                          </div>
                        ) : (
                          row.time || `${row.startTime || ''}-${row.endTime || ''}`.replace(/-$/, '')
                        )}
                      </td>
                      <td className="px-3 py-3 min-w-[220px]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={draftRow.subject}
                            onChange={(e) => setDraftRow((current) => ({ ...current, subject: e.target.value }))}
                            className={`w-full rounded-md border px-2 py-1.5 ${fieldColors}`}
                          />
                        ) : row.subject}
                      </td>
                      <td className="px-3 py-3 min-w-[180px]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={draftRow.topic}
                            onChange={(e) => setDraftRow((current) => ({ ...current, topic: e.target.value }))}
                            className={`w-full rounded-md border px-2 py-1.5 ${fieldColors}`}
                          />
                        ) : (
                          row.topic || '-'
                        )}
                      </td>
                      <td className="px-3 py-3 min-w-[180px]">
                        {isEditing ? (
                          <input
                            type="text"
                            list="schedule-teacher-options"
                            aria-label="Müəllim (ad və soyad hesabdakı kimi)"
                            value={draftRow.teacher}
                            onChange={(e) => setDraftRow((current) => ({ ...current, teacher: e.target.value }))}
                            className={`w-full rounded-md border px-2 py-1.5 ${fieldColors}`}
                          />
                        ) : (
                          <span className="inline-flex flex-col gap-1">
                            <span>{formatScheduleTeacherLabel(row.teacher, row.replacedTeacher)}</span>
                            {teacherOptions.length > 0 && !teacherNameMatches(row.teacher) && (
                              <span className="inline-flex w-fit items-center gap-1 rounded-md bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning-strong" title="Bu adla müəllim hesabı yoxdur">
                                <AlertTriangle className="h-3 w-3 text-warning" />
                                Hesab tapılmadı
                              </span>
                            )}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 min-w-[160px]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={draftRow.room}
                            onChange={(e) => setDraftRow((current) => ({ ...current, room: e.target.value }))}
                            className={`w-full rounded-md border px-2 py-1.5 ${fieldColors}`}
                          />
                        ) : (
                          row.room || row.classroom || '-'
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2 whitespace-nowrap">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void saveRowEdit()}
                                disabled={savingRow}
                                className="inline-flex items-center gap-1 rounded-md bg-brand px-3 py-1.5 text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-60"
                              >
                                <Save className="w-4 h-4" />
                                {savingRow ? 'Saxlanılır...' : 'Yadda saxla'}
                              </button>
                              <button
                                type="button"
                                onClick={cancelEdit}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-slate-900 hover:bg-slate-50 hover:border-slate-400"
                              >
                                <X className="w-4 h-4" />
                                Ləğv et
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => startEditRow(row)}
                                disabled={!row.id}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-slate-900 hover:bg-slate-50 hover:border-slate-400 disabled:opacity-60"
                              >
                                <Pencil className="w-4 h-4" />
                                Düzəlt
                              </button>
                              <button
                                type="button"
                                onClick={() => requestDeleteRow(row.id)}
                                disabled={!row.id || deletingRowId === row.id}
                                className="inline-flex items-center gap-1 rounded-md border border-danger-border bg-white px-3 py-1.5 text-danger hover:bg-danger-soft disabled:opacity-60"
                              >
                                <Trash2 className="w-4 h-4" />
                                {deletingRowId === row.id ? 'Silinir...' : 'Sil'}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <PaginationBar
              page={pagination.page}
              pageCount={pagination.pageCount}
              total={pagination.total}
              start={pagination.start}
              pageSize={pagination.pageSize}
              onPageChange={pagination.setPage}
              label="Cədvəl səhifələri"
            />
          </div>
        )}
        <datalist id="schedule-teacher-options">
          {teacherOptions.map((teacher) => (
            <option key={teacher.id} value={teacher.fullName}>{kafedraLabel(teacher.kafedra)}</option>
          ))}
        </datalist>
      </div>

      <ConfirmDialog
        request={confirmRequest}
        onOpenChange={(open) => {
          if (!open) setConfirmRequest(null);
        }}
      />
    </div>
  );
}
