import { Request, Response } from 'express';
import { getDatabase } from '../database/init.js';
import type { Student } from '../models/index.js';
import { findTeachersNamedIn, resolvePrincipal, type ViewerAccess } from '../security/accessControl.js';
import { teacherFullName } from './teacherNames.js';
import { teachersOfScheduleRow } from './scheduleTeachers.js';
import {
  canViewAttendance,
  canViewGrade,
  isFreeWorkGrade,
  lessonRecordsIndex,
  recordCourseTeam,
} from './journal.js';
import { usePdfFont, PDF_FONT_FAMILY } from './pdfFont.js';
import { toBinaryBody } from '../utils/binary.js';
import { ordinal } from './ordinals.js';
import { academyDay, academyTime, formatDate, formatDateTime } from './dates.js';
import { currentSemesterRange } from './exams.js';
import { normalizeLessonKind } from './lessonKinds.js';
import { isReplacementRequest } from './requests.js';
import { buildXlsx, XLSX_MIME, type XlsxSheet, type XlsxValue } from './xlsx.js';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { roundScore } from './examScoring.js';
import { rememberReport } from '../middleware/responseCache.js';
import { memoText } from '../utils/memoText.js';
import { gradeBandIndex, gradeBandRange, journalDueFrom } from './academySettings.js';

type AccessError = { error: { status: number; message: string } };
type KafedraData = {
  grades: any[];
  attendance: any[];
  students: Student[];
  schedule: any[];
  requests: any[];
  viewer: ViewerAccess;
};

type AIReportSnapshot = {
  id: string;
  createdAt?: string;
  report?: {
    generatedReport?: Record<string, any>;
    filters?: Record<string, unknown> | null;
  };
};

function parseFirstNumber(value: unknown) {
  const match = String(value || '').match(/\d+/);
  return match ? Number(match[0]) : NaN;
}

// The data a report may use: everything for admins, the assigned courses for inspectors (with the
// whole history of the cadets in them). Teachers have no statistics screens.
function getKafedraData(req: Request, db: any): KafedraData | AccessError {
  const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
  if (!viewer) {
    return { error: { status: 403, message: 'Müəllim tapılmadı' } };
  }
  if (!viewer.isManager) {
    return { error: { status: 403, message: 'Statistika yalnız admin və inspektor üçündür' } };
  }

  const studentById = new Map<number, Student>((db.students || []).map((student: Student) => [Number(student.id), student]));
  const students = (db.students || []).filter((student: Student) => viewer.managesTeam(student.course, student.team));
  const grades = (db.grades || []).filter(
    (grade: any) => grade.subject && canViewGrade(viewer, grade, studentById.get(Number(grade.studentId)))
  );
  const attendance = (db.attendance || []).filter(
    (item: any) => item.subject && canViewAttendance(viewer, item, studentById.get(Number(item.studentId)))
  );
  const schedule = (db.schedule || []).filter((item: any) => item.subject && viewer.managesTeam(item.course, item.team));
  const requests = (db.requests || []).filter((item: any) =>
    viewer.isAdmin || viewer.managesTeam(parseFirstNumber(item?.course), parseFirstNumber(item?.team))
  );

  return { grades, attendance, students, schedule, requests, viewer };
}

// One identity per person in reports. Lessons name teachers by full name, grades store the account
// id and username, requests the display name; all of them are resolved to the account where possible,
// so the same teacher no longer shows up as two rows ("Rauf Əliyev" and "raliyev").
// kafedra: the account's, for the teachers' and the kafedras' summaries.
type PersonRef = { key: string; name: string; username: string | null; kafedra?: string | null };

function buildTeacherDirectory(db: any) {
  const teachers = Object.values(db.teachers || {}) as any[];
  const byId = new Map<string, any>(teachers.map((item) => [String(item?.id || ''), item]));
  const byUsername = new Map<string, any>(teachers.map((item) => [String(item?.username || '').trim().toLowerCase(), item]));
  // One reference per account, made the first time a record names it (reports ask once per record).
  const refs = new Map<any, PersonRef>();
  const ref = (teacher: any): PersonRef => {
    let made = refs.get(teacher);
    if (!made) {
      made = {
        key: `id:${teacher.id}`,
        name: teacherFullName(teacher) || String(teacher.username || ''),
        username: String(teacher.username || '') || null,
        kafedra: String(teacher.kafedra || '').trim() || null,
      };
      refs.set(teacher, made);
    }
    return made;
  };
  const textRef = (text: string): PersonRef => ({ key: `text:${text.toLocaleLowerCase('az')}`, name: text, username: null });
  // Matching a name against every account is the slow part; reports ask for the same few names
  // once per record (tens of thousands of grades), so each text is matched only once per report.
  const namedCache = new Map<string, any[]>();
  const teachersNamedIn = (text: string) => {
    let named = namedCache.get(text);
    if (!named) {
      named = findTeachersNamedIn(db, text);
      namedCache.set(text, named);
    }
    return named;
  };

  return {
    // Who entered a grade, attendance row or request.
    author(record: any, fallbackText?: unknown): PersonRef {
      const byAccount = record?.createdById ? byId.get(String(record.createdById)) : null;
      if (byAccount) return ref(byAccount);
      for (const value of [record?.createdByUsername, record?.teacher]) {
        const account = byUsername.get(String(value || '').trim().toLowerCase());
        if (account) return ref(account);
      }
      const text = String(fallbackText ?? record?.teacherName ?? record?.teacher ?? record?.createdByUsername ?? '').trim();
      const named = text ? teachersNamedIn(text) : [];
      if (named.length === 1) return ref(named[0]);
      return textRef(text || 'Naməlum');
    },
    // Teachers named in a schedule cell (one lesson may have two teachers).
    lessonTeachers(row: any): PersonRef[] {
      const value = String(row?.teacher || row?.createdByUsername || '').trim();
      const named = teachersOfScheduleRow(db, row);
      return named.length > 0 ? named.map(ref) : [textRef(value || 'Naməlum')];
    },
  };
}

// Records newest first by their ISO day or time: the plain text order is the order of time, and
// many times faster than the language's collation over a semester's hundred thousand records.
function newestFirst(left: unknown, right: unknown) {
  const a = String(left || '');
  const b = String(right || '');
  return a < b ? 1 : a > b ? -1 : 0;
}

function normalizeText(value: unknown) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\u0307/g, '')
    .replace(/İ/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/ə/g, 'e')
    .replace(/ş/g, 's')
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/Ä±/g, 'i')
    .replace(/É™/g, 'e')
    .replace(/ÅŸ/g, 's')
    .replace(/Ã§/g, 'c')
    .replace(/ÄŸ/g, 'g')
    .replace(/Ã¼/g, 'u')
    .replace(/Ã¶/g, 'o');
}

function normalizeFilterValue(value: unknown) {
  return normalizeText(value).replace(/\s+/g, ' ');
}

// Every attendance row asks for its status's name: the few spellings are each read once.
const attendanceStatusOf = memoText((text) => readAttendanceStatus(text));

function normalizeAttendanceStatus(value: unknown) {
  return attendanceStatusOf(String(value || ''));
}

function readAttendanceStatus(value: string) {
  const normalized = normalizeFilterValue(value);
  if (!normalized) return 'Naməlum';
  if (normalized.includes('istirak') || normalized.includes('itirak') || normalized.includes('present')) return 'İştirak edir';
  if (normalized.includes('qay') || normalized.includes('absent')) return 'Qayıb';
  if (normalized.includes('xest') || normalized.includes('xst') || normalized.includes('sick')) return 'Xəstə';
  if (normalized.includes('ezam') || normalized.includes('business')) return 'Ezamiyyət';
  if (normalized.includes('mezun') || normalized.includes('leave')) return 'Məzuniyyət';
  if (normalized.includes('xidmet') || normalized.includes('service')) return 'Xidmət';
  return String(value || 'Naməlum').trim();
}

function extractTargetTeacher(message: string) {
  const text = String(message || '').trim();
  if (!text) return null;

  const arrowMatch = text.match(/->\s*([A-Za-z0-9_\-.\s]{3,80})/);
  if (arrowMatch?.[1]) return arrowMatch[1].trim();

  const teacherWordMatch = text.match(/([A-Za-z0-9_\-.\s]{3,80})\s+muellim/i);
  if (teacherWordMatch?.[1]) return teacherWordMatch[1].trim();

  return null;
}

// Inspectors may export only their own reports or reports about a cadet of their courses.
function getSelectedAIReportSnapshot(db: any, snapshotId: unknown, viewer?: ViewerAccess): AIReportSnapshot | null {
  const normalizedSnapshotId = String(snapshotId || '').trim();
  if (!normalizedSnapshotId) return null;

  const aiReports = Array.isArray(db.aiReports) ? db.aiReports : [];
  const snapshot = aiReports.find((item: any) => String(item?.id || '').trim() === normalizedSnapshotId);
  if (!snapshot || typeof snapshot !== 'object') return null;
  if (viewer && !viewer.isAdmin) {
    const filters = (snapshot as any).filters || (snapshot as any).report?.filters || {};
    const ownReport = (snapshot as any).createdById && (snapshot as any).createdById === viewer.id;
    if (!ownReport && !viewer.managesTeam(filters.course, filters.team)) return null;
  }
  return snapshot as AIReportSnapshot;
}

