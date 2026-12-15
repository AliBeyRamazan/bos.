import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { bakuToday } from '@/app/lib/academy-time';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Users,
  TrendingUp,
  Search,
  ScrollText,
  Download,
  FileText,
  Info,
  Lock,
  RotateCcw,
  Save,
  Settings2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import {
  ADMISSION_MIN_GRADES,
  ADMISSION_MIN_SCORE,
  PRE_EXAM_MAX,
  hasOneDecimal,
  letterFor,
  letterScale,
  roundScore,
} from '@backend/services/examScoring';
import {
  fetchExamConfigs,
  fetchScoreboard,
  saveExamResults,
  type ExamConfigsResponse,
  type ExamOptionsResponse,
  type ScoreboardResponse,
  type ScoreboardRow,
} from '@/app/lib/exams-api';
import { loadExamOptions } from '@/app/lib/session-store';
import { exportTableAsExcel, exportTableAsPdf, type ExportTable } from '@/app/lib/table-export';
import { ExamSchemeDialog } from '@/app/components/exams/exam-scheme-dialog';
import { ExamImportDialog } from '@/app/components/exams/exam-import-dialog';
import { SchemeBar } from '@/app/components/exams/scheme-bar';
import { printProtocol, saveProtocolXlsx, type Commission } from '@/app/components/exams/exam-protocol';
import { ExamCommissionDialog } from '@/app/components/exams/exam-commission-dialog';
import { useCalendarEvents } from '@/app/lib/calendar-api';
import { DateField } from '@/app/components/ui/date-field';
import { Select } from '@/app/components/ui/select';
import { platoonOptions, usePlatoonGroups } from '@/app/components/platoon-picker';
import { gradeBand, useDismiss } from '@/app/components/extract-shared';
import { WorkspaceIntro, WorkspaceMetric, workButton, workInput } from '@/app/components/workspace-ui';
import { canEdit } from '@/app/leadership/sections';

type Mode = 'midterm' | 'semester';

const selectClass =
  `${workInput} disabled:bg-slate-100 disabled:border-slate-200 disabled:text-meta`;

const todayIso = () => bakuToday();
const fmt = (value: number | null | undefined) => (value === null || value === undefined ? '—' : String(roundScore(value)));

const letterTone: Record<string, string> = {
  A: 'border-slate-300 bg-slate-100 text-slate-700',
  B: 'border-slate-300 bg-slate-100 text-slate-700',
  C: 'border-slate-300 bg-slate-100 text-slate-700',
  D: 'border-slate-300 bg-slate-100 text-slate-700',
  E: 'border-slate-300 bg-slate-100 text-slate-700',
  F: 'border-danger-border bg-danger-soft text-danger-strong',
};

function ScoreCell({ value, max, threshold }: { value: number; max: number; threshold?: number }) {
  const below = threshold !== undefined && value < threshold;
  return (
    <span title={threshold !== undefined ? `Buraxılma həddi: ${threshold}` : undefined}>
      <span className={`text-sm font-bold ${below ? 'text-danger' : 'text-slate-900'}`}>{fmt(value)}</span>
      <span className="text-[11px] text-meta"> / {fmt(max)}</span>
    </span>
  );
}

function AdmissionBadge({ admitted, issues }: { admitted: boolean; issues: string[] }) {
  return admitted ? (
    <span className="inline-flex items-center gap-1 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-[11px] font-semibold text-success-strong">
      <CheckCircle2 className="h-3 w-3" /> Buraxılır
    </span>
  ) : (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-soft px-2 py-0.5 text-[11px] font-semibold text-danger-strong"
      title={issues.join('\n')}
    >
      <Lock className="h-3 w-3" /> Buraxılmır
    </span>
  );
}

interface ExamsScreenProps {
  mode: Mode;
  // The page's sub-pages (midterm or semester exams), shown under this screen's header.
  tabs?: ReactNode;
  // Unsaved scores: the site asks before leaving the page while there are any.
  onDirtyChange?: (dirty: boolean) => void;
  // The platoon and subject the screen opens on (a cell of the exams' overview).
  focus?: { course: string; team: string; subject: string } | null;
}

