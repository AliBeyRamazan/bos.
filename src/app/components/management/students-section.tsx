// "Kursantlar və taqımlar": the courses, the platoons of the chosen course as cards (cadets against
// the limit of 25), the chosen platoon's cadets with adding, editing, moving to another platoon and
// deleting, the list from a file, a search over every course, and the yearly course promotion.
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ArrowRightLeft, GraduationCap, RefreshCw, Search, Trash2, Upload, Users } from 'lucide-react';
import { toast } from 'sonner';
import {
  addTeamToCourse,
  bulkDeleteStudents,
  createStudent,
  deleteStudent,
  fetchStudents,
  fetchStudentsMeta,
  moveStudents,
  removeTeamFromCourse,
  searchStudents,
  updateStudent,
  type StudentRow,
  type StudentSearchRow,
  type StudentsMetaResponse,
} from '@/app/lib/students-api';
import { StudentImportDialog } from '@/app/components/student-import-dialog';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { workInput } from '@/app/components/workspace-ui';
import { useItPlatoons } from '@/app/components/platoon-picker';
import { fieldColors, getCourseOptions, type RequestConfirm } from '@/app/components/management/shared';
import { MoveDialog, PLATOON_LIMIT, PlatoonGrid } from '@/app/components/management/platoon-grid';
import { PromotionDialog } from '@/app/components/management/promotion-dialog';

const emptyStudentForm = {
  id: null as number | null,
  name: '',
  surname: '',
  studentNumber: '',
  phone: '',
};

type StudentsSectionProps = {
  isAdmin: boolean;
  // Rendered only while the section is open; the component stays mounted so its state and loads persist.
  active: boolean;
  // "Redaktə et": the buttons that change anything are shown.
  editing: boolean;
  // Owned by the shell because the accounts section also reads it (course assignment).
  studentsMeta: StudentsMetaResponse | null;
  setStudentsMeta: Dispatch<SetStateAction<StudentsMetaResponse | null>>;
  requestConfirm: RequestConfirm;
  // A platoon to open (the overview's signals lead here).
  focus?: { course: number; team?: number; nonce: number } | null;
};

const fold = (value: string) => value.toLocaleLowerCase('az').replace(/ı/g, 'i');

