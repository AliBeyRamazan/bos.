// Midterm and semester exams: per-subject score schemes, the 100-point scoreboard, admission to
// the semester exam and the entry of exam scores (by hand today; `source` already distinguishes
// imported or automatically graded results).
import { Request, Response } from 'express';
import { isCalendarDay } from '../utils/calendarDay.js';
import { randomUUID } from 'crypto';
import { getDatabase, updateDatabase, type Database } from '../database/init.js';
import { resolvePrincipal, type ViewerAccess } from '../security/accessControl.js';
import {
  ADMISSION_MIN_GRADES,
  ADMISSION_MIN_SCORE,
  DEFAULT_FREE_WORK_MAX,
  MAX_MIDTERMS,
  MIDTERM_TOTAL_MAX,
  PRE_EXAM_MAX,
  SCHEME_PRESETS,
  SEMESTER_EXAM_MAX,
  admissionOutlook,
  computeScore,
  scoreFigures,
  scoreFiguresOfSums,
  defaultScheme,
  maxScoreFor,
  hasOneDecimal,
  roundScore,
  suggestedCoefficient,
  validateScheme,
  type ExamScheme,
  type ExamType,
  type AdmissionOutlook,
  type ScoreBreakdown,
  type ScoreInput,
} from './examScoring.js';
import { ordinal } from './ordinals.js';
import { academyDay } from './dates.js';
import { normalizeLessonKind } from './lessonKinds.js';
import { subjectKey } from '../utils/subjectKey.js';
import { storedSemesterOf } from './academySettings.js';
import { gradesOf } from './journal.js';
import { dataRevision, structureRevision } from '../database/revision.js';

type AnyRecord = Record<string, any>;

const RESULT_SOURCES = new Set(['manual', 'import', 'auto']);
const MAX_ENTRIES_PER_SAVE = 500;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const isoDay = (value: unknown) => String(value || '').slice(0, 10);
// The academy's (Baku) date: between 00:00 and 04:00 the UTC date is still yesterday.
const todayIso = () => academyDay(new Date());
const studentName = (student: AnyRecord) => `${student.surname || ''} ${student.name || ''}`.trim();
const isFreeWork = (grade: AnyRecord) => String(grade?.note?.entryType || '') === 'free-work';

/** The current semester: the academy's stored dates when the day falls in one of its semesters
 *  (İdarəetmə → Tənzimləmələr), otherwise the half-year, the same window the notifications use. */
export function currentSemesterRange(reference = new Date()) {
  const year = reference.getFullYear();
  const day = `${year}-${String(reference.getMonth() + 1).padStart(2, '0')}-${String(reference.getDate()).padStart(2, '0')}`;
  const stored = storedSemesterOf(day);
  if (stored) return { startDate: stored.start, endDate: stored.end };
  return reference.getMonth() <= 5
    ? { startDate: `${year}-01-01`, endDate: `${year}-06-30` }
    : { startDate: `${year}-07-01`, endDate: `${year}-12-31` };
}

// What is worked out from the timetable alone is kept until the timetable or the accounts change
// (structureRevision): a hundred teachers' warnings read the same one. Not in the unit tests, which
// change the state behind the database's back.
const timetableMemo = new Map<string, { structure: number; db: Database; value: unknown }>();
const memoDisabled = typeof process !== 'undefined' && process.env?.REPORT_CACHE === 'off';
function fromTimetable<T>(db: Database, key: string, compute: () => T): T {
  if (memoDisabled) return compute();
  const hit = timetableMemo.get(key);
  if (hit && hit.structure === structureRevision() && hit.db === db) return hit.value as T;
  const value = compute();
  if (timetableMemo.size > 50) timetableMemo.clear();
  timetableMemo.set(key, { structure: structureRevision(), db, value });
  return value;
}

/** The semester as the uploaded schedule has it: its first and last lesson within the current
 *  half-year (of one course when given). The calendar half-year while no lessons are scheduled. */
export function scheduleSemesterRange(db: Database, course?: number, reference = new Date()) {
  const window = currentSemesterRange(reference);
  return fromTimetable(db, `semester|${course ?? ''}|${window.startDate}|${window.endDate}`, () => semesterRangeOf(db, window, course));
}

function semesterRangeOf(db: Database, window: { startDate: string; endDate: string }, course?: number) {
  let startDate = '';
  let endDate = '';
  for (const lesson of db.schedule || []) {
    if (course !== undefined && Number(lesson.course) !== course) continue;
    const day = isoDay(lesson.date);
    if (!ISO_DATE.test(day) || day < window.startDate || day > window.endDate) continue;
    if (!startDate || day < startDate) startDate = day;
    if (!endDate || day > endDate) endDate = day;
  }
  return startDate ? { startDate, endDate, fromSchedule: true } : { ...window, fromSchedule: false };
}

/** "2026-2" = second half of 2026: results of the same exam in another semester are separate records. */
export function semesterKeyFor(date: string) {
  const [year, month] = date.split('-').map(Number);
  return `${year}-${month <= 6 ? 1 : 2}`;
}

function resolveRange(query: AnyRecord) {
  const fallback = currentSemesterRange();
  const dateFrom = typeof query.dateFrom === 'string' && ISO_DATE.test(query.dateFrom) ? query.dateFrom : '';
  const dateTo = typeof query.dateTo === 'string' && ISO_DATE.test(query.dateTo) ? query.dateTo : '';
  if (dateFrom && dateTo) return { startDate: dateFrom, endDate: dateTo };
  return fallback;
}

function requireManager(req: Request, res: Response) {
  const db = getDatabase();
  const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
  if (!viewer) {
    res.status(403).json({ error: 'Müəllim tapılmadı' });
    return null;
  }
  if (!viewer.isManager) {
    res.status(403).json({ error: 'İmtahan nəticələri admin və inspektor üçündür' });
    return null;
  }
  return { db, viewer };
}

function findSubject(db: Database, name: unknown) {
  const key = subjectKey(name);
  return key ? (db.subjects || []).find((subject: AnyRecord) => subjectKey(subject.name) === key) || null : null;
}

export function schemeForSubject(db: Database, subjectName: unknown): ExamScheme {
  const key = subjectKey(subjectName);
  const stored = (db.examConfigs || []).find((config: AnyRecord) => subjectKey(config.subject) === key);
  if (!stored) return defaultScheme();
  return {
    midterms: Array.isArray(stored.midterms) ? stored.midterms.map(Number) : [],
    coefficient: Number(stored.coefficient),
    freeWorkMax: Number.isFinite(Number(stored.freeWorkMax)) ? Number(stored.freeWorkMax) : DEFAULT_FREE_WORK_MAX,
    semesterExamMax: SEMESTER_EXAM_MAX,
  };
}

