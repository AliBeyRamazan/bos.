// The weekly report on a course's cadets ("həftəlik məlumat"): who goes on the weekend leave as an
// excellent cadet, who as "kafi", who does not go. Every journal grade of the week counts, and so
// does a midterm result of the week on the 10-point scale (rounded half up: 8.6 is 9).
//   qeyri-kafi: any grade 0–4; the cadet does not go.
//   kafi: two grades of 5–6 or more, or one 5–6 without two grades of 7–10.
//   əla: no grade below 7 and 9 or 10 in at least two different subjects. The academy also asks for
//        all four physical standards at 5; they are not in the system yet, so the report says so.
//   adi: everyone else (one 5–6 next to two 9–10 included).
// A midterm the cadet missed ("gəlmədi") changes nothing and is listed apart.
import { Request, Response } from 'express';
import { getDatabase, type Database } from '../database/init.js';
import { resolvePrincipal } from '../security/accessControl.js';
import { academyDay, dayTitle, weekTitle } from './dates.js';
import { ordinal } from './ordinals.js';
import { buildDocx, DOCX_MIME, type DocxBlock } from './docx.js';
import { subjectKey } from '../utils/subjectKey.js';
import { toBinaryBody } from '../utils/binary.js';
import { academySettings } from './academySettings.js';

type AnyRecord = Record<string, any>;

export type WeekGrade = { subject: string; grade: number; kind: 'journal' | 'midterm'; date: string };
export type WeekCategory = 'qeyri-kafi' | 'kafi' | 'ela' | 'adi';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isoDay = (value: unknown) => String(value || '').slice(0, 10);
const isFreeWork = (grade: AnyRecord) => String(grade?.note?.entryType || '') === 'free-work';

/** The category of a cadet's week and the grades that decide it, in date order. */
// The bands are the academy's grade scale (Texniki panel): by default 0–4, 5–6, 7–8, 9–10 and əla in
// two subjects.
export function classifyWeek(grades: WeekGrade[]): { category: WeekCategory; shown: WeekGrade[] } {
  const { failMax, satisfactoryMax, excellentMin, weeklyExcellentSubjects } = academySettings().grading;
  const failing = grades.filter((item) => item.grade <= failMax);
  if (failing.length) return { category: 'qeyri-kafi', shown: failing };
  const low = grades.filter((item) => item.grade <= satisfactoryMax);
  const good = grades.filter((item) => item.grade > satisfactoryMax);
  if (low.length >= 2) return { category: 'kafi', shown: low };
  if (low.length === 1 && good.length < 2) return { category: 'kafi', shown: [...low, ...good] };
  const top = grades.filter((item) => item.grade >= excellentMin);
  if (!low.length && new Set(top.map((item) => subjectKey(item.subject))).size >= weeklyExcellentSubjects) return { category: 'ela', shown: top };
  return { category: 'adi', shown: [] };
}

/** A midterm score on the 10-point scale, rounded half up (Moodle's labels agree: 8.6 → 9 "Əla"). */
export function midtermGrade(score: number, maxScore: number) {
  if (!Number.isFinite(score) || !Number.isFinite(maxScore) || maxScore <= 0) return null;
  return Math.floor(Math.round((score / maxScore) * 10 * 1000) / 1000 + 0.5);
}