function stringifyExportValue(value: unknown) {
  if (value === null || value === undefined || value === '') return '-';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

function ensurePdfPage(doc: jsPDF, currentY: number, requiredHeight = 12) {
  if (currentY + requiredHeight <= 280) return currentY;
  doc.addPage();
  return 20;
}

function addPdfWrappedLines(doc: jsPDF, lines: string[], startY: number, indent = 14) {
  let currentY = startY;
  for (const line of lines) {
    const wrapped = doc.splitTextToSize(line, 180);
    currentY = ensurePdfPage(doc, currentY, wrapped.length * 5 + 2);
    doc.text(wrapped, indent, currentY);
    currentY += wrapped.length * 5 + 2;
  }
  return currentY;
}

// AI report fields in the order the screen shows them.
const AI_SUMMARY_FIELDS: Array<{ key: string; label: string; percent?: boolean }> = [
  { key: 'overallAverage', label: 'Ümumi orta qiymət' },
  { key: 'overallAttendanceRate', label: 'Davamiyyət faizi', percent: true },
  { key: 'gradeRecords', label: 'Qiymət qeydləri' },
  { key: 'attendanceRecords', label: 'Davamiyyət qeydləri' },
  { key: 'teamAverageGrade', label: 'Taqımın orta qiyməti' },
  { key: 'teamAttendanceRate', label: 'Taqımın davamiyyəti', percent: true },
  { key: 'systemAverageGrade', label: 'Akademiya üzrə orta qiymət' },
  { key: 'systemAttendanceRate', label: 'Akademiya üzrə davamiyyət', percent: true },
  { key: 'scheduleEntriesForTeam', label: 'Taqımın dərs sayı' },
];

type AIReportView = {
  title: string;
  student: string;
  details: Array<[string, string]>;
  text: string;
  summary: Array<{ label: string; value: number | null; percent?: boolean }>;
  recommendations: string[];
  subjects: Array<{ subject: string; average: number | null; count: number | null }>;
  days: Array<{ date: string; lessons: number | null; graded: number | null; attendance: number | null; average: number | null; rate: number | null }>;
};

function numberOrNull(value: unknown) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function formatMetric(value: number | null, percent?: boolean) {
  if (value === null) return '-';
  return percent ? `${value}%` : String(value);
}

// One readable shape of a stored AI report for the PDF, Excel and CSV exports.
function buildAIReportView(snapshot: AIReportSnapshot): AIReportView | null {
  const report = snapshot.report?.generatedReport;
  if (!report) return null;
  const objectOrEmpty = (value: unknown) => (value && typeof value === 'object' ? (value as Record<string, any>) : {});
  const filters = { ...objectOrEmpty(snapshot.report?.filters), ...objectOrEmpty(report.filters) };
  const student = objectOrEmpty(report.student);
  const summary = objectOrEmpty(report.summary);
  const metricData = objectOrEmpty(report.metricData);
  const course = student.course || filters.course;
  const team = student.team || filters.team;
  const studentName = String(student.fullName || `${student.surname || ''} ${student.name || ''}`).trim() || '-';
  const dailyRows: any[] = Array.isArray(metricData.attendanceDaily)
    ? metricData.attendanceDaily
    : Array.isArray(metricData.dailyLessonAverage)
      ? metricData.dailyLessonAverage
      : [];

  return {
    title: 'Kursant üzrə AI analitik hesabat',
    student: student.studentNumber ? `${studentName} — ${student.studentNumber}` : studentName,
    details: [
      ['Kurs / taqım', `${course ? `${ordinal(course)} kurs` : '-'}, ${team ? `${ordinal(team)} taqım` : '-'}`],
      ['Dövr', `${filters.dateFrom ? formatDate(filters.dateFrom) : 'ilk qeyddən'} — ${filters.dateTo ? formatDate(filters.dateTo) : 'son qeydə qədər'}`],
      ['Yaradılma vaxtı', formatDateTime(report.generatedAt || snapshot.createdAt)],
    ],
    text: String(report.reportText || '').trim(),
    summary: AI_SUMMARY_FIELDS.map((field) => ({ label: field.label, value: numberOrNull(summary[field.key]), percent: field.percent })),
    recommendations: (Array.isArray(report.recommendations) ? report.recommendations : []).map((item: unknown) => String(item)),
    subjects: (Array.isArray(metricData.subjectBreakdown) ? metricData.subjectBreakdown : []).map((row: any) => ({
      subject: String(row?.subject || '-'),
      average: numberOrNull(row?.averageGrade),
      count: numberOrNull(row?.totalGrades),
    })),
    days: dailyRows.map((row: any) => ({
      date: String(row?.date || ''),
      lessons: numberOrNull(row?.scheduledLessonCount ?? row?.lessonCount),
      graded: numberOrNull(row?.gradedLessonCount),
      attendance: numberOrNull(row?.attendanceRecordCount),
      average: numberOrNull(row?.dayAverageGrade),
      rate: numberOrNull(row?.dayAttendanceRate),
    })),
  };
}

const AI_SUBJECT_COLUMNS = [
  { header: 'Fənn', dataKey: 'subject' },
  { header: 'Orta qiymət', dataKey: 'average' },
  { header: 'Qiymət sayı', dataKey: 'count' },
];

const AI_DAY_COLUMNS = [
  { header: 'Tarix', dataKey: 'date' },
  { header: 'Dərs', dataKey: 'lessons' },
  { header: 'Qiymətlər', dataKey: 'graded' },
  { header: 'Davamiyyət qeydləri', dataKey: 'attendance' },
  { header: 'Günün orta qiyməti', dataKey: 'average' },
  { header: 'Davamiyyət faizi', dataKey: 'rate' },
];

function appendAIReportToPDF(doc: jsPDF, snapshot: AIReportSnapshot) {
  const view = buildAIReportView(snapshot);
  if (!view) return;

  doc.setFontSize(16);
  doc.text(view.title, 14, 18);
  doc.setFontSize(12);
  doc.text(view.student, 14, 26);
  doc.setFontSize(9);
  let currentY = 33;
  for (const [label, value] of view.details) {
    doc.text(`${label}: ${value}`, 14, currentY);
    currentY += 5;
  }

  if (view.text) {
    currentY = ensurePdfPage(doc, currentY + 3, 14);
    doc.setFontSize(11);
    doc.text('Hesabat mətni', 14, currentY);
    doc.setFontSize(9);
    currentY = addPdfWrappedLines(doc, [view.text], currentY + 6);
  }

  currentY = appendPdfTable(
    doc,
    'Əsas göstəricilər',
    view.summary.map((item) => ({ label: item.label, value: formatMetric(item.value, item.percent) })),
    [
      { header: 'Göstərici', dataKey: 'label' },
      { header: 'Dəyər', dataKey: 'value' },
    ],
    currentY + 2
  );

  if (view.recommendations.length > 0) {
    currentY = ensurePdfPage(doc, currentY, 14);
    doc.setFontSize(11);
    doc.text('Tövsiyələr', 14, currentY);
    doc.setFontSize(9);
    currentY = addPdfWrappedLines(doc, view.recommendations.map((item, index) => `${index + 1}. ${item}`), currentY + 6, 16) + 2;
  }

  currentY = appendPdfTable(doc, 'Fənn üzrə xülasə', view.subjects, AI_SUBJECT_COLUMNS, currentY);
  appendPdfTable(
    doc,
    'Günlər üzrə göstəricilər',
    view.days.map((day) => ({ ...day, rate: formatMetric(day.rate, true) })),
    AI_DAY_COLUMNS,
    currentY
  );
}

function appendAIReportToCsv(lines: string[], snapshot: AIReportSnapshot) {
  const view = buildAIReportView(snapshot);
  if (!view) return;
  appendSectionCsv(lines, view.title, [
    { Sahə: 'Kursant', Dəyər: view.student },
    ...view.details.map(([label, value]) => ({ Sahə: label, Dəyər: value })),
    { Sahə: 'Hesabat mətni', Dəyər: view.text },
  ]);
  appendSectionCsv(lines, 'Əsas göstəricilər', view.summary.map((item) => ({ Göstərici: item.label, Dəyər: formatMetric(item.value, item.percent) })));
  appendSectionCsv(lines, 'Tövsiyələr', view.recommendations.map((item, index) => ({ '№': index + 1, Tövsiyə: item })));
  appendSectionCsv(lines, 'Fənn üzrə xülasə', view.subjects.map((item) => ({ Fənn: item.subject, 'Orta qiymət': item.average, 'Qiymət sayı': item.count })));
  appendSectionCsv(lines, 'Günlər üzrə göstəricilər', view.days.map((day) => ({
    Tarix: day.date,
    Dərs: day.lessons,
    Qiymətlər: day.graded,
    'Davamiyyət qeydləri': day.attendance,
    'Günün orta qiyməti': day.average,
    'Davamiyyət faizi': formatMetric(day.rate, true),
  })));
}

function buildAIReportSheets(snapshot: AIReportSnapshot): XlsxSheet[] {
  const view = buildAIReportView(snapshot);
  if (!view) return [];
  const rows: XlsxValue[][] = [[view.title], ['Kursant', view.student], ...view.details];
  const bold = [0];
  if (view.text) {
    rows.push([], ['Hesabat mətni']);
    bold.push(rows.length - 1);
    rows.push([view.text]);
  }
  rows.push([], ['Göstərici', 'Dəyər']);
  bold.push(rows.length - 1);
  rows.push(...view.summary.map((item) => [item.percent ? `${item.label} (%)` : item.label, item.value ?? '-']));
  if (view.recommendations.length > 0) {
    rows.push([], ['Tövsiyələr']);
    bold.push(rows.length - 1);
    rows.push(...view.recommendations.map((item, index) => [`${index + 1}. ${item}`]));
  }

  const sheets: XlsxSheet[] = [{ name: 'Hesabat', rows, boldRows: bold }];
  if (view.subjects.length > 0) {
    sheets.push({
      name: 'Fənlər',
      boldRows: [0],
      freezeHeader: true,
      rows: [AI_SUBJECT_COLUMNS.map((column) => column.header), ...view.subjects.map((item) => [item.subject, item.average, item.count])],
    });
  }
  if (view.days.length > 0) {
    sheets.push({
      name: 'Günlər',
      boldRows: [0],
      freezeHeader: true,
      rows: [
        AI_DAY_COLUMNS.map((column) => (column.dataKey === 'rate' ? `${column.header} (%)` : column.header)),
        ...view.days.map((day) => [day.date, day.lessons, day.graded, day.attendance, day.average, day.rate]),
      ],
    });
  }
  return sheets;
}

export function csvEscape(value: unknown) {
  let text = stringifyExportValue(value);
  // CSV quoting protects separators, not spreadsheet formulas. Preserve genuine numbers
  // and force untrusted text to remain text when opened in Excel or LibreOffice.
  if (typeof value !== 'number' && (/^[\s\uFEFF]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text))) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// Column titles of the journal export (the row objects use short ASCII keys).
const EXPORT_COLUMN_LABELS: Record<string, string> = {
  id: 'ID',
  ad: 'Ad',
  soyad: 'Soyad',
  kurs: 'Kurs',
  taqim: 'Taqım',
  nomre: 'Vəsiqə',
  kafedra: 'Kafedra',
  qiymetSayi: 'Qiymət sayı',
  ortaQiymet: 'Orta qiymət',
  davamiyyetSayi: 'Davamiyyət sayı',
  fenn: 'Fənn',
  status: 'Status',
  say: 'Say',
  tarix: 'Tarix',
  kursant: 'Kursant',
  qiymet: 'Qiymət',
  muellim: 'Müəllim',
};

function appendSectionCsv(lines: string[], title: string, rows: Record<string, unknown>[]) {
  if (rows.length === 0) return;
  lines.push('');
  lines.push(title);
  const headers = Object.keys(rows[0]);
  lines.push(headers.map((header) => csvEscape(EXPORT_COLUMN_LABELS[header] || header)).join(','));
  for (const row of rows) {
    lines.push(headers.map((header) => csvEscape(row[header])).join(','));
  }
}

function resolveStudentName(student?: Student | null) {
  return student ? `${student.surname} ${student.name}`.trim() : '';
}

function filterCourseTeamStudents(students: Student[], course: unknown, team: unknown) {
  let filtered = [...students];
  if (course) {
    filtered = filtered.filter((s: Student) => s.course === parseInt(course as string));
  }
  if (team) {
    filtered = filtered.filter((s: Student) => s.team === parseInt(team as string));
  }
  return filtered.sort((a: Student, b: Student) => {
    if (a.surname !== b.surname) return a.surname.localeCompare(b.surname, 'az');
    return a.name.localeCompare(b.name, 'az');
  });
}

function buildJournalExportSections(data: KafedraData & { directory: ReturnType<typeof buildTeacherDirectory> }, filters: { course?: unknown; team?: unknown }) {
  const students = filterCourseTeamStudents(data.students || [], filters.course, filters.team);
  const studentMap = new Map<number, Student>(students.map((student) => [Number(student.id), student]));
  const studentIds = new Set<number>(students.map((student) => Number(student.id)));

  const grades = (data.grades || [])
    .filter((grade: any) => studentIds.has(Number(grade.studentId)))
    .sort((a: any, b: any) => newestFirst(a.date, b.date));
  const attendance = (data.attendance || [])
    .filter((item: any) => studentIds.has(Number(item.studentId)))
    .sort((a: any, b: any) => newestFirst(a.date, b.date));

  const gradeValuesByStudent = new Map<number, number[]>();
  const attendanceCountByStudent = new Map<number, number>();
  for (const grade of grades) {
    const sid = Number(grade.studentId);
    const value = Number(grade.grade);
    if (!Number.isFinite(value)) continue;
    const current = gradeValuesByStudent.get(sid) || [];
    current.push(value);
    gradeValuesByStudent.set(sid, current);
  }
  for (const item of attendance) {
    const sid = Number(item.studentId);
    attendanceCountByStudent.set(sid, (attendanceCountByStudent.get(sid) || 0) + 1);
  }

  const studentRows = students.map((student: any) => {
    const values = gradeValuesByStudent.get(Number(student.id)) || [];
    return {
      id: student.id,
      ad: student.name,
      soyad: student.surname,
      kurs: student.course,
      taqim: student.team,
      nomre: student.studentNumber,
      kafedra: student.kafedra,
      qiymetSayi: values.length,
      ortaQiymet: values.length ? roundScore(values.reduce((sum, value) => sum + value, 0) / values.length) : '',
      davamiyyetSayi: attendanceCountByStudent.get(Number(student.id)) || 0,
    };
  });

  const subjectStats = new Map<string, { subject: string; total: number; count: number }>();
  for (const grade of grades) {
    const subject = String(grade.subject || 'Fənn qeyd olunmayıb').trim();
    const value = Number(grade.grade);
    if (!Number.isFinite(value)) continue;
    const current = subjectStats.get(subject) || { subject, total: 0, count: 0 };
    current.total += value;
    current.count += 1;
    subjectStats.set(subject, current);
  }

  const subjectRows = [...subjectStats.values()]
    .map((item) => ({
      fenn: item.subject,
      qiymetSayi: item.count,
      ortaQiymet: item.count ? roundScore(item.total / item.count) : '',
    }))
    .sort((a, b) => b.qiymetSayi - a.qiymetSayi);

  const attendanceStatusStats = new Map<string, number>();
  for (const item of attendance) {
    const status = String(item.status || 'Naməlum').trim();
    attendanceStatusStats.set(status, (attendanceStatusStats.get(status) || 0) + 1);
  }
  const attendanceStatusRows = [...attendanceStatusStats.entries()].map(([status, count]) => ({
    status,
    say: count,
  }));

  const gradeRows = grades.map((grade: any) => {
    const student = studentMap.get(Number(grade.studentId));
    return {
      tarix: String(grade.date || '').slice(0, 10),
      kursant: resolveStudentName(student),
      nomre: student?.studentNumber || '',
      fenn: grade.subject || '',
      qiymet: grade.grade,
      muellim: data.directory.author(grade).name,
    };
  });

  const attendanceRows = attendance.map((item: any) => {
    const student = studentMap.get(Number(item.studentId));
    return {
      tarix: String(item.date || '').slice(0, 10),
      kursant: resolveStudentName(student),
      nomre: student?.studentNumber || '',
      fenn: item.subject || '',
      status: item.status || '',
      muellim: data.directory.author(item).name,
    };
  });

  return {
    students,
    grades,
    attendance,
    csvSections: [
      { title: 'Kursantlar', rows: studentRows },
      { title: 'Fənn üzrə qiymət xülasəsi', rows: subjectRows },
      { title: 'Davamiyyət statusları', rows: attendanceStatusRows },
      { title: 'Bütün qiymət qeydləri', rows: gradeRows },
      { title: 'Bütün davamiyyət qeydləri', rows: attendanceRows },
    ],
    pdfTables: {
      students: studentRows,
      subjects: subjectRows,
      attendanceStatuses: attendanceStatusRows,
      grades: gradeRows,
      attendance: attendanceRows,
    },
  };
}

const PDF_TABLE_ROW_LIMIT = 500;

function pdfCell(value: unknown) {
  const text = stringifyExportValue(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? formatDate(text) : text;
}

// "1-ci kurs, bütün taqımlar"; an inspector's report without a course filter covers their courses.
function exportScopeLabel(viewer: ViewerAccess, course: unknown, team: unknown) {
  const courses = course ? [Number(course)] : viewer.isAdmin ? [] : [...viewer.managedCourses].sort((a, b) => a - b);
  const courseText = courses.length === 0
    ? 'Bütün kurslar'
    : courses.map((item) => `${ordinal(item)} kurs${course || viewer.managesWholeCourse(item) ? '' : ' (təhkim olunmuş taqımlar)'}`).join(', ');
  return `${courseText}, ${team ? `${ordinal(team)} taqım` : 'bütün taqımlar'}`;
}

function journalExportSheets(
  exportData: ReturnType<typeof buildJournalExportSections>,
  scope: string
): XlsxSheet[] {
  const summary: XlsxSheet = {
    name: 'Xülasə',
    boldRows: [0],
    rows: [
      ['Elektron jurnal hesabatı'],
      ['Əhatə', scope],
      ['Tarix', toIsoDate(new Date())],
      ['Kursant', exportData.students.length],
      ['Qiymət qeydləri', exportData.grades.length],
      ['Davamiyyət qeydləri', exportData.attendance.length],
    ],
  };
  const sections = exportData.csvSections.map((section): XlsxSheet => {
    const keys = section.rows.length ? Object.keys(section.rows[0]).filter((key) => key !== 'id') : [];
    return {
      name: section.title,
      boldRows: [0],
      freezeHeader: true,
      rows: section.rows.length
        ? [
            keys.map((key) => EXPORT_COLUMN_LABELS[key] || key),
            ...section.rows.map((row: Record<string, unknown>) =>
              keys.map((key) => {
                const value = row[key];
                return typeof value === 'number' || typeof value === 'string' ? value : stringifyExportValue(value);
              })
            ),
          ]
        : [['Məlumat yoxdur']],
    };
  });
  return [summary, ...sections];
}

function appendPdfTable(
  doc: jsPDF,
  title: string,
  rows: Record<string, unknown>[],
  columns: Array<{ header: string; dataKey: string }>,
  startY: number
) {
  if (rows.length === 0) return startY;
  const y = ensurePdfPage(doc, startY, 18);
  doc.setFontSize(11);
  doc.text(title, 14, y);
  (autoTable as unknown as (doc: jsPDF, options: Record<string, unknown>) => void)(doc, {
    startY: y + 4,
    head: [columns.map((column) => column.header)],
    body: rows.slice(0, PDF_TABLE_ROW_LIMIT).map((row) => columns.map((column) => pdfCell(row[column.dataKey]))),
    styles: { fontSize: 7, font: PDF_FONT_FAMILY },
    headStyles: { fillColor: [30, 58, 138], font: PDF_FONT_FAMILY, fontStyle: 'bold' },
    margin: { left: 14, right: 14 },
  });
  let nextY = ((doc as any).lastAutoTable?.finalY || y + 12) + 8;
  // A long table is cut in the PDF; the CSV export has every row.
  if (rows.length > PDF_TABLE_ROW_LIMIT) {
    nextY = ensurePdfPage(doc, nextY, 10);
    doc.setFontSize(8);
    doc.text(`Cədvəldə ilk ${PDF_TABLE_ROW_LIMIT} qeyd göstərilir (cəmi ${rows.length}). Tam siyahı Excel faylındadır.`, 14, nextY);
    nextY += 8;
  }
  return nextY;
}

export function getStatistics(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const data = getKafedraData(req, db);

    if ('error' in data) {
      const err = data.error;
      return res.status(err.status).json({ error: err.message });
    }

    const totalStudents = data.students.length;
    const totalGrades = data.grades.length;
    const totalAttendance = data.attendance.length;
    const avgGrade = data.grades.length > 0
      ? data.grades.reduce((sum: number, g: any) => sum + g.grade, 0) / data.grades.length
      : 0;

    const courseCounts: { [key: number]: number } = {};
    (data.students || []).forEach((s: Student) => {
      courseCounts[s.course] = (courseCounts[s.course] || 0) + 1;
    });
    const studentsByCourse = Object.entries(courseCounts)
      .map(([course, count]) => ({ course: parseInt(course), count }))
      .sort((a, b) => a.course - b.course);

    const statusCounts: { [key: string]: number } = {};
    (data.attendance || []).forEach((a: any) => {
      const status = normalizeAttendanceStatus(a.status);
      statusCounts[status] = (statusCounts[status] || 0) + 1;
    });
    const attendanceSummary = Object.entries(statusCounts)
      .map(([status, count]) => ({ status, count }));

    // The bands of the academy's grade scale (Texniki panel; by default 0–4, 5–6, 7–8, 9–10).
    const bandNames = (['Qeyri-kafi', 'Kafi', 'Yaxşı', 'Əla'] as const).map((name, band) => `${name} (${gradeBandRange(band as 0 | 1 | 2 | 3).replace('–', '-')})`);
    const gradeCounts: { [key: string]: number } = Object.fromEntries(bandNames.map((name) => [name, 0]));
    data.grades.forEach((g: any) => {
      gradeCounts[bandNames[gradeBandIndex(Number(g.grade))]]++;
    });
    const gradesDistribution = Object.entries(gradeCounts)
      .map(([grade, count]) => ({ grade, count }))
      .filter(g => g.count > 0);

    const lessonCount = Array.isArray(data.schedule) ? data.schedule.length : 0;
    const uniqueCourses = new Set<number>();
    const uniqueTeams = new Set<string>();
    const uniqueSubjects = new Set<string>();

    (data.students || []).forEach((student: Student) => {
      const course = Number(student.course);
      const team = Number(student.team);
      if (Number.isFinite(course) && course > 0) uniqueCourses.add(course);
      if (Number.isFinite(course) && Number.isFinite(team) && course > 0 && team > 0) {
        uniqueTeams.add(`${course}-${team}`);
      }
    });

    (data.schedule || []).forEach((entry: any) => {
      const course = Number(entry.course);
      const team = Number(entry.team);
      const subject = String(entry.subject || '').trim();
      if (Number.isFinite(course) && course > 0) uniqueCourses.add(course);
      if (Number.isFinite(course) && Number.isFinite(team) && course > 0 && team > 0) {
        uniqueTeams.add(`${course}-${team}`);
      }
      if (subject) uniqueSubjects.add(subject);
    });

    // Admins count every subject of the catalogue; inspectors the subjects taught in their courses.
    if (data.viewer.isAdmin) {
      (db.subjects || []).forEach((subject: any) => {
        const name = String(subject?.name || subject?.code || subject?.id || '').trim();
        if (name) uniqueSubjects.add(name);
      });
    }

    res.json({
      totalStudents,
      totalGrades,
      totalAttendance,
      averageGrade: roundScore(avgGrade),
      totalLessons: lessonCount,
      totalCourses: uniqueCourses.size,
      totalTeams: uniqueTeams.size,
      totalSubjects: uniqueSubjects.size,
      studentsByCourse,
      attendanceSummary,
      gradesDistribution,
    });
  } catch (error) {
    console.error('Get statistics error:', error);
    res.status(500).json({ error: 'Statistika yüklənərkən xəta baş verdi' });
  }
}

export function getDashboardSummary(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const data = getKafedraData(req, db);

    if ('error' in data) {
      const err = data.error;
      return res.status(err.status).json({ error: err.message });
    }

    const activeTeams = new Set<string>();
    const activeSubjects = new Set<string>();

    for (const student of data.students || []) {
      const course = Number(student.course);
      const team = Number(student.team);
      if (Number.isFinite(course) && Number.isFinite(team) && course > 0 && team > 0) {
        activeTeams.add(`${course}-${team}`);
      }
    }

    for (const lesson of data.schedule || []) {
      const course = Number(lesson.course);
      const team = Number(lesson.team);
      if (Number.isFinite(course) && Number.isFinite(team) && course > 0 && team > 0) {
        activeTeams.add(`${course}-${team}`);
      }
      const subject = String(lesson.subject || '').trim();
      if (subject) activeSubjects.add(subject);
    }

    if (data.viewer.isAdmin) {
      for (const subject of db.subjects || []) {
        const name = String(subject?.name || subject?.code || subject?.id || '').trim();
        if (name) activeSubjects.add(name);
      }
    }

    const gradeValues = (data.grades || [])
      .map((item: any) => Number(item.grade))
      .filter((value: number) => Number.isFinite(value));

    const averageGrade = gradeValues.length
      ? roundScore(gradeValues.reduce((sum, value) => sum + value, 0) / gradeValues.length)
      : null;
    const now = new Date();
    const semesterRange = resolvePeriodRange('half-year', now);
    const gradesInSemester = (data.grades || []).filter((item: any) => {
      const parsed = parseGradeDate(item.date);
      return parsed && parsed >= semesterRange.start && parsed <= semesterRange.end;
    });
    const gradeCountByStudent = new Map<number, number>();
    for (const grade of gradesInSemester) {
      const sid = Number(grade.studentId);
      gradeCountByStudent.set(sid, (gradeCountByStudent.get(sid) || 0) + 1);
    }
    const lowGradeCountStudents = (data.students || [])
      .map((student: Student) => ({
        studentId: Number(student.id),
        studentName: `${student.surname} ${student.name}`,
        studentNumber: student.studentNumber || '',
        course: student.course,
        team: student.team,
        gradeCount: gradeCountByStudent.get(Number(student.id)) || 0,
      }))
      .filter((student: any) => student.gradeCount <= 3)
      .sort((a: any, b: any) => a.gradeCount - b.gradeCount || String(a.studentName).localeCompare(String(b.studentName)));

    return res.json({
      totalStudents: (data.students || []).length,
      activeTeams: activeTeams.size,
      totalGradeRecords: (data.grades || []).length,
      averageGrade,
      totalAttendanceRecords: (data.attendance || []).length,
      totalLessons: (data.schedule || []).length,
      totalSubjects: activeSubjects.size,
      requestCount: (data.requests || []).length,
      lowGradeCountStudents,
      semesterRange: {
        startDate: toIsoDate(semesterRange.start),
        endDate: toIsoDate(semesterRange.end),
      },
    });
  } catch (error) {
    console.error('Get dashboard summary error:', error);
    return res.status(500).json({ error: 'Əsas səhifənin məlumatları yüklənərkən xəta baş verdi' });
  }
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function endOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

function toIsoDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseLocalIsoDate(value: string) {
  const text = value.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [year, month, day] = text.split('-').map(Number);
  const parsed = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return null;
  return parsed;
}

function resolvePeriodRange(period: string, reference: Date) {
  const ref = startOfDay(reference);
  const year = ref.getFullYear();
  const month = ref.getMonth();
  const day = ref.getDate();

  if (period === 'daily') {
    return { start: startOfDay(ref), end: endOfDay(ref) };
  }

  if (period === 'weekly') {
    const dayIndex = ref.getDay(); // 0 Sunday
    const mondayOffset = dayIndex === 0 ? -6 : 1 - dayIndex;
    const start = new Date(year, month, day + mondayOffset, 0, 0, 0, 0);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 23, 59, 59, 999);
    return { start, end };
  }

  if (period === 'monthly') {
    const start = new Date(year, month, 1, 0, 0, 0, 0);
    const end = new Date(year, month + 1, 0, 23, 59, 59, 999);
    return { start, end };
  }

  // half-year
  if (month <= 5) {
    return {
      start: new Date(year, 0, 1, 0, 0, 0, 0),
      end: new Date(year, 5, 30, 23, 59, 59, 999),
    };
  }
  return {
    start: new Date(year, 6, 1, 0, 0, 0, 0),
    end: new Date(year, 11, 31, 23, 59, 59, 999),
  };
}