// Free work is stored as a grade with the answers of a 10-question sheet; it is scaled to the
// subject's free-work maximum.
function freeWorkPoints(grade: AnyRecord, scheme: ExamScheme) {
  const answers = Array.isArray(grade?.note?.answers) ? grade.note.answers : null;
  const total = Number(grade?.note?.totalScore ?? grade?.grade);
  if (!Number.isFinite(total)) return null;
  const outOf = answers && answers.length > 0 ? answers.length : 10;
  return roundScore((Math.max(0, Math.min(outOf, total)) / outOf) * scheme.freeWorkMax);
}

type StudentAcademics = {
  grades: Map<string, number[]>;
  freeWork: Map<string, AnyRecord[]>;
};

// One pass over grades of the semester window, grouped by cadet and subject. Only grades of the
// cadet's current course count: last year's grades of the same subject belong to another semester.
function indexAcademics(db: Database, students: AnyRecord[], range: { startDate: string; endDate: string }) {
  const index = new Map<number, StudentAcademics>();
  // Each cadet's own grades (journal.ts), not a pass over every grade for a platoon.
  for (const student of students) for (const grade of gradesOf(db, student.id)) {
    const day = isoDay(grade.date);
    if (day < range.startDate || day > range.endDate) continue;
    if (grade.courseId !== undefined && Number(grade.courseId) !== Number(student.course)) continue;
    const key = subjectKey(grade.subject);
    if (!key) continue;
    let entry = index.get(Number(student.id));
    if (!entry) {
      entry = { grades: new Map(), freeWork: new Map() };
      index.set(Number(student.id), entry);
    }
    if (isFreeWork(grade)) {
      const list = entry.freeWork.get(key) || [];
      list.push(grade);
      entry.freeWork.set(key, list);
    } else {
      const value = Number(grade.grade);
      if (!Number.isFinite(value)) continue;
      const list = entry.grades.get(key) || [];
      list.push(value);
      entry.grades.set(key, list);
    }
  }
  return index;
}

// Saved results by cadet, subject and exam ("midterm|2"): nested, so a lookup builds no long key.
type ResultIndex = Map<number, Map<string, Map<string, AnyRecord>>>;

// The exam results change seldom (a commission's scores) and are read by every teacher's warnings:
// kept while the data stays the same.
const resultsMemo = new Map<string, { revision: number; db: Database; results: unknown; length: number; index: ResultIndex }>();
function indexResults(db: Database, range: { startDate: string; endDate: string }): ResultIndex {
  const key = `${range.startDate}|${range.endDate}`;
  const hit = resultsMemo.get(key);
  if (!memoDisabled && hit && hit.revision === dataRevision() && hit.db === db && hit.results === db.examResults && hit.length === (db.examResults || []).length) return hit.index;
  const index = buildResultIndex(db, range);
  if (resultsMemo.size > 20) resultsMemo.clear();
  resultsMemo.set(key, { revision: dataRevision(), db, results: db.examResults, length: (db.examResults || []).length, index });
  return index;
}

function buildResultIndex(db: Database, range: { startDate: string; endDate: string }): ResultIndex {
  const index: ResultIndex = new Map();
  for (const result of db.examResults || []) {
    const day = isoDay(result.date);
    if (day < range.startDate || day > range.endDate) continue;
    const id = Number(result.studentId);
    const bySubject = index.get(id) || new Map<string, Map<string, AnyRecord>>();
    index.set(id, bySubject);
    const key = subjectKey(result.subject);
    const byExam = bySubject.get(key) || new Map<string, AnyRecord>();
    bySubject.set(key, byExam);
    byExam.set(`${result.type}|${result.sequence}`, result);
  }
  return index;
}

function scoreStudent(
  student: AnyRecord,
  subject: string,
  scheme: ExamScheme,
  academics: Map<number, StudentAcademics>,
  results: ResultIndex
): { breakdown: ScoreBreakdown; input: ScoreInput; results: Record<string, AnyRecord | null> } {
  const { input, midtermResults, semesterResult } = scoreInputOf(student, subject, scheme, academics, results);
  const breakdown = computeScore(input, scheme);
  return {
    breakdown,
    input,
    results: {
      ...Object.fromEntries(midtermResults.map((result, index) => [`midterm${index + 1}`, result])),
      semester: semesterResult,
    },
  };
}

// What a cadet's score in a subject is computed from: the grades, free work and exam results.
function scoreInputOf(student: AnyRecord, subject: string, scheme: ExamScheme, academics: Map<number, StudentAcademics>, results: ResultIndex) {
  const key = subjectKey(subject);
  const entry = academics.get(Number(student.id));
  const exams = results.get(Number(student.id))?.get(key);
  const resultFor = (type: ExamType, sequence: number) => exams?.get(`${type}|${sequence}`) || null;
  const midtermResults = scheme.midterms.map((_, index) => resultFor('midterm', index + 1));
  const semesterResult = resultFor('semester', 1);
  const input: ScoreInput = {
    grades: entry?.grades.get(key) || [],
    freeWork: (entry?.freeWork.get(key) || [])
      .map((grade) => freeWorkPoints(grade, scheme))
      .filter((value): value is number => value !== null),
    midterms: midtermResults.map((result) => (result ? Number(result.score) : null)),
    semesterExam: semesterResult ? Number(semesterResult.score) : null,
  };
  return { input, midtermResults, semesterResult };
}

function publicResult(result: AnyRecord | null) {
  if (!result) return null;
  return {
    id: result.id,
    score: Number(result.score),
    maxScore: Number(result.maxScore),
    date: result.date,
    source: result.source,
    updatedAt: result.updatedAt,
    updatedByName: result.updatedByName || null,
  };
}

/** The platoon's subjects in the schedule. With `between`, only the subjects that already had a
 *  lesson in that window: a subject starting next month cannot leave a cadet "not admitted" yet,
 *  nor pull the average score down with zeros. */
