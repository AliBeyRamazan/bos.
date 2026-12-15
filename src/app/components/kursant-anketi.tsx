import { kafedraLabel } from '@/app/lib/format';
import { useMemo, useState } from 'react';
import { Download, FileUser, Phone, Printer, RotateCcw, X } from 'lucide-react';
import { printPersonalFile } from '@/app/components/personal-file';
import { toast } from 'sonner';
import { DialogContent, DialogDescription, DialogTitle } from '@/app/components/ui/dialog';
import { KursantProfili } from '@/app/components/kursant-profili';
import { FamilyBadges, FamilyCard } from '@/app/components/cadet-family';
import { familyLabel, guardianLabel } from '@backend/services/family';
import type { StudentExams, StudentProfile, StudentSearchRow } from '@/app/lib/students-api';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import type { XlsxSheet, XlsxValue } from '@backend/services/xlsx';
import { fileSlug, saveXlsx } from '@/app/lib/download';
import { createPrintDocument, escapeHtml } from '@/app/lib/print-document';
import { gradeBand, gradeChip, gradeTone } from '@/app/components/extract-shared';
import { canEdit } from '@/app/leadership/sections';

type Tab = 'exams' | 'grades' | 'attendance' | 'notes';

const PRESENT = 'iştirak edir';
// Qayıb is marked (danger); the excused statuses stay neutral and are told apart by their names.
const ABSENT = 'qayıb';
const dash = (value: unknown) => (value === undefined || value === null || value === '' ? '—' : String(value));
const day = (value: unknown) => {
  const text = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? formatDate(text) : '—';
};
const fullName = (student: StudentSearchRow) => `${student.surname} ${student.name}`.trim();
const semesterLabel = (key: string) => {
  const [year, half] = key.split('-');
  return half ? `${year}, ${half === '1' ? 'I' : 'II'} yarımil` : key;
};
const examLabel = (type: string, sequence: number) => (type === 'semester' ? 'Semestr imtahanı' : `${ordinal(sequence)} aralıq imtahan`);
const ARCHIVE_REASONS: Record<string, string> = {
  graduated: 'Məzun olub',
  expelled: 'Xaric edilib',
  transferred: 'Köçürülüb',
  withdrawn: 'Təhsildən ayrılıb',
  manual: 'Arxivləşdirilib',
};

// The cadet's own data, without internal fields (id, timestamps) or numbers shown elsewhere.
function profileFacts(student: StudentSearchRow) {
  const archived = student.status === 'archived';
  return [
    { label: 'Vəsiqə nömrəsi', value: dash(student.studentNumber) },
    { label: 'Telefon', value: dash(student.phone) },
    { label: 'Kurs, taqım', value: student.course ? `${ordinal(student.course)} kurs, ${ordinal(student.team)} taqım` : '—' },
    { label: 'Kafedra', value: kafedraLabel(student.kafedra) },
    ...(student.email ? [{ label: 'E-poçt', value: student.email }] : []),
    ...(student.family ? [{ label: 'Ailə vəziyyəti', value: dash(familyLabel(student.family)) }, { label: 'Himayə', value: guardianLabel(student.family) || 'Yoxdur' }, ...(student.family.note ? [{ label: 'Ailə haqqında qeyd', value: student.family.note }] : [])] : []),
    ...(archived
      ? [
          { label: 'Məzun ili', value: dash(student.graduationYear) },
          { label: 'Arxivə köçürülüb', value: day(student.archivedAt) },
          { label: 'Səbəb', value: ARCHIVE_REASONS[String(student.archiveReason)] || dash(student.archiveReason) },
        ]
      : [{ label: 'Qeydiyyat tarixi', value: day(student.createdAt) }]),
  ];
}

type Section = { title: string; rows: Array<Record<string, XlsxValue>> };