// A grade's or a mark's day as a local date. Reports read every record's: each day is parsed once.
const localDayTime = memoText((text) => parseLocalIsoDate(text)?.getTime() ?? null);

function parseGradeDate(value: unknown) {
  const time = localDayTime(String(value || '').slice(0, 10));
  return time === null ? null : new Date(time);
}

// "teams=1,2,3,4": the platoons of a birləşmə or the İT platoons, read at once; null when not asked.
function teamSetOf(value: unknown) {
  return typeof value === 'string' && /^\d+(,\d+)*$/.test(value) ? new Set(value.split(',').map(Number)) : null;
}

export function getGradeExtractStatistics(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const data = getKafedraData(req, db);
    if ('error' in data) {
      const err = data.error;
      return res.status(err.status).json({ error: err.message });
    }

    const directory = buildTeacherDirectory(db);
    const { course, team, teams, period = 'monthly', referenceDate, dateFrom, dateTo, subject, student } = req.query;
    const courseNo = typeof course === 'string' && /^\d+$/.test(course) ? Number(course) : null;
    const teamNo = typeof team === 'string' && /^\d+$/.test(team) ? Number(team) : null;
    const teamSet = teamNo === null ? teamSetOf(teams) : null;
    // Optional: narrow the whole extract (every table and total) to one cadet of the team.
    const studentNo = typeof student === 'string' && /^\d+$/.test(student) ? Number(student) : null;
    const subjectFilter = typeof subject === 'string' ? normalizeFilterValue(subject) : '';
    // Without a platoon the extract covers the whole course.
    if (!courseNo) {
      return res.status(400).json({ error: 'Kurs seçilməlidir' });
    }

    const allowedPeriods = new Set(['daily', 'weekly', 'monthly', 'half-year']);
    const periodKey = typeof period === 'string' && allowedPeriods.has(period) ? period : 'monthly';
    // One lookup table instead of a scan of every student for each grade (tens of thousands of grades).
    const studentById = new Map<number, Student>(data.students.map((s: Student) => [Number(s.id), s]));
    const regularGradesForTeam = data.grades.filter((g: any) => {
      const note = g?.note && typeof g.note === 'object' ? g.note : {};
      const student = studentById.get(Number(g.studentId));
      const gradeCourse = Number(g.courseId || student?.course);
      const gradeTeam = Number(g.teamId || student?.team);
      return (
        gradeCourse === courseNo &&
        (teamNo === null || gradeTeam === teamNo) &&
        (!teamSet || teamSet.has(gradeTeam)) &&
        String((note as any).entryType || '') !== 'free-work' &&
        Boolean(parseGradeDate(g.date))
      );
    });
    const latestGradeDate = regularGradesForTeam
      .map((g: any) => parseGradeDate(g.date))
      .filter((date): date is Date => Boolean(date))
      .sort((a, b) => b.getTime() - a.getTime())[0];
    const parsedReferenceDate = typeof referenceDate === 'string' && referenceDate.trim()
      ? parseLocalIsoDate(referenceDate)
      : null;
    if (typeof referenceDate === 'string' && referenceDate.trim() && !parsedReferenceDate) {
      return res.status(400).json({ error: 'İstinad tarixinin formatı düzgün deyil' });
    }
    const refDate = parsedReferenceDate || latestGradeDate || new Date();

    const periodRange = resolvePeriodRange(periodKey, refDate);
    const customStart = typeof dateFrom === 'string' && dateFrom.trim() ? parseLocalIsoDate(dateFrom) : null;
    const customEnd = typeof dateTo === 'string' && dateTo.trim() ? parseLocalIsoDate(dateTo) : null;
    if (typeof dateFrom === 'string' && dateFrom.trim() && !customStart) {
      return res.status(400).json({ error: 'Başlanğıc tarixinin formatı düzgün deyil' });
    }
    if (typeof dateTo === 'string' && dateTo.trim() && !customEnd) {
      return res.status(400).json({ error: 'Bitmə tarixinin formatı düzgün deyil' });
    }
    const start = customStart || periodRange.start;
    const end = customEnd ? endOfDay(customEnd) : periodRange.end;
    if (start > end) {
      return res.status(400).json({ error: 'Başlanğıc tarixi bitmə tarixindən sonra ola bilməz' });
    }

    const students = data.students.filter(
      (s: Student) =>
        Number(s.course) === courseNo &&
        (teamNo === null || Number(s.team) === teamNo) &&
        (!teamSet || teamSet.has(Number(s.team))) &&
        (studentNo === null || Number(s.id) === studentNo)
    );
    if (studentNo !== null && students.length === 0) {
      return res.status(404).json({ error: 'Seçilən kursant bu taqımda tapılmadı' });
    }
    const studentMap = new Map<number, Student>(students.map((s) => [s.id, s]));
    const studentIds = new Set<number>(students.map((s) => s.id));

    const grades = regularGradesForTeam
      .filter((g: any) => {
        if (!studentIds.has(Number(g.studentId))) return false;
        const gradeDate = parseGradeDate(g.date);
        if (!gradeDate) return false;
        if (subjectFilter && !normalizeFilterValue(g.subject).includes(subjectFilter)) return false;
        return gradeDate >= start && gradeDate <= end;
      })
      .map((g: any) => ({
        ...g,
        _date: String(g.date || '').slice(0, 10),
        _value: Number(g.grade || 0),
      }));

    const studentSummaryMap = new Map<number, { total: number; count: number; min: number; max: number }>();
    const subjectSummaryMap = new Map<string, { total: number; count: number }>();
    const dailySummaryMap = new Map<string, { total: number; count: number }>();

    for (const item of grades) {
      const sid = Number(item.studentId);
      const currentStudent = studentSummaryMap.get(sid) || {
        total: 0,
        count: 0,
        min: Number.POSITIVE_INFINITY,
        max: Number.NEGATIVE_INFINITY,
      };
      currentStudent.total += item._value;
      currentStudent.count += 1;
      currentStudent.min = Math.min(currentStudent.min, item._value);
      currentStudent.max = Math.max(currentStudent.max, item._value);
      studentSummaryMap.set(sid, currentStudent);

      const subject = String(item.subject || 'Naməlum fənn');
      const currentSubject = subjectSummaryMap.get(subject) || { total: 0, count: 0 };
      currentSubject.total += item._value;
      currentSubject.count += 1;
      subjectSummaryMap.set(subject, currentSubject);

      const d = String(item._date);
      const currentDay = dailySummaryMap.get(d) || { total: 0, count: 0 };
      currentDay.total += item._value;
      currentDay.count += 1;
      dailySummaryMap.set(d, currentDay);
    }

    const studentSummary = [...studentSummaryMap.entries()]
      .map(([studentId, stats]) => {
        const student = studentMap.get(studentId);
        return {
          studentId,
          studentName: student ? `${student.surname} ${student.name}` : `ID ${studentId}`,
          studentNumber: student?.studentNumber || '',
          gradeCount: stats.count,
          averageGrade: roundScore(stats.total / stats.count),
          minGrade: stats.min,
          maxGrade: stats.max,
        };
      })
      .sort((a, b) => b.averageGrade - a.averageGrade);

    const gradeValuesByStudent = new Map<number, number[]>();
    for (const item of grades) {
      const sid = Number(item.studentId);
      const current = gradeValuesByStudent.get(sid) || [];
      current.push(item._value);
      gradeValuesByStudent.set(sid, current);
    }

    const buildStudentBucket = (predicate: (values: number[]) => boolean) =>
      students
        .map((student) => {
          const values = gradeValuesByStudent.get(Number(student.id)) || [];
          const totalScore = values.reduce((sum, value) => sum + value, 0);
          return {
            studentId: Number(student.id),
            studentName: `${student.surname} ${student.name}`,
            studentNumber: student.studentNumber || '',
            gradeCount: values.length,
            totalScore,
            averageGrade: values.length ? roundScore(totalScore / values.length) : null,
          };
        })
        .filter((student) => predicate(gradeValuesByStudent.get(student.studentId) || []))
        .sort((a, b) => b.totalScore - a.totalScore);

    const gradeCategories = {
      onlySatisfactory: buildStudentBucket((values) => values.length > 0 && values.every((value) => gradeBandIndex(value) === 1)),
      twoSatisfactoryTwoGood: buildStudentBucket((values) => {
        const satisfactory = values.filter((value) => gradeBandIndex(value) === 1).length;
        const good = values.filter((value) => gradeBandIndex(value) === 2).length;
        return satisfactory >= 2 && good >= 2;
      }),
      onlyGood: buildStudentBucket((values) => values.length > 0 && values.every((value) => gradeBandIndex(value) === 2)),
      onlyExcellent: buildStudentBucket((values) => values.length > 0 && values.every((value) => gradeBandIndex(value) === 3)),
      unsatisfactory: buildStudentBucket((values) => values.some((value) => value >= 0 && gradeBandIndex(value) === 0)),
      gradedInDateRange: buildStudentBucket((values) => values.length > 0),
    };

    const totalScores = {
      byCourse: [
        {
          course: courseNo,
          totalScore: grades.reduce((sum: number, item: any) => sum + item._value, 0),
          gradeCount: grades.length,
        },
      ],
      byTeam: [
        {
          course: courseNo,
          team: teamNo,
          totalScore: grades.reduce((sum: number, item: any) => sum + item._value, 0),
          gradeCount: grades.length,
        },
      ],
      byStudent: buildStudentBucket(() => true),
      bySubject: [] as Array<{ subject: string; totalScore: number; gradeCount: number }>,
    };

    const subjectSummary = [...subjectSummaryMap.entries()]
      .map(([subject, stats]) => ({
        subject,
        gradeCount: stats.count,
        averageGrade: roundScore(stats.total / stats.count),
      }))
      .sort((a, b) => b.gradeCount - a.gradeCount);
    totalScores.bySubject = [...subjectSummaryMap.entries()]
      .map(([subject, stats]) => ({
        subject,
        totalScore: stats.total,
        gradeCount: stats.count,
      }))
      .sort((a, b) => b.totalScore - a.totalScore);

    const dailySummary = [...dailySummaryMap.entries()]
      .map(([date, stats]) => ({
        date,
        gradeCount: stats.count,
        averageGrade: roundScore(stats.total / stats.count),
      }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const overallAverage = grades.length
      ? roundScore(grades.reduce((sum: number, g: any) => sum + g._value, 0) / grades.length)
      : null;

    res.json({
      filters: {
        course: courseNo,
        team: teamNo ?? undefined,
        teams: teamSet ? [...teamSet] : undefined,
        period: periodKey,
        subject: subjectFilter || undefined,
        studentId: studentNo ?? undefined,
        referenceDate: toIsoDate(refDate),
        dateFrom: customStart ? toIsoDate(customStart) : undefined,
        dateTo: customEnd ? toIsoDate(customEnd) : undefined,
      },
      range: {
        startDate: toIsoDate(start),
        endDate: toIsoDate(end),
      },
      overview: {
        studentCount: students.length,
        gradeRecordCount: grades.length,
        overallAverage,
      },
      studentSummary,
      gradeCategories,
      totalScores,
      subjectSummary,
      dailySummary,
      grades: grades.map((g: any) => ({
        id: g.id,
        studentId: g.studentId,
        studentName: studentMap.get(Number(g.studentId))
          ? `${studentMap.get(Number(g.studentId))!.surname} ${studentMap.get(Number(g.studentId))!.name}`
          : '',
        studentNumber: studentMap.get(Number(g.studentId))?.studentNumber || '',
        subject: g.subject,
        grade: g._value,
        date: g._date,
        teacher: directory.author(g).name || null,
      })),
    });
  } catch (error) {
    console.error('Get grade extract statistics error:', error);
    res.status(500).json({ error: 'Qiymət çıxarışı yüklənərkən xəta baş verdi' });
  }
}

export function getAttendanceExtractStatistics(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const data = getKafedraData(req, db);
    if ('error' in data) {
      const err = data.error;
      return res.status(err.status).json({ error: err.message });
    }

    const directory = buildTeacherDirectory(db);
    const { course, team, teams, subject, status, dateFrom, dateTo, records: withRecords } = req.query;
    const courseNo = typeof course === 'string' && /^\d+$/.test(course) ? Number(course) : null;
    const teamNo = typeof team === 'string' && /^\d+$/.test(team) ? Number(team) : null;
    const teamSet = teamNo === null ? teamSetOf(teams) : null;
    const subjectFilter = typeof subject === 'string' ? normalizeFilterValue(subject) : '';
    const statusFilter = typeof status === 'string' ? normalizeFilterValue(status) : '';
    const start = typeof dateFrom === 'string' && dateFrom.trim() ? parseLocalIsoDate(dateFrom) : null;
    const endRaw = typeof dateTo === 'string' && dateTo.trim() ? parseLocalIsoDate(dateTo) : null;
    if (typeof dateFrom === 'string' && dateFrom.trim() && !start) {
      return res.status(400).json({ error: 'Başlanğıc tarixinin formatı düzgün deyil' });
    }
    if (typeof dateTo === 'string' && dateTo.trim() && !endRaw) {
      return res.status(400).json({ error: 'Bitmə tarixinin formatı düzgün deyil' });
    }
    const end = endRaw ? endOfDay(endRaw) : null;
    if (start && end && start > end) {
      return res.status(400).json({ error: 'Başlanğıc tarixi bitmə tarixindən sonra ola bilməz' });
    }

    const studentMap = new Map<number, Student>((data.students || []).map((student) => [Number(student.id), student]));
    const filtered = (data.attendance || [])
      .filter((item: any) => {
        const { course: recordCourse, team: recordTeam } = recordCourseTeam(item, studentMap.get(Number(item.studentId)));
        if (courseNo !== null && recordCourse !== courseNo) return false;
        if (teamNo !== null && recordTeam !== teamNo) return false;
        if (teamSet && !teamSet.has(recordTeam)) return false;
        if (subjectFilter && !normalizeFilterValue(item.subject).includes(subjectFilter)) return false;
        if (statusFilter && normalizeFilterValue(normalizeAttendanceStatus(item.status)) !== statusFilter) return false;
        const parsed = parseGradeDate(item.date);
        if (start && (!parsed || parsed < start)) return false;
        if (end && (!parsed || parsed > end)) return false;
        return true;
      })
      .sort((a: any, b: any) => newestFirst(a.date, b.date));

    const statusSummaryMap = new Map<string, number>();
    const studentSummaryMap = new Map<number, { total: number; byStatus: Map<string, number> }>();
    const subjectSummaryMap = new Map<string, { total: number; byStatus: Map<string, number> }>();
    const dailySummaryMap = new Map<string, { total: number; byStatus: Map<string, number> }>();
    const teamSummaryMap = new Map<string, { course: number; team: number; students: Set<number>; total: number; byStatus: Map<string, number> }>();

    for (const item of filtered) {
      const itemStatus = normalizeAttendanceStatus(item.status);
      const subjectName = String(item.subject || 'Fənn qeyd olunmayıb').trim();
      const date = String(item.date || '').slice(0, 10);
      const sid = Number(item.studentId);

      statusSummaryMap.set(itemStatus, (statusSummaryMap.get(itemStatus) || 0) + 1);

      const studentStats = studentSummaryMap.get(sid) || { total: 0, byStatus: new Map<string, number>() };
      studentStats.total += 1;
      studentStats.byStatus.set(itemStatus, (studentStats.byStatus.get(itemStatus) || 0) + 1);
      studentSummaryMap.set(sid, studentStats);

      const subjectStats = subjectSummaryMap.get(subjectName) || { total: 0, byStatus: new Map<string, number>() };
      subjectStats.total += 1;
      subjectStats.byStatus.set(itemStatus, (subjectStats.byStatus.get(itemStatus) || 0) + 1);
      subjectSummaryMap.set(subjectName, subjectStats);

      const dailyStats = dailySummaryMap.get(date) || { total: 0, byStatus: new Map<string, number>() };
      dailyStats.total += 1;
      dailyStats.byStatus.set(itemStatus, (dailyStats.byStatus.get(itemStatus) || 0) + 1);
      dailySummaryMap.set(date, dailyStats);

      const where = recordCourseTeam(item, studentMap.get(sid));
      const teamKey = `${where.course}-${where.team}`;
      const teamStats = teamSummaryMap.get(teamKey) || { course: where.course, team: where.team, students: new Set<number>(), total: 0, byStatus: new Map<string, number>() };
      teamStats.total += 1;
      teamStats.students.add(sid);
      teamStats.byStatus.set(itemStatus, (teamStats.byStatus.get(itemStatus) || 0) + 1);
      teamSummaryMap.set(teamKey, teamStats);
    }

    const byStatus = (stats: { total: number; byStatus: Map<string, number> }) => ({
      total: stats.total,
      present: stats.byStatus.get('İştirak edir') || 0,
      absent: stats.byStatus.get('Qayıb') || 0,
      sick: stats.byStatus.get('Xəstə') || 0,
      businessTrip: stats.byStatus.get('Ezamiyyət') || 0,
      leave: stats.byStatus.get('Məzuniyyət') || 0,
      service: stats.byStatus.get('Xidmət') || 0,
      attendanceRate: stats.total > 0 ? Number((((stats.byStatus.get('İştirak edir') || 0) / stats.total) * 100).toFixed(1)) : 0,
    });

    return res.json({
      filters: {
        course: courseNo || undefined,
        team: teamNo || undefined,
        teams: teamSet ? [...teamSet] : undefined,
        subject: subjectFilter || undefined,
        status: statusFilter || undefined,
        dateFrom: start ? toIsoDate(start) : undefined,
        dateTo: endRaw ? toIsoDate(endRaw) : undefined,
      },
      overview: {
        recordCount: filtered.length,
        studentCount: new Set(filtered.map((item: any) => Number(item.studentId))).size,
        subjectCount: subjectSummaryMap.size,
      },
      statusSummary: [...statusSummaryMap.entries()].map(([statusName, count]) => ({ status: statusName, count })),
      studentSummary: [...studentSummaryMap.entries()]
        .map(([studentId, stats]) => {
          const student = studentMap.get(studentId);
          return {
            studentId,
            studentName: resolveStudentName(student),
            studentNumber: student?.studentNumber || '',
            team: student ? Number(student.team) : null,
            ...byStatus(stats),
          };
        })
        .sort((a, b) => b.total - a.total),
      teamSummary: [...teamSummaryMap.values()]
        .map((stats) => ({ course: stats.course, team: stats.team, studentCount: stats.students.size, ...byStatus(stats) }))
        .sort((a, b) => a.course - b.course || a.team - b.team),
      subjectSummary: [...subjectSummaryMap.entries()]
        .map(([subjectName, stats]) => ({ subject: subjectName, ...byStatus(stats) }))
        .sort((a, b) => b.total - a.total),
      dailySummary: [...dailySummaryMap.entries()]
        .map(([date, stats]) => ({ date, ...byStatus(stats) }))
        .sort((a, b) => a.date.localeCompare(b.date)),
      // records=0: the summaries only (a whole course has tens of thousands of records).
      records: withRecords === '0' ? [] : filtered.map((item: any) => {
        const student = studentMap.get(Number(item.studentId));
        return {
          id: item.id,
          studentId: Number(item.studentId),
          studentName: resolveStudentName(student),
          studentNumber: student?.studentNumber || '',
          course: recordCourseTeam(item, student).course || null,
          team: recordCourseTeam(item, student).team || null,
          subject: item.subject || '',
          status: normalizeAttendanceStatus(item.status),
          date: String(item.date || '').slice(0, 10),
          teacher: directory.author(item).name || null,
        };
      }),
    });
  } catch (error) {
    console.error('Get attendance extract statistics error:', error);
    res.status(500).json({ error: 'Davamiyyət çıxarışı yüklənərkən xəta baş verdi' });
  }
}