function teamSubjects(db: Database, course: number, team: number, between?: { startDate: string; endDate: string }) {
  const names = new Map<string, string>();
  const add = (value: unknown) => {
    const name = String(value || '').trim();
    if (name && !names.has(subjectKey(name))) names.set(subjectKey(name), name);
  };
  for (const lesson of db.schedule || []) {
    if (Number(lesson.course) !== course || Number(lesson.team) !== team) continue;
    if (between) {
      const day = isoDay(lesson.date);
      if (day < between.startDate || day > between.endDate) continue;
    }
    add(lesson.subject);
  }
  return [...names.values()].sort((left, right) => left.localeCompare(right, 'az'));
}

// teamSubjects for every platoon at once: one pass over the timetable instead of one a platoon.
function teamSubjectsIndex(db: Database, between?: { startDate: string; endDate: string }) {
  return fromTimetable(db, `subjects|${between?.startDate || ''}|${between?.endDate || ''}`, () => buildTeamSubjectsIndex(db, between));
}

function buildTeamSubjectsIndex(db: Database, between?: { startDate: string; endDate: string }) {
  const byTeam = new Map<string, Map<string, string>>();
  for (const lesson of db.schedule || []) {
    if (between) {
      const day = isoDay(lesson.date);
      if (day < between.startDate || day > between.endDate) continue;
    }
    const name = String(lesson.subject || '').trim();
    if (!name) continue;
    const teamKey = `${Number(lesson.course)}-${Number(lesson.team)}`;
    const names = byTeam.get(teamKey) || new Map<string, string>();
    byTeam.set(teamKey, names);
    const key = subjectKey(name);
    if (!names.has(key)) names.set(key, name);
  }
  const sorted = new Map<string, string[]>();
  return (course: number, team: number) => {
    const teamKey = `${course}-${team}`;
    let list = sorted.get(teamKey);
    if (!list) {
      list = [...(byTeam.get(teamKey)?.values() || [])].sort((left, right) => left.localeCompare(right, 'az'));
      sorted.set(teamKey, list);
    }
    return list;
  };
}

// Graded lessons (all but lectures) still ahead in the timetable, from today to the end of the
// range, per platoon and subject: what a cadet short of grades can still get.
function gradedLessonsAhead(db: Database, from: string, to: string) {
  return fromTimetable(db, `ahead|${from}|${to}`, () => countGradedLessonsAhead(db, from, to));
}