// The sections of the cadet's extract, shared by the Excel file and the print page.
function buildSections(profile: StudentProfile): Section[] {
  const exams = profile.exams;
  return [
    { title: 'Kursant məlumatları', rows: profileFacts(profile.student).map((row) => ({ Sahə: row.label, Dəyər: row.value })) },
    {
      title: 'Cari semestr imtahanları',
      rows: (exams?.current || []).map((row) => ({
        Fənn: row.subject,
        Orta: row.average ?? '',
        Fəaliyyət: row.activityScore,
        'Sərbəst iş': row.freeWorkScore,
        ...Object.fromEntries(row.scheme.midterms.map((max, index) => [`Aralıq ${index + 1} (${max})`, row.midtermScores[index] ?? ''])),
        'İmtahanaqədər (50)': row.preExamTotal,
        Buraxılış: row.admitted ? 'Buraxılır' : `Buraxılmır: ${row.admissionIssues.join('; ')}`,
        'Semestr imtahanı (50)': row.semesterExam ?? '',
        'Yekun (100)': row.total ?? '',
        Qiymət: row.letter ? `${row.letter} (${row.letterLabel})` : '',
      })),
    },
    {
      title: 'İmtahan nəticələri',
      rows: (exams?.history || []).map((row) => ({
        Semestr: semesterLabel(row.semester),
        Fənn: row.subject,
        İmtahan: examLabel(row.type, row.sequence),
        Bal: row.score,
        Maksimum: row.maxScore,
        Tarix: day(row.date),
      })),
    },
    {
      title: 'Kurslar üzrə orta bal',
      rows: (profile.courseSummary || []).map((row) => ({ Kurs: row.course, 'Qiymət sayı': row.gradeCount, Orta: row.averageGrade })),
    },
    {
      title: 'Fənn üzrə qiymətlər',
      rows: profile.gradeTable.map((row) => ({
        Kurs: row.course ?? '',
        Fənn: row.subject,
        Orta: row.averageGrade ?? '',
        'Qiymət sayı': row.count,
        Qiymətlər: row.grades.map((grade) => `${grade.grade} (${day(grade.date)})`).join('; '),
      })),
    },
    {
      title: 'Bütün qiymətlər',
      rows: profile.grades.map((grade) => ({
        Tarix: day(grade.date),
        Kurs: grade.course ?? grade.courseId ?? '',
        Fənn: grade.subject || '',
        Qiymət: grade.grade ?? '',
        Müəllim: grade.teacherName || grade.teacher || '',
      })),
    },
    {
      title: 'Davamiyyət',
      rows: profile.attendance.map((item) => ({
        Tarix: day(item.date),
        Fənn: item.subject || '',
        Status: item.status || '',
        Müəllim: item.teacherName || item.teacher || '',
      })),
    },
  ];
}

function profileSheets(profile: StudentProfile): XlsxSheet[] {
  return buildSections(profile).map((section) => {
    const columns = Array.from(new Set(section.rows.flatMap((row) => Object.keys(row))));
    return {
      name: section.title,
      boldRows: [0],
      freezeHeader: true,
      rows: section.rows.length ? [columns, ...section.rows.map((row) => columns.map((column) => row[column] ?? ''))] : [['Məlumat yoxdur']],
    };
  });
}

const CADET_EXTRACT_STYLES = `
      body { font-family: Arial, sans-serif; color: #111827; }
      h1 { font-size: 22px; margin: 0 0 4px; }
      h2 { font-size: 15px; margin: 22px 0 8px; }
      .muted { color: #4b5563; font-size: 12px; margin-bottom: 18px; }
      table { font-size: 11px; margin-bottom: 12px; }
      th, td { border-color: #d1d5db; padding: 6px; text-align: left; vertical-align: top; }
      th { background: #f3f4f6; }
      .empty { color: #6b7280; font-size: 12px; }`;

const escapeCell = (value: unknown) => escapeHtml(dash(value));

