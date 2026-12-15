import { InitialsAvatar, WorkspaceIntro, WorkspaceMetric, WorkspaceEmpty, workButton } from '@/app/components/workspace-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Download, FileDown, FileText, Search, X, Archive, GraduationCap, Layers3, CalendarDays, BookOpen, RefreshCw, Users, UserCheck, UserRoundX, ClipboardCheck } from 'lucide-react';
import { toast } from 'sonner';
import {
  fetchArchivedStudentProfile,
  fetchArchivedStudents,
  fetchStudentProfile,
  restoreArchivedStudent,
  searchStudents,
  type StudentProfile,
  type StudentSearchParams,
  type StudentSearchRow,
} from '@/app/lib/students-api';
import { ConfirmDialog, type ConfirmDialogState } from '@/app/components/confirm-dialog';
import { Dialog } from '@/app/components/ui/dialog';
import { KursantAnketi } from '@/app/components/kursant-anketi';
import { DeletedArchivePanel } from '@/app/components/deleted-archive';
import { PaginationBar, usePagination } from '@/app/components/pagination';
import { DateField } from '@/app/components/ui/date-field';
import { ordinal } from '@backend/services/ordinals';
import { exportTableAsExcel, exportTableAsPdf, type ExportTable } from '@/app/lib/table-export';
import { Select } from '@/app/components/ui/select';
import { ItTag, platoonOptions, useItPlatoons, usePlatoonGroups } from '@/app/components/platoon-picker';
import { familyLabel, guardianLabel, needsSocialAttention } from '@backend/services/family';
import { ATTENDANCE_WARN_BELOW, AttendanceRate, gradeTone, useDismiss } from '@/app/components/extract-shared';
import { kafedraLabel, formatCount } from '@/app/lib/format';
import { canEdit } from '@/app/leadership/sections';

type AdminKursantlarProps = {
  mode: 'search' | 'archive';
  // Inspectors see the cadets and archive of their own courses (the server limits the data).
  viewerRole?: 'admin' | 'teacher' | 'inspector';
  // A search brought from the quick search (Ctrl+K): the list opens already searched.
  initialQuery?: string;
};

const emptyFilters = {
  q: '',
  kafedra: '',
  course: '',
  team: '',
  graduationYear: '',
  archiveReason: '',
  archivedFrom: '',
  archivedTo: '',
};

function toParams(filters: typeof emptyFilters): StudentSearchParams {
  return Object.fromEntries(
    Object.entries(filters).filter(([, value]) => String(value || '').trim())
  ) as StudentSearchParams;
}

type SortKey = 'name' | 'place' | 'score' | 'attendance' | 'risk' | 'graduationYear' | 'grade';
type Sort = { key: SortKey; dir: 'asc' | 'desc' };

const inputClass = 'w-full rounded-xl border border-input bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring';
const labelClass = 'mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-800';
const th = 'px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700';

function sortValue(student: StudentSearchRow, key: SortKey): number | string {
  switch (key) {
    case 'name': return `${student.surname} ${student.name}`;
    case 'place': return Number(student.course || 0) * 1000 + Number(student.team || 0);
    case 'score': return student.averageScore ?? -1;
    case 'attendance': return student.attendanceRate ?? -1;
    case 'risk': return (student.riskReasons || []).length;
    case 'graduationYear': return Number(student.graduationYear || 0);
    case 'grade': return student.averageGrade ?? -1;
  }
}