function countGradedLessonsAhead(db: Database, from: string, to: string) {
  const counts = new Map<string, number>();
  for (const lesson of db.schedule || []) {
    const day = isoDay(lesson.date);
    if (day < from || day > to) continue;
    if (normalizeLessonKind(lesson.lessonKind ?? lesson.kind) === 'lecture') continue;
    const key = `${lesson.course}-${lesson.team}|${subjectKey(lesson.subject)}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

/** The accumulated 100-point score (pre-exam + semester exam so far) of every cadet in every
 *  subject of their platoon within the range, summed per group (course, platoon...): the home
 *  page's average score. */
export function scoreTotals(
  db: Database,
  students: AnyRecord[],
  range: { startDate: string; endDate: string },
  groupOf: (student: AnyRecord) => string
) {
  return scoreTotalsAt(db, students, range.startDate, [range.endDate], groupOf).get(range.endDate)!;
}

/** scoreTotals at several end dates of one semester (the home page's today, a week ago and its
 *  weekly trend): the grades and exam results are gathered once with their days and each end date
 *  takes what came before it, instead of a pass over every grade of the academy per date. */
export function scoreTotalsAt(
  db: Database,
  students: AnyRecord[],
  startDate: string,
  ends: string[],
  groupOf: (student: AnyRecord) => string
) {
  const latest = ends.reduce((max, end) => (end > max ? end : max), startDate);
  const byId = new Map<number, AnyRecord>(students.map((student) => [Number(student.id), student]));
  type Dated = { grades: Array<[string, number]>; freeWork: Array<[string, AnyRecord]> };
  const academics = new Map<number, Map<string, Dated>>();
  for (const grade of db.grades || []) {
    const student = byId.get(Number(grade.studentId));
    if (!student) continue;
    const day = isoDay(grade.date);
    if (day < startDate || day > latest) continue;
    if (grade.courseId !== undefined && Number(grade.courseId) !== Number(student.course)) continue;
    const key = subjectKey(grade.subject);
    if (!key) continue;
    const bySubject = academics.get(Number(student.id)) || new Map<string, Dated>();
    academics.set(Number(student.id), bySubject);
    const dated = bySubject.get(key) || { grades: [], freeWork: [] };
    bySubject.set(key, dated);
    if (isFreeWork(grade)) dated.freeWork.push([day, grade]);
    else if (Number.isFinite(Number(grade.grade))) dated.grades.push([day, Number(grade.grade)]);
  }
  // Every result of the window per exam, in stored order: at an end date the last one before it counts.
  const results = new Map<number, Map<string, Map<string, AnyRecord[]>>>();
  for (const result of db.examResults || []) {
    const day = isoDay(result.date);
    if (day < startDate || day > latest) continue;
    const id = Number(result.studentId);
    const bySubject = results.get(id) || new Map<string, Map<string, AnyRecord[]>>();
    results.set(id, bySubject);
    const key = subjectKey(result.subject);
    const byExam = bySubject.get(key) || new Map<string, AnyRecord[]>();
    bySubject.set(key, byExam);
    const list = byExam.get(`${result.type}|${result.sequence}`) || [];
    list.push(result);
    byExam.set(`${result.type}|${result.sequence}`, list);
  }

  const today = todayIso();
  const schemes = new Map<string, ExamScheme>();
  const schemeOf = (subject: string) => {
    let scheme = schemes.get(subject);
    if (!scheme) {
      scheme = schemeForSubject(db, subject);
      schemes.set(subject, scheme);
    }
    return scheme;
  };
  const scoreOf = (list: AnyRecord[] | undefined, end: string) => {
    let found: AnyRecord | null = null;
    for (const result of list || []) if (isoDay(result.date) <= end) found = result;
    return found ? Number(found.score) : null;
  };
  const dates = [...new Set(ends)];
  const subjectsAt = dates.map((end) => teamSubjectsIndex(db, { startDate, endDate: end < today ? end : today }));
  const out = new Map<string, Map<string, { sum: number; count: number }>>(dates.map((end) => [end, new Map()]));
  for (const student of students) {
    const id = Number(student.id);
    const own = academics.get(id);
    const ownResults = results.get(id);
    const group = groupOf(student);
    dates.forEach((end, index) => {
      const totals = out.get(end)!;
      for (const subject of subjectsAt[index](Number(student.course), Number(student.team))) {
        const scheme = schemeOf(subject);
        const key = subjectKey(subject);
        const dated = own?.get(key);
        const exams = ownResults?.get(key);
        let gradeSum = 0;
        let gradeCount = 0;
        let freeWorkSum = 0;
        let freeWorkCount = 0;
        if (dated) {
          for (const [day, value] of dated.grades) {
            if (day > end) continue;
            gradeSum += value;
            gradeCount += 1;
          }
          for (const [day, grade] of dated.freeWork) {
            if (day > end) continue;
            const points = freeWorkPoints(grade, scheme);
            if (points === null || !Number.isFinite(points)) continue;
            freeWorkSum += points;
            freeWorkCount += 1;
          }
        }
        const figures = scoreFiguresOfSums({
          gradeSum,
          gradeCount,
          freeWorkSum,
          freeWorkCount,
          midterms: scheme.midterms.map((_, sequence) => scoreOf(exams?.get(`midterm|${sequence + 1}`), end)),
          semesterExam: scoreOf(exams?.get('semester|1'), end),
        }, scheme);
        const score = figures.total ?? roundScore(figures.preExamTotal + (figures.semesterExam ?? 0));
        const entry = totals.get(group) || { sum: 0, count: 0 };
        entry.sum += score;
        entry.count += 1;
        totals.set(group, entry);
      }
    });
  }
  return out;
}

/** A cadet's exams for the profile: this semester's 100-point breakdown per subject of the
 *  cadet's team (active cadets only) and every saved exam result, newest first. */
export function studentExamSummary(db: Database, student: AnyRecord, options: { current: boolean }) {
  const range = currentSemesterRange();
  const academics = indexAcademics(db, [student], range);
  const results = indexResults(db, range);
  const current = options.current
    ? teamSubjects(db, Number(student.course), Number(student.team), { startDate: range.startDate, endDate: todayIso() }).map((subject) => {
        const scheme = schemeForSubject(db, subject);
        return { subject, scheme, ...scoreStudent(student, subject, scheme, academics, results).breakdown };
      })
    : [];
  const history = (db.examResults || [])
    .filter((result: AnyRecord) => Number(result.studentId) === Number(student.id))
    .map((result: AnyRecord) => ({
      semester: String(result.semester || semesterKeyFor(isoDay(result.date))),
      subject: String(result.subject || ''),
      type: result.type as ExamType,
      sequence: Number(result.sequence) || 1,
      score: Number(result.score),
      maxScore: Number(result.maxScore),
      date: isoDay(result.date),
      course: result.course !== undefined ? Number(result.course) : null,
    }))
    .sort((left, right) => right.date.localeCompare(left.date) || left.subject.localeCompare(right.subject, 'az'));
  return { range, semester: scheduleSemesterRange(db), current, history };
}

function managedStudents(db: Database, viewer: ViewerAccess) {
  return (db.students || []).filter((student: AnyRecord) => viewer.managesTeam(student.course, student.team));
}

// GET /api/exams/options: what the filters offer to this viewer.
export function getExamOptions(req: Request, res: Response) {
  const access = requireManager(req, res);
  if (!access) return;
  const { db, viewer } = access;
  const students = managedStudents(db, viewer);
  const teams = new Map<string, { course: number; team: number }>();
  for (const student of students) {
    teams.set(`${student.course}-${student.team}`, { course: Number(student.course), team: Number(student.team) });
  }
  const sortedTeams = [...teams.values()].sort((a, b) => a.course - b.course || a.team - b.team);
  const subjectsOf = teamSubjectsIndex(db);
  res.json({
    courses: [...new Set(sortedTeams.map((item) => item.course))],
    teamsByCourse: Object.fromEntries(
      [...new Set(sortedTeams.map((item) => item.course))].map((course) => [
        String(course),
        sortedTeams.filter((item) => item.course === course).map((item) => item.team),
      ])
    ),
    subjectsByTeam: Object.fromEntries(
      sortedTeams.map((item) => [`${item.course}-${item.team}`, subjectsOf(item.course, item.team)])
    ),
    students: students
      .map((student: AnyRecord) => ({
        id: Number(student.id),
        fullName: studentName(student),
        studentNumber: student.studentNumber || '',
        course: Number(student.course),
        team: Number(student.team),
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'az')),
    semester: scheduleSemesterRange(db),
    semesterByCourse: Object.fromEntries(
      [...new Set(sortedTeams.map((item) => item.course))].map((course) => [String(course), scheduleSemesterRange(db, course)])
    ),
  });
}

// GET /api/exams/configs: every subject with its scheme (stored or default).
export function getExamConfigs(req: Request, res: Response) {
  const access = requireManager(req, res);
  if (!access) return;
  const { db, viewer } = access;
  const configs = (db.subjects || [])
    .map((subject: AnyRecord) => {
      const stored = (db.examConfigs || []).find((config: AnyRecord) => subjectKey(config.subject) === subjectKey(subject.name));
      const scheme = schemeForSubject(db, subject.name);
      return {
        subjectId: subject.id,
        subject: subject.name,
        code: subject.code || '',
        kafedra: subject.kafedra || '',
        scheme,
        configured: Boolean(stored),
        updatedAt: stored?.updatedAt || null,
        updatedByName: stored?.updatedByName || null,
      };
    })
    .sort((a: AnyRecord, b: AnyRecord) => String(a.subject).localeCompare(String(b.subject), 'az'));
  res.json({
    configs,
    presets: SCHEME_PRESETS,
    rules: {
      preExamMax: PRE_EXAM_MAX,
      semesterExamMax: SEMESTER_EXAM_MAX,
      freeWorkMax: DEFAULT_FREE_WORK_MAX,
      midtermTotalMax: MIDTERM_TOTAL_MAX,
      maxMidterms: MAX_MIDTERMS,
      admissionMinScore: ADMISSION_MIN_SCORE,
      admissionMinGrades: ADMISSION_MIN_GRADES,
    },
    // The schemes are leadership's, with "Dəyişmə" in İmtahanlar (Səlahiyyətlər).
    canEdit: viewer.isAdmin && viewer.hasRight('exams', 'edit'),
  });
}

// PUT /api/exams/configs/:subjectId (admins): the subject's midterm scheme and coefficient.
export async function updateExamConfig(req: Request, res: Response) {
  const db = getDatabase();
  const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
  if (!viewer?.isAdmin) {
    return res.status(403).json({ error: 'Qiymətləndirmə sxemini yalnız admin dəyişə bilər' });
  }
  const subject = (db.subjects || []).find((item: AnyRecord) => String(item.id) === String(req.params.subjectId));
  if (!subject) return res.status(404).json({ error: 'Fənn tapılmadı' });

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const midterms = Array.isArray(body.midterms) ? body.midterms.map(Number) : null;
  if (!midterms) return res.status(400).json({ error: 'Aralıq imtahanların siyahısı göndərilməyib' });
  const freeWorkMax = body.freeWorkMax === undefined ? DEFAULT_FREE_WORK_MAX : Number(body.freeWorkMax);
  const coefficient = body.coefficient === undefined || body.coefficient === null || body.coefficient === ''
    ? suggestedCoefficient(midterms, freeWorkMax)
    : Number(body.coefficient);
  const scheme: ExamScheme = { midterms, coefficient, freeWorkMax, semesterExamMax: SEMESTER_EXAM_MAX };
  const error = validateScheme(scheme);
  if (error) return res.status(400).json({ error });

  // A midterm that is removed from the scheme would leave entered scores without a place.
  const key = subjectKey(subject.name);
  const orphaned = (db.examResults || []).filter(
    (result: AnyRecord) => result.type === 'midterm' && subjectKey(result.subject) === key && Number(result.sequence) > midterms.length
  ).length;
  if (orphaned > 0 && body.dropOrphanedResults !== true) {
    // errorResponseFormatter keeps only error.message and error.code.
    return res.status(409).json({
      error: {
        message: `Bu dəyişiklik ${orphaned} daxil edilmiş aralıq imtahan nəticəsini sxemdən çıxarır. Təsdiq etsəniz, həmin nəticələr silinəcək.`,
        code: 'orphaned-results',
      },
    });
  }

  const now = new Date().toISOString();
  await updateDatabase((state) => {
    state.examConfigs = (state.examConfigs || []).filter((config: AnyRecord) => subjectKey(config.subject) !== key);
    state.examConfigs.push({
      subjectId: subject.id,
      subject: subject.name,
      midterms: scheme.midterms,
      coefficient: scheme.coefficient,
      freeWorkMax: scheme.freeWorkMax,
      updatedAt: now,
      updatedById: viewer.id,
      updatedByName: `${viewer.teacher.name || ''} ${viewer.teacher.surname || ''}`.trim(),
    });
    if (orphaned > 0) {
      state.examResults = (state.examResults || []).filter(
        (result: AnyRecord) => !(result.type === 'midterm' && subjectKey(result.subject) === key && Number(result.sequence) > midterms.length)
      );
    }
  });
  res.json({ subjectId: subject.id, subject: subject.name, scheme, removedResults: orphaned });
}

function parseTeamQuery(req: Request, res: Response, viewer: ViewerAccess) {
  const course = Number(req.query.course);
  const team = Number(req.query.team);
  if (!Number.isInteger(course) || course <= 0 || !Number.isInteger(team) || team <= 0) {
    res.status(400).json({ error: 'Kurs və taqım seçilməlidir' });
    return null;
  }
  if (!viewer.managesTeam(course, team)) {
    res.status(403).json({ error: 'Bu taqım sizin səlahiyyətinizə aid deyil' });
    return null;
  }
  return { course, team };
}

// GET /api/exams/scoreboard?course&team&subject[&student][&dateFrom&dateTo]
export function getExamScoreboard(req: Request, res: Response, teacherView = false) {
  const access = teacherView
    ? (() => {
        const db = getDatabase();
        const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
        if (!viewer) { res.status(403).json({ error: 'İstifadəçi tapılmadı' }); return null; }
        if (!viewer.isTeacher && !viewer.isManager) { res.status(403).json({ error: 'Bu məlumata giriş yoxdur' }); return null; }
        return { db, viewer };
      })()
    : requireManager(req, res);
  if (!access) return;
  const { db, viewer } = access;
  let scope: { course: number; team: number } | null;
  if (teacherView && viewer.isTeacher) {
    const course = Number(req.query.course);
    const team = Number(req.query.team);
    if (!Number.isInteger(course) || course < 1 || !Number.isInteger(team) || team < 1) return res.status(400).json({ error: 'Kurs və taqım seçilməlidir' });
    const requestedSubject = findSubject(db, req.query.subject);
    if (!requestedSubject || !viewer.hasLesson(course, team, requestedSubject.name)) return res.status(403).json({ error: 'Bu fənn üzrə giriş icazəniz yoxdur' });
    scope = { course, team };
  } else scope = parseTeamQuery(req, res, viewer);
  if (!scope) return;
  const subject = findSubject(db, req.query.subject);
  if (!subject) return res.status(400).json({ error: 'Fənn seçilməlidir' });
  const studentFilter = typeof req.query.student === 'string' && /^\d+$/.test(req.query.student) ? Number(req.query.student) : null;

  const students = (db.students || []).filter(
    (student: AnyRecord) =>
      Number(student.course) === scope.course &&
      Number(student.team) === scope.team &&
      (studentFilter === null || Number(student.id) === studentFilter)
  );
  if (studentFilter !== null && students.length === 0) {
    return res.status(404).json({ error: 'Seçilən kursant bu taqımda tapılmadı' });
  }

  const range = resolveRange(req.query);
  const scheme = schemeForSubject(db, subject.name);
  const academics = indexAcademics(db, students, range);
  const results = indexResults(db, range);
  const rows = students
    .map((student: AnyRecord) => {
      const scored = scoreStudent(student, subject.name, scheme, academics, results);
      return {
        studentId: Number(student.id),
        studentName: studentName(student),
        studentNumber: student.studentNumber || '',
        ...scored.breakdown,
        results: Object.fromEntries(Object.entries(scored.results).map(([key, value]) => [key, publicResult(value)])),
      };
    })
    .sort((a: AnyRecord, b: AnyRecord) => a.studentName.localeCompare(b.studentName, 'az'));

  const admittedRows = rows.filter((row) => row.admitted);
  const totals = rows.map((row) => row.total).filter((value): value is number => value !== null);
  const letters = Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F'].map((letter) => [letter, rows.filter((row) => row.letter === letter).length]));
  const average = (values: number[]) => (values.length ? roundScore(values.reduce((sum, value) => sum + value, 0) / values.length) : null);

  res.json({
    filters: { course: scope.course, team: scope.team, subject: subject.name, studentId: studentFilter ?? undefined },
    range,
    semester: scheduleSemesterRange(db, scope.course ?? undefined),
    scheme,
    rules: { admissionMinScore: ADMISSION_MIN_SCORE, admissionMinGrades: ADMISSION_MIN_GRADES, preExamMax: PRE_EXAM_MAX },
    summary: {
      studentCount: rows.length,
      admittedCount: admittedRows.length,
      notAdmittedCount: rows.length - admittedRows.length,
      averagePreExam: average(rows.map((row) => row.preExamTotal)),
      averageTotal: average(totals),
      examEnteredCount: totals.length,
      passedCount: rows.filter((row) => row.status === 'passed').length,
      failedCount: rows.filter((row) => row.status === 'failed').length,
      midtermEntered: scheme.midterms.map((_, index) => rows.filter((row) => row.midtermScores[index] !== null).length),
      letters,
    },
    rows,
  });
}

/**
 * GET /api/exams/overview?course=N: a course's exams at a glance. For each platoon and each subject
 * already taught this semester: the cadets, the admitted ones, the pre-exam points, the midterm
 * results entered of those the scheme has, the semester exam results with the passed and failed;
 * the letters of the course; and the cadets not admitted, with why. A row is [platoon, subject
 * index, cadets, admitted, pre-exam sum, midterms entered, midterms in the scheme, exams entered,
 * total sum, passed, failed].
 */
export function getExamOverview(req: Request, res: Response) {
  const access = requireManager(req, res);
  if (!access) return;
  const { db, viewer } = access;
  const course = Number(req.query.course);
  const students = managedStudents(db, viewer).filter((student: AnyRecord) => Number(student.course) === course);
  const range = resolveRange(req.query);
  const started = { startDate: range.startDate, endDate: range.endDate < todayIso() ? range.endDate : todayIso() };
  const academics = indexAcademics(db, students, range);
  const results = indexResults(db, range);
  const subjectsByTeam = new Map<number, string[]>();
  const subjectsOf = teamSubjectsIndex(db, started);
  const ahead = gradedLessonsAhead(db, todayIso(), range.endDate);
  const schemes = new Map<string, ExamScheme>();
  const cells = new Map<string, { team: number; subject: string; values: number[] }>();
  // Not admitted with no way left, even at best (as the admission alerts count it).
  let unreachableCount = 0;
  const letters: Record<string, number> = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 };
  const notAdmitted: Array<{ studentId: number; studentName: string; studentNumber: string; team: number; subject: string; preExamTotal: number; gradeCount: number; issues: string[] }> = [];
  for (const student of students) {
    const team = Number(student.team);
    if (!subjectsByTeam.has(team)) subjectsByTeam.set(team, subjectsOf(course, team));
    for (const subject of subjectsByTeam.get(team)!) {
      if (!schemes.has(subject)) schemes.set(subject, schemeForSubject(db, subject));
      const scheme = schemes.get(subject)!;
      const { breakdown, input } = scoreStudent(student, subject, scheme, academics, results);
      const key = `${team}|${subject}`;
      const cell = cells.get(key) || { team, subject, values: [0, 0, 0, 0, 0, 0, 0, 0, 0] };
      const values = cell.values;
      values[0] += 1;
      if (breakdown.admitted) values[1] += 1;
      values[2] += breakdown.preExamTotal;
      values[3] += breakdown.midtermScores.filter((score) => score !== null).length;
      values[4] += scheme.midterms.length;
      if (breakdown.total !== null) {
        values[5] += 1;
        values[6] += breakdown.total;
      }
      if (breakdown.status === 'passed') values[7] += 1;
      if (breakdown.status === 'failed') values[8] += 1;
      cells.set(key, cell);
      if (breakdown.letter) letters[breakdown.letter] = (letters[breakdown.letter] || 0) + 1;
      if (!breakdown.admitted) {
        const remainingLessons = ahead.get(`${course}-${team}|${subjectKey(subject)}`) || 0;
        if (admissionOutlook(input, scheme, remainingLessons).outlook === 'unreachable') unreachableCount += 1;
        notAdmitted.push({
          studentId: Number(student.id),
          studentName: studentName(student),
          studentNumber: student.studentNumber || '',
          team,
          subject,
          preExamTotal: breakdown.preExamTotal,
          gradeCount: breakdown.gradeCount,
          issues: breakdown.admissionIssues,
        });
      }
    }
  }
  const subjects = [...new Set([...cells.values()].map((cell) => cell.subject))].sort((a, b) => a.localeCompare(b, 'az'));
  const subjectIndex = new Map(subjects.map((subject, index) => [subject, index]));
  notAdmitted.sort((left, right) => left.team - right.team || left.studentName.localeCompare(right.studentName, 'az') || left.subject.localeCompare(right.subject, 'az'));
  res.json({
    course,
    range,
    semester: scheduleSemesterRange(db, course),
    rules: { admissionMinScore: ADMISSION_MIN_SCORE, admissionMinGrades: ADMISSION_MIN_GRADES, preExamMax: PRE_EXAM_MAX },
    subjects,
    teams: [...new Set(students.map((student: AnyRecord) => Number(student.team)))].sort((a, b) => a - b),
    cells: [...cells.values()].map((cell) => [cell.team, subjectIndex.get(cell.subject), ...cell.values.map((value) => roundScore(value))]),
    letters,
    notAdmittedCount: notAdmitted.length,
    unreachableCount,
    notAdmitted: notAdmitted.slice(0, 150),
  });
}

// PUT /api/exams/results: saves (or with score null clears) the scores of one exam for many cadets.
// The same endpoint takes imported or automatically graded results through `source`.
export async function saveExamResults(req: Request, res: Response) {
  const access = requireManager(req, res);
  if (!access) return;
  const { db, viewer } = access;
  const body = req.body && typeof req.body === 'object' ? req.body : {};

  const type = body.type === 'midterm' || body.type === 'semester' ? (body.type as ExamType) : null;
  if (!type) return res.status(400).json({ error: 'İmtahan növü düzgün deyil' });
  const course = Number(body.course);
  const team = Number(body.team);
  if (!Number.isInteger(course) || course <= 0 || !Number.isInteger(team) || team <= 0) {
    return res.status(400).json({ error: 'Kurs və taqım seçilməlidir' });
  }
  if (!viewer.managesTeam(course, team)) {
    return res.status(403).json({ error: 'Bu taqım sizin səlahiyyətinizə aid deyil' });
  }
  const subject = findSubject(db, body.subject);
  if (!subject) return res.status(400).json({ error: 'Fənn tapılmadı' });
  const sequence = type === 'semester' ? 1 : Number(body.sequence);
  const scheme = schemeForSubject(db, subject.name);
  const maxScore = Number.isInteger(sequence) ? maxScoreFor(scheme, type, sequence) : null;
  if (maxScore === null) {
    return res.status(400).json({
      error: scheme.midterms.length === 0 && type === 'midterm'
        ? `${subject.name} fənnində aralıq imtahan nəzərdə tutulmayıb`
        : 'Aralıq imtahanın nömrəsi sxemə uyğun deyil',
    });
  }
  if (body.date !== undefined && !isCalendarDay(body.date)) {
    return res.status(400).json({ error: 'İmtahanın tarixi düzgün deyil' });
  }
  const date = body.date ?? todayIso();
  const source = RESULT_SOURCES.has(body.source) ? body.source : 'manual';
  const entries = Array.isArray(body.entries) ? body.entries : null;
  if (!entries || entries.length === 0) return res.status(400).json({ error: 'Saxlanacaq nəticə yoxdur' });
  if (entries.length > MAX_ENTRIES_PER_SAVE) {
    return res.status(413).json({ error: `Bir dəfəyə ən çox ${MAX_ENTRIES_PER_SAVE} nəticə saxlanıla bilər` });
  }

  const teamStudents = new Map<number, AnyRecord>(
    (db.students || [])
      .filter((student: AnyRecord) => Number(student.course) === course && Number(student.team) === team)
      .map((student: AnyRecord) => [Number(student.id), student])
  );
  // Imports identify cadets by their card number rather than the internal id.
  const byNumber = new Map<string, AnyRecord>([...teamStudents.values()].map((student) => [String(student.studentNumber || '').toUpperCase(), student]));

  const semesterRange = currentSemesterRange(new Date(`${date}T12:00:00`));
  const academics = type === 'semester' ? indexAcademics(db, [...teamStudents.values()], semesterRange) : null;
  const results = type === 'semester' ? indexResults(db, semesterRange) : null;

  const errors: string[] = [];
  // absent: the file says the cadet did not sit the exam ("gəlmədi"); kept apart from the scores.
  const accepted: Array<{ student: AnyRecord; score: number | null; absent?: boolean }> = [];
  const seen = new Set<number>();
  entries.forEach((entry: AnyRecord, index: number) => {
    const student = entry?.studentId !== undefined
      ? teamStudents.get(Number(entry.studentId))
      : byNumber.get(String(entry?.studentNumber || '').trim().toUpperCase());
    if (!student) {
      errors.push(`${ordinal(index + 1)} sətir: kursant bu taqımda tapılmadı`);
      return;
    }
    if (seen.has(Number(student.id))) {
      errors.push(`${studentName(student)}: təkrar nəticə`);
      return;
    }
    seen.add(Number(student.id));
    if (entry?.absent === true) {
      accepted.push({ student, score: null, absent: true });
      return;
    }
    const raw = entry?.score;
    if (raw === null || raw === '' || raw === undefined) {
      accepted.push({ student, score: null });
      return;
    }
    const score = Number(raw);
    if (!Number.isFinite(score) || score < 0 || score > maxScore) {
      errors.push(`${studentName(student)}: bal 0-${maxScore} arasında olmalıdır`);
      return;
    }
    // Scores carry one decimal (16.3), like every score in the journal.
    if (!hasOneDecimal(score)) {
      errors.push(`${studentName(student)}: bal ən çox bir onluq rəqəmlə yazılır (məs. 16.3)`);
      return;
    }
    if (type === 'semester') {
      const { breakdown } = scoreStudent(student, subject.name, scheme, academics!, results!);
      if (!breakdown.admitted) {
        errors.push(`${studentName(student)} semestr imtahanına buraxılmayıb: ${breakdown.admissionIssues.join('; ')}`);
        return;
      }
    }
    accepted.push({ student, score });
  });
  if (errors.length > 0) {
    const shown = errors.slice(0, 20);
    const more = errors.length > shown.length ? `\n… və daha ${errors.length - shown.length} xəta` : '';
    return res.status(400).json({
      error: { message: `Bəzi nəticələr saxlanılmadı:\n${shown.join('\n')}${more}`, code: 'invalid-results' },
    });
  }

  const now = new Date().toISOString();
  const semester = semesterKeyFor(date);
  const key = subjectKey(subject.name);
  const actorName = `${viewer.teacher.name || ''} ${viewer.teacher.surname || ''}`.trim();
  let saved = 0;
  let cleared = 0;
  let absent = 0;
  await updateDatabase((state) => {
    state.examResults = Array.isArray(state.examResults) ? state.examResults : [];
    state.examAbsences = Array.isArray(state.examAbsences) ? state.examAbsences : [];
    for (const { student, score, absent: missed } of accepted) {
      const matches = (result: AnyRecord) =>
        result.type === type &&
        Number(result.studentId) === Number(student.id) &&
        subjectKey(result.subject) === key &&
        Number(result.sequence) === sequence &&
        result.semester === semester;
      const existing = state.examResults.find(matches);
      // A missed exam is noted only while there is no score; a score saved later replaces the note.
      if (missed) {
        if (!existing && !state.examAbsences.some(matches)) {
          state.examAbsences.push({ id: randomUUID(), type, sequence, semester, studentId: Number(student.id), subject: subject.name, course, team, date, source, createdAt: now, createdById: viewer.id });
          absent += 1;
        }
        continue;
      }
      state.examAbsences = state.examAbsences.filter((item: AnyRecord) => !matches(item));
      if (score === null) {
        if (existing) {
          state.examResults = state.examResults.filter((result: AnyRecord) => !matches(result));
          cleared += 1;
        }
        continue;
      }
      if (existing) {
        Object.assign(existing, { score, maxScore, date, source, updatedAt: now, updatedById: viewer.id, updatedByName: actorName });
      } else {
        state.examResults.push({
          id: randomUUID(),
          type,
          sequence,
          semester,
          studentId: Number(student.id),
          subject: subject.name,
          course,
          team,
          score,
          maxScore,
          date,
          source,
          createdAt: now,
          createdById: viewer.id,
          updatedAt: now,
          updatedById: viewer.id,
          updatedByName: actorName,
        });
      }
      saved += 1;
    }
  });
  res.json({ saved, cleared, absent, type, sequence, subject: subject.name, semester });
}

export type AdmissionRisk = { subject: string; outlook: Exclude<AdmissionOutlook, 'admitted' | 'on-track'>; projected: number | null; best: number; preExamTotal: number; gradeCount: number; remaining: number };

/** The risk group: per cadet, the subjects of this semester whose exam admission is at risk at their
 *  pace or out of reach (admissionOutlook). `allowed` narrows the subjects (a teacher's own). */
export function admissionRisks(db: Database, students: AnyRecord[], today: string, allowed: (student: AnyRecord, subject: string) => boolean = () => true) {
  const range = currentSemesterRange(new Date(`${today}T12:00:00`));
  const academics = indexAcademics(db, students, range);
  const results = indexResults(db, range);
  const subjectsOf = teamSubjectsIndex(db, { startDate: range.startDate, endDate: range.endDate < today ? range.endDate : today });
  const ahead = gradedLessonsAhead(db, today, range.endDate);
  const schemes = new Map<string, ExamScheme>();
  const subjectsByTeam = new Map<string, string[]>();
  const risks = new Map<number, AdmissionRisk[]>();
  for (const student of students) {
    const teamKey = `${student.course}-${student.team}`;
    if (!subjectsByTeam.has(teamKey)) subjectsByTeam.set(teamKey, subjectsOf(Number(student.course), Number(student.team)));
    for (const subject of subjectsByTeam.get(teamKey)!) {
      if (!allowed(student, subject)) continue;
      if (!schemes.has(subject)) schemes.set(subject, schemeForSubject(db, subject));
      const scheme = schemes.get(subject)!;
      const { input } = scoreInputOf(student, subject, scheme, academics, results);
      const figures = scoreFigures(input, scheme);
      if (figures.admitted) continue;
      const remaining = ahead.get(`${teamKey}|${subjectKey(subject)}`) || 0;
      const outlook = admissionOutlook(input, scheme, remaining);
      if (outlook.outlook !== 'at-risk' && outlook.outlook !== 'unreachable') continue;
      const list = risks.get(Number(student.id)) || [];
      list.push({ subject, outlook: outlook.outlook, projected: outlook.projected, best: outlook.best, preExamTotal: figures.preExamTotal, gradeCount: figures.gradeCount, remaining });
      risks.set(Number(student.id), list);
    }
  }
  return risks;
}

// GET /api/exams/admission-alerts[?course&team&subject]: cadets who would not be admitted to the
// semester exam of a subject they study this semester (pre-exam score < 17 or fewer than 3 grades).
export function getAdmissionAlerts(req: Request, res: Response) {
  const access = requireManager(req, res);
  if (!access) return;
  const { db, viewer } = access;
  const courseFilter = Number(req.query.course) || null;
  const teamFilter = Number(req.query.team) || null;
  const subjectFilter = typeof req.query.subject === 'string' && req.query.subject.trim() ? subjectKey(req.query.subject) : '';
  const range = resolveRange(req.query);

  const students = managedStudents(db, viewer).filter(
    (student: AnyRecord) =>
      (courseFilter === null || Number(student.course) === courseFilter) &&
      (teamFilter === null || Number(student.team) === teamFilter)
  );
  const academics = indexAcademics(db, students, range);
  const results = indexResults(db, range);
  const subjectsCache = new Map<string, string[]>();
  const schemes = new Map<string, ExamScheme>();
  const started = { startDate: range.startDate, endDate: range.endDate < todayIso() ? range.endDate : todayIso() };

  const ahead = gradedLessonsAhead(db, todayIso(), range.endDate);
  const subjectsOf = teamSubjectsIndex(db, started);
  const alerts: AnyRecord[] = [];
  let checked = 0;
  for (const student of students) {
    const teamKey = `${student.course}-${student.team}`;
    if (!subjectsCache.has(teamKey)) subjectsCache.set(teamKey, subjectsOf(Number(student.course), Number(student.team)));
    for (const subject of subjectsCache.get(teamKey)!) {
      if (subjectFilter && subjectKey(subject) !== subjectFilter) continue;
      if (!schemes.has(subject)) schemes.set(subject, schemeForSubject(db, subject));
      const { breakdown, input } = scoreStudent(student, subject, schemes.get(subject)!, academics, results);
      checked += 1;
      if (breakdown.admitted) continue;
      const missingGrades = Math.max(0, ADMISSION_MIN_GRADES - breakdown.gradeCount);
      const remainingLessons = ahead.get(`${student.course}-${student.team}|${subjectKey(subject)}`) || 0;
      const outlook = admissionOutlook(input, schemes.get(subject)!, remainingLessons);
      alerts.push({
        studentId: Number(student.id),
        studentName: studentName(student),
        studentNumber: student.studentNumber || '',
        course: Number(student.course),
        team: Number(student.team),
        subject,
        gradeCount: breakdown.gradeCount,
        average: breakdown.average,
        preExamTotal: breakdown.preExamTotal,
        missingPoints: roundScore(Math.max(0, ADMISSION_MIN_SCORE - breakdown.preExamTotal)),
        missingGrades,
        remainingLessons,
        // Out of reach: even all 10s and full marks for what is left do not meet the rule.
        reachable: outlook.outlook !== 'unreachable',
        // at-risk: at the cadet's own pace the rule is not met; projected and best pre-exam points.
        outlook: outlook.outlook,
        projected: outlook.projected,
        best: outlook.best,
        issues: breakdown.admissionIssues,
      });
    }
  }
  alerts.sort((a, b) => a.course - b.course || a.team - b.team || a.studentName.localeCompare(b.studentName, 'az') || a.subject.localeCompare(b.subject, 'az'));
  res.json({
    range,
    semester: scheduleSemesterRange(db),
    rules: { admissionMinScore: ADMISSION_MIN_SCORE, admissionMinGrades: ADMISSION_MIN_GRADES },
    checkedCount: checked,
    alertCount: alerts.length,
    unreachableCount: alerts.filter((alert) => !alert.reachable).length,
    atRiskCount: alerts.filter((alert) => alert.outlook === 'at-risk').length,
    // The same in cadets (one cadet may lack admission in several subjects).
    unreachableCadets: new Set(alerts.filter((alert) => !alert.reachable).map((alert) => alert.studentId)).size,
    atRiskCadets: new Set(alerts.filter((alert) => alert.reachable && alert.outlook === 'at-risk').map((alert) => alert.studentId)).size,
    // records=0: the counts only (the home page's figure).
    alerts: req.query.records === '0' ? [] : alerts,
  });
}