export function StudentsSection({ isAdmin, active, editing, studentsMeta, setStudentsMeta, requestConfirm, focus }: StudentsSectionProps) {
  const studentsGeneration = useRef(0);
  const [studentsMetaError, setStudentsMetaError] = useState('');
  const [studentsMetaLoading, setStudentsMetaLoading] = useState(false);
  const [selectedCourse, setSelectedCourse] = useState('1');
  const [selectedTeam, setSelectedTeam] = useState('1');
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentsError, setStudentsError] = useState('');
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [studentForm, setStudentForm] = useState(emptyStudentForm);
  const [studentSaving, setStudentSaving] = useState(false);
  const [studentActionMessage, setStudentActionMessage] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [promoting, setPromoting] = useState(false);
  const [rosterQuery, setRosterQuery] = useState('');
  const [moving, setMoving] = useState<StudentRow[] | null>(null);
  // A cadet found by the search over every course: their platoon opens and their row is marked.
  const [found, setFound] = useState<number | null>(null);
  const [globalQuery, setGlobalQuery] = useState('');
  const [globalResults, setGlobalResults] = useState<StudentSearchRow[] | null>(null);
  const itPlatoons = useItPlatoons();

  const loadMeta = async () => {
    try {
      setStudentsMetaLoading(true);
      setStudentsMetaError('');
      const meta = await fetchStudentsMeta();
      setStudentsMeta(meta);
      if (meta.availableCourses.length > 0 && !meta.availableCourses.includes(Number(selectedCourse))) {
        setSelectedCourse(String(meta.availableCourses[0]));
      }
    } catch (error) {
      setStudentsMeta(null);
      setStudentsMetaError(error instanceof Error ? error.message : 'Kurs və taqım məlumatları yüklənmədi');
    } finally {
      setStudentsMetaLoading(false);
    }
  };

  const loadStudents = async (course: number, team: number) => {
    const current = ++studentsGeneration.current;
    try {
      setStudentsLoading(true);
      setStudentsError('');
      setSelectedStudentIds([]);
      const response = await fetchStudents({ course, team });
      if (current === studentsGeneration.current) setStudents(response);
    } catch (error) {
      if (current !== studentsGeneration.current) return;
      setStudents([]);
      setStudentsError(error instanceof Error ? error.message : 'Kursant siyahısı yüklənmədi');
    } finally {
      if (current === studentsGeneration.current) setStudentsLoading(false);
    }
  };
  const reload = async () => {
    await loadMeta();
    await loadStudents(Number(selectedCourse), Number(selectedTeam));
  };

  // Loaded once when the screen opens; later reloads come from the actions that change the data.
  const loadMetaRef = useRef(loadMeta);
  loadMetaRef.current = loadMeta;
  useEffect(() => {
    void loadMetaRef.current();
  }, []);

  useEffect(() => {
    if (!focus) return;
    setSelectedCourse(String(focus.course));
    if (focus.team) setSelectedTeam(String(focus.team));
  }, [focus]);

  useEffect(() => {
    const course = Number(selectedCourse);
    const team = Number(selectedTeam);
    if (!Number.isFinite(course) || !Number.isFinite(team) || course < 1 || team < 1) {
      // No platoon chosen (the course has none left): drop the previous platoon's list and
      // selection, so "Seçilənləri sil" cannot act on cadets that are no longer on screen.
      studentsGeneration.current += 1;
      setStudents([]);
      setSelectedStudentIds([]);
      setStudentsLoading(false);
      return;
    }
    setRosterQuery('');
    // Another platoon's rows are never shown under this platoon's title while it loads.
    setStudents([]);
    void loadStudents(course, team);
  }, [selectedCourse, selectedTeam]);

  const currentTeamOptions = useMemo(() => {
    const course = Number(selectedCourse);
    const match = studentsMeta?.teamsByCourse?.find((item) => item.course === course);
    if (match) return match.teams;
    return studentsMeta?.teamOptions?.length ? studentsMeta.teamOptions : [1];
  }, [studentsMeta, selectedCourse]);
  const courseOptions = useMemo(() => getCourseOptions(studentsMeta), [studentsMeta]);
  const courses = useMemo(() => courseOptions.map((course) => ({ course, teams: studentsMeta?.teamsByCourse?.find((item) => item.course === course)?.teams || [] })), [courseOptions, studentsMeta]);
  const counts = useMemo(() => studentsMeta?.activeCountsByTeam || [], [studentsMeta]);
  const itTeams = useMemo(() => new Set(currentTeamOptions.filter((team) => itPlatoons.has(`${selectedCourse}|${team}`))), [currentTeamOptions, itPlatoons, selectedCourse]);

  useEffect(() => {
    if (currentTeamOptions.length === 0) {
      if (selectedTeam) setSelectedTeam('');
      return;
    }
    if (!currentTeamOptions.includes(Number(selectedTeam))) setSelectedTeam(String(currentTeamOptions[0]));
  }, [currentTeamOptions, selectedTeam]);

  // The search over every course, a moment after typing stops.
  useEffect(() => {
    const text = globalQuery.trim();
    if (text.length < 2) {
      setGlobalResults(null);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      searchStudents({ q: text })
        .then((response) => alive && setGlobalResults(response.students.filter((row) => row.status === 'active').slice(0, 8)))
        .catch(() => alive && setGlobalResults([]));
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [globalQuery]);

  const handleAddTeam = async () => {
    const course = Number(selectedCourse);
    const team = Math.max(0, ...currentTeamOptions) + 1;
    try {
      setStudentsMetaError('');
      const meta = await addTeamToCourse({ course, team });
      setStudentsMeta(meta);
      setSelectedTeam(String(team));
      toast.success(`${ordinal(course)} kurs üçün ${ordinal(team)} taqım əlavə edildi`);
    } catch (error) {
      setStudentsMetaError(error instanceof Error ? error.message : 'Taqım əlavə etmək olmadı');
    }
  };

  const handleRemoveTeam = (course: number, team: number) => {
    requestConfirm({
      title: 'Taqım silinsin?',
      description: `${ordinal(course)} kurs / ${ordinal(team)} taqım silinsin? Taqımın kursantları, qiymətləri, davamiyyəti və cədvəli arxivə köçürüləcək, oradan bərpa etmək olar.`,
      confirmLabel: 'Sil',
      destructive: true,
      onConfirm: async () => {
        requestConfirm(null);
        try {
          setStudentsMetaError('');
          const meta = await removeTeamFromCourse(course, team);
          setStudentsMeta(meta);
          const nextTeams = meta.teamsByCourse.find((item) => item.course === course)?.teams || [];
          if (Number(selectedCourse) === course && Number(selectedTeam) === team) {
            setSelectedTeam(nextTeams.length > 0 ? String(nextTeams[0]) : '');
          }
          toast.success(`${ordinal(course)} kurs üçün ${ordinal(team)} taqım silindi`);
        } catch (error) {
          setStudentsMetaError(error instanceof Error ? error.message : 'Taqımı silmək olmadı');
        }
      },
    });
  };

  const handleEditStudent = (student: StudentRow) => {
    setStudentForm({
      id: student.id,
      name: student.name || '',
      surname: student.surname || '',
      studentNumber: student.studentNumber || '',
      phone: student.phone || '',
    });
    setStudentActionMessage('');
    setStudentsError('');
  };

  const resetStudentForm = () => {
    setStudentForm(emptyStudentForm);
  };

  const handleSaveStudent = async () => {
    const course = Number(selectedCourse);
    const team = Number(selectedTeam);
    const payload = {
      name: studentForm.name.trim(),
      surname: studentForm.surname.trim(),
      studentNumber: studentForm.studentNumber.trim(),
      phone: studentForm.phone.trim() || undefined,
      course,
      team,
    };

    if (!payload.name || !payload.surname || !payload.studentNumber) {
      setStudentsError('Ad, soyad və vəsiqə nömrəsi vacibdir');
      return;
    }

    try {
      setStudentSaving(true);
      setStudentsError('');
      setStudentActionMessage('');
      if (studentForm.id) {
        await updateStudent(studentForm.id, payload);
        setStudentActionMessage('Kursant məlumatları yeniləndi');
      } else {
        await createStudent(payload);
        setStudentActionMessage('Kursant əlavə olundu');
      }
      resetStudentForm();
      await reload();
    } catch (error) {
      setStudentsError(error instanceof Error ? error.message : 'Kursant əməliyyatı alınmadı');
    } finally {
      setStudentSaving(false);
    }
  };

  const handleDeleteStudent = (student: StudentRow) => {
    const label = `${student.surname} ${student.name}`.trim();
    requestConfirm({
      title: 'Kursant silinsin?',
      description: `${label} silinsin? Kursant qiymət və davamiyyət qeydləri ilə birlikdə arxivə köçürüləcək, oradan bərpa etmək olar.`,
      confirmLabel: 'Sil',
      destructive: true,
      onConfirm: async () => {
        requestConfirm(null);
        try {
          setStudentsError('');
          setStudentActionMessage('');
          await deleteStudent(student.id);
          if (studentForm.id === student.id) resetStudentForm();
          setStudentActionMessage(`${label} silindi`);
          await reload();
        } catch (error) {
          setStudentsError(error instanceof Error ? error.message : 'Kursantı silmək olmadı');
        }
      },
    });
  };

  const toggleStudentSelection = (studentId: number) => {
    setSelectedStudentIds((current) => (current.includes(studentId) ? current.filter((id) => id !== studentId) : [...current, studentId]));
  };

  const shownStudents = useMemo(() => {
    const needle = fold(rosterQuery.trim());
    return needle ? students.filter((student) => fold(`${student.surname} ${student.name} ${student.studentNumber} ${student.phone || ''}`).includes(needle)) : students;
  }, [students, rosterQuery]);

  const toggleAllStudents = () => {
    const currentIds = shownStudents.map((student) => student.id);
    const allSelected = currentIds.length > 0 && currentIds.every((id) => selectedStudentIds.includes(id));
    setSelectedStudentIds(allSelected ? [] : currentIds);
  };

  const handleBulkDeleteStudents = () => {
    const idsToDelete = selectedStudentIds.filter((id) => students.some((student) => student.id === id));
    if (idsToDelete.length === 0) {
      setStudentsError('Silmək üçün kursant seçin');
      return;
    }
    requestConfirm({
      title: 'Seçilən kursantlar silinsin?',
      description: `${idsToDelete.length} kursant qiymət, davamiyyət və qeydləri ilə birlikdə arxivə köçürüləcək, oradan bərpa etmək olar.`,
      confirmLabel: 'Hamısını sil',
      destructive: true,
      onConfirm: async () => {
        requestConfirm(null);
        try {
          setStudentsError('');
          setStudentActionMessage('');
          const result = await bulkDeleteStudents(idsToDelete);
          setSelectedStudentIds([]);
          if (studentForm.id && idsToDelete.includes(studentForm.id)) resetStudentForm();
          setStudentActionMessage(`${result.deletedCount} kursant silindi`);
          await reload();
        } catch (error) {
          setStudentsError(error instanceof Error ? error.message : 'Kursantları toplu silmək olmadı');
        }
      },
    });
  };

  const handleMove = async (course: number, team: number) => {
    if (!moving) return;
    try {
      const result = await moveStudents(moving.map((student) => student.id), course, team);
      setMoving(null);
      setSelectedStudentIds([]);
      toast.success(`${result.moved} kursant ${ordinal(course)} kurs, ${ordinal(team)} taqıma köçürüldü${result.platoonSize > PLATOON_LIMIT ? ` (taqımda indi ${result.platoonSize} kursant)` : ''}`);
      await reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Kursantlar köçürülmədi');
    }
  };

  const openFound = (row: StudentSearchRow) => {
    setSelectedCourse(String(row.course));
    setSelectedTeam(String(row.team));
    setFound(row.id);
    setGlobalQuery('');
    setGlobalResults(null);
  };
  useEffect(() => {
    if (!found || studentsLoading) return;
    const timer = window.setTimeout(() => document.getElementById(`cadet-row-${found}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
    return () => window.clearTimeout(timer);
  }, [found, studentsLoading]);

  if (!active) return null;
  const course = Number(selectedCourse);
  const team = Number(selectedTeam);
  const overfull = (courseNo: number) => counts.filter((item) => item.course === courseNo && item.count > PLATOON_LIMIT).length;
  const selectedRows = students.filter((student) => selectedStudentIds.includes(student.id));

  return (
    <div className="space-y-4">
      <div className="work-surface p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="flex items-center gap-2 font-semibold text-slate-900"><Users className="h-4 w-4 text-brand" />Kursantlar və taqımlar</h4>
            <p className="mt-1 text-xs text-slate-600">Kursu və taqımı seçin; taqımda ən çox {PLATOON_LIMIT} kursant olur.</p>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <div className="relative w-72 max-w-full">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
              <input aria-label="Kursant axtarışı (bütün kurslar)" placeholder="Kursant axtar: ad və ya vəsiqə..." value={globalQuery} onChange={(event) => setGlobalQuery(event.target.value)} className={`${workInput} pl-9`} />
              {globalResults && (
                <ul className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-lg" data-testid="cadet-search-results">
                  {globalResults.length === 0 ? <li className="px-3 py-2 text-sm text-slate-600">Tapılmadı</li> : globalResults.map((row) => (
                    <li key={row.id}>
                      <button type="button" onClick={() => openFound(row)} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-50">
                        <span className="font-semibold">{row.surname} {row.name}</span>
                        <span className="block text-xs text-slate-600">{ordinal(row.course)} kurs, {ordinal(row.team)} taqım · {row.studentNumber}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <button type="button" onClick={() => void reload()} disabled={studentsMetaLoading} className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50"><RefreshCw className={`h-4 w-4 ${studentsMetaLoading ? 'animate-spin text-live' : ''}`} />Yenilə</button>
          </div>
        </div>

        {studentsMetaError && <p role="alert" className="mb-4 rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{studentsMetaError}</p>}

        {studentsMeta && (
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {studentsMeta.activeCountsByCourse.map((item) => {
              const platoons = courses.find((entry) => entry.course === item.course)?.teams.length || 0;
              const over = overfull(item.course);
              return (
                <button key={item.course} type="button" onClick={() => setSelectedCourse(String(item.course))} aria-pressed={selectedCourse === String(item.course)} className={`rounded-xl border p-4 text-left transition ${selectedCourse === String(item.course) ? 'border-brand bg-brand-soft' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'}`}>
                  <span className="flex items-center justify-between text-xs text-slate-700"><span>{ordinal(item.course)} kurs</span><GraduationCap className="h-4 w-4 work-accent" /></span>
                  <span className="mt-2 block text-2xl font-bold text-slate-900"><span>{item.count}</span><span className="ml-2 text-xs font-normal text-meta">kursant</span></span>
                  <span className={`mt-1 block text-[11px] ${over ? 'font-semibold text-danger-strong' : 'text-slate-600'}`}>{platoons} taqım{over ? ` · ${over} taqımda ${PLATOON_LIMIT}-dən çox` : ''}</span>
                </button>
              );
            })}
          </div>
        )}

        {studentsMeta && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-info-border bg-info-soft px-4 py-2.5 text-sm text-slate-900">
            <span data-testid="promotion-line">
              {studentsMeta.lifecycle.promotionDue && <b className="mr-1 text-warning-strong">Kursları keçirmək vaxtıdır.</b>}
              Son keçid: {studentsMeta.lifecycle.lastPromotionYear || 'hələ olmayıb'} · Bu il: {formatDate(studentsMeta.lifecycle.currentYearPromotionDate)}
            </span>
            {isAdmin && editing && <button type="button" onClick={() => setPromoting(true)} className="rounded-xl bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover" data-testid="promotion-open">Yeni tədris ili...</button>}
          </div>
        )}

        {isAdmin && <PromotionDialog open={promoting} onClose={() => setPromoting(false)} onDone={() => void reload()} />}
        <PlatoonGrid course={course} teams={currentTeamOptions} counts={counts} selected={team} onSelect={(next) => { setSelectedTeam(String(next)); setFound(null); }} editing={editing} onAdd={() => void handleAddTeam()} onRemove={(next) => handleRemoveTeam(course, next)} itTeams={itTeams} />
      </div>

      <div className="work-surface p-4 sm:p-5" data-testid="platoon-roster">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold text-slate-900">{team ? `${ordinal(course)} kurs, ${ordinal(team)} taqım` : `${ordinal(course)} kurs`} · <span className="tabular-nums">{students.length}</span> kursant</h4>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative block w-56"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input aria-label="Taqımda axtarış" placeholder="Taqımda axtar..." value={rosterQuery} onChange={(event) => setRosterQuery(event.target.value)} className={`${workInput} py-2 pl-9`} /></label>
            {editing && <button type="button" onClick={() => setImportOpen(true)} disabled={!selectedTeam} className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60"><Upload className="h-4 w-4" />Siyahını fayldan idxal et</button>}
          </div>
        </div>

        {editing && (
          <div className="mb-4 rounded-xl border border-info-border bg-info-soft p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-900">{studentForm.id ? 'Kursantı düzəlt' : `${ordinal(course)} kurs, ${ordinal(team)} taqıma kursant əlavə et`}</p>
              {studentForm.id && <button type="button" onClick={resetStudentForm} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50">Yeni kursant formu</button>}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-5">
              <input aria-label="Kursantın adı" value={studentForm.name} onChange={(e) => setStudentForm((prev) => ({ ...prev, name: e.target.value }))} placeholder="Ad" className={`rounded-lg border px-3 py-2 text-sm ${fieldColors}`} />
              <input aria-label="Kursantın soyadı" value={studentForm.surname} onChange={(e) => setStudentForm((prev) => ({ ...prev, surname: e.target.value }))} placeholder="Soyad" className={`rounded-lg border px-3 py-2 text-sm ${fieldColors}`} />
              <input aria-label="Kursantın vəsiqə nömrəsi" value={studentForm.studentNumber} onChange={(e) => setStudentForm((prev) => ({ ...prev, studentNumber: e.target.value.replace(/\s+/g, '').toUpperCase() }))} placeholder="Vəsiqə nömrəsi (AZ12345)" maxLength={7} title="AZ və 5 rəqəm, məs. AZ12345" className={`rounded-lg border px-3 py-2 text-sm ${fieldColors}`} />
              <input aria-label="Kursantın telefonu" value={studentForm.phone} onChange={(e) => setStudentForm((prev) => ({ ...prev, phone: e.target.value }))} placeholder="Telefon" className={`rounded-lg border px-3 py-2 text-sm ${fieldColors}`} />
              <button type="button" onClick={() => void handleSaveStudent()} disabled={studentSaving || !selectedTeam} className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-60">{studentSaving ? 'Saxlanılır...' : studentForm.id ? 'Yenilə' : 'Əlavə et'}</button>
            </div>
            {studentActionMessage && <p className="mt-2 text-sm text-success-strong">{studentActionMessage}</p>}
          </div>
        )}

        {editing && selectedStudentIds.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" data-testid="cadet-bulk-bar">
            <span className="font-semibold">{selectedStudentIds.length} kursant seçilib</span>
            <button type="button" onClick={() => setMoving(selectedRows)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"><ArrowRightLeft className="h-3.5 w-3.5" />Başqa taqıma köçür</button>
            <button type="button" onClick={handleBulkDeleteStudents} className="inline-flex items-center gap-1.5 rounded-lg border border-danger-border bg-white px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger-soft"><Trash2 className="h-3.5 w-3.5" />Seçilənləri sil ({selectedStudentIds.length})</button>
          </div>
        )}

        {studentsError && <p className="mb-2 text-sm text-danger">{studentsError}</p>}
        {studentsLoading ? <p className="text-sm text-slate-600">Yüklənir...</p> : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-300 bg-slate-100 text-slate-700">
                <tr>
                  {editing && <th className="w-10 px-3 py-2 text-left"><input type="checkbox" className="accent-brand" checked={shownStudents.length > 0 && shownStudents.every((student) => selectedStudentIds.includes(student.id))} onChange={toggleAllStudents} aria-label="Bütün kursantları seç" /></th>}
                  <th className="px-3 py-2 text-left">№</th>
                  <th className="px-3 py-2 text-left">Soyad Ad</th>
                  <th className="px-3 py-2 text-left">Vəsiqə nömrəsi</th>
                  <th className="px-3 py-2 text-left">Telefon</th>
                  {editing && <th className="px-3 py-2 text-right">Əməliyyat</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {shownStudents.length === 0 ? (
                  <tr><td colSpan={editing ? 6 : 4} className="px-3 py-6 text-center text-slate-600">{students.length ? 'Axtarışa uyğun kursant yoxdur' : 'Kursant yoxdur'}</td></tr>
                ) : shownStudents.map((student, index) => (
                  <tr key={student.id} id={`cadet-row-${student.id}`} className={found === student.id ? 'bg-warning-soft' : undefined}>
                    {editing && <td className="px-3 py-2"><input type="checkbox" className="accent-brand" checked={selectedStudentIds.includes(student.id)} onChange={() => toggleStudentSelection(student.id)} aria-label={`${student.surname} ${student.name} seç`} /></td>}
                    <td className="px-3 py-2 tabular-nums text-slate-600">{index + 1}</td>
                    <td className="px-3 py-2 font-medium">{student.surname} {student.name}</td>
                    <td className="px-3 py-2 font-mono text-xs">{student.studentNumber}</td>
                    <td className="px-3 py-2">{student.phone || '—'}</td>
                    {editing && (
                      <td className="px-3 py-2 text-right">
                        <div className="flex justify-end gap-1.5">
                          <button type="button" onClick={() => handleEditStudent(student)} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-slate-50">Düzəlt</button>
                          <button type="button" onClick={() => setMoving([student])} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-slate-50">Köçür</button>
                          <button type="button" onClick={() => handleDeleteStudent(student)} className="rounded-md border border-danger-border bg-white px-2.5 py-1 text-xs font-semibold text-danger hover:bg-danger-soft">Sil</button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {importOpen && (
        <StudentImportDialog
          course={course}
          team={team}
          teamsByCourse={Object.fromEntries((studentsMeta?.teamsByCourse || []).map((item) => [item.course, item.teams]))}
          onClose={() => setImportOpen(false)}
          onImported={reload}
        />
      )}
      {moving && (
        <MoveDialog
          key={moving.map((student) => student.id).join(',')}
          open
          names={moving.map((student) => `${student.surname} ${student.name}`)}
          from={{ course, team }}
          courses={courses}
          counts={counts}
          onClose={() => setMoving(null)}
          onMove={handleMove}
        />
      )}
    </div>
  );
}