// Graduation years side by side: how many graduated, their average and how the averages spread
// (9–10, 7–8, 5–6, below 5); a year opens its graduates.
// The grade an average rounds to, as on the grades' heatmap: əla, yaxşı, kafi, qeyri-kafi.
const YEAR_BANDS = [
  { label: 'əla', min: 8.5, className: 'bg-brand' },
  { label: 'yaxşı', min: 6.5, className: 'bg-ramp-3' },
  { label: 'kafi', min: 4.5, className: 'bg-ramp-5' },
  { label: 'qeyri-kafi', min: -Infinity, className: 'bg-danger' },
];
function GraduateYears({ rows, selected, onSelect }: { rows: StudentSearchRow[]; selected: string; onSelect: (year: string) => void }) {
  const years = useMemo(() => {
    const map = new Map<number, StudentSearchRow[]>();
    for (const row of rows) if (row.graduationYear) map.set(row.graduationYear, [...(map.get(row.graduationYear) || []), row]);
    return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([year, list]) => {
      const averages = list.map((row) => row.averageGrade).filter((value): value is number => value != null);
      return {
        year,
        count: list.length,
        average: averages.length ? Math.round((averages.reduce((sum, value) => sum + value, 0) / averages.length) * 10) / 10 : null,
        bands: YEAR_BANDS.map((band, index) => averages.filter((value) => value >= band.min && (index === 0 || value < YEAR_BANDS[index - 1].min)).length),
      };
    });
  }, [rows]);
  if (years.length < 2) return null;
  const best = Math.max(...years.map((item) => item.average ?? 0));
  // The best year is marked only when it stands alone.
  const bestCount = years.filter((item) => item.average === best).length;
  return (
    <section className="work-surface p-4 sm:p-5" aria-labelledby="graduate-years-title" data-testid="graduate-years">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="graduate-years-title" className="text-sm font-bold text-slate-900">Buraxılışların müqayisəsi</h3>
          <p className="mt-1 text-xs text-slate-600">Hər il: məzun sayı, orta qiymət və orta qiymətlərin bölgüsü. İli seçin: məzunları açılır.</p>
        </div>
        <span className="flex flex-wrap gap-2 text-[11px] text-slate-600">{YEAR_BANDS.map((band) => <span key={band.label} className="inline-flex items-center gap-1"><span aria-hidden="true" className={`h-2 w-2 rounded-sm ${band.className}`} />{band.label}</span>)}</span>
      </div>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {years.map((item) => (
          <li key={item.year}>
            <button type="button" onClick={() => onSelect(selected === String(item.year) ? '' : String(item.year))} aria-pressed={selected === String(item.year)} className={`w-full rounded-xl border p-3 text-left transition-colors ${selected === String(item.year) ? 'border-brand bg-brand-soft' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
              <span className="flex items-baseline justify-between gap-2"><b className="text-base text-slate-900">{item.year}</b><span className="text-xs text-slate-600">{item.count} məzun</span></span>
              <span className="mt-1 block text-xs text-slate-700">Orta qiymət <b className="tabular-nums text-slate-900">{item.average === null ? '—' : item.average.toFixed(1)}</b>{item.average === best && bestCount === 1 && <span className="ml-1.5 rounded bg-success-soft px-1 text-[10px] font-semibold text-success">ən yüksək</span>}</span>
              <span aria-hidden="true" className="mt-2 flex h-2 overflow-hidden rounded-full bg-slate-100">
                {item.bands.map((value, index) => value > 0 && <span key={index} className={`h-full ${YEAR_BANDS[index].className}`} style={{ width: `${(value / item.count) * 100}%` }} />)}
              </span>
              <span className="mt-1.5 flex flex-wrap gap-x-2 text-[11px] tabular-nums text-slate-600">
                {item.bands.map((value, index) => value > 0 && <span key={index}>{YEAR_BANDS[index].label}: <b className="text-slate-900">{value}</b></span>)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AdminKursantlar({ mode, viewerRole = 'admin', initialQuery = '' }: AdminKursantlarProps) {
  const archiveMode = mode === 'archive';
  const isInspector = viewerRole === 'inspector';
  const [archiveTab, setArchiveTab] = useState<'graduates' | 'deleted'>('graduates');
  const [filters, setFilters] = useState(emptyFilters);
  const [students, setStudents] = useState<StudentSearchRow[]>([]);
  // Every graduate, for the comparison of the years whatever the filters.
  const [allGraduates, setAllGraduates] = useState<StudentSearchRow[]>([]);
  const [years, setYears] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedProfile, setSelectedProfile] = useState<StudentProfile | null>(null);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmDialogState | null>(null);
  const [profileLoadingId, setProfileLoadingId] = useState<number | null>(null);
  const [restoreLoading, setRestoreLoading] = useState(false);
  // Choices of the course, platoon and kafedra lists: what the unfiltered list of this viewer contains.
  const [facets, setFacets] = useState<{ courses: number[]; teamsByCourse: Record<number, number[]>; kafedras: string[] }>({
    courses: [],
    teamsByCourse: {},
    kafedras: [],
  });

  const platoonGroups = usePlatoonGroups(filters.course, facets.teamsByCourse[Number(filters.course)] || []);
  const itPlatoons = useItPlatoons();
  const title = archiveMode ? 'Arxiv' : 'Kursant axtarışı';
  const subtitle = archiveMode
    ? 'Məzunlar bütün kursların qiymətləri ilə, silinmiş məlumatlar isə bərpa imkanı ilə burada saxlanılır.'
    : isInspector
      ? 'Təhkim olunmuş kurs üzrə aktiv kursantları ad, soyad, vəsiqə nömrəsi və taqım üzrə axtarın.'
      : 'Bütün sistem üzrə aktiv kursantları ad, soyad, vəsiqə nömrəsi, kurs və taqım üzrə axtarın.';
  const [sort, setSort] = useState<Sort>({ key: 'name', dir: 'asc' });
  // A quick view of the found cadets: the risk group, low attendance or the İT specialization.
  const [lens, setLens] = useState<'all' | 'high-risk' | 'risk' | 'absence' | 'social' | 'it'>('all');
  const lensOf = useMemo(() => ({
    all: () => true,
    'high-risk': (row: StudentSearchRow) => row.riskLevel === 'high',
    risk: (row: StudentSearchRow) => (row.riskReasons || []).length > 0,
    absence: (row: StudentSearchRow) => row.attendanceRate != null && row.attendanceRate < ATTENDANCE_WARN_BELOW,
    social: (row: StudentSearchRow) => needsSocialAttention(row.family),
    it: (row: StudentSearchRow) => itPlatoons.has(`${row.course}|${row.team}`),
  }), [itPlatoons]);
  const lensCounts = useMemo(() => ({
    all: students.length,
    'high-risk': students.filter(lensOf['high-risk']).length,
    risk: students.filter(lensOf.risk).length,
    absence: students.filter(lensOf.absence).length,
    social: students.filter(lensOf.social).length,
    it: students.filter(lensOf.it).length,
  }), [students, lensOf]);
  const summary = useMemo(() => {
    const scores = students.map((row) => row.averageScore).filter((value): value is number => value != null);
    const rates = students.map((row) => row.attendanceRate).filter((value): value is number => value != null);
    const mean = (values: number[]) => (values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : null);
    return { score: mean(scores), attendance: mean(rates) };
  }, [students]);
  const sorted = useMemo(() => {
    const rows = archiveMode ? [...students] : students.filter(lensOf[lens]);
    rows.sort((a, b) => {
      const left = sortValue(a, sort.key);
      const right = sortValue(b, sort.key);
      const order = typeof left === 'string' ? left.localeCompare(String(right), 'az') : left - Number(right);
      return (sort.dir === 'asc' ? order : -order) || `${a.surname} ${a.name}`.localeCompare(`${b.surname} ${b.name}`, 'az');
    });
    return rows;
  }, [students, sort, archiveMode, lens, lensOf]);
  const pagination = usePagination(sorted, 50, sorted);
  const toggleSort = (key: SortKey) =>
    setSort((current) => (current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' || key === 'place' ? 'asc' : 'desc' }));

  const loadGeneration = useRef(0);
  const loadStudents = async (nextFilters = filters) => {
    const generation = ++loadGeneration.current;
    try {
      setLoading(true);
      setError('');
      const params = toParams(nextFilters);
      const response: { students: StudentSearchRow[]; years?: number[] } = archiveMode
        ? await fetchArchivedStudents(params)
        : await searchStudents(params);
      if (generation !== loadGeneration.current) return;
      const rows = response.students || [];
      setStudents(rows);
      setYears('years' in response ? response.years || [] : []);
      if (Object.keys(params).length === 0) {
        if (archiveMode) setAllGraduates(rows);
        const teamsByCourse: Record<number, number[]> = {};
        rows.forEach((row) => {
          const course = Number(row.course);
          const team = Number(row.team);
          if (!course || !team) return;
          teamsByCourse[course] = [...new Set([...(teamsByCourse[course] || []), team])].sort((a, b) => a - b);
        });
        setFacets({
          courses: Object.keys(teamsByCourse).map(Number).sort((a, b) => a - b),
          teamsByCourse,
          kafedras: [...new Set(rows.map((row) => String(row.kafedra || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'az')),
        });
      }
    } catch (loadError) {
      if (generation !== loadGeneration.current) return;
      setStudents([]);
      setError(loadError instanceof Error ? loadError.message : 'Kursantlar yüklənmədi');
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  };

  // The loader reads the current filters itself; only a change of mode starts over.
  const loadStudentsRef = useRef(loadStudents);
  loadStudentsRef.current = loadStudents;
  useEffect(() => {
    const start = { ...emptyFilters, q: mode === 'search' ? initialQuery.trim() : '' };
    setFilters(start);
    setSelectedProfile(null);
    // The lists' choices come from the unfiltered list, so a brought search is applied after it.
    void loadStudentsRef.current(emptyFilters).then(() => {
      if (start.q) void loadStudentsRef.current(start);
    });
  }, [mode, initialQuery]);

  // Lists apply at once; typing searches a moment after the last key.
  const applyFilters = (patch: Partial<typeof emptyFilters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    if (typingTimer.current !== null) window.clearTimeout(typingTimer.current);
    void loadStudents(next);
  };
  const typingTimer = useRef<number | null>(null);
  const typeFilter = (patch: Partial<typeof emptyFilters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    if (typingTimer.current !== null) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => void loadStudents(next), 300);
  };
  useEffect(() => () => {
    loadGeneration.current += 1;
    if (typingTimer.current !== null) window.clearTimeout(typingTimer.current);
  }, []);
  const hasFilters = Object.values(filters).some((value) => String(value || '').trim());

  // The list as shown (filters and order) for printing or Excel.
  const exportTable = (): ExportTable => {
    const scope = [
      filters.course ? `${ordinal(Number(filters.course))} kurs` : '',
      filters.team ? `${ordinal(Number(filters.team))} taqım` : '',
      filters.kafedra ? kafedraLabel(filters.kafedra) : '',
      filters.graduationYear ? `${filters.graduationYear} məzunları` : '',
      filters.q ? `axtarış: «${filters.q}»` : '',
    ].filter(Boolean).join(' · ');
    return archiveMode
      ? {
          title: 'Məzunlar',
          subtitle: scope || 'Bütün məzunlar',
          columns: ['Kursant', 'Vəsiqə', 'Kurs/taqım', 'Kafedra', 'Məzun ili', 'Orta qiymət', 'Qiymət sayı'],
          rows: sorted.map((student) => [`${student.surname} ${student.name}`, student.studentNumber, `${student.course}/${student.team}`, kafedraLabel(student.kafedra), student.graduationYear, student.averageGrade, student.gradeCount]),
          fileBase: 'mezunlar',
        }
      : {
          title: 'Kursantlar',
          subtitle: scope || 'Bütün kursantlar',
          columns: ['Kursant', 'Vəsiqə', 'Kurs/taqım', 'Kafedra', 'Orta bal (100)', 'Davamiyyət', 'Risk', 'Ailə vəziyyəti', 'Himayə'],
          rows: sorted.map((student) => [
            `${student.surname} ${student.name}`,
            student.studentNumber,
            `${student.course}/${student.team}`,
            kafedraLabel(student.kafedra),
            student.averageScore ?? '',
            student.attendanceRate == null ? '' : `${student.attendanceRate}%`,
            (student.riskReasons || []).join('; '),
            familyLabel(student.family),
            guardianLabel(student.family),
          ]),
          fileBase: 'kursantlar',
        };
  };
  const [exportOpen, setExportOpen] = useState(false);
  const exportRef = useDismiss(exportOpen, () => setExportOpen(false));
  const runExport = async (format: 'pdf' | 'excel') => {
    setExportOpen(false);
    try {
      if (format === 'pdf') await exportTableAsPdf(exportTable());
      else await exportTableAsExcel(exportTable());
    } catch (exportError) {
      toast.error(exportError instanceof Error ? exportError.message : 'Fayl hazırlanmadı');
    }
  };

  const handleOpenProfile = async (student: StudentSearchRow) => {
    try {
      setProfileLoadingId(student.id);
      setError('');
      setSelectedProfile(
        archiveMode
          ? await fetchArchivedStudentProfile(student.archiveId || student.id)
          : await fetchStudentProfile(student.id)
      );
    } catch (profileError) {
      setError(profileError instanceof Error ? profileError.message : 'Profil yüklənmədi');
    } finally {
      setProfileLoadingId(null);
    }
  };

  const handleRestoreProfile = async (profile: StudentProfile) => {
    if (!archiveMode || profile.student.status !== 'archived') return;

    try {
      setRestoreLoading(true);
      setError('');
      await restoreArchivedStudent(profile.student.archiveId || profile.student.id);
      setSelectedProfile(null);
      await loadStudents();
    } catch (restoreError) {
      setError(restoreError instanceof Error ? restoreError.message : 'Arxivdən bərpa alınmadı');
    } finally {
      setRestoreLoading(false);
    }
  };

  const requestRestoreProfile = (profile: StudentProfile) => {
    setConfirmRequest({
      title: 'Kursant arxivdən bərpa edilsin?',
      description: 'Bu kursant aktiv siyahıya qaytarılacaq.',
      confirmLabel: 'Bərpa et',
      onConfirm: async () => {
        setConfirmRequest(null);
        await handleRestoreProfile(profile);
      },
    });
  };

  const SortHeader = ({ label, sortKey, hint }: { label: string; sortKey: SortKey; hint?: string }) => {
    const active = sort.key === sortKey;
    const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
    return (
      <th className={th} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} title={hint}>
        <button type="button" onClick={() => toggleSort(sortKey)} className={`inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide hover:text-slate-800 ${active ? 'text-slate-800' : ''}`}>
          {label}
          <Icon className={`h-3.5 w-3.5 ${active ? 'text-brand' : 'text-slate-600'}`} />
        </button>
      </th>
    );
  };

  return (
    <div className="workspace-content space-y-5">
      {archiveMode ? <WorkspaceIntro title="Arxiv" eyebrow="Kursantlar" icon={Archive} description={subtitle} scope={viewerRole === 'admin' ? 'Bütün akademiya' : 'Təhkim olunmuş kurslar'} actions={<button type="button" onClick={() => void loadStudents()} disabled={loading} className={workButton}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-live' : ''}`} />Yenilə</button>} /> : <WorkspaceIntro title={title} eyebrow="Kursantlar" icon={Search} description={subtitle} scope={viewerRole === 'admin' ? 'Bütün akademiya' : 'Təhkim olunmuş kurslar'} />}

      {archiveMode && (
        <div role="group" aria-label="Arxiv bölmələri" className="work-tabs">
          {([['graduates', 'Məzunlar'], ['deleted', 'Silinmiş məlumatlar']] as const).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              aria-pressed={archiveTab === tab}
              data-testid={`archive-tab-${tab}`}
              onClick={() => setArchiveTab(tab)}
              className="work-tab"
            >
              {tab === 'graduates' ? <GraduationCap className="h-4 w-4" /> : <Layers3 className="h-4 w-4" />}{label}
            </button>
          ))}
        </div>
      )}

      {archiveMode && archiveTab === 'deleted' ? (
        <DeletedArchivePanel viewerRole={viewerRole} />
      ) : (
      <>
      {archiveMode && <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <WorkspaceMetric label="Seçimdə məzunlar" value={students.length} icon={GraduationCap} loading={loading && !students.length} hint="Cari axtarış nəticələri" />
        <WorkspaceMetric label="Məzun illəri" value={new Set(students.map((row) => row.graduationYear).filter(Boolean)).size} icon={CalendarDays} tone="blue" loading={loading && !students.length} />
        <WorkspaceMetric label="Saxlanılan qiymətlər" value={formatCount(students.reduce((sum, row) => sum + (row.gradeCount || 0), 0))} icon={BookOpen} tone="blue" loading={loading && !students.length} />
        <WorkspaceMetric label="Ən son məzun ili" value={students.length ? Math.max(...students.map((row) => row.graduationYear || 0)) || '—' : '—'} icon={Archive} tone="violet" loading={loading && !students.length} />
      </div>}
      {archiveMode && <GraduateYears rows={allGraduates} selected={filters.graduationYear} onSelect={(graduationYear) => applyFilters({ graduationYear })} />}
      {!archiveMode && <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-testid="student-search-figures">
        <WorkspaceMetric label="Tapılan kursantlar" value={formatCount(students.length)} icon={Users} loading={loading && !students.length} hint={hasFilters ? 'seçimə uyğun' : 'bütün aktiv kursantlar'} />
        <WorkspaceMetric label="Orta bal" value={summary.score ?? '—'} icon={ClipboardCheck} loading={loading && !students.length} hint="100 bal üzrə, bu semestr" />
        <WorkspaceMetric label="Davamiyyət" value={summary.attendance == null ? '—' : `${summary.attendance}%`} icon={UserCheck} tone={summary.attendance != null && summary.attendance < ATTENDANCE_WARN_BELOW ? 'amber' : 'emerald'} loading={loading && !students.length} hint={`${lensCounts.absence} kursant ${ATTENDANCE_WARN_BELOW}%-dən aşağı`} />
        <WorkspaceMetric label="Risk qrupu" value={formatCount(lensCounts.risk)} icon={UserRoundX} tone={lensCounts.risk ? 'danger' : 'emerald'} loading={loading && !students.length} hint={students.length ? `yüksək risk: ${formatCount(lensCounts['high-risk'])} · tapılanların ${Math.round((lensCounts.risk / students.length) * 100)}%-i` : undefined} />
      </div>}
      <section aria-label="Axtarış" className="work-surface p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
          <label className="block">
            <span className={labelClass}>Axtarış</span>
            <span className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={filters.q}
                onChange={(event) => typeFilter({ q: event.target.value })}
                onKeyDown={(event) => event.key === 'Enter' && void loadStudents()}
                placeholder="Ad, soyad və ya vəsiqə nömrəsi"
                aria-label="Ad, soyad və ya vəsiqə nömrəsi"
                className={`${inputClass} pl-9 pr-9`}
              />
              {filters.q && (
                <button type="button" aria-label="Axtarışı təmizlə" onClick={() => applyFilters({ q: '' })} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900">
                  <X className="h-4 w-4" />
                </button>
              )}
            </span>
          </label>
          <label className="block">
            <span className={labelClass}>Kurs</span>
            <Select aria-label="Kurs" value={filters.course} onChange={(event) => applyFilters({ course: event.target.value, team: '' })} className={inputClass}>
              <option value="">Bütün kurslar</option>
              {facets.courses.map((course) => <option key={course} value={course}>{ordinal(course)} kurs</option>)}
            </Select>
          </label>
          <label className="block">
            <span className={labelClass}>Taqım</span>
            <Select
              aria-label="Taqım"
              value={filters.team}
              onChange={(event) => applyFilters({ team: event.target.value })}
              disabled={!filters.course}
              title={filters.course ? undefined : 'Əvvəlcə kursu seçin'}
              className={`${inputClass} select-grid disabled:bg-slate-100 disabled:border-slate-200 disabled:text-meta`}
            >
              <option value="">{filters.course ? 'Bütün taqımlar' : 'Əvvəlcə kursu seçin'}</option>
              {platoonOptions(platoonGroups)}
            </Select>
          </label>
          <label className="block">
            <span className={labelClass}>Kafedra</span>
            <Select aria-label="Kafedra" value={filters.kafedra} onChange={(event) => applyFilters({ kafedra: event.target.value })} className={inputClass}>
              <option value="">Bütün kafedralar</option>
              {facets.kafedras.map((kafedra) => <option key={kafedra} value={kafedra}>{kafedraLabel(kafedra)}</option>)}
            </Select>
          </label>
          {archiveMode && (
            <>
              <label className="block">
                <span className={labelClass}>Məzun ili</span>
                <Select aria-label="Məzun ili" value={filters.graduationYear} onChange={(event) => applyFilters({ graduationYear: event.target.value })} className={inputClass}>
                  <option value="">Bütün illər</option>
                  {years.map((year) => <option key={year} value={year}>{year}</option>)}
                </Select>
              </label>
              <label className="block">
                <span className={labelClass}>Arxiv səbəbi</span>
                <input value={filters.archiveReason} onChange={(event) => typeFilter({ archiveReason: event.target.value })} className={inputClass} />
              </label>
              <label className="block">
                <span className={labelClass}>Arxiv tarixi — başlanğıc</span>
                <DateField aria-label="Arxiv tarixi — başlanğıc" value={filters.archivedFrom} onChange={(value) => applyFilters({ archivedFrom: value })} className={inputClass} />
              </label>
              <label className="block">
                <span className={labelClass}>Arxiv tarixi — son</span>
                <DateField aria-label="Arxiv tarixi — son" value={filters.archivedTo} onChange={(value) => applyFilters({ archivedTo: value })} className={inputClass} />
              </label>
            </>
          )}
        </div>
      </section>

      {error && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{error}</div>}

      <section className={archiveMode ? "work-surface overflow-hidden" : "rounded-xl border border-slate-200 bg-white shadow-sm"}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
          <p className="text-sm text-slate-600" data-testid="result-count">
            {loading ? 'Axtarılır...' : <><b className="text-slate-900">{archiveMode ? students.length : sorted.length}</b> {archiveMode ? 'məzun' : 'kursant'} tapıldı</>}
            {hasFilters && !loading && (
              <button type="button" onClick={() => applyFilters(emptyFilters)} className="ml-3 text-xs font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover">
                Filtrləri təmizlə
              </button>
            )}
          </p>
          {!archiveMode && (
            <div role="group" aria-label="Kursantların görünüşü" className="flex flex-wrap gap-1.5" data-testid="student-search-lens">
              {([['all', 'Hamısı'], ['high-risk', 'Yüksək risk'], ['risk', 'Risk qrupu'], ['absence', `Davamiyyət < ${ATTENDANCE_WARN_BELOW}%`], ['social', 'Sosial vəziyyət'], ['it', 'İT ixtisası']] as const).map(([key, label]) => (
                <button key={key} type="button" aria-pressed={lens === key} onClick={() => setLens(key)} className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${lens === key ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}>
                  {label} <span className={lens === key ? 'text-white/80' : 'text-meta'}>{lensCounts[key]}</span>
                </button>
              ))}
            </div>
          )}
          <div ref={exportRef} className="relative">
            <button
              type="button"
              onClick={() => setExportOpen((value) => !value)}
              disabled={students.length === 0}
              aria-expanded={exportOpen}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 hover:border-slate-400 disabled:opacity-50"
            >
              <FileDown className="h-4 w-4" /> İxrac
            </button>
            {exportOpen && (
              <div role="menu" className="absolute right-0 z-20 mt-1.5 w-44 rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
                <button type="button" role="menuitem" onClick={() => void runExport('pdf')} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100">
                  <FileText className="h-4 w-4 text-slate-600" /> PDF faylı
                </button>
                <button type="button" role="menuitem" onClick={() => void runExport('excel')} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100">
                  <Download className="h-4 w-4 text-slate-600" /> Excel faylı
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className={archiveMode ? "work-table min-w-[860px]" : "w-full min-w-[860px] text-sm"}>
            <thead className="border-b border-slate-300 bg-slate-100">
              <tr>
                <SortHeader label="Kursant" sortKey="name" />
                <SortHeader label="Kurs / taqım" sortKey="place" />
                <th className={th}>Kafedra</th>
                {archiveMode ? (
                  <>
                    <SortHeader label="Məzun ili" sortKey="graduationYear" />
                    <SortHeader label="Orta qiymət" sortKey="grade" />
                    <th className={th}>Qiymət sayı</th>
                  </>
                ) : (
                  <>
                    <SortHeader label="Orta bal (100)" sortKey="score" hint="Cari semestr: imtahanaqədər bal (50) + semestr imtahanı (50)" />
                    <SortHeader label="Davamiyyət" sortKey="attendance" hint="Cari semestrdə dərslərdə iştirak" />
                    <SortHeader label="Risk" sortKey="risk" />
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {students.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-600">
                    <WorkspaceEmpty loading={loading} icon={GraduationCap} title="Bu seçim üzrə kursant tapılmadı" description="Tarix aralığını dəyişin və ya axtarış filtrlərini təmizləyin." />
                  </td>
                </tr>
              ) : pagination.pageRows.map((student) => {
                const risk = student.riskReasons || [];
                return (
                  <tr
                    key={`${student.status}-${student.id}`}
                    onClick={() => void handleOpenProfile(student)}
                    className={`cursor-pointer hover:bg-slate-200 ${profileLoadingId === student.id ? 'bg-slate-100' : ''}`}
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-3">{archiveMode && <InitialsAvatar name={`${student.surname} ${student.name}`} className="bg-brand-soft text-brand border-brand-muted" />}<button
                        type="button"
                        onClick={(event) => { event.stopPropagation(); void handleOpenProfile(student); }}
                        className="text-left"
                      >
                        <span className="block font-semibold text-brand-hover underline decoration-brand-hover/40 underline-offset-2 hover:text-brand hover:decoration-brand-hover">{student.surname} {student.name}</span>
                        <span className="block text-xs text-slate-600">{student.studentNumber || '—'}</span>
                        {needsSocialAttention(student.family) && (
                          <span className="mt-1 inline-block rounded bg-warning-soft px-1.5 py-px text-[10px] font-semibold text-warning-strong" title={[familyLabel(student.family), guardianLabel(student.family), student.family?.note].filter(Boolean).join(' · ')}>
                            {[student.family?.status && student.family.status !== 'tam' ? (student.family.status === 'valideynsiz' ? 'Valideynsiz' : 'Natamam ailə') : '', student.family?.guardian ? 'Himayədə' : ''].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </button></div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">{student.course ? `${ordinal(Number(student.course))} kurs, ${ordinal(Number(student.team))} taqım` : '—'}{student.course && itPlatoons.has(`${student.course}|${student.team}`) && <ItTag className="ml-1.5" />}</td>
                    <td className="px-4 py-2.5 text-slate-700">{kafedraLabel(student.kafedra || '—')}</td>
                    {archiveMode ? (
                      <>
                        <td className="px-4 py-2.5 text-slate-700">{student.graduationYear || '—'}</td>
                        <td className={`px-4 py-2.5 font-semibold ${student.averageGrade == null ? 'text-slate-900' : gradeTone(student.averageGrade)}`}>{student.averageGrade ?? '—'}</td>
                        <td className="px-4 py-2.5 text-slate-700">{student.gradeCount || 0}</td>
                      </>
                    ) : (
                      <>
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{student.averageScore ?? '—'}</td>
                        <td className="px-4 py-2.5 text-slate-700">{student.attendanceRate == null ? '—' : <AttendanceRate rate={student.attendanceRate} />}</td>
                        <td className="px-4 py-2.5">
                          {risk.length ? (
                            <span title={risk.join('\n')} className={`inline-flex max-w-[260px] items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${student.riskLevel === 'high' ? 'border-danger-border bg-danger-soft text-danger-strong' : 'border-warning-border bg-warning-soft text-warning-strong'}`}>
                              {student.riskLevel === 'high' && <span className="shrink-0 uppercase tracking-wide">Yüksək ·</span>}
                              <span className="truncate">{risk[0]}{risk.length > 1 ? ` +${risk.length - 1}` : ''}</span>
                            </span>
                          ) : (
                            <span className="text-meta">—</span>
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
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
          label="Kursant siyahısı səhifələri"
        />
      </section>
      </>
      )}

      <Dialog open={Boolean(selectedProfile)} onOpenChange={(open) => !open && setSelectedProfile(null)}>
        {selectedProfile && (
          <KursantAnketi
            profile={selectedProfile}
            canRestore={archiveMode && selectedProfile.student.status === 'archived' && canEdit('archive')}
            restoring={restoreLoading}
            onRestore={() => requestRestoreProfile(selectedProfile)}
            onClose={() => setSelectedProfile(null)}
          />
        )}
      </Dialog>
      <ConfirmDialog request={confirmRequest} onOpenChange={(open) => !open && setConfirmRequest(null)} />
    </div>
  );
}