export function getFreeWorkOverviewStatistics(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const data = getKafedraData(req, db);

    if ('error' in data) {
      const err = data.error;
      return res.status(err.status).json({ error: err.message });
    }

    const directory = buildTeacherDirectory(db);
    const { course, team, teams, subject } = req.query;
    const courseFilter = typeof course === 'string' && /^\d+$/.test(course) ? String(Number(course)) : '';
    const teamFilter = typeof team === 'string' && /^\d+$/.test(team) ? String(Number(team)) : '';
    const teamSet = teamFilter ? null : teamSetOf(teams);
    const subjectText = typeof subject === 'string' ? subject.trim() : '';
    const subjectFilter = normalizeFilterValue(subjectText);

    const students = Array.isArray(data.students) ? data.students : [];
    const studentMap = new Map(students.map((student: any) => [Number(student.id), student]));

    const freeWorkGrades = (Array.isArray(data.grades) ? data.grades : [])
      .filter((item: any) => {
        const note = item?.note && typeof item.note === 'object' ? item.note : {};
        if (String((note as any).entryType || '') !== 'free-work') return false;
        if (subjectFilter && !normalizeFilterValue(item.subject).includes(subjectFilter)) return false;
        const student = studentMap.get(Number(item.studentId));
        const resolvedCourse = String(item.courseId || student?.course || '');
        const resolvedTeam = String(item.teamId || student?.team || '');
        if (courseFilter && resolvedCourse !== courseFilter) return false;
        if (teamFilter && resolvedTeam !== teamFilter) return false;
        if (teamSet && !teamSet.has(Number(resolvedTeam))) return false;
        return true;
      })
      .sort((a: any, b: any) => newestFirst(a.date, b.date));

    const courseTeamSummaryMap = new Map<string, {
      course: string;
      team: string;
      recordCount: number;
      studentIds: Set<number>;
      averageAccumulator: number;
      lastRecordedAt: string | null;
    }>();

    for (const item of freeWorkGrades) {
      const student = studentMap.get(Number(item.studentId));
      const courseId = String(item.courseId || student?.course || '');
      const teamId = String(item.teamId || student?.team || '');
      const key = `${courseId}:${teamId}`;
      const current = courseTeamSummaryMap.get(key) || {
        course: courseId,
        team: teamId,
        recordCount: 0,
        studentIds: new Set<number>(),
        averageAccumulator: 0,
        lastRecordedAt: null,
      };
      current.recordCount += 1;
      current.studentIds.add(Number(item.studentId));
      current.averageAccumulator += Number(item.grade || 0);
      current.lastRecordedAt = current.lastRecordedAt && current.lastRecordedAt > String(item.date || '')
        ? current.lastRecordedAt
        : String(item.date || '');
      courseTeamSummaryMap.set(key, current);
    }

    const courseTeamSummary = [...courseTeamSummaryMap.values()]
      .map((item) => ({
        course: item.course,
        team: item.team,
        recordCount: item.recordCount,
        studentCount: item.studentIds.size,
        averageScore: item.recordCount > 0 ? roundScore(item.averageAccumulator / item.recordCount) : 0,
        lastRecordedAt: item.lastRecordedAt,
      }))
      .sort((a, b) => {
        const byCourse = Number(a.course) - Number(b.course);
        if (byCourse !== 0) return byCourse;
        return Number(a.team) - Number(b.team);
      });

    res.json({
      filters: {
        course: courseFilter ? Number(courseFilter) : undefined,
        team: teamFilter ? Number(teamFilter) : undefined,
        teams: teamSet ? [...teamSet] : undefined,
        subject: subjectText || undefined,
      },
      overview: {
        recordCount: freeWorkGrades.length,
        courseTeamCount: courseTeamSummary.length,
        studentCount: new Set(freeWorkGrades.map((item: any) => Number(item.studentId))).size,
      },
      courseTeamSummary,
      records: freeWorkGrades.map((item: any) => {
        const note = item?.note && typeof item.note === 'object' ? item.note : {};
        const student = studentMap.get(Number(item.studentId));
        return {
          id: item.id,
          studentId: item.studentId,
          studentName: student ? `${student.surname} ${student.name}` : '',
          studentNumber: student?.studentNumber || '',
          course: item.courseId || student?.course || '',
          team: item.teamId || student?.team || '',
          subject: item.subject || '',
          totalScore: Number(item.grade || 0),
          date: item.date || null,
          teacher: directory.author(item).name || null,
          answers: Array.isArray((note as any).answers) ? (note as any).answers : [],
        };
      }),
    });
  } catch (error) {
    console.error('Get free work overview statistics error:', error);
    res.status(500).json({ error: 'Sərbəst işlər statistikası yüklənərkən xəta baş verdi' });
  }
}