/** The report's default week: Saturday to Friday, the one ending on the latest Friday up to today. */
export function defaultWeek(today: string) {
  const day = new Date(`${today}T12:00:00Z`);
  const back = (day.getUTCDay() - 5 + 7) % 7;
  const end = new Date(day.getTime() - back * 86400000);
  const start = new Date(end.getTime() - 6 * 86400000);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

const fullName = (student: AnyRecord) =>
  [student.surname, student.name, student.fatherName].map((part) => String(part || '').trim()).filter(Boolean).join(' ');

export type WeeklyRow = { studentId: number; fullName: string; team: number; grades: WeekGrade[] };

export function buildWeeklyReport(db: Database, students: AnyRecord[], from: string, to: string) {
  const byId = new Map(students.map((student) => [Number(student.id), student]));
  const grades = new Map<number, WeekGrade[]>();
  const add = (studentId: number, item: WeekGrade) => {
    const list = grades.get(studentId) || [];
    list.push(item);
    grades.set(studentId, list);
  };
  for (const grade of db.grades || []) {
    const student = byId.get(Number(grade.studentId));
    const day = isoDay(grade.date);
    if (!student || day < from || day > to || isFreeWork(grade)) continue;
    if (grade.courseId !== undefined && Number(grade.courseId) !== Number(student.course)) continue;
    const value = Number(grade.grade);
    if (!Number.isFinite(value) || value < 0 || value > 10) continue;
    add(Number(student.id), { subject: String(grade.subject || ''), grade: Math.round(value), kind: 'journal', date: day });
  }
  for (const result of db.examResults || []) {
    const student = byId.get(Number(result.studentId));
    const day = isoDay(result.date);
    if (!student || result.type !== 'midterm' || day < from || day > to) continue;
    const value = midtermGrade(Number(result.score), Number(result.maxScore));
    if (value === null) continue;
    add(Number(student.id), { subject: String(result.subject || ''), grade: value, kind: 'midterm', date: day });
  }

  const groups: Record<'qeyri-kafi' | 'kafi' | 'ela', WeeklyRow[]> = { 'qeyri-kafi': [], kafi: [], ela: [] };
  let adi = 0;
  let withoutGrades = 0;
  for (const student of students) {
    const list = (grades.get(Number(student.id)) || []).sort((left, right) => left.date.localeCompare(right.date) || left.subject.localeCompare(right.subject, 'az'));
    if (!list.length) withoutGrades += 1;
    const { category, shown } = classifyWeek(list);
    if (category === 'adi') {
      adi += 1;
      continue;
    }
    groups[category].push({ studentId: Number(student.id), fullName: fullName(student), team: Number(student.team), grades: shown });
  }
  const order = (left: WeeklyRow, right: WeeklyRow) => left.team - right.team || left.fullName.localeCompare(right.fullName, 'az');
  Object.values(groups).forEach((rows) => rows.sort(order));

  const absent: Array<WeeklyRow & { subject: string }> = [];
  for (const item of db.examAbsences || []) {
    const student = byId.get(Number(item.studentId));
    const day = isoDay(item.date);
    if (!student || item.type !== 'midterm' || day < from || day > to) continue;
    absent.push({ studentId: Number(student.id), fullName: fullName(student), team: Number(student.team), grades: [], subject: String(item.subject || '') });
  }
  absent.sort((left, right) => order(left, right) || left.subject.localeCompare(right.subject, 'az'));

  return {
    from,
    to,
    // The physical standards the "əla" rule also needs are not in the system yet.
    standardsChecked: false,
    totals: {
      students: students.length,
      qeyriKafi: groups['qeyri-kafi'].length,
      kafi: groups.kafi.length,
      ela: groups.ela.length,
      adi,
      withoutGrades,
    },
    groups,
    absentMidterms: absent,
  };
}

function reportScope(req: Request, res: Response) {
  const db = getDatabase();
  const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
  if (!viewer?.isManager) {
    res.status(403).json({ error: 'Həftəlik məlumat rəhbərlik və inspektorlar üçündür' });
    return null;
  }
  const course = Number(req.query.course);
  const team = req.query.team === undefined || req.query.team === '' ? null : Number(req.query.team);
  // Admins manage every course (their managedCourses is empty); inspectors their assigned ones.
  if (!Number.isInteger(course) || course < 1 || !(viewer.isAdmin || viewer.managedCourses.has(course))) {
    res.status(404).json({ error: 'Kurs tapılmadı' });
    return null;
  }
  const week = defaultWeek(academyDay(new Date()));
  const from = typeof req.query.from === 'string' && ISO_DATE.test(req.query.from) ? req.query.from : week.from;
  const to = typeof req.query.to === 'string' && ISO_DATE.test(req.query.to) ? req.query.to : week.to;
  if (from > to) {
    res.status(400).json({ error: 'Başlanğıc tarixi son tarixdən sonra ola bilməz' });
    return null;
  }
  const students = (db.students || []).filter(
    (student: AnyRecord) => Number(student.course) === course && (team === null || Number(student.team) === team) && viewer.managesTeam(student.course, student.team)
  );
  return { db, course, team, from, to, students };
}

// GET /api/statistics/weekly-report?course=2[&team=5][&from&to]
export function getWeeklyReport(req: Request, res: Response) {
  const scope = reportScope(req, res);
  if (!scope) return;
  res.json({ course: scope.course, team: scope.team, ...buildWeeklyReport(scope.db, scope.students, scope.from, scope.to) });
}

export { dayTitle, weekTitle };

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];