const addDaysIso = (iso: string, days: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export function ExamsScreen({ mode, tabs, onDirtyChange, focus = null }: ExamsScreenProps) {
  // Writing scores and importing them needs "Dəyişmə" in İmtahanlar (Səlahiyyətlər); without it the table is read.
  const canWrite = canEdit('exams');
  const isSemester = mode === 'semester';
  const [options, setOptions] = useState<ExamOptionsResponse | null>(null);
  const [configs, setConfigs] = useState<ExamConfigsResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [filters, setFilters] = useState({ course: focus?.course || '', team: focus?.team || '', subject: focus?.subject || '', student: '', sequence: '1' });
  const [examDate, setExamDate] = useState(todayIso());
  // The course's midterm checks of the academic calendar: the date goes to the last one held,
  // until the date is chosen by hand.
  const calendar = useCalendarEvents();
  const dateChosen = useRef(false);
  // An imported midterm timetable names each subject's check and stage: that date comes first.
  const checkDates = useMemo(() => {
    const ofCourse = calendar.filter((event) => event.kind === 'araliq_imtahani' && (event.courses.length === 0 || event.courses.includes(Number(filters.course))));
    const same = (left: string, right: string) => left.trim().toLocaleLowerCase('az') === right.trim().toLocaleLowerCase('az');
    const ofSubject = ofCourse.filter((event) => event.subject && filters.subject && same(event.subject, filters.subject) && (isSemester || event.sequence === Number(filters.sequence)));
    return (ofSubject.length ? ofSubject : ofCourse.filter((event) => !event.subject)).map((event) => event.start).sort();
  }, [calendar, filters.course, filters.subject, filters.sequence, isSemester]);
  useEffect(() => {
    if (isSemester || dateChosen.current || !checkDates.length) return;
    const held = checkDates.filter((date) => date <= todayIso());
    if (held.length) setExamDate(held[held.length - 1]);
  }, [checkDates, isSemester]);
  const chooseDate = (date: string) => {
    dateChosen.current = true;
    setExamDate(date);
  };
  const [board, setBoard] = useState<ScoreboardResponse | null>(null);
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardError, setBoardError] = useState('');
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [schemeOpen, setSchemeOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting] = useState<'pdf' | 'excel' | null>(null);
  const [protocolMenu, setProtocolMenu] = useState(false);
  const [rowQuery, setRowQuery] = useState('');
  const [rowStatus, setRowStatus] = useState<'all' | 'entered' | 'missing' | 'blocked'>('all');
  const protocolRef = useDismiss(protocolMenu, () => setProtocolMenu(false));
  const inputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const boardRequest = useRef(0);

  const loadConfigs = useCallback(async () => {
    setConfigs(await fetchExamConfigs());
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [nextOptions, nextConfigs] = await Promise.all([loadExamOptions(), fetchExamConfigs()]);
        if (cancelled) return;
        setOptions(nextOptions);
        setConfigs(nextConfigs);
        const firstCourse = nextOptions.courses[0];
        const firstTeam = firstCourse ? nextOptions.teamsByCourse[String(firstCourse)]?.[0] : undefined;
        const firstSubject = firstCourse && firstTeam ? nextOptions.subjectsByTeam[`${firstCourse}-${firstTeam}`]?.[0] : undefined;
        setFilters((prev) => ({
          ...prev,
          course: prev.course || (firstCourse ? String(firstCourse) : ''),
          team: prev.team || (firstTeam ? String(firstTeam) : ''),
          subject: prev.subject || firstSubject || '',
        }));
      } catch (error) {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Seçimlər yüklənmədi');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const teams = options && filters.course ? options.teamsByCourse[filters.course] || [] : [];
  const platoonGroups = usePlatoonGroups(filters.course, teams);
  const subjects = options && filters.course && filters.team ? options.subjectsByTeam[`${filters.course}-${filters.team}`] || [] : [];
  const students = useMemo(
    () =>
      (options?.students || []).filter(
        (student) => String(student.course) === filters.course && String(student.team) === filters.team
      ),
    [options, filters.course, filters.team]
  );
  const scheme = board?.scheme ?? configs?.configs.find((item) => item.subject === filters.subject)?.scheme ?? null;
  const midtermCount = scheme?.midterms.length ?? 0;
  const sequence = Math.min(Math.max(1, Number(filters.sequence) || 1), Math.max(1, midtermCount));
  const maxScore = isSemester ? scheme?.semesterExamMax ?? 50 : scheme?.midterms[sequence - 1] ?? null;
  const resultKey = isSemester ? 'semester' : `midterm${sequence}`;

  const loadBoard = useCallback(async () => {
    const request = ++boardRequest.current;
    const course = Number(filters.course);
    const team = Number(filters.team);
    if (!course || !team || !filters.subject) {
      setBoard(null);
      setBoardLoading(false);
      return;
    }
    try {
      setBoardLoading(true);
      setBoardError('');
      setBoard(null);
      const next = await fetchScoreboard({
        course,
        team,
        subject: filters.subject,
        student: filters.student ? Number(filters.student) : undefined,
      });
      if (request !== boardRequest.current) return;
      setBoard(next);
      setDrafts({});
      setSaveError('');
    } catch (error) {
      if (request !== boardRequest.current) return;
      setBoard(null);
      setBoardError(error instanceof Error ? error.message : 'Nəticələr yüklənmədi');
    } finally {
      if (request === boardRequest.current) setBoardLoading(false);
    }
  }, [filters.course, filters.team, filters.subject, filters.student]);

  // Every filter change reloads the table straight away.
  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  const dirtyIds = Object.keys(drafts).map(Number);
  const draftError = (value: string) => {
    if (value.trim() === '') return null;
    const score = Number(value.replace(',', '.'));
    if (!Number.isFinite(score) || score < 0) return 'Bal düzgün deyil';
    if (maxScore !== null && score > maxScore) return `Ən çox ${maxScore}`;
    if (!hasOneDecimal(score)) return 'Bir onluq rəqəm (məs. 8.2)';
    return null;
  };
  const invalidCount = dirtyIds.filter((id) => draftError(drafts[id]) !== null).length;
  const hasDrafts = dirtyIds.length > 0;
  useEffect(() => { onDirtyChange?.(hasDrafts); }, [hasDrafts, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  // Closing or reloading the page with typed scores asks first, as the journal does.
  useEffect(() => {
    if (!hasDrafts) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasDrafts]);

  // What a row looks like with the typed (not yet saved) score: the same formulas as the server.
  const preview = (row: ScoreboardRow) => {
    const typed = drafts[row.studentId];
    const typedScore = typed === undefined || draftError(typed) !== null
      ? undefined
      : typed.trim() === ''
        ? null
        : Number(typed.replace(',', '.'));
    const midterms = [...row.midtermScores];
    if (!isSemester && typedScore !== undefined) midterms[sequence - 1] = typedScore;
    const midtermTotal = midterms.reduce<number>((sum, value) => sum + (value ?? 0), 0);
    const preExamTotal = roundScore(Math.min(PRE_EXAM_MAX, row.activityScore + row.freeWorkScore + midtermTotal));
    const issues = [
      ...(row.gradeCount < ADMISSION_MIN_GRADES ? [`Qiymət sayı ${row.gradeCount} (ən azı ${ADMISSION_MIN_GRADES})`] : []),
      ...(preExamTotal < ADMISSION_MIN_SCORE ? [`İmtahanaqədər bal ${preExamTotal} (ən azı ${ADMISSION_MIN_SCORE})`] : []),
    ];
    const admitted = issues.length === 0;
    const semesterExam = isSemester ? (typedScore !== undefined ? typedScore : row.semesterExam) : row.semesterExam;
    const total = admitted && semesterExam !== null ? roundScore(Math.min(100, preExamTotal + semesterExam)) : null;
    const letter = total === null ? null : letterFor(total);
    return { preExamTotal, admitted, issues, total, letter, midterms, semesterExam };
  };

  const setDraft = (row: ScoreboardRow, value: string) => {
    const saved = row.results[resultKey]?.score;
    const savedText = saved === undefined || saved === null ? '' : String(saved);
    setDrafts((prev) => {
      const next = { ...prev };
      if (value === savedText) delete next[row.studentId];
      else next[row.studentId] = value;
      return next;
    });
  };

  const save = async () => {
    if (!board || dirtyIds.length === 0 || invalidCount > 0) return;
    const sent = Object.fromEntries(dirtyIds.map((studentId) => [studentId, drafts[studentId]]));
    try {
      setSaving(true);
      setSaveError('');
      const result = await saveExamResults({
        type: mode,
        course: board.filters.course,
        team: board.filters.team,
        subject: board.filters.subject,
        sequence: isSemester ? 1 : sequence,
        date: examDate || undefined,
        source: 'manual',
        entries: dirtyIds.map((studentId) => ({
          studentId,
          score: drafts[studentId].trim() === '' ? null : Number(drafts[studentId].replace(',', '.')),
        })),
      });
      // What was saved is no draft any more, already before the board reloads: leaving the page at
      // once must not warn about unsaved scores. A score typed again meanwhile stays a draft.
      setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([studentId, value]) => sent[Number(studentId)] !== value)));
      toast.success(`Yadda saxlanıldı: ${result.saved} nəticə${result.cleared ? `, ${result.cleared} silindi` : ''}`);
      await loadBoard();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Nəticələr saxlanılmadı');
    } finally {
      setSaving(false);
    }
  };

  // Enter moves to the next cadet's field, as in a paper register.
  const focusNext = (index: number) => {
    const rows = visibleRows;
    for (let next = index + 1; next < rows.length; next += 1) {
      const input = inputRefs.current[rows[next].studentId];
      if (input && !input.disabled) {
        input.focus();
        input.select();
        return;
      }
    }
  };

  const scopeText = board
    ? [
        `${ordinal(board.filters.course)} kurs, Taqım ${board.filters.team}`,
        board.filters.subject,
        isSemester ? 'Semestr imtahanı' : `${sequence}-ci aralıq imtahan (${maxScore ?? '—'} bal)`,
        `${formatDate(board.range.startDate)} — ${formatDate(board.range.endDate)}`,
      ].join(' · ')
    : '';

  const exportTable = (): ExportTable | null => {
    if (!board) return null;
    const midtermHeaders = board.scheme.midterms.map((max, index) => `Aralıq ${index + 1} (${max})`);
    const columns = [
      'Kursant', 'Vəsiqə', 'Qiymət sayı', 'Orta qiymət',
      `Fəaliyyət (${fmt(board.scheme.coefficient * 10)})`, `Sərbəst iş (${board.scheme.freeWorkMax})`,
      ...midtermHeaders, 'İmtahanaqədər (50)', 'Buraxılış',
      ...(isSemester ? ['Semestr imtahanı (50)', 'Yekun (100)', 'Qiymət'] : []),
    ];
    const rows = board.rows.map((row) => [
      row.studentName, row.studentNumber, row.gradeCount, row.average,
      row.activityScore, row.freeWorkScore,
      ...row.midtermScores,
      row.preExamTotal,
      row.admitted ? 'Buraxılır' : `Buraxılmır: ${row.admissionIssues.join('; ')}`,
      ...(isSemester ? [row.semesterExam, row.total, row.letter ? `${row.letter} (${row.letterLabel})` : ''] : []),
    ]);
    return {
      title: isSemester ? 'Semestr imtahanı nəticələri' : 'Aralıq imtahan nəticələri',
      subtitle: scopeText,
      columns,
      rows,
      fileBase: `${isSemester ? 'semestr-imtahani' : `araliq-imtahan-${sequence}`}_${board.filters.course}-kurs_${board.filters.team}-taqim_${board.filters.subject}`,
    };
  };

  const runExport = async (format: 'pdf' | 'excel') => {
    const table = exportTable();
    if (!table) return;
    if (dirtyIds.length > 0 && !window.confirm('Saxlanılmamış ballar fayla düşməyəcək. Davam edilsin?')) return;
    try {
      setExporting(format);
      if (format === 'pdf') await exportTableAsPdf(table);
      else await exportTableAsExcel(table);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Fayl hazırlanmadı');
    } finally {
      setExporting(null);
    }
  };

  // The official record sheet of the platoon with the saved scores.
  // The sheet's format waits while the commission's names are asked.
  const [protocolFormat, setProtocolFormat] = useState<'print' | 'excel' | null>(null);
  const askProtocol = (format: 'print' | 'excel') => {
    setProtocolMenu(false);
    if (!board || maxScore === null) return;
    if (dirtyIds.length > 0 && !window.confirm('Saxlanılmamış ballar cədvələ düşməyəcək. Davam edilsin?')) return;
    setProtocolFormat(format);
  };
  const runProtocol = async (format: 'print' | 'excel', commission: Commission) => {
    setProtocolFormat(null);
    if (!board || maxScore === null) return;
    const input = {
      commission,
      mode,
      board,
      sequence,
      maxScore,
      date: examDate || todayIso(),
      kafedra: configs?.configs.find((item) => item.subject === board.filters.subject)?.kafedra || undefined,
    };
    try {
      if (format === 'print') printProtocol(input);
      else await saveProtocolXlsx(input);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Cədvəl hazırlanmadı');
    }
  };

  const changeFilter = (patch: Partial<typeof filters>) => {
    if (dirtyIds.length > 0 && !window.confirm('Saxlanılmamış dəyişikliklər itəcək. Davam edilsin?')) return;
    setFilters((prev) => {
      const next = { ...prev, ...patch };
      if (patch.course !== undefined) {
        next.team = String(options?.teamsByCourse[patch.course]?.[0] ?? '');
        next.student = '';
      }
      if (patch.course !== undefined || patch.team !== undefined) {
        const available = options?.subjectsByTeam[`${next.course}-${next.team}`] || [];
        if (!available.includes(next.subject)) next.subject = available[0] || '';
        next.student = '';
      }
      return next;
    });
    setDrafts({});
    setRowQuery('');
    setRowStatus('all');
  };

  const allRows = board?.rows || [];
  const liveRows = allRows.map((row) => ({ row, live: preview(row) }));
  const admittedPreview = liveRows.filter(({ live }) => live.admitted).length;
  const enteredCount = liveRows.filter(({ live }) => isSemester
    ? live.semesterExam !== null
    : live.midterms[sequence - 1] !== null && live.midterms[sequence - 1] !== undefined).length;
  const averagePreExam = liveRows.length
    ? roundScore(liveRows.reduce((sum, { live }) => sum + live.preExamTotal, 0) / liveRows.length)
    : null;
  const completedRows = liveRows.filter(({ live }) => live.total !== null);
  const averageTotal = completedRows.length
    ? roundScore(completedRows.reduce((sum, { live }) => sum + (live.total || 0), 0) / completedRows.length)
    : null;
  const passedCount = completedRows.filter(({ live }) => live.letter?.letter !== 'F').length;
  const letters = Object.fromEntries((['A', 'B', 'C', 'D', 'E', 'F'] as const).map((letter) => [
    letter, completedRows.filter(({ live }) => live.letter?.letter === letter).length,
  ])) as Record<'A' | 'B' | 'C' | 'D' | 'E' | 'F', number>;
  const normalizedQuery = rowQuery.trim().toLocaleLowerCase('az');
  // Keep a row in its saved-status group while it is being edited, so typing does not remove the active input.
  const savedEnteredCount = allRows.filter((row) => Boolean(row.results[resultKey])).length;
  const savedMissingCount = maxScore === null ? 0 : allRows.filter((row) =>
    !row.results[resultKey] && (isSemester ? row.admitted : true)
  ).length;
  const visibleRows = allRows.filter((row) => {
    if (normalizedQuery && !`${row.studentName} ${row.studentNumber}`.toLocaleLowerCase('az').includes(normalizedQuery)) return false;
    const entered = Boolean(row.results[resultKey]);
    if (rowStatus === 'entered') return entered;
    if (rowStatus === 'missing') return maxScore !== null && !entered && (isSemester ? row.admitted : true);
    if (rowStatus === 'blocked') return !row.admitted;
    return true;
  });
  const missingCount = liveRows.filter(({ live }) => {
    if (maxScore === null) return false;
    const entered = isSemester ? live.semesterExam !== null : live.midterms[sequence - 1] !== null && live.midterms[sequence - 1] !== undefined;
    return !entered && (isSemester ? live.admitted : true);
  }).length;

  return (
    <div className="space-y-4">
      <WorkspaceIntro
        icon={ClipboardList}
        eyebrow={isSemester ? 'Yekun qiymətləndirmə' : 'Semestrdaxili qiymətləndirmə'}
        title={isSemester ? 'Semestr imtahanları' : 'Aralıq imtahanlar'}
        description={isSemester
          ? `Semestr imtahanı 100 balın 50-sini təşkil edir. Buraxılış həddi: ən azı ${ADMISSION_MIN_SCORE} bal və ${ADMISSION_MIN_GRADES} qiymət.`
          : 'Fənn üzrə aralıq imtahan ballarını daxil edin. Buraxılış və yekun bal dərhal yenilənir.'}
        scope={board ? `${ordinal(board.filters.course)} kurs · ${ordinal(board.filters.team)} taqım · ${board.filters.subject}` : undefined}
        actions={<>
            <button
              type="button"
              onClick={() => setSchemeOpen(true)}
              className={workButton}
            >
              <Settings2 className="h-4 w-4" /> Qiymətləndirmə sxemi
            </button>
            {canWrite && <button
              type="button"
              onClick={() => {
                if (dirtyIds.length > 0 && !window.confirm('Saxlanılmamış dəyişikliklər idxaldan sonra itəcək. Davam edilsin?')) return;
                setImportOpen(true);
              }}
              disabled={!board || maxScore === null}
              className={workButton}
            >
              <Upload className="h-4 w-4" /> İdxal
            </button>}
            <div ref={protocolRef} className="relative">
              <button
                type="button"
                onClick={() => setProtocolMenu((open) => !open)}
                disabled={!board || maxScore === null}
                aria-expanded={protocolMenu}
                className={workButton}
                title="Komissiya üçün rəsmi imtahan cədvəli"
              >
                <ScrollText className="h-4 w-4" /> İmtahan cədvəli
              </button>
              {protocolMenu && (
                <div role="menu" className="absolute right-0 z-20 mt-1.5 w-52 rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
                  <button type="button" role="menuitem" onClick={() => askProtocol('print')} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 hover:text-slate-900">
                    <FileText className="h-4 w-4 text-slate-600" /> Çap et / PDF
                  </button>
                  <button type="button" role="menuitem" onClick={() => askProtocol('excel')} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 hover:text-slate-900">
                    <Download className="h-4 w-4 text-slate-600" /> Excel faylı
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => void runExport('pdf')}
              disabled={!board || exporting !== null}
              className={workButton}
            >
              <FileText className="h-4 w-4" /> {exporting === 'pdf' ? 'Hazırlanır...' : 'PDF'}
            </button>
            <button
              type="button"
              onClick={() => void runExport('excel')}
              disabled={!board || exporting !== null}
              className={workButton}
            >
              <Download className="h-4 w-4" /> {exporting === 'excel' ? 'Hazırlanır...' : 'Excel'}
            </button>
          </>}
      />
      {tabs}

        {loadError && (
          <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{loadError}</div>
        )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">İmtahan seçimi</h3>
            <p className="mt-0.5 text-xs text-slate-600">Kurs, taqım və fənni seçərək nəticələri idarə edin.</p>
          </div>
          {boardLoading && <span role="status" className="text-xs font-medium text-slate-600">Nəticələr yüklənir...</span>}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
          <label className="block lg:col-span-2">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-800">Kurs</span>
            <Select aria-label={`${isSemester ? 'Semestr' : 'Aralıq'} imtahanı kursu`} className={selectClass} value={filters.course} onChange={(e) => changeFilter({ course: e.target.value })}>
              <option value="">Kurs seçin</option>
              {(options?.courses || []).map((course) => (
                <option key={course} value={course}>{ordinal(course)} kurs</option>
              ))}
            </Select>
          </label>
          <label className="block lg:col-span-2">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-800">Taqım</span>
            <Select aria-label={`${isSemester ? 'Semestr' : 'Aralıq'} imtahanı taqımı`} className={`${selectClass} select-grid`} value={filters.team} disabled={!filters.course} onChange={(e) => changeFilter({ team: e.target.value })}>
              <option value="">Taqım seçin</option>
              {platoonOptions(platoonGroups)}
            </Select>
          </label>
          <label className="block lg:col-span-4">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-800">Fənn</span>
            <Select aria-label={`${isSemester ? 'Semestr' : 'Aralıq'} imtahanı fənni`} className={selectClass} value={filters.subject} disabled={subjects.length === 0} onChange={(e) => changeFilter({ subject: e.target.value })}>
              {subjects.length === 0 && <option value="">Fənn yoxdur</option>}
              {subjects.map((subject) => (
                <option key={subject} value={subject}>{subject}</option>
              ))}
            </Select>
          </label>
          <label className="block lg:col-span-4">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-800">
              Kursant <span className="font-normal normal-case text-slate-600">(istəyə görə)</span>
            </span>
            <Select aria-label={`${isSemester ? 'Semestr' : 'Aralıq'} imtahanı kursantı`} className={selectClass} value={filters.student} disabled={students.length === 0} onChange={(e) => changeFilter({ student: e.target.value })}>
              <option value="">Bütün kursantlar</option>
              {students.map((student) => (
                <option key={student.id} value={student.id}>{student.fullName}{student.studentNumber ? ` (${student.studentNumber})` : ''}</option>
              ))}
            </Select>
          </label>
          {!isSemester && (
            <label className="block lg:col-span-3">
              <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-800">Aralıq imtahan</span>
              <Select aria-label="Aralıq imtahanın nömrəsi" className={selectClass} value={String(sequence)} disabled={midtermCount < 2} onChange={(e) => changeFilter({ sequence: e.target.value })}>
                {midtermCount === 0 && <option value="1">Yoxdur</option>}
                {(scheme?.midterms || []).map((max, index) => (
                  <option key={index} value={index + 1}>{index + 1}-ci imtahan · {max} bal</option>
                ))}
              </Select>
            </label>
          )}
          <label className="block lg:col-span-3">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-800">İmtahan tarixi</span>
            <DateField aria-label="İmtahan tarixi" className={selectClass} value={examDate} onChange={chooseDate} />
            {!isSemester && checkDates.length > 0 && (
              <span className="mt-1.5 flex flex-wrap items-center gap-1" data-testid="exam-calendar-dates">
                <span className="text-[10px] text-meta">Təqvim:</span>
                {checkDates.filter((date) => date >= addDaysIso(todayIso(), -21)).slice(0, 4).map((date) => (
                  <button key={date} type="button" onClick={() => chooseDate(date)} aria-pressed={examDate === date} className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${examDate === date ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}>{formatDate(date).slice(0, 5)}</button>
                ))}
              </span>
            )}
          </label>
        </div>

        {scheme && <div className="mt-5 border-t border-slate-200 pt-4"><SchemeBar scheme={scheme} highlight={isSemester ? 'semester' : sequence} /></div>}
      </section>

      {boardError && (
        <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{boardError}</div>
      )}

      {!isSemester && board && midtermCount === 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-info-border bg-info-soft p-4 text-sm text-info-strong">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-info" />
          <div>
            <p className="font-semibold">{board.filters.subject} fənnində aralıq imtahan nəzərdə tutulmayıb.</p>
            <p className="mt-1 text-slate-900">
              Bu fənndə imtahanaqədər 50 bal sərbəst işdən ({board.scheme.freeWorkMax}) və semestr üzrə orta qiymətin {board.scheme.coefficient} əmsalına hasilindən yığılır.
              {configs?.canEdit ? ' Sxemi "Qiymətləndirmə sxemi" düyməsi ilə dəyişə bilərsiniz.' : ''}
            </p>
          </div>
        </div>
      )}

      {board && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <WorkspaceMetric label="Kursant" value={allRows.length} icon={Users} hint="seçilmiş taqımda" />
          <WorkspaceMetric label="İmtahana buraxılır" value={admittedPreview} icon={CheckCircle2} tone="emerald" hint={`≥ ${ADMISSION_MIN_SCORE} bal · ≥ ${ADMISSION_MIN_GRADES} qiymət`} />
          <WorkspaceMetric label="Buraxılmır" value={allRows.length - admittedPreview} icon={Lock} tone="danger" hint="buraxılış şərtinə görə" />
          <WorkspaceMetric label="Orta imtahanaqədər" value={fmt(averagePreExam)} icon={TrendingUp} hint="50 baldan" />
          {isSemester ? <>
            <WorkspaceMetric label="Orta yekun" value={fmt(averageTotal)} icon={ClipboardList} hint={`${enteredCount} nəticə daxil edilib`} />
            <WorkspaceMetric label="Keçən / kəsilən" value={`${passedCount} / ${completedRows.length - passedCount}`} icon={CheckCircle2} tone="violet" hint="yekun qiymətə görə" />
          </> : <>
            <WorkspaceMetric label="Daxil edilib" value={`${enteredCount} / ${allRows.length}`} icon={ClipboardList} hint={maxScore === null ? 'aralıq imtahan yoxdur' : `${sequence}-ci aralıq · ${maxScore} bal`} />
            <WorkspaceMetric label="Gözlənilir" value={missingCount} icon={AlertTriangle} tone="amber" hint="bal daxil edilməyib" />
          </>}
        </div>
      )}

      {isSemester && completedRows.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="mb-2 text-[11px] font-black uppercase tracking-[0.14em] text-slate-700">Qiymət bölgüsü</p>
          <div className="flex h-3 overflow-hidden rounded-full bg-slate-200">
            {(['A', 'B', 'C', 'D', 'E', 'F'] as const).map((letter) => {
              const count = letters[letter] || 0;
              const colors: Record<string, string> = { A: 'bg-chart-1', B: 'bg-chart-2', C: 'bg-chart-3', D: 'bg-chart-4', E: 'bg-chart-5', F: 'bg-danger' };
              return count > 0 ? <div key={letter} className={colors[letter]} style={{ width: `${(count / completedRows.length) * 100}%` }} title={`${letter}: ${count}`} /> : null;
            })}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {(['A', 'B', 'C', 'D', 'E', 'F'] as const).map((letter) => (
              <span key={letter} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${letterTone[letter]}`}>
                {letter} · {letterScale().find((item) => item.letter === letter)?.label}: {letters[letter] || 0}
              </span>
            ))}
          </div>
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-2 border-b border-slate-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {isSemester ? 'Semestr imtahanı balları' : maxScore !== null ? `${sequence}-ci aralıq imtahanın balları` : 'İmtahanaqədər bal'}
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">{board ? scopeText : 'Kurs, taqım və fənn seçin'}</p>
          </div>
          {maxScore !== null && board && (
            <p className="text-xs text-slate-600">
              Bal 0 – {maxScore} · boş xana nəticəni silir · <kbd className="rounded border border-slate-300 bg-white px-1">Enter</kbd> növbəti kursant
            </p>
          )}
          <p className="text-[11px] text-slate-600 sm:hidden">Bütün sütunları görmək üçün cədvəli sağa sürüşdürün.</p>
        </div>

        {board && <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Nəticə statusu" title="Filtrlər saxlanmış nəticələrə əsaslanır">
            {([
              ['all', 'Hamısı', allRows.length],
              ['entered', 'Daxil edilib', savedEnteredCount],
              ['missing', 'Gözlənilir', savedMissingCount],
              ['blocked', 'Buraxılmır', allRows.filter((row) => !row.admitted).length],
            ] as const).map(([status, label, count]) => <button
              key={status}
              type="button"
              aria-pressed={rowStatus === status}
              onClick={() => setRowStatus(status)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${rowStatus === status ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`}
            >{label} <span className={rowStatus === status ? 'text-slate-200' : 'text-meta'}>{count}</span></button>)}
          </div>
          <label className="relative block w-full lg:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input aria-label="Kursant axtar" value={rowQuery} onChange={(e) => setRowQuery(e.target.value)} placeholder="Kursant və ya vəsiqə..." className={`${workInput} h-9 py-1.5 pl-9`} />
          </label>
        </div>}
        {board && <p className="border-b border-slate-200 px-4 py-2 text-[11px] text-slate-600 sm:px-5">{visibleRows.length} / {allRows.length} kursant göstərilir{dirtyIds.length > 0 ? ` · ${dirtyIds.length} saxlanılmamış dəyişiklik` : ''}</p>}

        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full min-w-[980px] text-sm">
            <thead className="sticky top-0 z-10 bg-slate-100 text-left text-xs uppercase tracking-wide text-slate-700 shadow-[0_1px_0_var(--color-slate-300)]">
              <tr>
                <th className="sticky left-0 z-20 min-w-[165px] bg-slate-100 px-3 py-2.5 shadow-[1px_0_0_var(--color-slate-300)]">Kursant</th>
                <th className="px-3 py-2.5 text-center">Orta</th>
                <th className="px-3 py-2.5" title="Orta qiymət × əmsal">Fəaliyyət</th>
                <th className="px-3 py-2.5 text-center">Sərbəst iş</th>
                {(board?.scheme.midterms || []).map((max, index) => (
                  <th key={index} className={`px-3 py-2.5 text-center ${!isSemester && index + 1 === sequence ? 'bg-brand-soft text-brand' : ''}`}>
                    Aralıq {index + 1} <span className="normal-case text-meta">/{max}</span>
                  </th>
                ))}
                <th className="px-3 py-2.5">İmtahanaqədər</th>
                <th className="px-3 py-2.5">Buraxılış</th>
                {isSemester && (
                  <>
                    <th className="bg-brand-soft px-3 py-2.5 text-center text-brand">Semestr <span className="normal-case text-meta">/50</span></th>
                    <th className="px-3 py-2.5">Yekun</th>
                    <th className="px-3 py-2.5">Qiymət</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {boardLoading && (
                <tr><td colSpan={12} className="px-3 py-10 text-center text-slate-600">Yüklənir...</td></tr>
              )}
              {!boardLoading && visibleRows.length === 0 && (
                <tr><td colSpan={12} className="px-3 py-10 text-center text-slate-600">{board ? (allRows.length ? 'Bu filtr üzrə kursant yoxdur' : 'Bu seçim üzrə kursant yoxdur') : 'Nəticələri görmək üçün kurs, taqım və fənn seçin'}</td></tr>
              )}
              {!boardLoading && visibleRows.map((row, index) => {
                const live = preview(row);
                const draft = drafts[row.studentId];
                const saved = row.results[resultKey];
                const error = draft !== undefined ? draftError(draft) : null;
                const inputDisabled = !canWrite || maxScore === null || (isSemester && !live.admitted);
                const value = draft !== undefined ? draft : saved ? String(saved.score) : '';
                return (
                  <tr key={row.studentId} className={`align-middle ${draft !== undefined ? 'bg-warning-soft' : 'hover:bg-slate-200'}`}>
                    <td className={`sticky left-0 z-10 min-w-[165px] px-3 py-2 shadow-[1px_0_0_var(--color-slate-300)] ${draft !== undefined ? 'bg-warning-soft' : 'bg-white'}`}>
                      <p className="font-semibold text-slate-900">{row.studentName}</p>
                      <p className="text-[11px] text-meta">{row.studentNumber}</p>
                    </td>
                    <td className={`px-3 py-2 text-center ${row.average == null ? 'text-slate-700' : gradeBand(row.average) === 'fail' ? 'font-semibold text-danger' : 'text-slate-900'}`}>{fmt(row.average)}</td>
                    <td className="px-3 py-2 text-slate-700">{fmt(row.activityScore)} <span className="text-[11px] text-meta">/ {fmt(row.activityMax)}</span></td>
                    <td className="px-3 py-2 text-center text-slate-700">{fmt(row.freeWorkScore)}</td>
                    {(board?.scheme.midterms || []).map((max, midtermIndex) => {
                      const editable = !isSemester && midtermIndex + 1 === sequence;
                      return (
                        <td key={midtermIndex} className={`px-3 py-2 text-center ${editable ? 'bg-brand-soft' : ''}`}>
                          {editable ? (
                            <div>
                              <input
                                ref={(element) => { inputRefs.current[row.studentId] = element; }}
                                aria-label={`${row.studentName}: ${sequence}-ci aralıq imtahan balı`}
                                inputMode="decimal"
                                value={value}
                                disabled={inputDisabled}
                                onChange={(e) => setDraft(row, e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    focusNext(index);
                                  }
                                }}
                                placeholder={`0-${max}`}
                                className={`w-20 rounded-lg border px-2 py-1.5 text-center text-sm font-semibold outline-hidden placeholder:text-meta focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring ${
                                  error ? 'border-danger bg-white text-slate-900' : 'border-input bg-white text-slate-900 hover:border-slate-600 focus-visible:border-ring'
                                }`}
                              />
                              {error && <p className="mt-0.5 text-[10px] text-danger">{error}</p>}
                            </div>
                          ) : (
                            <span className="text-slate-700">{fmt(live.midterms[midtermIndex])}</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-3 py-2"><ScoreCell value={live.preExamTotal} max={PRE_EXAM_MAX} threshold={ADMISSION_MIN_SCORE} /></td>
                    <td className="px-3 py-2">
                      <AdmissionBadge admitted={live.admitted} issues={live.issues} />
                      {!live.admitted && <p className="mt-1 max-w-[220px] text-[10px] leading-4 text-danger">{live.issues.join('; ')}</p>}
                    </td>
                    {isSemester && (
                      <>
                        <td className="bg-brand-soft px-3 py-2 text-center">
                          {live.admitted ? (
                            <div>
                              <input
                                ref={(element) => { inputRefs.current[row.studentId] = element; }}
                                aria-label={`${row.studentName}: semestr imtahanı balı`}
                                inputMode="decimal"
                                value={value}
                                disabled={inputDisabled}
                                onChange={(e) => setDraft(row, e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    focusNext(index);
                                  }
                                }}
                                placeholder="0-50"
                                className={`w-20 rounded-lg border px-2 py-1.5 text-center text-sm font-semibold outline-hidden placeholder:text-meta focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring ${
                                  error ? 'border-danger bg-white text-slate-900' : 'border-input bg-white text-slate-900 hover:border-slate-600 focus-visible:border-ring'
                                }`}
                              />
                              {error && <p className="mt-0.5 text-[10px] text-danger">{error}</p>}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-meta"><Lock className="h-3 w-3" /> bağlı</span>
                          )}
                        </td>
                        <td className="px-3 py-2">{live.total === null ? <span className="text-meta">—</span> : <ScoreCell value={live.total} max={100} />}</td>
                        <td className="px-3 py-2">
                          {live.letter ? (
                            <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${letterTone[live.letter.letter]}`}>
                              {live.letter.letter} · {live.letter.label}
                            </span>
                          ) : (
                            <span className="text-[11px] text-meta">{live.admitted ? 'Gözlənilir' : '—'}</span>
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
      </section>

      {saveError && (
        <div role="alert" className="whitespace-pre-line rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-slate-900">
          <p className="mb-1 flex items-center gap-2 font-semibold text-danger-strong"><AlertTriangle className="h-4 w-4 text-danger" /> Saxlanılmadı</p>
          {saveError}
        </div>
      )}

      {dirtyIds.length > 0 && (
        <div className="sticky bottom-20 z-20 flex flex-col gap-3 rounded-2xl border border-brand-hover bg-brand/95 px-4 py-3 text-white shadow-[0_20px_60px_rgba(23,37,84,0.35)] backdrop-blur sm:bottom-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">
            <span className="font-bold">{dirtyIds.length}</span> dəyişiklik
            {invalidCount > 0 && <span className="ml-2 rounded-full bg-danger-soft px-2 py-0.5 text-xs text-danger-strong">{invalidCount} xana səhvdir</span>}
            <span className="ml-2 text-xs text-slate-300">Tarix: {formatDate(examDate)}</span>
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setDrafts({})} className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/30 px-3 text-sm text-white hover:bg-white/10">
              <RotateCcw className="h-4 w-4" /> Ləğv et
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || invalidCount > 0}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-brand shadow-sm hover:bg-slate-100 disabled:opacity-50"
            >
              <Save className="h-4 w-4" /> {saving ? 'Saxlanılır...' : 'Yadda saxla'}
            </button>
          </div>
        </div>
      )}

      {schemeOpen && configs && (
        <ExamSchemeDialog
          configs={configs}
          initialSubject={filters.subject}
          onClose={() => setSchemeOpen(false)}
          onSaved={async () => {
            await loadConfigs();
            await loadBoard();
          }}
        />
      )}

      {importOpen && board && maxScore !== null && (
        <ExamImportDialog
          mode={mode}
          course={board.filters.course}
          teams={(options?.teamsByCourse[String(board.filters.course)] || []).filter((team) =>
            (options?.subjectsByTeam[`${board.filters.course}-${team}`] || []).includes(board.filters.subject)
          )}
          subject={board.filters.subject}
          sequence={isSemester ? 1 : sequence}
          maxScore={maxScore}
          date={examDate || todayIso()}
          onClose={() => setImportOpen(false)}
          onImported={loadBoard}
        />
      )}

      {board && (
        <ExamCommissionDialog
          open={protocolFormat !== null}
          course={String(board.filters.course)}
          team={String(board.filters.team)}
          subject={board.filters.subject}
          onCancel={() => setProtocolFormat(null)}
          onConfirm={(commission) => protocolFormat && void runProtocol(protocolFormat, commission)}
        />
      )}
    </div>
  );
}