type TeacherActivity = ReturnType<typeof computeTeacherActivity>;

// The activity under the viewer's filters, computed once for the summary and every page of its records.
function teacherActivity(req: Request, res: Response): TeacherActivity | null {
  const db = getDatabase();
  const data = getKafedraData(req, db);
  if ('error' in data) {
    res.status(data.error.status).json({ error: data.error.message });
    return null;
  }
  const filters = ['course', 'team', 'teacher', 'subject', 'dateFrom', 'dateTo'].map((key) => String(req.query[key] ?? ''));
  return rememberReport(`teacher-activity|${req.teacher?.id}|${filters.join('|')}`, () => computeTeacherActivity(req, db, data));
}

export function getTeacherActivityStatistics(req: Request, res: Response) {
  try {
    const activity = teacherActivity(req, res);
    if (!activity) return;
    if (req.query.records !== '0') return res.json(activity);
    // records=0: the summaries and the totals; the records come a page at a time from /records.
    const { lessonActivities, gradingActivities, handoverRequests, ...summary } = activity;
    const held = lessonActivities.filter((row) => row.filled !== null);
    res.json({
      ...summary,
      totals: { heldLessons: held.length, filledLessons: held.filter((row) => row.filled).length, gradings: gradingActivities.length, handovers: handoverRequests.length },
    });
  } catch (error) {
    console.error('Get teacher activity statistics error:', error);
    res.status(500).json({ error: 'Müəllim fəaliyyəti statistikası yüklənərkən xəta baş verdi' });
  }
}

const HANDOVER_STATUS_LABELS: Record<string, string> = { Gozlemede: 'Gözləmədə', Tesdiqlendi: 'Təsdiqləndi', Reddedildi: 'Rədd edildi' };
const courseTeamLabel = (course: unknown, team: unknown) => [course, team].map((value) => String(value ?? '').match(/\d+/)?.[0] || '—').join(' / ');

// One page of the activity's records: a view (lessons, grades, handovers), of one teacher or all,
// searched and sorted as the table shows them. size=all gives every record (exports, a teacher's card).
export function getTeacherActivityRecords(req: Request, res: Response) {
  try {
    const activity = teacherActivity(req, res);
    if (!activity) return;
    const query = req.query as Record<string, string | undefined>;
    const name = String(query.person || '');
    const username = String(query.personUsername || '');
    // A record is the teacher's by the account when both sides have one, else by the name in the timetable.
    const ofPerson = (rowName: string, usernames: Array<string | null | undefined> = []) =>
      (!name && !username) || (username && usernames.some(Boolean) ? usernames.includes(username) : rowName.split(' / ').includes(name));
    const lessons = activity.lessonActivities.filter((row) => ofPerson(row.teacher, row.teacherUsernames));
    const grades = activity.gradingActivities.filter((row) => ofPerson(row.teacher, [row.teacherUsername]));
    const handovers = activity.handoverRequests.filter((row) => ofPerson(row.fromTeacher, [row.fromUsername]));
    const view = query.view === 'grades' || query.view === 'handovers' ? query.view : 'lessons';
    type Fields = { teacher: string; subject: string; student?: string; target?: string; courseTeam: string; date: string; grade?: number; text: string };
    const day = (value: unknown) => String(value || '').slice(0, 10);
    const words = (...values: unknown[]) => values.map((value) => String(value ?? '')).join(' ').toLocaleLowerCase('az');
    const rows: Array<{ row: unknown; fields: Fields; index: number }> = view === 'grades'
      ? grades.map((row, index) => {
        const fields = { teacher: row.teacher, subject: row.subject, student: row.studentName || `Kursant #${row.studentId}`, courseTeam: courseTeamLabel(row.course, row.team), date: day(row.date), grade: Number(row.grade) };
        return { row, index, fields: { ...fields, text: words(fields.teacher, fields.subject, fields.student, fields.courseTeam, fields.date, fields.date && formatDate(fields.date), fields.grade) } };
      })
      : view === 'handovers'
        ? handovers.map((row, index) => {
          const fields = { teacher: row.fromTeacher, subject: row.subject || '—', target: row.toTeacher || '—', courseTeam: courseTeamLabel(row.course, row.team), date: day(row.date || row.createdAt) };
          return { row, index, fields: { ...fields, text: words(fields.teacher, fields.subject, fields.target, fields.courseTeam, fields.date, fields.date && formatDate(fields.date), row.message, HANDOVER_STATUS_LABELS[row.status || ''] || row.status) } };
        })
        : lessons.map((row, index) => {
          const fields = { teacher: row.teacher, subject: row.subject, courseTeam: courseTeamLabel(row.course, row.team), date: day(row.date) };
          const journal = row.filled === null ? '—' : row.filled ? 'Yazılıb' : 'Yazılmayıb';
          return { row, index, fields: { ...fields, text: words(fields.teacher, fields.subject, fields.courseTeam, fields.date, fields.date && formatDate(fields.date), [row.startTime, row.endTime].filter(Boolean).join(' – '), row.room, journal) } };
        });
    const needle = String(query.q || '').trim().toLocaleLowerCase('az');
    const sortKey = (['teacher', 'subject', 'student', 'target', 'courseTeam', 'date', 'grade'] as const).find((key) => key === query.sort) || 'date';
    const direction = query.dir === 'asc' ? 1 : -1;
    const found = rows.filter((entry) => !needle || entry.fields.text.includes(needle)).sort((a, b) => {
      const left = a.fields[sortKey];
      const right = b.fields[sortKey];
      const order = typeof left === 'number' ? left - Number(right) : String(left || '').localeCompare(String(right || ''), 'az', { numeric: true });
      return order * direction || a.index - b.index;
    });
    const size = query.size === 'all' ? found.length || 1 : Math.min(500, Math.max(1, Number(query.size) || 25));
    const pages = Math.max(1, Math.ceil(found.length / size));
    const page = Math.min(pages, Math.max(1, Number(query.page) || 1));
    res.json({
      view,
      page,
      size,
      total: found.length,
      counts: { lessons: lessons.length, grades: grades.length, handovers: handovers.length },
      rows: found.slice((page - 1) * size, page * size).map((entry) => entry.row),
    });
  } catch (error) {
    console.error('Get teacher activity records error:', error);
    res.status(500).json({ error: 'Müəllim fəaliyyətinin qeydləri yüklənmədi' });
  }
}