const gradesText = (grades: WeekGrade[]) => grades.map((item) => `${item.subject}${item.kind === 'midterm' ? ' (aralıq)' : ''} - ${item.grade}`).join(', ');

// GET /api/statistics/weekly-report/docx: the same report as the academy's Word document.
export async function getWeeklyReportDocx(req: Request, res: Response) {
  const scope = reportScope(req, res);
  if (!scope) return;
  const report = buildWeeklyReport(scope.db, scope.students, scope.from, scope.to);
  const widths = [600, 3900, 900, 4200];
  const header = ['№', 'Kursant', 'Taqım', 'Cari qiymətlər'];
  const rows = (list: WeeklyRow[]) => list.map((row, index) => [String(index + 1), row.fullName, String(row.team), gradesText(row.grades)]);
  const section = (title: string, list: WeeklyRow[]): DocxBlock[] => [
    { kind: 'paragraph', text: title, bold: true, spaceBefore: 200 },
    list.length ? { kind: 'table', header, widths, rows: rows(list) } : { kind: 'paragraph', text: 'Yoxdur.' },
  ];
  const blocks: DocxBlock[] = [
    { kind: 'paragraph', text: `${weekTitle(report.from, report.to)} tarixlərdə`, center: true },
    { kind: 'paragraph', text: `${ROMAN[scope.course] || scope.course} kurs${scope.team !== null ? `, ${ordinal(scope.team)} taqım` : ''} kursantlarının tədris göstəriciləri barədə`, center: true, bold: true },
    { kind: 'paragraph', text: 'MƏLUMAT', center: true, bold: true, size: 28 },
    ...section('«Qeyri-kafi» qiymət alan kursantlar:', report.groups['qeyri-kafi']),
    ...section('«Kafi» qiymət alan kursantlar:', report.groups.kafi),
    ...section('Həftə ərzində 2 və daha çox fəndən «əla» qiymət alan kursantlar:', report.groups.ela),
    { kind: 'paragraph', text: 'Qeyd: normativlər üzrə nəticələr sistemdə hələ yoxdur; «əla» siyahısı yalnız qiymətlərə görə tərtib edilib.', size: 20 },
  ];
  if (report.absentMidterms.length) {
    blocks.push(
      { kind: 'paragraph', text: 'Aralıq yoxlamaya gəlməyən kursantlar:', bold: true, spaceBefore: 200 },
      { kind: 'table', header: ['№', 'Kursant', 'Taqım', 'Fənn'], widths, rows: report.absentMidterms.map((row, index) => [String(index + 1), row.fullName, String(row.team), row.subject]) }
    );
  }
  // The signer the academy named in its settings, or a line to write them in by hand.
  const signer = academySettings().texts.reportSigner;
  blocks.push(
    ...(signer
      ? [{ kind: 'paragraph', text: signer, spaceBefore: 600 }, { kind: 'paragraph', text: '____________________________________', spaceBefore: 200 }] as DocxBlock[]
      : [{ kind: 'paragraph', text: '____________________________________', spaceBefore: 600 }, { kind: 'paragraph', text: '(vəzifəsi, rütbəsi, adı və soyadı)', size: 20 }] as DocxBlock[]),
    { kind: 'paragraph', text: dayTitle(report.to), spaceBefore: 200 }
  );
  const file = await buildDocx(blocks);
  const name = `heftelik-melumat-${scope.course}-kurs-${report.from}-${report.to}.docx`;
  res.setHeader('Content-Type', DOCX_MIME);
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(toBinaryBody(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer));
}