function sectionHtml(section: Section) {
  if (section.rows.length === 0) return `<h2>${escapeCell(section.title)}</h2><p class="empty">Məlumat yoxdur</p>`;
  const columns = Array.from(new Set(section.rows.flatMap((row) => Object.keys(row))));
  return `<h2>${escapeCell(section.title)}</h2>
    <table>
      <thead><tr>${columns.map((column) => `<th>${escapeCell(column)}</th>`).join('')}</tr></thead>
      <tbody>${section.rows.map((row) => `<tr>${columns.map((column) => `<td>${escapeCell(row[column])}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>`;
}

function cadetExtractDocument(profile: StudentProfile) {
  const student = profile.student;
  return createPrintDocument({
    title: `${dash(fullName(student))} - çıxarış`,
    styles: CADET_EXTRACT_STYLES,
    body: `      <h1>${escapeCell(fullName(student))}</h1>
      <div class="muted">${escapeCell(student.studentNumber)} · ${escapeCell(student.course)}/${escapeCell(student.team)}</div>
      ${buildSections(profile).map(sectionHtml).join('\n')}`,
  });
}

export function cadetExtractHtml(profile: StudentProfile) {
  return cadetExtractDocument(profile).html;
}

function Fact({ label, value, children }: { label: string; value?: string; children?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">{label}</dt>
      <dd className="mt-0.5 truncate text-sm font-semibold text-slate-900">{children ?? value}</dd>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">{label}</p>
      <p className="mt-1 text-2xl font-bold leading-tight text-slate-900">{value}</p>
      {hint && <p className="text-xs text-meta">{hint}</p>}
    </div>
  );
}

const th = 'px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-700';
const td = 'px-3 py-2';
// A recorded grade (0–10), as opposed to an empty value.
const isGrade = (value: unknown) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

function Empty({ text }: { text: string }) {
  return <p className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-600">{text}</p>;
}

function ExamsTab({ exams, archived }: { exams?: StudentExams; archived: boolean }) {
  const current = exams?.current || [];
  const maxMidterms = Math.max(0, ...current.map((row) => row.scheme.midterms.length));
  const history = exams?.history || [];
  return (
    <div className="space-y-5">
      {!archived && (
        <section>
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h4 className="font-bold text-slate-900">Cari semestr</h4>
            {exams && <p className="text-xs text-meta">{formatDate(exams.range.startDate)} — {formatDate(exams.range.endDate)}</p>}
          </div>
          {current.length === 0 ? (
            <Empty text="Bu semestr üçün fənn tapılmadı" />
          ) : (
            <div className="overflow-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[900px] text-sm">
                <thead className="border-b border-slate-300 bg-slate-100">
                  <tr>
                    <th className={th}>Fənn</th>
                    <th className={th} title="Orta qiymət × əmsal">Fəaliyyət</th>
                    <th className={th}>Sərbəst iş</th>
                    {Array.from({ length: maxMidterms }, (_, index) => <th key={index} className={th}>Aralıq {index + 1}</th>)}
                    <th className={th}>İmtahanaqədər</th>
                    <th className={th}>Buraxılış</th>
                    <th className={th}>Semestr</th>
                    <th className={th}>Yekun</th>
                    <th className={th}>Qiymət</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {current.map((row) => (
                    <tr key={row.subject}>
                      <td className={`${td} font-semibold text-slate-900`}>{row.subject}</td>
                      <td className={td}>{row.activityScore} <span className="text-xs text-meta">/ {row.activityMax}</span></td>
                      <td className={td}>{row.freeWorkScore} <span className="text-xs text-meta">/ {row.scheme.freeWorkMax}</span></td>
                      {Array.from({ length: maxMidterms }, (_, index) => (
                        <td key={index} className={td}>
                          {index < row.scheme.midterms.length ? (
                            <>{dash(row.midtermScores[index])} <span className="text-xs text-meta">/ {row.scheme.midterms[index]}</span></>
                          ) : <span className="text-meta">—</span>}
                        </td>
                      ))}
                      <td className={`${td} font-semibold`}>{row.preExamTotal} <span className="text-xs font-normal text-meta">/ 50</span></td>
                      <td className={td}>
                        {row.admitted ? (
                          <span className="font-semibold text-success">Buraxılır</span>
                        ) : (
                          <span className="font-semibold text-danger" title={row.admissionIssues.join('\n')}>Buraxılmır</span>
                        )}
                      </td>
                      <td className={td}>{row.semesterExam === null ? '—' : <>{row.semesterExam} <span className="text-xs text-meta">/ 50</span></>}</td>
                      <td className={`${td} font-semibold`}>{dash(row.total)}</td>
                      <td className={td}>{row.letter ? <span className={`font-bold ${row.letter === 'F' || row.letter === 'FX' ? 'text-danger' : ''}`} title={row.letterLabel || ''}>{row.letter}</span> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {current.some((row) => !row.admitted) && (
            <p className="mt-2 text-xs text-slate-600">Buraxılmama səbəbini görmək üçün "Buraxılmır" yazısının üzərinə gəlin.</p>
          )}
        </section>
      )}

      <section>
        <h4 className="mb-2 font-bold text-slate-900">Bütün imtahan nəticələri</h4>
        {history.length === 0 ? (
          <Empty text="İmtahan nəticəsi yoxdur" />
        ) : (
          <div className="max-h-80 overflow-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="sticky top-0 border-b border-slate-300 bg-slate-100">
                <tr>
                  <th className={th}>Semestr</th>
                  <th className={th}>Fənn</th>
                  <th className={th}>İmtahan</th>
                  <th className={th}>Bal</th>
                  <th className={th}>Tarix</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {history.map((row, index) => (
                  <tr key={`${row.semester}-${row.subject}-${row.type}-${row.sequence}-${index}`}>
                    <td className={`${td} text-slate-700`}>{semesterLabel(row.semester)}</td>
                    <td className={`${td} font-semibold text-slate-900`}>{row.subject}</td>
                    <td className={td}>{examLabel(row.type, row.sequence)}</td>
                    <td className={`${td} font-semibold`}>{row.score} <span className="text-xs font-normal text-meta">/ {row.maxScore}</span></td>
                    <td className={`${td} text-slate-700`}>{day(row.date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function GradesTab({ profile }: { profile: StudentProfile }) {
  return (
    <div className="space-y-5">
      {(profile.courseSummary || []).length > 0 && (
        <section data-testid="profile-course-summary">
          <h4 className="font-bold text-slate-900">Kurslar üzrə orta bal</h4>
          <p className="mb-2 text-xs text-slate-600">Əvvəlki kursların qiymətləri kursantın tarixçəsində qalır.</p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {(profile.courseSummary || []).map((row) => (
              <Stat key={row.course} label={`${ordinal(row.course)} kurs`} value={String(row.averageGrade)} hint={`${row.gradeCount} qiymət`} />
            ))}
          </div>
        </section>
      )}

      <section>
        <h4 className="mb-2 font-bold text-slate-900">Fənn üzrə qiymətlər</h4>
        {profile.gradeTable.length === 0 ? (
          <Empty text="Qiymət yoxdur" />
        ) : (
          <div className="overflow-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-slate-300 bg-slate-100">
                <tr>
                  <th className={th}>Kurs</th>
                  <th className={th}>Fənn</th>
                  <th className={th}>Orta</th>
                  <th className={th}>Qiymətlər</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {profile.gradeTable.map((row) => (
                  <tr key={`${row.course ?? '-'}-${row.subject}`} className="align-top">
                    <td className={`${td} text-slate-700`}>{row.course ?? '—'}</td>
                    <td className={`${td} font-semibold text-slate-900`}>{row.subject}</td>
                    <td className={`${td} font-semibold ${row.averageGrade == null ? '' : gradeTone(row.averageGrade)}`}>{dash(row.averageGrade)}</td>
                    <td className={td}>
                      <div className="flex flex-wrap gap-1">
                        {row.grades.map((grade, index) => (
                          <span key={index} className={`inline-flex min-w-7 justify-center rounded border px-1.5 py-0.5 text-xs font-semibold ${isGrade(grade.grade) ? gradeChip(Number(grade.grade)) : 'border-slate-300 bg-slate-100 text-slate-700'}`} title={day(grade.date)}>
                            {dash(grade.grade)}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h4 className="mb-2 font-bold text-slate-900">Qiymət jurnalı</h4>
        {profile.grades.length === 0 ? (
          <Empty text="Qiymət yoxdur" />
        ) : (
          <div className="max-h-80 overflow-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="sticky top-0 border-b border-slate-300 bg-slate-100">
                <tr>
                  <th className={th}>Tarix</th>
                  <th className={th}>Kurs</th>
                  <th className={th}>Fənn</th>
                  <th className={th}>Qiymət</th>
                  <th className={th}>Müəllim</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {profile.grades.map((grade, index) => (
                  <tr key={String(grade.id ?? index)}>
                    <td className={`${td} text-slate-700`}>{day(grade.date)}</td>
                    <td className={`${td} text-slate-700`}>{dash(grade.course ?? grade.courseId)}</td>
                    <td className={td}>{dash(grade.subject)}</td>
                    <td className={`${td} ${isGrade(grade.grade) && gradeBand(Number(grade.grade)) === 'fail' ? 'font-bold text-danger' : 'font-semibold'}`}>{dash(grade.grade)}</td>
                    <td className={`${td} text-slate-700`}>{dash(grade.teacherName || grade.teacher)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function AttendanceTab({ attendance }: { attendance: StudentProfile['attendance'] }) {
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    attendance.forEach((item) => map.set(String(item.status || '—'), (map.get(String(item.status || '—')) || 0) + 1));
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [attendance]);
  if (attendance.length === 0) return <Empty text="Davamiyyət məlumatı yoxdur" />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {counts.map(([status, count]) => (
          <span key={status} className={`rounded-lg border px-3 py-1.5 text-sm ${status === PRESENT ? 'border-slate-200 bg-white text-slate-900' : status === ABSENT ? 'border-danger-border bg-danger-soft text-danger-strong' : 'border-slate-300 bg-slate-100 text-slate-700'}`}>
            {status}: <b>{count}</b>
          </span>
        ))}
      </div>
      <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
        <table className="w-full min-w-[600px] text-sm">
          <thead className="sticky top-0 border-b border-slate-300 bg-slate-100">
            <tr>
              <th className={th}>Tarix</th>
              <th className={th}>Fənn</th>
              <th className={th}>Status</th>
              <th className={th}>Müəllim</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {attendance.map((item, index) => (
              <tr key={String(item.id || `${item.date}-${item.subject}-${index}`)}>
                <td className={`${td} text-slate-700`}>{day(item.date)}</td>
                <td className={td}>{dash(item.subject)}</td>
                <td className={`${td} font-semibold ${item.status === ABSENT ? 'text-danger' : 'text-slate-700'}`}>{dash(item.status)}</td>
                <td className={`${td} text-slate-700`}>{dash(item.teacherName || item.teacher)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface KursantAnketiProps {
  profile: StudentProfile;
  canRestore: boolean;
  restoring: boolean;
  onRestore: () => void;
  onClose: () => void;
}

export function KursantAnketi({ profile: loaded, canRestore, restoring, onRestore, onClose }: KursantAnketiProps) {
  // The family situation can change here; the rest of the profile is as loaded.
  const [family, setFamily] = useState(loaded.student.family);
  const profile = useMemo(() => ({ ...loaded, student: { ...loaded.student, family: family || undefined } }), [loaded, family]);
  const student = profile.student;
  const archived = student.status === 'archived';
  const [tab, setTab] = useState<Tab>('exams');
  const facts = profileFacts(student);
  const initials = `${student.surname?.[0] || ''}${student.name?.[0] || ''}`.toUpperCase();

  const present = profile.attendance.filter((item) => item.status === PRESENT).length;
  const attendanceRate = profile.attendance.length ? Math.round((present / profile.attendance.length) * 100) : null;
  const current = profile.exams?.current || [];
  const admitted = current.filter((row) => row.admitted).length;

  const exportExcel = () => {
    void saveXlsx(profileSheets(profile), `${fileSlug(`${fullName(student)} ${student.studentNumber || student.id}`, 'kursant')}-cixaris.xlsx`);
  };
  // A printable page ("Save as PDF" in the print dialog); opened plainly and cut off from this page.
  const print = () => {
    try {
      cadetExtractDocument(profile).print();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Çap olunmadı');
    }
  };

  const tabs: Array<[Tab, string]> = [
    ['exams', 'İmtahanlar'],
    ['grades', 'Qiymətlər'],
    ['attendance', 'Davamiyyət'],
    ['notes', 'Müəllim qeydləri'],
  ];
  // Header buttons: the exports are secondary, restoring is the main action.
  const headerButton = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50 disabled:opacity-60';
  const headerPrimary = 'inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-60';

  return (
    <DialogContent hideClose className="max-h-[92vh] overflow-hidden rounded-xl p-0 sm:max-w-6xl">
      <div className="border-b border-slate-200 bg-white px-6 py-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex size-14 shrink-0 items-center justify-center rounded-full border border-brand-muted bg-brand-soft text-lg font-bold text-brand">{initials}</div>
            <div>
              <DialogTitle className="text-2xl font-bold leading-tight text-slate-900">{fullName(student)}</DialogTitle>
              <DialogDescription className="mt-1 text-sm text-slate-600">
                {archived
                  ? `${dash(student.graduationYear)} məzunu`
                  : `${ordinal(student.course)} kurs, ${ordinal(student.team)} taqım`}
                {student.kafedra ? ` · ${kafedraLabel(student.kafedra)}` : ''}
              </DialogDescription>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className={`rounded px-2 py-0.5 font-semibold ${archived ? 'bg-slate-100 text-slate-700' : 'bg-success-soft text-success-strong'}`}>{archived ? 'Arxiv' : 'Aktiv kursant'}</span>
                <FamilyBadges family={family} />
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={exportExcel} className={headerButton} title="Excel faylı">
              <Download className="h-4 w-4" /> Excel
            </button>
            <button type="button" onClick={print} className={headerButton} title="Çap et və ya PDF kimi saxla">
              <Printer className="h-4 w-4" /> PDF
            </button>
            <button type="button" onClick={() => { try { printPersonalFile(profile); } catch (error) { toast.error(error instanceof Error ? error.message : 'Çap olunmadı'); } }} className={headerButton} title="Rəsmi şəxsi iş: məlumatlar, bütün kursların nəticələri, davamiyyət" data-testid="personal-file">
              <FileUser className="h-4 w-4" /> Şəxsi iş
            </button>
            {canRestore && (
              <button type="button" onClick={onRestore} disabled={restoring} className={headerPrimary} title="Arxivdən bərpa et">
                <RotateCcw className="h-4 w-4" /> {restoring ? 'Bərpa edilir...' : 'Bərpa'}
              </button>
            )}
            <button type="button" onClick={onClose} aria-label="Bağla" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>

      <div className="max-h-[calc(92vh-120px)] space-y-5 overflow-auto bg-slate-50 p-6">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg border border-slate-200 bg-white p-4 md:grid-cols-3 lg:grid-cols-6">
          {facts.map((fact) =>
            fact.label === 'Telefon' && student.phone ? (
              <Fact key={fact.label} label={fact.label}>
                <a href={`tel:${student.phone.replace(/\s+/g, '')}`} className="inline-flex items-center gap-1 text-brand-hover hover:text-brand hover:underline">
                  <Phone className="h-3.5 w-3.5" /> {student.phone}
                </a>
              </Fact>
            ) : (
              <Fact key={fact.label} label={fact.label} value={fact.value} />
            )
          )}
        </dl>

        <FamilyCard studentId={student.id} family={family} editable={!archived && (canEdit('student-search') || canEdit('management.students'))} onSaved={(next) => setFamily(next || undefined)} />

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Orta qiymət" value={dash(student.averageGrade)} />
          <Stat label="Qiymət sayı" value={String(profile.grades.length)} />
          <Stat
            label="Davamiyyət"
            value={attendanceRate === null ? '—' : `${attendanceRate}%`}
            hint={profile.attendance.length ? `${profile.attendance.length - present} buraxılmış dərs` : undefined}
          />
          {archived ? (
            <Stat label="İmtahan nəticəsi" value={String(profile.exams?.history.length ?? 0)} />
          ) : (
            <Stat label="İmtahana buraxılış" value={current.length ? `${admitted} / ${current.length}` : '—'} hint="fənn" />
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white">
          <div role="tablist" aria-label="Anket bölmələri" className="flex gap-1 overflow-x-auto border-b border-slate-200 px-3">
            {tabs.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={`-mb-px whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold transition-colors ${
                  tab === key ? 'border-brand bg-brand text-white' : 'border-transparent text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="p-4">
            {tab === 'exams' && <ExamsTab exams={profile.exams} archived={archived} />}
            {tab === 'grades' && <GradesTab profile={profile} />}
            {tab === 'attendance' && <AttendanceTab attendance={profile.attendance} />}
            {tab === 'notes' && <KursantProfili studentId={student.id} initialNotes={profile.notes || []} />}
          </div>
        </div>
      </div>
    </DialogContent>
  );
}