function computeTeacherActivity(req: Request, db: ReturnType<typeof getDatabase>, data: KafedraData) {
  const { course, team, teacher, subject, dateFrom, dateTo } = req.query;
  const courseFilter = typeof course === 'string' && /^\d+$/.test(course) ? Number(course) : null;
  const teamFilter = typeof team === 'string' && /^\d+$/.test(team) ? Number(team) : null;
  const teacherFilter = typeof teacher === 'string' ? teacher.trim().toLocaleLowerCase('az') : '';
  const subjectFilter = typeof subject === 'string' ? normalizeFilterValue(subject) : '';
  const dateFromFilter = typeof dateFrom === 'string' && dateFrom.trim() ? dateFrom.trim() : '';
  const dateToFilter = typeof dateTo === 'string' && dateTo.trim() ? dateTo.trim() : '';
  const directory = buildTeacherDirectory(db);
  const studentMap = new Map<number, Student>((data.students || []).map((student) => [Number(student.id), student]));
  const allStudentMap = new Map<number, Student>((db.students || []).map((student: any) => [Number(student.id), student as Student]));

  const inDateRange = (value: string | null | undefined) => {
    if (!value) return true;
    const datePart = String(value).slice(0, 10);
    if (dateFromFilter && datePart < dateFromFilter) return false;
    if (dateToFilter && datePart > dateToFilter) return false;
    return true;
  };
  const matchesPeople = (people: PersonRef[]) =>
    !teacherFilter || people.some((person) =>
      person.name.toLocaleLowerCase('az').includes(teacherFilter) ||
      String(person.username || '').toLocaleLowerCase('az').includes(teacherFilter)
    );

  const lessonActivities = [...(data.schedule || [])]
    .map((item) => ({ item, people: directory.lessonTeachers(item) }))
    .filter(({ item, people }) => {
      if (courseFilter !== null && Number(item.course) !== courseFilter) return false;
      if (teamFilter !== null && Number(item.team) !== teamFilter) return false;
      if (!matchesPeople(people)) return false;
      if (subjectFilter && !normalizeFilterValue(item.subject).includes(subjectFilter)) return false;
      if (!inDateRange(item.date)) return false;
      return true;
    })
    .sort((a, b) => newestFirst(a.item.date, b.item.date));

  // Each course's lesson grades under the same filters whoever gave them: the average a teacher's
  // own grades are read against. Free work has its own scoring and stays out.
  const courseGrades = new Map<number, { sum: number; count: number }>();
  // The cheap checks run first, so the teacher is resolved only for the grades that remain.
  const gradingActivities = (data.grades || [])
    .flatMap((item) => {
      const { course: gradeCourse, team: gradeTeam } = recordCourseTeam(item, allStudentMap.get(Number(item.studentId)));
      if (courseFilter !== null && gradeCourse !== courseFilter) return [];
      if (teamFilter !== null && gradeTeam !== teamFilter) return [];
      if (subjectFilter && !normalizeFilterValue(item.subject).includes(subjectFilter)) return [];
      if (!inDateRange(item.date)) return [];
      const value = Number(item.grade);
      const lessonGrade = !isFreeWorkGrade(item) && item.grade !== null && item.grade !== '' && Number.isFinite(value);
      if (lessonGrade) {
        const total = courseGrades.get(gradeCourse) || { sum: 0, count: 0 };
        total.sum += value;
        total.count += 1;
        courseGrades.set(gradeCourse, total);
      }
      const person = directory.author(item);
      if (!matchesPeople([person])) return [];
      return [{ item, gradeCourse, gradeTeam, person, lessonGrade, value }];
    })
    .sort((a, b) => newestFirst(a.item.date, b.item.date));

  const handoverRequests = (data.requests || [])
    // Hand-overs by their type: a correction whose message happens to say "təhvil" is not one.
    .filter((item: any) => isReplacementRequest(item))
    .map((item: any) => {
      // The substitute's account by id (then login), else the name the request carries.
      const targetName = item.targetTeacherName || extractTargetTeacher(item.message || '');
      const named = item.targetTeacherId || item.targetTeacherUsername || targetName;
      return {
        item,
        from: directory.author(item, item.teacherName),
        to: named ? directory.author({ createdById: item.targetTeacherId, createdByUsername: item.targetTeacherUsername }, targetName || '') : null,
      };
    })
    .filter(({ item, from }) => {
      const requestCourse = parseFirstNumber(item.course);
      const requestTeam = parseFirstNumber(item.team);
      if (courseFilter !== null && requestCourse !== courseFilter) return false;
      if (teamFilter !== null && requestTeam !== teamFilter) return false;
      if (!matchesPeople([from])) return false;
      if (subjectFilter && !normalizeFilterValue(item.subject).includes(subjectFilter)) return false;
      if (!inDateRange(item.date || item.createdAt)) return false;
      return true;
    })
    .sort((a: any, b: any) => newestFirst(a.item.createdAt, b.item.createdAt));

  // A lesson before today is due its journal; today's may still be going on (the warnings' rule).
  // Before the journal's first day lessons were written on paper: due nothing either.
  const today = academyDay(new Date());
  const dueFrom = journalDueFrom('');
  const journalFrom = lessonActivities.reduce((first, { item }) => {
    const day = String(item.date || '').slice(0, 10);
    return day && (!first || day < first) ? day : first;
  }, '');
  const journalRecords = lessonRecordsIndex(db, { from: journalFrom, to: today });
  const lessonRows = lessonActivities.map((entry) => {
    const day = String(entry.item.date || '').slice(0, 10);
    return { ...entry, filled: day && day < today && day >= dueFrom ? journalRecords.hasRecords(entry.item) : null };
  });

  type Bucket = {
    teacher: string;
    username: string | null;
    kafedra: string | null;
    // The kafedras the timetable gives the teacher's lessons, for a teacher without an account.
    lessonKafedras: Map<string, number>;
    lessonCount: number;
    heldLessons: number;
    filledLessons: number;
    gradeCount: number;
    lessonGrades: number;
    gradeSum: number;
    // Lesson grades by value, 0 to 10.
    distribution: number[];
    gradesByCourse: Map<number, number>;
    handoverCount: number;
    subjects: Set<string>;
  };
  const teacherSummaryMap = new Map<string, Bucket>();
  const bucketFor = (person: PersonRef) => {
    const current = teacherSummaryMap.get(person.key) || {
      teacher: person.name,
      username: person.username,
      kafedra: person.kafedra || null,
      lessonKafedras: new Map<string, number>(),
      lessonCount: 0,
      heldLessons: 0,
      filledLessons: 0,
      gradeCount: 0,
      lessonGrades: 0,
      gradeSum: 0,
      distribution: Array.from({ length: 11 }, () => 0),
      gradesByCourse: new Map<number, number>(),
      handoverCount: 0,
      subjects: new Set<string>(),
    };
    teacherSummaryMap.set(person.key, current);
    return current;
  };

  for (const { item, people, filled } of lessonRows) {
    for (const person of people) {
      const bucket = bucketFor(person);
      bucket.lessonCount += 1;
      if (filled !== null) {
        bucket.heldLessons += 1;
        if (filled) bucket.filledLessons += 1;
      }
      const kafedra = String(item.kafedra || '').trim();
      if (kafedra) bucket.lessonKafedras.set(kafedra, (bucket.lessonKafedras.get(kafedra) || 0) + 1);
      if (item.subject) bucket.subjects.add(String(item.subject));
    }
  }

  for (const { item, person, lessonGrade, value, gradeCourse } of gradingActivities) {
    const bucket = bucketFor(person);
    bucket.gradeCount += 1;
    if (lessonGrade) {
      bucket.lessonGrades += 1;
      bucket.gradeSum += value;
      bucket.distribution[Math.min(10, Math.max(0, Math.round(value)))] += 1;
      bucket.gradesByCourse.set(gradeCourse, (bucket.gradesByCourse.get(gradeCourse) || 0) + 1);
    }
    if (item.subject) bucket.subjects.add(String(item.subject));
  }

  for (const { item, from } of handoverRequests) {
    const bucket = bucketFor(from);
    bucket.handoverCount += 1;
    if (item.subject) bucket.subjects.add(String(item.subject));
  }

  // The teacher's own load whatever the filters: this teaching week (from Monday; on a Sunday the
  // week ahead) and the semester's lessons, held and in all.
  const nowTime = academyTime(new Date());
  const todayNoon = new Date(`${today}T12:00:00Z`);
  const weekday = todayNoon.getUTCDay();
  const shiftDay = (days: number) => new Date(todayNoon.getTime() + days * 86400000).toISOString().slice(0, 10);
  const weekStart = shiftDay(weekday === 0 ? 1 : 1 - weekday);
  const weekEnd = shiftDay((weekday === 0 ? 1 : 1 - weekday) + 6);
  const semester = currentSemesterRange(todayNoon);
  // A lecture read to several platoons at once is one lesson of the teacher's load.
  const loads = new Map<string, { week: number; semester: number; semesterHeld: number; platoons: Set<string>; sessions: Set<string> }>();
  for (const lesson of data.schedule || []) {
    const day = String(lesson.date || '').slice(0, 10);
    if (!day || day < semester.startDate || day > semester.endDate) continue;
    const held = day < today || (day === today && Boolean(lesson.endTime) && String(lesson.endTime) <= nowTime);
    const session = `${day}|${lesson.startTime || ''}|${String(lesson.subject || '').trim()}`;
    for (const person of directory.lessonTeachers(lesson)) {
      if (!teacherSummaryMap.has(person.key)) continue;
      const load = loads.get(person.key) || { week: 0, semester: 0, semesterHeld: 0, platoons: new Set<string>(), sessions: new Set<string>() };
      loads.set(person.key, load);
      load.platoons.add(`${lesson.course}/${lesson.team}`);
      if (load.sessions.has(session)) continue;
      load.sessions.add(session);
      load.semester += 1;
      if (held) load.semesterHeld += 1;
      if (day >= weekStart && day <= weekEnd) load.week += 1;
    }
  }

  const tenths = (value: number) => Math.round(value * 10) / 10;
  const mostLessons = (counts: Map<string, number>) => [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'az'))[0]?.[0] || null;
  const teacherSummary = [...teacherSummaryMap.entries()]
    .map(([key, stats]) => {
      // The courses' averages weighed by how many grades the teacher gave in each.
      let weighed = 0;
      let weights = 0;
      for (const [gradeCourse, given] of stats.gradesByCourse) {
        const total = courseGrades.get(gradeCourse);
        if (!total?.count) continue;
        weighed += (total.sum / total.count) * given;
        weights += given;
      }
      const load = loads.get(key);
      return {
        teacher: stats.teacher,
        username: stats.username,
        kafedra: stats.kafedra || mostLessons(stats.lessonKafedras),
        lessonCount: stats.lessonCount,
        heldLessons: stats.heldLessons,
        filledLessons: stats.filledLessons,
        gradeCount: stats.gradeCount,
        lessonGradeCount: stats.lessonGrades,
        gradeAverage: stats.lessonGrades ? tenths(stats.gradeSum / stats.lessonGrades) : null,
        courseAverage: weights ? tenths(weighed / weights) : null,
        gradeDistribution: stats.distribution,
        handoverCount: stats.handoverCount,
        subjects: [...stats.subjects],
        load: {
          week: load?.week || 0,
          semester: load?.semester || 0,
          semesterHeld: load?.semesterHeld || 0,
          platoons: [...(load?.platoons || [])].sort((a, b) => a.localeCompare(b, 'az', { numeric: true })),
        },
      };
    })
    .sort((a, b) => {
      const aTotal = a.lessonCount + a.gradeCount + a.handoverCount;
      const bTotal = b.lessonCount + b.gradeCount + b.handoverCount;
      return bTotal - aTotal || a.teacher.localeCompare(b.teacher, 'az');
    });

  // The kafedras of the teachers above, with their journals and grades together.
  const NO_KAFEDRA = 'Kafedra göstərilməyib';
  const kafedras = new Map<string, { kafedra: string; teachers: number; lessonCount: number; heldLessons: number; filledLessons: number; gradeCount: number; lessonGradeCount: number; gradeSum: number }>();
  for (const row of teacherSummary) {
    const name = row.kafedra || NO_KAFEDRA;
    const entry = kafedras.get(name) || { kafedra: name, teachers: 0, lessonCount: 0, heldLessons: 0, filledLessons: 0, gradeCount: 0, lessonGradeCount: 0, gradeSum: 0 };
    entry.teachers += 1;
    entry.lessonCount += row.lessonCount;
    entry.heldLessons += row.heldLessons;
    entry.filledLessons += row.filledLessons;
    entry.gradeCount += row.gradeCount;
    entry.lessonGradeCount += row.lessonGradeCount;
    entry.gradeSum += (row.gradeAverage || 0) * row.lessonGradeCount;
    kafedras.set(name, entry);
  }
  const kafedraSummary = [...kafedras.values()]
    .map(({ gradeSum, ...entry }) => ({ ...entry, gradeAverage: entry.lessonGradeCount ? tenths(gradeSum / entry.lessonGradeCount) : null }))
    .sort((a, b) => a.kafedra.localeCompare(b.kafedra, 'az'));

  return {
    today,
    week: { startDate: weekStart, endDate: weekEnd },
    teacherSummary,
    kafedraSummary,
    lessonActivities: lessonRows.map(({ item, people, filled }) => ({
      teacher: people.map((person) => person.name).join(' / ') || item.teacher || 'Naməlum',
      teacherUsernames: people.flatMap((person) => person.username ? [person.username] : []),
      subject: item.subject || 'Naməlum',
      course: item.course,
      team: item.team,
      date: item.date || null,
      startTime: item.startTime || null,
      endTime: item.endTime || null,
      room: item.room || null,
      lessonKind: normalizeLessonKind(item.lessonKind) || null,
      // Whether the journal has records of the lesson's kind; null before the lesson's day is over.
      filled,
    })),
    gradingActivities: gradingActivities.map(({ item, gradeCourse, gradeTeam, person }) => ({
      course: Number.isFinite(gradeCourse) ? gradeCourse : null,
      team: Number.isFinite(gradeTeam) ? gradeTeam : null,
      teacher: person.name,
      teacherUsername: person.username,
      subject: item.subject || 'Naməlum',
      date: item.date || null,
      studentId: item.studentId,
      studentName: (() => {
        const student = studentMap.get(Number(item.studentId)) || allStudentMap.get(Number(item.studentId));
        return student ? `${student.surname} ${student.name}` : '';
      })(),
      grade: item.grade,
    })),
    handoverRequests: handoverRequests.map(({ item, from, to }: any) => ({
      requestId: item.id,
      fromTeacher: from.name,
      fromUsername: from.username,
      toTeacher: to?.name || null,
      subject: item.subject || null,
      course: item.course || null,
      team: item.team || null,
      date: item.date || null,
      status: item.status || null,
      createdAt: item.createdAt || null,
      message: item.message || '',
      requestType: item.requestType || null,
    })),
  };
}

export function getLessonOverviewStatistics(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const data = getKafedraData(req, db);

    if ('error' in data) {
      const err = data.error;
      return res.status(err.status).json({ error: err.message });
    }

    const lessons = [...(data.schedule || [])]
      .sort((a, b) => {
        const left = `${String(b.date || '')} ${String(b.startTime || '')}`;
        const right = `${String(a.date || '')} ${String(a.startTime || '')}`;
        return left.localeCompare(right);
      });

    const grades = Array.isArray(data.grades) ? data.grades : [];
    const attendance = Array.isArray(data.attendance) ? data.attendance : [];
    const requests = Array.isArray(data.requests) ? data.requests : [];
    const students = Array.isArray(data.students) ? data.students : [];

    const uniqueTeachers = new Set<string>();
    const uniqueSubjects = new Set<string>();
    const courseTeamStats = new Map<string, {
      course: number | null;
      team: number | null;
      lessonCount: number;
      gradeCount: number;
      attendanceCount: number;
      studentCount: number;
    }>();
    const subjectStats = new Map<string, {
      subject: string;
      lessonCount: number;
      gradeCount: number;
      attendanceCount: number;
      requestCount: number;
    }>();

    const studentMap = new Map<number, Student>(students.map((student) => [Number(student.id), student]));

    for (const student of students) {
      const course = Number(student.course);
      const team = Number(student.team);
      const key = `${course}-${team}`;
      const current = courseTeamStats.get(key) || {
        course: Number.isFinite(course) ? course : null,
        team: Number.isFinite(team) ? team : null,
        lessonCount: 0,
        gradeCount: 0,
        attendanceCount: 0,
        studentCount: 0,
      };
      current.studentCount += 1;
      courseTeamStats.set(key, current);
    }

    const directory = buildTeacherDirectory(db);
    for (const lesson of lessons) {
      const subject = String(lesson.subject || '').trim() || 'Naməlum fənn';
      const course = Number(lesson.course);
      const team = Number(lesson.team);
      const key = `${course}-${team}`;

      if (String(lesson.teacher || '').trim()) {
        directory.lessonTeachers(lesson).forEach((person) => uniqueTeachers.add(person.key));
      }
      if (subject) uniqueSubjects.add(subject);

      const currentCourseTeam = courseTeamStats.get(key) || {
        course: Number.isFinite(course) ? course : null,
        team: Number.isFinite(team) ? team : null,
        lessonCount: 0,
        gradeCount: 0,
        attendanceCount: 0,
        studentCount: 0,
      };
      currentCourseTeam.lessonCount += 1;
      courseTeamStats.set(key, currentCourseTeam);

      const currentSubject = subjectStats.get(subject) || {
        subject,
        lessonCount: 0,
        gradeCount: 0,
        attendanceCount: 0,
        requestCount: 0,
      };
      currentSubject.lessonCount += 1;
      subjectStats.set(subject, currentSubject);
    }

    for (const grade of grades) {
      const subject = String(grade.subject || '').trim() || 'Naməlum fənn';
      const course = Number(grade.courseId);
      const team = Number(grade.teamId);
      const fallbackStudent = studentMap.get(Number(grade.studentId));
      const resolvedCourse = Number.isFinite(course) ? course : Number(fallbackStudent?.course);
      const resolvedTeam = Number.isFinite(team) ? team : Number(fallbackStudent?.team);
      const key = `${resolvedCourse}-${resolvedTeam}`;

      const currentCourseTeam = courseTeamStats.get(key) || {
        course: Number.isFinite(resolvedCourse) ? resolvedCourse : null,
        team: Number.isFinite(resolvedTeam) ? resolvedTeam : null,
        lessonCount: 0,
        gradeCount: 0,
        attendanceCount: 0,
        studentCount: 0,
      };
      currentCourseTeam.gradeCount += 1;
      courseTeamStats.set(key, currentCourseTeam);

      const currentSubject = subjectStats.get(subject) || {
        subject,
        lessonCount: 0,
        gradeCount: 0,
        attendanceCount: 0,
        requestCount: 0,
      };
      currentSubject.gradeCount += 1;
      subjectStats.set(subject, currentSubject);
    }

    for (const item of attendance) {
      const subject = String(item.subject || '').trim() || 'Naməlum fənn';
      const { course: resolvedCourse, team: resolvedTeam } = recordCourseTeam(item, studentMap.get(Number(item.studentId)));
      const key = `${resolvedCourse}-${resolvedTeam}`;

      const currentCourseTeam = courseTeamStats.get(key) || {
        course: Number.isFinite(resolvedCourse) ? resolvedCourse : null,
        team: Number.isFinite(resolvedTeam) ? resolvedTeam : null,
        lessonCount: 0,
        gradeCount: 0,
        attendanceCount: 0,
        studentCount: 0,
      };
      currentCourseTeam.attendanceCount += 1;
      courseTeamStats.set(key, currentCourseTeam);

      const currentSubject = subjectStats.get(subject) || {
        subject,
        lessonCount: 0,
        gradeCount: 0,
        attendanceCount: 0,
        requestCount: 0,
      };
      currentSubject.attendanceCount += 1;
      subjectStats.set(subject, currentSubject);
    }

    for (const request of requests) {
      const subject = String(request.subject || '').trim();
      if (!subject) continue;
      const currentSubject = subjectStats.get(subject) || {
        subject,
        lessonCount: 0,
        gradeCount: 0,
        attendanceCount: 0,
        requestCount: 0,
      };
      currentSubject.requestCount += 1;
      subjectStats.set(subject, currentSubject);
    }

    // Grades store the teacher's username while lessons store schedule text ("Əliyev R."), so they
    // are matched by lesson (course, team, subject, date). Both are counted once into a lookup table
    // instead of scanning every grade and attendance record for each lesson.
    const lessonKey = (course: number, team: number, subject: unknown, date: unknown) =>
      Number.isNaN(course) || Number.isNaN(team)
        ? null
        : `${course}\u0000${team}\u0000${String(date || '').slice(0, 10)}\u0000${String(subject || '').trim()}`;
    const countByLesson = (counts: Map<string, number>, key: string | null) => {
      if (key !== null) counts.set(key, (counts.get(key) || 0) + 1);
    };
    const gradeCountByLesson = new Map<string, number>();
    for (const grade of grades) {
      countByLesson(gradeCountByLesson, lessonKey(Number(grade.courseId), Number(grade.teamId), grade.subject, grade.date));
    }
    const attendanceCountByLesson = new Map<string, number>();
    for (const item of attendance) {
      const recordTeam = recordCourseTeam(item, studentMap.get(Number(item.studentId)));
      countByLesson(attendanceCountByLesson, lessonKey(recordTeam.course, recordTeam.team, item.subject, item.date));
    }

    // Whether each held lesson's journal has records of its kind: the same rule as the warnings and
    // the home page (a lecture's attendance does not fill the seminar of that day).
    const today = academyDay(new Date());
    const journalRecords = lessonRecordsIndex(db, { from: '', to: today });
    const recentLessons = lessons.map((lesson, index) => {
      const course = Number(lesson.course);
      const team = Number(lesson.team);
      const subject = String(lesson.subject || '').trim();
      const teacher = String(lesson.teacher || '').trim()
        ? directory.lessonTeachers(lesson).map((person) => person.name).join(' / ')
        : 'Naməlum';
      const date = String(lesson.date || '').slice(0, 10);
      const key = lessonKey(course, team, subject, date);

      return {
        id: String(lesson.id || `${date}-${course}-${team}-${subject}-${index}`),
        subject: subject || 'Naməlum fənn',
        teacher,
        course: Number.isFinite(course) ? course : null,
        team: Number.isFinite(team) ? team : null,
        date: date || null,
        startTime: lesson.startTime || null,
        endTime: lesson.endTime || null,
        room: lesson.room || null,
        gradeCount: key === null ? 0 : gradeCountByLesson.get(key) || 0,
        attendanceCount: key === null ? 0 : attendanceCountByLesson.get(key) || 0,
        lessonKind: normalizeLessonKind(lesson.lessonKind) || null,
        // Null before the journal's first day: written on paper, neither filled nor missing.
        filled: date && date < journalDueFrom('') ? null : Boolean(date) && date <= today && journalRecords.hasRecords(lesson),
      };
    });

    const subjectBreakdown = [...subjectStats.values()]
      .sort((a, b) => {
        const left = b.lessonCount + b.gradeCount + b.attendanceCount + b.requestCount;
        const right = a.lessonCount + a.gradeCount + a.attendanceCount + a.requestCount;
        return left - right;
      });

    const courseTeamBreakdown = [...courseTeamStats.values()]
      .filter((item) => item.course !== null && item.team !== null)
      .sort((a, b) => {
        const left = b.lessonCount + b.gradeCount + b.attendanceCount + b.studentCount;
        const right = a.lessonCount + a.gradeCount + a.attendanceCount + a.studentCount;
        return left - right;
      });

    return res.json({
      overview: {
        scheduledLessonCount: lessons.length,
        uniqueTeacherCount: uniqueTeachers.size,
        uniqueSubjectCount: uniqueSubjects.size,
        gradeRecordCount: grades.length,
        attendanceRecordCount: attendance.length,
        requestCount: requests.length,
        studentCount: students.length,
      },
      recentLessons,
      subjectBreakdown,
      courseTeamBreakdown,
    });
  } catch (error) {
    console.error('Get lesson overview statistics error:', error);
    return res.status(500).json({ error: 'Dərs icmalı yüklənərkən xəta baş verdi' });
  }
}

export async function exportToPDF(req: Request, res: Response) {
  try {
    const { course, team, snapshotId } = req.query;
    const db = getDatabase();
    const data = getKafedraData(req, db);
    if ('error' in data) {
      const err = data.error;
      return res.status(err.status).json({ error: err.message });
    }
    const selectedSnapshot = getSelectedAIReportSnapshot(db, snapshotId, data.viewer);

    if (selectedSnapshot) {
      const doc = new jsPDF();
      usePdfFont(doc);
      appendAIReportToPDF(doc, selectedSnapshot);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="ai-hesabat.pdf"');
      return res.send(toBinaryBody(doc.output('arraybuffer')));
    }

    const exportData = buildJournalExportSections({ ...data, directory: buildTeacherDirectory(db) }, { course, team });

    // The embedded font draws ə, ş, ğ, ı, İ; jsPDF's own Helvetica cannot.
    const doc = new jsPDF();
    usePdfFont(doc);
    const scope = exportScopeLabel(data.viewer, course, team);

    doc.setFontSize(16);
    doc.text('Elektron jurnal hesabatı', 14, 15);

    doc.setFontSize(10);
    doc.text(`${scope} — ${formatDate(new Date())}`, 14, 23);
    doc.text(
      `Kursant: ${exportData.students.length}   Qiymət: ${exportData.grades.length}   Davamiyyət: ${exportData.attendance.length}`,
      14,
      29
    );

    let tableY = 37;
    tableY = appendPdfTable(doc, 'Kursantlar', exportData.pdfTables.students, [
      { header: 'Ad', dataKey: 'ad' },
      { header: 'Soyad', dataKey: 'soyad' },
      { header: 'Kurs', dataKey: 'kurs' },
      { header: 'Taqım', dataKey: 'taqim' },
      { header: 'Vəsiqə', dataKey: 'nomre' },
      { header: 'Qiymət sayı', dataKey: 'qiymetSayi' },
      { header: 'Orta', dataKey: 'ortaQiymet' },
      { header: 'Davamiyyət', dataKey: 'davamiyyetSayi' },
    ], tableY);
    tableY = appendPdfTable(doc, 'Fənn üzrə qiymət xülasəsi', exportData.pdfTables.subjects, [
      { header: 'Fənn', dataKey: 'fenn' },
      { header: 'Qiymət sayı', dataKey: 'qiymetSayi' },
      { header: 'Orta', dataKey: 'ortaQiymet' },
    ], tableY);
    tableY = appendPdfTable(doc, 'Davamiyyət statusları', exportData.pdfTables.attendanceStatuses, [
      { header: 'Status', dataKey: 'status' },
      { header: 'Say', dataKey: 'say' },
    ], tableY);
    tableY = appendPdfTable(doc, 'Bütün qiymət qeydləri', exportData.pdfTables.grades, [
      { header: 'Tarix', dataKey: 'tarix' },
      { header: 'Kursant', dataKey: 'kursant' },
      { header: 'Fənn', dataKey: 'fenn' },
      { header: 'Qiymət', dataKey: 'qiymet' },
      { header: 'Müəllim', dataKey: 'muellim' },
    ], tableY);
    appendPdfTable(doc, 'Bütün davamiyyət qeydləri', exportData.pdfTables.attendance, [
      { header: 'Tarix', dataKey: 'tarix' },
      { header: 'Kursant', dataKey: 'kursant' },
      { header: 'Fənn', dataKey: 'fenn' },
      { header: 'Status', dataKey: 'status' },
      { header: 'Müəllim', dataKey: 'muellim' },
    ], tableY);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="jurnal-hesabati.pdf"'
    );
    res.send(toBinaryBody(doc.output('arraybuffer')));
  } catch (error) {
    console.error('Export PDF error:', error);
    res.status(500).json({ error: 'PDF ixracı zamanı xəta baş verdi' });
  }
}

export function exportToCsv(req: Request, res: Response) {
  try {
    const { course, team, snapshotId } = req.query;
    const db = getDatabase();
    const data = getKafedraData(req, db);
    if ('error' in data) {
      const err = data.error;
      return res.status(err.status).json({ error: err.message });
    }
    const selectedSnapshot = getSelectedAIReportSnapshot(db, snapshotId, data.viewer);

    if (selectedSnapshot) {
      const lines: string[] = [];
      appendAIReportToCsv(lines, selectedSnapshot);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="ai-hesabat.csv"');
      return res.send(`\uFEFF${lines.join('\r\n')}`);
    }

    const exportData = buildJournalExportSections({ ...data, directory: buildTeacherDirectory(db) }, { course, team });

    const lines: string[] = [];
    for (const section of exportData.csvSections) {
      appendSectionCsv(lines, section.title, section.rows);
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="jurnal-hesabati.csv"'
    );
    res.send(`\uFEFF${lines.join('\r\n')}`);
  } catch (error) {
    console.error('Export CSV error:', error);
    res.status(500).json({ error: 'CSV ixracı zamanı xəta baş verdi' });
  }
}

// The same data as an Excel workbook: one sheet per section.
export async function exportToExcel(req: Request, res: Response) {
  try {
    const { course, team, snapshotId } = req.query;
    const db = getDatabase();
    const data = getKafedraData(req, db);
    if ('error' in data) {
      const err = data.error;
      return res.status(err.status).json({ error: err.message });
    }
    const selectedSnapshot = getSelectedAIReportSnapshot(db, snapshotId, data.viewer);
    let sheets: XlsxSheet[];
    let filename: string;
    if (selectedSnapshot) {
      sheets = buildAIReportSheets(selectedSnapshot);
      filename = 'ai-hesabat.xlsx';
    } else {
      const exportData = buildJournalExportSections({ ...data, directory: buildTeacherDirectory(db) }, { course, team });
      sheets = journalExportSheets(exportData, exportScopeLabel(data.viewer, course, team));
      filename = 'jurnal-hesabati.xlsx';
    }
    const workbook = await buildXlsx(sheets);
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(toBinaryBody(workbook.buffer.slice(workbook.byteOffset, workbook.byteOffset + workbook.byteLength) as ArrayBuffer));
  } catch (error) {
    console.error('Export Excel error:', error);
    res.status(500).json({ error: 'Excel ixracı zamanı xəta baş verdi' });
  }
}

// A school year at most: the overview asks for a week, a month or a semester.
const GRADE_OVERVIEW_MAX_DAYS = 370;

/**
 * A course's journal grades over a date range (free work apart, the extract's rule) summed up week
 * by week, platoon by platoon and subject by subject: the grades' overview builds its heatmap, its
 * weekly trends and its platoon comparison from these rows. A row is
 * [week index, platoon, subject index, grades, their sum, 0–4, 5–6, 7–8, 9–10].
 */
export function getGradeOverviewStatistics(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const data = getKafedraData(req, db);
    if ('error' in data) return res.status(data.error.status).json({ error: data.error.message });

    const course = Number(req.query.course);
    const from = String(req.query.dateFrom || '');
    const to = String(req.query.dateTo || '');
    if (to < from) return res.status(400).json({ error: 'Bitmə tarixi başlanğıc tarixindən əvvəl ola bilməz' });
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > GRADE_OVERVIEW_MAX_DAYS) {
      return res.status(400).json({ error: `Tarix aralığı ${GRADE_OVERVIEW_MAX_DAYS} gündən uzun ola bilməz` });
    }

    const studentById = new Map<number, Student>(data.students.map((student: Student) => [Number(student.id), student]));
    // The Monday of a day's week, worked out once per day.
    const mondays = new Map<string, string>();
    const mondayOf = (day: string) => {
      let monday = mondays.get(day);
      if (monday === undefined) {
        const date = new Date(`${day}T00:00:00Z`);
        monday = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
        mondays.set(day, monday);
      }
      return monday;
    };
    const totals = new Map<string, { week: string; team: number; subject: string; values: number[] }>();
    for (const grade of data.grades) {
      if (isFreeWorkGrade(grade)) continue;
      const day = String(grade.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < from || day > to) continue;
      const place = recordCourseTeam(grade, studentById.get(Number(grade.studentId)));
      if (place.course !== course || !Number.isFinite(place.team)) continue;
      const value = Number(grade.grade);
      if (grade.grade === null || grade.grade === '' || !Number.isFinite(value)) continue;
      const week = mondayOf(day);
      const subject = String(grade.subject || '').trim() || 'Naməlum fənn';
      const key = `${week}|${place.team}|${subject}`;
      // count, sum, then the four bands of the 10-point scale.
      const entry = totals.get(key) || { week, team: place.team, subject, values: [0, 0, 0, 0, 0, 0] };
      const band = 2 + gradeBandIndex(value);
      entry.values[0] += 1;
      entry.values[1] += value;
      entry.values[band] += 1;
      totals.set(key, entry);
    }

    const weeks = [...new Set([...totals.values()].map((entry) => entry.week))].sort();
    const subjects = [...new Set([...totals.values()].map((entry) => entry.subject))].sort((a, b) => a.localeCompare(b, 'az'));
    const weekIndex = new Map(weeks.map((week, index) => [week, index]));
    const subjectIndex = new Map(subjects.map((subject, index) => [subject, index]));
    const teams = [...new Set(data.students.filter((student: Student) => Number(student.course) === course).map((student: Student) => Number(student.team)))]
      .filter(Number.isFinite)
      .sort((a, b) => a - b);

    return res.json({
      course,
      range: { startDate: from, endDate: to },
      weeks,
      subjects,
      teams,
      rows: [...totals.values()].map((entry) => [weekIndex.get(entry.week), entry.team, subjectIndex.get(entry.subject), ...entry.values]),
    });
  } catch (error) {
    console.error('Grade overview error:', error);
    return res.status(500).json({ error: 'Qiymətlərin icmalı yüklənmədi' });
  }
}

/**
 * A course's free works summed up for the free-work overview: by platoon and subject the works, the
 * sum of their scores, the cadets who handed one in and the scores by band (a cell is [platoon,
 * subject index, works, sum, cadets, 0–4, 5–6, 7–8, 9–10]); the platoons' cadets; how often each
 * question of a subject's works was answered right; and the cadets who have not handed in a work
 * of a subject their platoon was given (a subject nobody in the platoon has a work in is not given).
 */
export function getFreeWorkSummaryStatistics(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const data = getKafedraData(req, db);
    if ('error' in data) return res.status(data.error.status).json({ error: data.error.message });

    const course = Number(req.query.course);
    const studentById = new Map<number, Student>(data.students.map((student: Student) => [Number(student.id), student]));
    const cadets = data.students.filter((student: Student) => Number(student.course) === course);
    const cells = new Map<string, { team: number; subject: string; works: number; sum: number; cadets: Set<number>; bands: number[] }>();
    const questions = new Map<string, { works: number; right: number[] }>();
    const handed = new Map<number, Set<string>>();
    for (const grade of data.grades) {
      if (!isFreeWorkGrade(grade)) continue;
      const studentId = Number(grade.studentId);
      const place = recordCourseTeam(grade, studentById.get(studentId));
      if (place.course !== course || !Number.isFinite(place.team)) continue;
      const value = Number(grade.grade);
      if (!Number.isFinite(value)) continue;
      const subject = String(grade.subject || '').trim() || 'Naməlum fənn';
      const key = `${place.team}|${subject}`;
      const cell = cells.get(key) || { team: place.team, subject, works: 0, sum: 0, cadets: new Set<number>(), bands: [0, 0, 0, 0] };
      cell.works += 1;
      cell.sum += value;
      cell.cadets.add(studentId);
      const rounded = Math.round(value);
      cell.bands[gradeBandIndex(rounded)] += 1;
      cells.set(key, cell);
      const answers = Array.isArray(grade?.note?.answers) ? grade.note.answers : [];
      if (answers.length) {
        const item = questions.get(subject) || { works: 0, right: [] };
        item.works += 1;
        answers.forEach((answer: unknown, index: number) => {
          item.right[index] = (item.right[index] || 0) + (Number(answer) > 0 ? 1 : 0);
        });
        questions.set(subject, item);
      }
      handed.set(studentId, (handed.get(studentId) || new Set<string>()).add(subject));
    }

    const subjects = [...new Set([...cells.values()].map((cell) => cell.subject))].sort((a, b) => a.localeCompare(b, 'az'));
    const subjectIndex = new Map(subjects.map((subject, index) => [subject, index]));
    const given = new Map<number, string[]>();
    for (const cell of cells.values()) given.set(cell.team, [...(given.get(cell.team) || []), cell.subject]);
    const cadetsByTeam: Record<string, number> = {};
    cadets.forEach((student: Student) => {
      cadetsByTeam[String(student.team)] = (cadetsByTeam[String(student.team)] || 0) + 1;
    });
    const missing = cadets
      .map((student: Student) => {
        const own = handed.get(Number(student.id)) || new Set<string>();
        const notHanded = (given.get(Number(student.team)) || []).filter((subject) => !own.has(subject)).sort((a, b) => a.localeCompare(b, 'az'));
        return { studentId: Number(student.id), studentName: `${student.surname} ${student.name}`, studentNumber: student.studentNumber || '', team: Number(student.team), subjects: notHanded };
      })
      .filter((row) => row.subjects.length > 0)
      .sort((left, right) => right.subjects.length - left.subjects.length || left.team - right.team || left.studentName.localeCompare(right.studentName, 'az'));

    return res.json({
      course,
      subjects,
      teams: Object.keys(cadetsByTeam).map(Number).sort((a, b) => a - b),
      cadets: cadetsByTeam,
      cells: [...cells.values()].map((cell) => [cell.team, subjectIndex.get(cell.subject), cell.works, cell.sum, cell.cadets.size, ...cell.bands]),
      questions: [...questions.entries()].map(([subject, item]) => ({ subject, works: item.works, right: Array.from({ length: item.right.length }, (_, index) => item.right[index] || 0) })).sort((a, b) => a.subject.localeCompare(b.subject, 'az')),
      missingCadets: missing.length,
      missing: missing.slice(0, 60),
    });
  } catch (error) {
    console.error('Free work summary error:', error);
    return res.status(500).json({ error: 'Sərbəst işlərin icmalı yüklənmədi' });
  }
}

// The statuses of an attendance row in the order of the overview's counts.
const ATTENDANCE_STATUSES = ['İştirak edir', 'Qayıb', 'Xəstə', 'Ezamiyyət', 'Məzuniyyət', 'Xidmət'];

/**
 * A course's attendance over a date range summed up week by week, platoon by platoon and subject by
 * subject, for the attendance overview's heatmap, weekly trend and platoons. A row is [week index,
 * platoon, subject index, rows, present, qayıb, xəstə, ezamiyyət, məzuniyyət, xidmət]; a row of
 * another status counts in the rows only. With them, the cadets most often qayıb.
 */
export function getAttendanceOverviewStatistics(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const data = getKafedraData(req, db);
    if ('error' in data) return res.status(data.error.status).json({ error: data.error.message });

    const course = Number(req.query.course);
    const from = String(req.query.dateFrom || '');
    const to = String(req.query.dateTo || '');
    if (to < from) return res.status(400).json({ error: 'Bitmə tarixi başlanğıc tarixindən əvvəl ola bilməz' });
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > GRADE_OVERVIEW_MAX_DAYS) {
      return res.status(400).json({ error: `Tarix aralığı ${GRADE_OVERVIEW_MAX_DAYS} gündən uzun ola bilməz` });
    }

    const studentById = new Map<number, Student>(data.students.map((student: Student) => [Number(student.id), student]));
    // The Monday of a day's week, worked out once per day.
    const mondays = new Map<string, string>();
    const mondayOf = (day: string) => {
      let monday = mondays.get(day);
      if (monday === undefined) {
        const date = new Date(`${day}T00:00:00Z`);
        monday = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
        mondays.set(day, monday);
      }
      return monday;
    };
    const totals = new Map<string, { week: string; team: number; subject: string; values: number[] }>();
    const byStudent = new Map<number, { team: number; total: number; absent: number; excused: number }>();
    for (const record of data.attendance) {
      const day = String(record.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < from || day > to) continue;
      const place = recordCourseTeam(record, studentById.get(Number(record.studentId)));
      if (place.course !== course || !Number.isFinite(place.team)) continue;
      const status = ATTENDANCE_STATUSES.indexOf(normalizeAttendanceStatus(record.status));
      const week = mondayOf(day);
      const subject = String(record.subject || '').trim() || 'Naməlum fənn';
      const key = `${week}|${place.team}|${subject}`;
      const entry = totals.get(key) || { week, team: place.team, subject, values: [0, 0, 0, 0, 0, 0, 0] };
      entry.values[0] += 1;
      if (status >= 0) entry.values[1 + status] += 1;
      totals.set(key, entry);
      const studentId = Number(record.studentId);
      const cadet = byStudent.get(studentId) || { team: place.team, total: 0, absent: 0, excused: 0 };
      cadet.total += 1;
      if (status === 1) cadet.absent += 1;
      else if (status > 1) cadet.excused += 1;
      byStudent.set(studentId, cadet);
    }

    const weeks = [...new Set([...totals.values()].map((entry) => entry.week))].sort();
    const subjects = [...new Set([...totals.values()].map((entry) => entry.subject))].sort((a, b) => a.localeCompare(b, 'az'));
    const weekIndex = new Map(weeks.map((week, index) => [week, index]));
    const subjectIndex = new Map(subjects.map((subject, index) => [subject, index]));
    const teams = [...new Set(data.students.filter((student: Student) => Number(student.course) === course).map((student: Student) => Number(student.team)))]
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const absentees = [...byStudent.entries()]
      .filter(([, cadet]) => cadet.absent > 0)
      .sort((left, right) => right[1].absent - left[1].absent || right[1].excused - left[1].excused || left[0] - right[0])
      .slice(0, 12)
      .map(([studentId, cadet]) => {
        const student = studentById.get(studentId);
        return {
          studentId,
          studentName: student ? `${student.surname} ${student.name}` : `ID ${studentId}`,
          studentNumber: student?.studentNumber || '',
          team: cadet.team,
          total: cadet.total,
          absent: cadet.absent,
          excused: cadet.excused,
        };
      });

    return res.json({
      course,
      range: { startDate: from, endDate: to },
      weeks,
      subjects,
      teams,
      rows: [...totals.values()].map((entry) => [weekIndex.get(entry.week), entry.team, subjectIndex.get(entry.subject), ...entry.values]),
      absentees,
    });
  } catch (error) {
    console.error('Attendance overview error:', error);
    return res.status(500).json({ error: 'Davamiyyətin icmalı yüklənmədi' });
  }
}

// A week of lessons at most, with room for a month: the timetable asks for the day or the week it shows.
const LESSON_STATUS_MAX_DAYS = 62;

/**
 * Whether each held lesson of a date range has journal records of its kind, for the timetable's
 * day and week views: the rule of the warnings and the lesson overview. Lessons after today are
 * left out, nothing is due for them yet; today's are included, so a lesson written at once shows so.
 */
export function getLessonStatusStatistics(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
    if (!viewer) return res.status(403).json({ error: 'Müəllim tapılmadı' });
    if (!viewer.isManager) return res.status(403).json({ error: 'Statistika yalnız admin və inspektor üçündür' });

    const from = String(req.query.dateFrom || '');
    const requestedTo = String(req.query.dateTo || '');
    if (requestedTo < from) return res.status(400).json({ error: 'Bitmə tarixi başlanğıc tarixindən əvvəl ola bilməz' });
    if ((Date.parse(requestedTo) - Date.parse(from)) / 86400000 > LESSON_STATUS_MAX_DAYS) {
      return res.status(400).json({ error: `Tarix aralığı ${LESSON_STATUS_MAX_DAYS} gündən uzun ola bilməz` });
    }

    const today = academyDay(new Date());
    const to = requestedTo < today ? requestedTo : today;
    // The lessons before the journal's first day carry no mark (written on paper).
    const dueFrom = journalDueFrom(from);
    const lessons: Array<{ id: string; filled: boolean }> = [];
    if (dueFrom <= to) {
      const records = lessonRecordsIndex(db, { from: dueFrom, to });
      for (const lesson of db.schedule || []) {
        const day = String(lesson?.date || '').slice(0, 10);
        if (!lesson?.id || day < dueFrom || day > to || !viewer.managesTeam(lesson.course, lesson.team)) continue;
        lessons.push({ id: String(lesson.id), filled: records.hasRecords(lesson) });
      }
    }
    return res.json({ today, lessons });
  } catch (error) {
    console.error('Lesson status error:', error);
    return res.status(500).json({ error: 'Jurnalların vəziyyəti yüklənmədi' });
  }
}

const TABLE_PDF_MAX_COLUMNS = 20;
const TABLE_PDF_MAX_ROWS = 5000;
const TABLE_PDF_MAX_TEXT = 500;

const tablePdfText = (value: unknown, maxLength = TABLE_PDF_MAX_TEXT) => {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
};

/**
 * Renders one on-screen extract table (title, columns, rows already filtered by the
 * viewer's own request) as a PDF with the embedded Azerbaijani-capable font. The
 * server only lays out what the client sends; it adds no data of its own.
 */
export function exportTablePdf(req: Request, res: Response) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const title = tablePdfText(body.title, 200).trim();
    const subtitle = tablePdfText(body.subtitle, 300).trim();
    const columns = Array.isArray(body.columns) ? body.columns : null;
    const rows = Array.isArray(body.rows) ? body.rows : null;

    if (!title || !columns || !rows) {
      return res.status(400).json({ error: 'Cədvəl məlumatı natamamdır' });
    }
    if (columns.length === 0 || columns.length > TABLE_PDF_MAX_COLUMNS) {
      return res.status(400).json({ error: `Sütun sayı 1-${TABLE_PDF_MAX_COLUMNS} arasında olmalıdır` });
    }
    if (rows.length > TABLE_PDF_MAX_ROWS) {
      return res.status(413).json({ error: `PDF üçün ən çox ${TABLE_PDF_MAX_ROWS} sətir göndərilə bilər` });
    }
    if (!rows.every((row: unknown) => Array.isArray(row))) {
      return res.status(400).json({ error: 'Cədvəl sətirləri düzgün deyil' });
    }

    // "week": a timetable week, the pairs down the side and the days across, on one landscape page.
    if (body.layout !== undefined && body.layout !== 'week') {
      return res.status(400).json({ error: 'PDF görünüşü düzgün deyil' });
    }
    const week = body.layout === 'week';

    const head = columns.map((column: unknown) => tablePdfText(column, 100));
    const bodyRows = rows.map((row: unknown[]) =>
      head.map((_: string, index: number) => pdfCell(tablePdfText(row[index])))
    );

    // Wide tables (attendance records have 8 columns) read better on landscape pages.
    const doc = new jsPDF({ orientation: week || head.length > 6 ? 'landscape' : 'portrait', format: 'a4' });
    usePdfFont(doc);
    doc.setFontSize(14);
    doc.text(title, 14, 16);
    let y = 22;
    if (subtitle) {
      doc.setFontSize(9);
      const lines = doc.splitTextToSize(subtitle, doc.internal.pageSize.getWidth() - 28) as string[];
      doc.text(lines, 14, y);
      y += lines.length * 4.5;
    }
    doc.setFontSize(8);
    doc.text(`Hazırlanma tarixi: ${formatDateTime(new Date().toISOString())}`, 14, y + 1);
    y += 5;

    const tableBody = bodyRows.length > 0 ? bodyRows : [[{ content: 'Məlumat yoxdur', colSpan: head.length }]];
    // The pairs share the page's height (less the heading row, two lines of 8pt), so a short week
    // still fills the sheet; a cell with more lines grows. The days share the width equally.
    const pageHeight = doc.internal.pageSize.getHeight();
    const rowHeight = Math.min(38, Math.max(14, (pageHeight - y - 12 - 16) / Math.max(1, tableBody.length)));
    const dayWidth = (doc.internal.pageSize.getWidth() - 20 - 26) / Math.max(1, head.length - 1);
    const weekColumns: Record<number, Record<string, unknown>> = { 0: { cellWidth: 26, fontStyle: 'bold', fillColor: [241, 245, 249] } };
    for (let index = 1; index < head.length; index += 1) weekColumns[index] = { cellWidth: dayWidth };
    (autoTable as unknown as (doc: jsPDF, options: Record<string, unknown>) => void)(doc, week ? {
      startY: y,
      head: [head],
      body: tableBody,
      theme: 'grid',
      styles: { fontSize: 8, font: PDF_FONT_FAMILY, cellPadding: 2, valign: 'top', lineColor: [203, 213, 225], lineWidth: 0.2, textColor: [15, 23, 42] },
      headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], font: PDF_FONT_FAMILY, fontStyle: 'bold', valign: 'middle' },
      bodyStyles: { minCellHeight: rowHeight },
      columnStyles: weekColumns,
      rowPageBreak: 'avoid',
      margin: { left: 10, right: 10, bottom: 12 },
    } : {
      startY: y,
      head: [head],
      body: tableBody,
      styles: { fontSize: 8, font: PDF_FONT_FAMILY, cellPadding: 1.8 },
      headStyles: { fillColor: [30, 58, 138], font: PDF_FONT_FAMILY, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { left: 14, right: 14 },
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="cixaris.pdf"');
    res.send(toBinaryBody(doc.output('arraybuffer')));
  } catch (error) {
    console.error('Export table PDF error:', error);
    res.status(500).json({ error: 'PDF faylını hazırlamaq mümkün olmadı' });
  }
}
