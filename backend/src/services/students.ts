import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { updateDatabase } from '../database/init.js';
import { getAccessContext, requireManager } from '../middleware/accessControl.js';
import { type ViewerAccess } from '../security/accessControl.js';
import { recordCourseTeam } from './journal.js';
import { actorFrom, addDeletedArchiveEntry, describeStudent, takeStudentsOut } from './deletedArchive.js';
import { applyPaginationHeaders, paginate } from '../utils/pagination.js';
import { ordinal } from './ordinals.js';
import { studentExamSummary } from './exams.js';
import { semesterFiguresByStudent } from './overview.js';
import { STUDENT_NUMBER_HINT, isValidStudentNumber, normalizeStudentNumber } from './studentNumber.js';
import {
  buildCanonicalFamily,
  clearLegacyFamilyFields,
  extractCanonicalFamily,
} from './family.js';
import { projectCadets } from './cadetProjection.js';

type ImportRow = {
  name?: string;
  surname?: string;
  studentNumber?: string;
  email?: string;
  phone?: string;
};

// Cadets of a course/team may be changed by admins and by the inspector of that course.
function requireManagedTeam(res: Response, viewer: ViewerAccess, course: unknown, team: unknown) {
  if (viewer.managesTeam(course, team)) return true;
  res.status(403).json({
    error: viewer.isInspector ? 'Bu kurs/taqım sizin səlahiyyətinizdə deyil' : 'Bu əməliyyat yalnız admin və ya inspektor üçündür',
  });
  return false;
}

type LifecycleConfig = {
  maxCourse: number;
  promotionMonth: number;
  promotionDay: number;
  lastPromotionYear: number | null;
  teamsByCourse?: Record<string, number[]>;
  removedTeamsByCourse?: Record<string, number[]>;
};

export function getLifecycleConfig(raw: any): LifecycleConfig {
  const rawTeamsByCourse =
    raw?.teamsByCourse && typeof raw.teamsByCourse === 'object' && !Array.isArray(raw.teamsByCourse)
      ? raw.teamsByCourse
      : {};
  const rawRemovedTeamsByCourse =
    raw?.removedTeamsByCourse && typeof raw.removedTeamsByCourse === 'object' && !Array.isArray(raw.removedTeamsByCourse)
      ? raw.removedTeamsByCourse
      : {};
  const normalizedTeamsByCourse = Object.fromEntries(
    Object.entries(rawTeamsByCourse).map(([courseKey, teams]) => [
      String(courseKey),
      [...new Set((Array.isArray(teams) ? teams : [])
        .map((item) => Number(item))
        .filter((item) => Number.isFinite(item) && item > 0))]
        .sort((a, b) => a - b),
    ])
  );
  const normalizedRemovedTeamsByCourse = Object.fromEntries(
    Object.entries(rawRemovedTeamsByCourse).map(([courseKey, teams]) => [
      String(courseKey),
      [...new Set((Array.isArray(teams) ? teams : [])
        .map((item) => Number(item))
        .filter((item) => Number.isFinite(item) && item > 0))]
        .sort((a, b) => a - b),
    ])
  );

  return {
    maxCourse: Number(raw?.maxCourse || 4),
    promotionMonth: Number(raw?.promotionMonth || 8),
    promotionDay: Number(raw?.promotionDay || 30),
    lastPromotionYear:
      raw?.lastPromotionYear === null || raw?.lastPromotionYear === undefined
        ? null
        : Number(raw.lastPromotionYear),
    teamsByCourse: normalizedTeamsByCourse,
    removedTeamsByCourse: normalizedRemovedTeamsByCourse,
  };
}

function getAvailableCourses(config: LifecycleConfig) {
  const maxCourse = Number(config.maxCourse || 4);
  return Array.from({ length: maxCourse }, (_, index) => index + 1);
}

function getTeamsByCourse(config: LifecycleConfig, activeStudents: any[]) {
  const result = new Map<number, Set<number>>();
  const explicitlyConfiguredCourses = new Set(
    Object.keys(config.teamsByCourse || {})
      .map((courseKey) => Number(courseKey))
      .filter((course) => Number.isFinite(course) && course > 0)
  );

  for (const course of getAvailableCourses(config)) {
    result.set(course, new Set<number>());
  }

  for (const [courseKey, teams] of Object.entries(config.teamsByCourse || {})) {
    const course = Number(courseKey);
    if (!Number.isFinite(course) || course < 1) continue;
    if (!result.has(course)) result.set(course, new Set<number>());
    for (const team of teams || []) {
      const teamNo = Number(team);
      if (Number.isFinite(teamNo) && teamNo > 0) {
        result.get(course)?.add(teamNo);
      }
    }
  }

  for (const student of activeStudents || []) {
    const course = Number(student?.course);
    const team = Number(student?.team);
    if (!Number.isFinite(course) || !Number.isFinite(team) || course < 1 || team < 1) continue;
    const removedTeams = new Set(config.removedTeamsByCourse?.[String(course)] || []);
    if (removedTeams.has(team)) continue;
    if (!result.has(course)) result.set(course, new Set<number>());
    result.get(course)?.add(team);
  }

  for (const course of getAvailableCourses(config)) {
    if (!result.has(course)) result.set(course, new Set<number>());
    if ((result.get(course)?.size || 0) === 0 && !explicitlyConfiguredCourses.has(course)) {
      result.get(course)?.add(1);
    }
  }

  return [...result.entries()]
    .map(([course, teams]) => ({
      course,
      teams: [...teams].sort((a, b) => a - b),
    }))
    .sort((a, b) => a.course - b.course);
}

function getFirstCourseQuotaOpen(config: LifecycleConfig, now: Date) {
  const promotionDate = new Date(now.getFullYear(), config.promotionMonth - 1, config.promotionDay, 0, 0, 0, 0);
  return now >= promotionDate || config.lastPromotionYear === now.getFullYear();
}

function nextStudentId(...studentGroups: any[][]) {
  return Math.max(0, ...studentGroups.flat().map((item) => Number(item?.id) || 0)) + 1;
}

function buildArchiveId(student: any, now: Date, archiveReason: string) {
  const raw = [
    student?.id,
    student?.studentNumber,
    archiveReason,
    now.toISOString(),
  ].map((item) => String(item || '').trim()).filter(Boolean).join('-');

  return `archive-${raw.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 110)}`;
}

function getArchiveLookupId(student: any) {
  return String(student?.archiveId || student?.id || '').trim();
}

function matchesArchiveLookup(student: any, requestedId: string) {
  if (getArchiveLookupId(student) === requestedId) return true;
  const numericRequestedId = Number(requestedId);
  return Number.isFinite(numericRequestedId) && Number(student?.id) === numericRequestedId;
}

function normalizeSearch(value: unknown) {
  return String(value || '').trim().toLowerCase();
}

function matchesContains(value: unknown, needle: unknown) {
  const normalizedNeedle = normalizeSearch(needle);
  if (!normalizedNeedle) return true;
  return normalizeSearch(value).includes(normalizedNeedle);
}

export function buildArchivedStudentRecord(db: any, student: any, now: Date, archiveReason: string) {
  const studentId = Number(student.id);
  return {
    ...student,
    archiveId: student.archiveId || buildArchiveId(student, now, archiveReason),
    graduationYear: now.getFullYear(),
    archivedAt: now.toISOString(),
    archiveReason,
    updatedAt: now.toISOString(),
    academicArchive: {
      grades: (db.grades || []).filter((item: any) => Number(item.studentId) === studentId),
      attendance: (db.attendance || []).filter((item: any) => Number(item.studentId) === studentId),
    },
  };
}

function getStudentGrades(db: any, student: any) {
  const archivedGrades = Array.isArray(student?.academicArchive?.grades)
    ? student.academicArchive.grades
    : Array.isArray(student?.grades)
      ? student.grades
      : [];
  if (archivedGrades.length > 0) return archivedGrades;
  return (db.grades || []).filter((item: any) => Number(item.studentId) === Number(student?.id));
}

function getStudentAttendance(db: any, student: any) {
  const archivedAttendance = Array.isArray(student?.academicArchive?.attendance)
    ? student.academicArchive.attendance
    : Array.isArray(student?.attendance)
      ? student.attendance
      : [];
  if (archivedAttendance.length > 0) return archivedAttendance;
  return (db.attendance || []).filter((item: any) => Number(item.studentId) === Number(student?.id));
}

function getStudentNotes(db: any, studentId: number) {
  return (Array.isArray(db.studentNotes) ? db.studentNotes : [])
    .filter((item: any) => Number(item.studentId) === Number(studentId))
    .sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function findStudentInAnyList(db: any, studentId: number) {
  return (
    (db.students || []).find((item: any) => Number(item.id) === studentId) ||
    (db.archivedStudents || []).find((item: any) => Number(item.id) === studentId)
  );
}

type RecordIndex = { grades: Map<number, any[]>; attendance: Map<number, any[]> };

// Grades and attendance grouped by cadet once, for lists that summarize many cadets (searching
// every record again for each of 1900 cadets took seconds).
function indexRecordsByStudent(db: any): RecordIndex {
  const group = (records: any[]) => {
    const map = new Map<number, any[]>();
    for (const record of records || []) {
      const id = Number(record.studentId);
      const list = map.get(id);
      if (list) list.push(record);
      else map.set(id, [record]);
    }
    return map;
  };
  return { grades: group(db.grades), attendance: group(db.attendance) };
}

function summarizeStudent(db: any, student: any, status: 'active' | 'archived', index?: RecordIndex) {
  const archived = Array.isArray(student?.academicArchive?.grades) || Array.isArray(student?.grades);
  const grades = index && !archived ? index.grades.get(Number(student.id)) || [] : getStudentGrades(db, student);
  const attendance = index && !archived ? index.attendance.get(Number(student.id)) || [] : getStudentAttendance(db, student);
  const numericGrades = grades.map((item: any) => Number(item.grade)).filter((grade: number) => Number.isFinite(grade));
  const averageGrade = numericGrades.length > 0
    ? Math.round((numericGrades.reduce((sum: number, grade: number) => sum + grade, 0) / numericGrades.length) * 10) / 10
    : null;

  const { academicArchive: _archive, grades: _grades, attendance: _attendance, ...studentFields } = student;
  const canonicalFamily = extractCanonicalFamily(student);
  clearLegacyFamilyFields(studentFields);
  if (canonicalFamily) studentFields.family = canonicalFamily;
  else delete studentFields.family;
  return {
    ...studentFields,
    ...(status === 'archived' ? { archiveId: getArchiveLookupId(student) } : {}),
    status,
    gradeCount: grades.length,
    attendanceCount: attendance.length,
    averageGrade,
  };
}

// One row per course and subject, so a cadet's grades from earlier courses stay visible after
// promotion (they are kept for the final results of the 4th course).
function buildSubjectGradeTable(grades: any[], student?: any) {
  const bySubject = new Map<string, { subject: string; course: number | null; count: number; averageGrade: number | null; grades: any[] }>();
  for (const grade of grades) {
    const subject = String(grade?.subject || 'Fənn qeyd olunmayıb').trim() || 'Fənn qeyd olunmayıb';
    const { course } = recordCourseTeam(grade, student);
    const courseNo = Number.isFinite(course) && course > 0 ? course : null;
    const key = `${courseNo ?? '-'}|${subject}`;
    const current = bySubject.get(key) || { subject, course: courseNo, count: 0, averageGrade: null, grades: [] };
    current.grades.push(grade);
    current.count += 1;
    bySubject.set(key, current);
  }

  return [...bySubject.values()].map((item) => {
    const numericGrades = item.grades.map((grade: any) => Number(grade.grade)).filter((grade: number) => Number.isFinite(grade));
    return {
      ...item,
      averageGrade: numericGrades.length > 0
        ? Math.round((numericGrades.reduce((sum: number, grade: number) => sum + grade, 0) / numericGrades.length) * 10) / 10
        : null,
    };
  }).sort((a, b) => (Number(a.course) || 0) - (Number(b.course) || 0) || a.subject.localeCompare(b.subject, 'az'));
}

// Average per course over the whole history.
function buildCourseSummary(grades: any[], student?: any) {
  const byCourse = new Map<number, number[]>();
  for (const grade of grades) {
    const { course } = recordCourseTeam(grade, student);
    const value = Number(grade?.grade);
    if (!Number.isFinite(course) || course < 1 || !Number.isFinite(value)) continue;
    byCourse.set(course, [...(byCourse.get(course) || []), value]);
  }
  return [...byCourse.entries()]
    .sort(([left], [right]) => left - right)
    .map(([course, values]) => ({
      course,
      gradeCount: values.length,
      averageGrade: Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10,
    }));
}

function withCourse(record: any, student: any) {
  const { course, team } = recordCourseTeam(record, student);
  return { ...record, course: Number.isFinite(course) ? course : null, team: Number.isFinite(team) ? team : null };
}

function filterStudents(students: any[], query: Record<string, any>) {
  const q = normalizeSearch(query.q);
  const course = query.course ? Number(query.course) : null;
  const team = query.team ? Number(query.team) : null;
  const graduationYear = query.graduationYear ? Number(query.graduationYear) : null;
  const archivedFrom = query.archivedFrom ? new Date(`${String(query.archivedFrom).slice(0, 10)}T00:00:00`) : null;
  const archivedTo = query.archivedTo ? new Date(`${String(query.archivedTo).slice(0, 10)}T23:59:59`) : null;

  return students.filter((student) => {
    const fullName = `${student?.name || ''} ${student?.surname || ''}`.trim();
    const searchable = [
      student?.name,
      student?.surname,
      fullName,
      student?.studentNumber,
      student?.email,
      student?.phone,
      student?.kafedra,
    ].map(normalizeSearch).join(' ');

    if (q && !searchable.includes(q)) return false;
    if (!matchesContains(student?.name, query.name)) return false;
    if (!matchesContains(student?.surname, query.surname)) return false;
    if (!matchesContains(student?.studentNumber, query.studentNumber)) return false;
    if (!matchesContains(student?.kafedra, query.kafedra)) return false;
    if (course && Number(student?.course) !== course) return false;
    if (team && Number(student?.team) !== team) return false;
    if (graduationYear && Number(student?.graduationYear) !== graduationYear) return false;
    if (!matchesContains(student?.archiveReason, query.archiveReason)) return false;
    if (archivedFrom || archivedTo) {
      const archivedAt = student?.archivedAt ? new Date(student.archivedAt) : null;
      if (!archivedAt || Number.isNaN(archivedAt.getTime())) return false;
      if (archivedFrom && archivedAt < archivedFrom) return false;
      if (archivedTo && archivedAt > archivedTo) return false;
    }
    return true;
  });
}

export async function listStudents(req: Request, res: Response) {
  try {
    const { course, team } = req.query;
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    // Shared Data Projection seam: teachers receive strict CADETS_CORE allow-listed rows
    // (zero nested or flat family PII); managers receive canonical nested `family`.
    const paged = projectCadets(db, viewer, {
      course,
      team,
      query: req.query as Record<string, unknown>,
      includeFamilyForManagers: true,
      sortByName: true,
      enforceDefaultPagination: false,
    });
    if (paged.applied) applyPaginationHeaders(res, paged.pagination);
    res.json(paged.records);
  } catch (error) {
    console.error('Get students error:', error);
    res.status(500).json({ error: 'Kursant siyahısı yüklənərkən xəta baş verdi' });
  }
}

export async function getStudentsMeta(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    const now = new Date();
    const config = getLifecycleConfig(db.courseLifecycle);

    const active = (db.students || []).filter((item: any) => viewer.coversTeam(item.course, item.team));
    const archived = (db.archivedStudents || []).filter((item: any) => viewer.coversTeam(item.course, item.team));
    // Inspectors and teachers see only their own courses and teams.
    const coversCourse = (courseNo: number) =>
      viewer.isAdmin || (viewer.isInspector ? viewer.managedCourses.has(courseNo) : [...viewer.teamKeys].some((key) => key.startsWith(`${courseNo}:`)));
    const courseOptions = getAvailableCourses(config).filter(coversCourse);
    const activeCountsByCourse = courseOptions.map((courseNo) => ({
      course: courseNo,
      count: active.filter((item: any) => Number(item.course) === courseNo).length,
    }));
    const teamsByCourse = getTeamsByCourse(config, active)
      .filter((item) => coversCourse(item.course))
      .map((item) => ({ ...item, teams: item.teams.filter((team) => viewer.coversTeam(item.course, team)) }));
    const teams = [...new Set(teamsByCourse.flatMap((item) => item.teams))].sort((a, b) => a - b);
    // Cadets per platoon, for the platoon grid (a platoon holds at most 25).
    const perTeam = new Map<string, number>();
    for (const item of active) perTeam.set(`${item.course}:${item.team}`, (perTeam.get(`${item.course}:${item.team}`) || 0) + 1);
    const activeCountsByTeam = teamsByCourse.flatMap((item) => item.teams.map((team) => ({ course: item.course, team, count: perTeam.get(`${item.course}:${team}`) || 0 })));
    const currentYearPromotionDateIso = new Date(now.getFullYear(), config.promotionMonth - 1, config.promotionDay).toISOString();

    res.json({
      lifecycle: {
        ...config,
        firstCourseQuotaOpen: getFirstCourseQuotaOpen(config, now),
        currentYearPromotionDate: currentYearPromotionDateIso,
        // The day has come and the courses have not moved up this year: "Yeni tədris ili" reminds.
        promotionDue: now >= new Date(currentYearPromotionDateIso) && config.lastPromotionYear !== now.getFullYear(),
      },
      activeCountsByCourse,
      activeCountsByTeam,
      totalActiveStudents: active.length,
      totalArchivedStudents: archived.length,
      availableCourses: courseOptions,
      teamsByCourse,
      teamOptions: teams,
    });
  } catch (error) {
    console.error('Get students meta error:', error);
    res.status(500).json({ error: 'Kurs və taqım məlumatları yüklənərkən xəta baş verdi' });
  }
}

export async function searchStudents(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    if (!requireManager(res, viewer, 'Bu bölmə yalnız admin və inspektor üçündür')) return;

    const found = filterStudents((db.students || []).filter((item: any) => viewer.managesTeam(item.course, item.team)), req.query as Record<string, any>);
    // This semester's figures for the list: 100-point average, attendance and risk.
    const figures = semesterFiguresByStudent(db, viewer, found);
    const index = indexRecordsByStudent(db);
    const students = found
      .map((student) => ({ ...summarizeStudent(db, student, 'active', index), ...figures.get(Number(student.id)) }))
      .sort((a, b) => `${a.surname} ${a.name}`.localeCompare(`${b.surname} ${b.name}`, 'az'));

    res.json({ total: students.length, students: paginate(req, res, students) });
  } catch (error) {
    console.error('Search students error:', error);
    res.status(500).json({ error: 'Kursant axtarışı zamanı xəta baş verdi' });
  }
}

export async function getStudentProfile(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    if (!requireManager(res, viewer, 'Kursant profili yalnız admin və inspektor üçündür')) return;

    const student = (db.students || []).find((item: any) => Number(item.id) === Number(req.params.id));
    if (!student || !viewer.managesTeam(student.course, student.team)) {
      return res.status(404).json({ error: 'Kursant tapılmadı' });
    }

    // The whole history: grades and attendance of every course the cadet has been in.
    const grades = getStudentGrades(db, student)
      .map((item: any) => withCourse(item, student))
      .sort((a: any, b: any) => String(b.date || '').localeCompare(String(a.date || '')));
    const attendance = getStudentAttendance(db, student)
      .map((item: any) => withCourse(item, student))
      .sort((a: any, b: any) => String(b.date || '').localeCompare(String(a.date || '')));

    res.json({
      student: summarizeStudent(db, student, 'active'),
      grades,
      attendance,
      gradeTable: buildSubjectGradeTable(grades, student),
      courseSummary: buildCourseSummary(grades, student),
      notes: getStudentNotes(db, Number(student.id)),
      exams: studentExamSummary(db, student, { current: true }),
    });
  } catch (error) {
    console.error('Get student profile error:', error);
    res.status(500).json({ error: 'Kursant profili yüklənərkən xəta baş verdi' });
  }
}

export async function listArchivedStudents(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    if (!requireManager(res, viewer, 'Arxiv bölməsi yalnız admin və inspektor üçündür')) return;

    const visible = (db.archivedStudents || []).filter((item: any) => viewer.managesTeam(item.course, item.team));
    const students = filterStudents(visible, req.query as Record<string, any>)
      .map((student) => summarizeStudent(db, student, 'archived'))
      .sort((a, b) => Number(b.graduationYear || 0) - Number(a.graduationYear || 0) || `${a.surname} ${a.name}`.localeCompare(`${b.surname} ${b.name}`, 'az'));

    const years = [...new Set(visible
      .map((student: any) => Number(student.graduationYear))
      .filter((year: number) => Number.isFinite(year) && year > 0))]
      .sort((a, b) => b - a);

    res.json({ total: students.length, years, students: paginate(req, res, students) });
  } catch (error) {
    console.error('List archived students error:', error);
    res.status(500).json({ error: 'Arxivdəki kursantlar yüklənərkən xəta baş verdi' });
  }
}

export async function getArchivedStudentProfile(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    if (!requireManager(res, viewer, 'Arxiv profili yalnız admin və inspektor üçündür')) return;

    const requestedId = String(req.params.id || '').trim();
    const student = (db.archivedStudents || []).find((item: any) => matchesArchiveLookup(item, requestedId));
    if (!student || !viewer.managesTeam(student.course, student.team)) {
      return res.status(404).json({ error: 'Arxivdə belə kursant tapılmadı' });
    }

    const grades = getStudentGrades(db, student)
      .map((item: any) => withCourse(item, student))
      .sort((a: any, b: any) => String(b.date || '').localeCompare(String(a.date || '')));
    const attendance = getStudentAttendance(db, student)
      .map((item: any) => withCourse(item, student))
      .sort((a: any, b: any) => String(b.date || '').localeCompare(String(a.date || '')));

    res.json({
      student: summarizeStudent(db, student, 'archived'),
      grades,
      attendance,
      gradeTable: buildSubjectGradeTable(grades, student),
      courseSummary: buildCourseSummary(grades, student),
      notes: getStudentNotes(db, Number(student.id)),
      exams: studentExamSummary(db, student, { current: false }),
    });
  } catch (error) {
    console.error('Get archived student profile error:', error);
    res.status(500).json({ error: 'Arxiv profili yüklənərkən xəta baş verdi' });
  }
}

export async function listStudentNotes(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    if (!requireManager(res, viewer, 'Kursant qeydləri yalnız admin və inspektor üçündür')) return;

    const studentId = Number(req.params.id);
    const student = findStudentInAnyList(db, studentId);
    if (!student || !viewer.managesTeam(student.course, student.team)) {
      return res.status(404).json({ error: 'Kursant tapılmadı' });
    }

    res.json(getStudentNotes(db, studentId));
  } catch (error) {
    console.error('List student notes error:', error);
    res.status(500).json({ error: 'Kursant qeydlərini yükləmək mümkün olmadı' });
  }
}

export async function createStudentNote(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    if (!requireManager(res, viewer, 'Kursant qeydi yalnız admin və inspektor üçündür')) return;

    const studentId = Number(req.params.id);
    const student = findStudentInAnyList(db, studentId);
    if (!student || !viewer.managesTeam(student.course, student.team)) {
      return res.status(404).json({ error: 'Kursant tapılmadı' });
    }

    const text = String(req.body.note || '').trim();
    if (!text) return res.status(400).json({ error: 'Qeyd mətni boş ola bilməz' });

    const now = new Date().toISOString();
    const note = {
      id: randomUUID(),
      studentId,
      note: text,
      createdById: req.teacher?.id,
      createdByUsername: req.teacher?.username,
      createdAt: now,
      updatedAt: now,
    };

    await updateDatabase((state) => {
      state.studentNotes = Array.isArray((state as any).studentNotes) ? (state as any).studentNotes : [];
      (state as any).studentNotes.unshift(note);
    });

    res.status(201).json(note);
  } catch (error) {
    console.error('Create student note error:', error);
    res.status(500).json({ error: 'Kursant qeydini saxlamaq mümkün olmadı' });
  }
}

export async function restoreArchivedStudent(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    if (!requireManager(res, viewer, 'Arxivdən bərpa yalnız admin və inspektor üçündür')) return;

    const requestedId = String(req.params.id || '').trim();
    const archivedTarget = (db.archivedStudents || []).find((item: any) => matchesArchiveLookup(item, requestedId));
    if (!archivedTarget || !viewer.managesTeam(archivedTarget.course, archivedTarget.team)) {
      return res.status(404).json({ error: 'Arxivdə belə kursant tapılmadı' });
    }
    let restoredStudent: any = null;

    await updateDatabase((state) => {
      state.archivedStudents = Array.isArray(state.archivedStudents) ? state.archivedStudents : [];
      state.students = Array.isArray(state.students) ? state.students : [];
      state.grades = Array.isArray(state.grades) ? state.grades : [];
      state.attendance = Array.isArray(state.attendance) ? state.attendance : [];

      const archivedIndex = state.archivedStudents.findIndex((item: any) => matchesArchiveLookup(item, requestedId));
      if (archivedIndex === -1) return;

      const archived = state.archivedStudents[archivedIndex];
      const studentNumber = String(archived.studentNumber || '').trim();
      const hasDuplicateNumber = studentNumber && state.students.some((item: any) =>
        String(item.studentNumber || '').trim() === studentNumber
      );
      if (hasDuplicateNumber) {
        restoredStudent = { duplicateStudentNumber: studentNumber };
        return;
      }

      const activeIds = new Set(state.students.map((item: any) => Number(item.id)));
      const restoredId = activeIds.has(Number(archived.id))
        ? nextStudentId(state.students, state.archivedStudents)
        : Number(archived.id);
      const nowIso = new Date().toISOString();
      const archiveGrades = Array.isArray(archived?.academicArchive?.grades) ? archived.academicArchive.grades : [];
      const archiveAttendance = Array.isArray(archived?.academicArchive?.attendance) ? archived.academicArchive.attendance : [];
      const { academicArchive, archiveId, archivedAt, archiveReason, graduationYear, status, ...studentFields } = archived;

      restoredStudent = {
        ...studentFields,
        id: restoredId,
        updatedAt: nowIso,
        restoredAt: nowIso,
      };

      const gradeIds = new Set((state.grades || []).map((item: any) => String(item.id || '')));
      const attendanceIds = new Set((state.attendance || []).map((item: any) => String(item.id || '')));
      state.grades.push(...archiveGrades
        .filter((item: any) => !gradeIds.has(String(item.id || '')))
        .map((item: any) => ({ ...item, studentId: restoredId, updatedAt: nowIso })));
      state.attendance.push(...archiveAttendance
        .filter((item: any) => !attendanceIds.has(String(item.id || '')))
        .map((item: any) => ({ ...item, studentId: restoredId, updatedAt: nowIso })));
      state.students.push(restoredStudent);
      state.archivedStudents.splice(archivedIndex, 1);
    });

    if (!restoredStudent) {
      return res.status(404).json({ error: 'Arxivdə belə kursant tapılmadı' });
    }
    if (restoredStudent.duplicateStudentNumber) {
      return res.status(409).json({
        error: `Bu vəsiqə nömrəsi aktiv kursantlardan birinə məxsusdur: ${restoredStudent.duplicateStudentNumber}`,
      });
    }

    res.json({ success: true, student: restoredStudent });
  } catch (error) {
    console.error('Restore archived student error:', error);
    res.status(500).json({ error: 'Arxivdən bərpa zamanı xəta baş verdi' });
  }
}

export async function addTeamToCourse(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { viewer } = context;

    const course = Number(req.body?.course);
    const team = Number(req.body?.team);
    if (!Number.isFinite(course) || course < 1) {
      return res.status(400).json({ error: 'Kurs düzgün rəqəm olmalıdır' });
    }
    if (!Number.isFinite(team) || team < 1) {
      return res.status(400).json({ error: 'Taqım düzgün rəqəm olmalıdır' });
    }
    // A new team belongs to a whole course: admins, or the inspector assigned the whole course.
    if (!viewer.managesWholeCourse(course)) {
      return res.status(403).json({ error: 'Bu kursa taqım əlavə etmək üçün icazəniz yoxdur' });
    }
    // Adding a team must not silently extend the course count (that moves graduation to a later course).
    const maxCourse = getLifecycleConfig(context.db.courseLifecycle).maxCourse;
    if (course > maxCourse) {
      return res.status(400).json({ error: `Kurs 1-${maxCourse} aralığında olmalıdır` });
    }

    await updateDatabase((db) => {
      db.courseLifecycle = db.courseLifecycle && typeof db.courseLifecycle === 'object' ? db.courseLifecycle : {};
      const config = getLifecycleConfig(db.courseLifecycle);
      const nextTeams = new Set<number>(config.teamsByCourse?.[String(course)] || []);
      const nextRemovedTeams = new Set<number>(config.removedTeamsByCourse?.[String(course)] || []);
      nextTeams.add(team);
      nextRemovedTeams.delete(team);
      db.courseLifecycle = {
        ...db.courseLifecycle,
        teamsByCourse: {
          ...(config.teamsByCourse || {}),
          [String(course)]: [...nextTeams].sort((a, b) => a - b),
        },
        removedTeamsByCourse: {
          ...(config.removedTeamsByCourse || {}),
          [String(course)]: [...nextRemovedTeams].sort((a, b) => a - b),
        },
      };
    });

    return getStudentsMeta(req, res);
  } catch (error) {
    console.error('Add team to course error:', error);
    return res.status(500).json({ error: 'Taqım əlavə edilərkən xəta baş verdi' });
  }
}

// Removing a team moves its cadets, their grades, attendance and notes, and the team's lessons into
// the deleted-data archive, from where all of it can be restored.
export async function removeTeamFromCourse(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { viewer } = context;

    const course = Number(req.params.course);
    const team = Number(req.params.team);
    if (!Number.isFinite(course) || course < 1 || !Number.isFinite(team) || team < 1) {
      return res.status(400).json({ error: 'Kurs və taqım düzgün rəqəm olmalıdır' });
    }
    if (!requireManagedTeam(res, viewer, course, team)) return;

    await updateDatabase((db) => {
      db.courseLifecycle = db.courseLifecycle && typeof db.courseLifecycle === 'object' ? db.courseLifecycle : {};
      db.schedule = Array.isArray(db.schedule) ? db.schedule : [];
      db.teachers = db.teachers && typeof db.teachers === 'object' ? db.teachers : {};

      const config = getLifecycleConfig(db.courseLifecycle);
      const currentTeams = new Set<number>(config.teamsByCourse?.[String(course)] || []);
      const removedTeams = new Set<number>(config.removedTeamsByCourse?.[String(course)] || []);
      const studentIds = new Set<number>(
        (db.students || [])
          .filter((item: any) => Number(item.course) === course && Number(item.team) === team)
          .map((item: any) => Number(item.id))
      );

      const data = takeStudentsOut(db, studentIds);
      const isTeamLesson = (item: any) => Number(item.course) === course && Number(item.team) === team;
      data.schedule = db.schedule.filter(isTeamLesson);
      db.schedule = db.schedule.filter((item: any) => !isTeamLesson(item));
      data.team = { course, team };
      data.inspectorAssignments = [];

      Object.values(db.teachers).forEach((teacher: any) => {
        if (!Array.isArray(teacher.assignedCourses)) {
          teacher.assignedCourses = [];
          return;
        }
        teacher.assignedCourses = teacher.assignedCourses.filter((item: any) => {
          const matches = Number(item?.course) === course && Number(item?.team) === team;
          if (matches) data.inspectorAssignments?.push({ teacherId: teacher.id, course, team });
          return !matches;
        });
      });

      addDeletedArchiveEntry(db, 'team', `${ordinal(course)} kurs, ${ordinal(team)} taqım`, data, actorFrom(req, db));

      currentTeams.delete(team);
      removedTeams.add(team);
      db.courseLifecycle = {
        ...db.courseLifecycle,
        teamsByCourse: {
          ...(config.teamsByCourse || {}),
          [String(course)]: [...currentTeams].sort((a, b) => a - b),
        },
        removedTeamsByCourse: {
          ...(config.removedTeamsByCourse || {}),
          [String(course)]: [...removedTeams].sort((a, b) => a - b),
        },
      };
    });

    return getStudentsMeta(req, res);
  } catch (error) {
    console.error('Remove team from course error:', error);
    return res.status(500).json({ error: 'Taqım silinərkən xəta baş verdi' });
  }
}

export async function importStudents(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, access, viewer } = context;

    const course = Number(req.body?.course);
    const team = Number(req.body?.team);
    const students = Array.isArray(req.body?.students) ? (req.body.students as ImportRow[]) : [];

    const maxCourse = getLifecycleConfig(db.courseLifecycle).maxCourse;
    if (!Number.isFinite(course) || course < 1 || course > maxCourse) {
      return res.status(400).json({ error: `Kurs 1-${maxCourse} aralığında olmalıdır` });
    }
    if (!Number.isFinite(team) || team < 1) {
      return res.status(400).json({ error: 'Taqım düzgün rəqəm olmalıdır' });
    }
    if (!requireManagedTeam(res, viewer, course, team)) return;
    if (students.length === 0) {
      return res.status(400).json({ error: 'İdxal üçün ən azı bir kursant olmalıdır' });
    }
    if (students.length > 1000) {
      return res.status(400).json({ error: 'Bir dəfəyə ən çoxu 1000 kursant idxal etmək olar' });
    }

    const existingNumbers = new Set([...(db.students || []), ...(db.archivedStudents || [])]
      .map((item: any) => String(item.studentNumber || '').trim())
      .filter(Boolean));
    let nextId = nextStudentId(db.students || [], db.archivedStudents || []);
    const nowIso = new Date().toISOString();

    const created: any[] = [];
    const skipped: Array<{ studentNumber: string; reason: string }> = [];

    for (const row of students) {
      const name = String(row?.name || '').trim().slice(0, 50);
      const surname = String(row?.surname || '').trim().slice(0, 50);
      const studentNumber = normalizeStudentNumber(row?.studentNumber).slice(0, 40);
      const email = String(row?.email || '').trim().slice(0, 120);
      const phone = String(row?.phone || '').trim().slice(0, 30);

      if (!name || !surname || !studentNumber) {
        skipped.push({ studentNumber: studentNumber || '-', reason: 'Ad, soyad və vəsiqə nömrəsi boş ola bilməz' });
        continue;
      }

      if (!isValidStudentNumber(studentNumber)) {
        skipped.push({ studentNumber, reason: STUDENT_NUMBER_HINT });
        continue;
      }

      if (existingNumbers.has(studentNumber)) {
        skipped.push({ studentNumber, reason: 'Bu vəsiqə nömrəsi artıq mövcuddur' });
        continue;
      }

      const student = {
        id: nextId++,
        name,
        surname,
        course,
        team,
        kafedra: access.teacher.kafedra,
        studentNumber,
        email: email || undefined,
        phone: phone || undefined,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      created.push(student);
      existingNumbers.add(studentNumber);
    }

    if (created.length > 0) {
      await updateDatabase((state) => {
        state.students = Array.isArray(state.students) ? state.students : [];
        state.students.push(...created);
      });
    }

    res.status(201).json({
      success: true,
      createdCount: created.length,
      skippedCount: skipped.length,
      skipped,
      created,
    });
  } catch (error) {
    console.error('Import students error:', error);
    res.status(500).json({ error: 'Kursantlar idxal edilərkən xəta baş verdi' });
  }
}

export async function createStudent(req: Request, res: Response) {
  try {
    const { name, surname, course, team, email, phone } = req.body;
    const studentNumber = normalizeStudentNumber(req.body.studentNumber);

    if (!name || !surname || !course || !team || !studentNumber) {
      return res.status(400).json({ error: 'Zəhmət olmasa, bütün tələb olunan xanaları doldurun' });
    }

    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, access, viewer } = context;
    if (!requireManagedTeam(res, viewer, course, team)) return;
    if (!isValidStudentNumber(studentNumber)) {
      return res.status(400).json({ error: STUDENT_NUMBER_HINT });
    }

    if ([...(db.students || []), ...(db.archivedStudents || [])].some((item) => item.studentNumber === studentNumber)) {
      return res.status(400).json({ error: 'Bu vəsiqə nömrəsi artıq mövcuddur' });
    }

    const newStudent = {
      id: nextStudentId(db.students || [], db.archivedStudents || []),
      name,
      surname,
      course,
      team,
      kafedra: access.teacher.kafedra,
      studentNumber,
      email: email || undefined,
      phone: phone || undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await updateDatabase((state) => {
      state.students.push(newStudent);
    });

    res.status(201).json(newStudent);
  } catch (error) {
    console.error('Create student error:', error);
    res.status(500).json({ error: 'Kursant əlavə edilərkən xəta baş verdi' });
  }
}

export async function updateStudent(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const { name, surname, course, team, email, phone } = req.body;
    const studentNumber = req.body.studentNumber ? normalizeStudentNumber(req.body.studentNumber) : '';

    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const student = (db.students || []).find((item) => Number(item.id) === parseInt(id, 10));

    if (!student) {
      return res.status(404).json({ error: 'Kursant tapılmadı' });
    }

    // An inspector may move a cadet only between teams of their own courses.
    const nextCourse = course !== undefined ? course : student.course;
    const nextTeam = team !== undefined ? team : student.team;
    if (!requireManagedTeam(res, viewer, student.course, student.team)) return;
    if (!requireManagedTeam(res, viewer, nextCourse, nextTeam)) return;

    if ('kafedra' in req.body) {
      return res.status(403).json({ error: 'Kursantın kafedrasını dəyişmək olmaz' });
    }

    // Older records may keep a number in another format; only a new number must follow AZ12345.
    if (studentNumber && studentNumber !== normalizeStudentNumber(student.studentNumber)) {
      if (!isValidStudentNumber(studentNumber)) {
        return res.status(400).json({ error: STUDENT_NUMBER_HINT });
      }
      if ([...(db.students || []), ...(db.archivedStudents || [])]
        .some((item) => item.studentNumber === studentNumber && Number(item.id) !== Number(student.id))) {
        return res.status(400).json({ error: 'Bu vəsiqə nömrəsi artıq mövcuddur' });
      }
    }

    // Grades and attendance keep the course/team they were made in, so the history of the
    // previous course stays intact when a cadet changes course or team.
    let updatedStudent: any = null;
    await updateDatabase((state) => {
      const target = state.students.find((item: any) => Number(item.id) === Number(student.id));
      if (!target) return;
      target.name = name || target.name;
      target.surname = surname || target.surname;
      target.course = nextCourse;
      target.team = nextTeam;
      if (studentNumber && studentNumber !== normalizeStudentNumber(target.studentNumber)) target.studentNumber = studentNumber;
      target.email = email || target.email;
      target.phone = phone || target.phone;
      target.updatedAt = new Date().toISOString();
      updatedStudent = { ...target };
    });

    if (!updatedStudent) {
      return res.status(404).json({ error: 'Kursant tapılmadı' });
    }
    res.json(updatedStudent);
  } catch (error) {
    console.error('Update student error:', error);
    res.status(500).json({ error: 'Kursant məlumatları yenilənərkən xəta baş verdi' });
  }
}

// POST /api/students/move: cadets to another platoon at once (leadership, or an inspector within
// their courses). Their grades and attendance keep the course and platoon they were made in, as
// when one cadet is moved by editing.
export async function moveStudents(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter((id: number) => Number.isInteger(id)))] as number[];
    const course = Number(req.body?.course);
    const team = Number(req.body?.team);
    if (ids.length === 0) return res.status(400).json({ error: 'Köçürüləcək kursant seçilməyib' });
    if (!requireManagedTeam(res, viewer, course, team)) return;
    const config = getLifecycleConfig(db.courseLifecycle);
    const known = getTeamsByCourse(config, db.students || []).find((item) => item.course === course)?.teams || [];
    if (!known.includes(team)) return res.status(400).json({ error: `${ordinal(course)} kursda ${ordinal(team)} taqım yoxdur` });
    const students = ids.map((id) => (db.students || []).find((item: any) => Number(item.id) === id));
    if (students.some((item) => !item)) return res.status(404).json({ error: 'Kursantlardan biri tapılmadı' });
    for (const student of students) if (!requireManagedTeam(res, viewer, student!.course, student!.team)) return;

    const now = new Date().toISOString();
    let moved = 0;
    await updateDatabase((state) => {
      for (const id of ids) {
        const target = state.students.find((item: any) => Number(item.id) === id);
        if (!target || (Number(target.course) === course && Number(target.team) === team)) continue;
        target.course = course;
        target.team = team;
        target.updatedAt = now;
        moved += 1;
      }
    });
    const size = (db.students || []).filter((item: any) => Number(item.course) === course && Number(item.team) === team).length;
    res.json({ moved, platoonSize: size });
  } catch (error) {
    console.error('Move students error:', error);
    res.status(500).json({ error: 'Kursantlar köçürülmədi' });
  }
}

// PUT /api/students/:id/family: the family situation and guardianship (leadership and the
// inspectors of the cadet's course).
export async function updateStudentFamily(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const student = (db.students || []).find((item) => Number(item.id) === parseInt(req.params.id, 10));
    if (!student) return res.status(404).json({ error: 'Kursant tapılmadı' });
    if (!requireManagedTeam(res, viewer, student.course, student.team)) return;
    const family = buildCanonicalFamily(
      {
        familyStatus: req.body.familyStatus,
        guardian: req.body.guardian,
        familyNote: req.body.familyNote,
      },
      viewer.username
    );
    let saved: any = null;
    await updateDatabase((state) => {
      const target = state.students.find((item: any) => Number(item.id) === Number(student.id));
      if (!target) return;
      clearLegacyFamilyFields(target);
      if (family) target.family = family;
      else delete target.family;
      target.updatedAt = new Date().toISOString();
      saved = { ...target };
    });
    if (!saved) return res.status(404).json({ error: 'Kursant tapılmadı' });
    res.json({ family: saved.family || null });
  } catch (error) {
    console.error('Update student family error:', error);
    res.status(500).json({ error: 'Ailə vəziyyəti yadda saxlanmadı' });
  }
}

// A deleted cadet goes into the deleted-data archive with grades, attendance and notes.
export async function deleteStudent(req: Request, res: Response) {
  try {
    const { id } = req.params;

    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    const student = (db.students || []).find((item) => Number(item.id) === parseInt(id, 10));
    if (!student) {
      return res.status(404).json({ error: 'Kursant tapılmadı' });
    }
    if (!requireManagedTeam(res, viewer, student.course, student.team)) return;

    await updateDatabase((state) => {
      const data = takeStudentsOut(state, new Set([Number(student.id)]));
      if ((data.students || []).length === 0) return;
      addDeletedArchiveEntry(
        state,
        'student',
        `${describeStudent(student)} (${ordinal(student.course)} kurs, ${ordinal(student.team)} taqım)`,
        data,
        actorFrom(req, state)
      );
    });

    res.json({ success: true, archived: true });
  } catch (error) {
    console.error('Delete student error:', error);
    res.status(500).json({ error: 'Kursant silinərkən xəta baş verdi' });
  }
}

export async function bulkDeleteStudents(req: Request, res: Response) {
  try {

    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : [])
      .map((item: any) => Number(item))
      .filter((item: number) => Number.isFinite(item) && item > 0))];

    if (ids.length === 0) {
      return res.status(400).json({ error: 'Silmək üçün kursant seçin' });
    }

    const idSet = new Set(ids);
    const selected = (db.students || []).filter((item: any) => idSet.has(Number(item.id)));
    if (selected.some((item: any) => !viewer.managesTeam(item.course, item.team))) {
      return res.status(403).json({ error: 'Seçilən kursantların bəziləri sizin kursunuza aid deyil' });
    }
    if (!viewer.isManager) {
      return res.status(403).json({ error: 'Bu əməliyyat yalnız admin və ya inspektor üçündür' });
    }

    let deletedCount = 0;
    await updateDatabase((state) => {
      const data = takeStudentsOut(state, new Set(selected.map((item: any) => Number(item.id))));
      deletedCount = (data.students || []).length;
      if (deletedCount === 0) return;
      const groups = [...new Set((data.students || []).map((item: any) => `${ordinal(item.course)} kurs, ${ordinal(item.team)} taqım`))];
      addDeletedArchiveEntry(state, 'students', `${deletedCount} kursant (${groups.join('; ')})`, data, actorFrom(req, state));
    });

    return res.json({ success: true, deletedCount, requestedCount: ids.length, archived: true });
  } catch (error) {
    console.error('Bulk delete students error:', error);
    return res.status(500).json({ error: 'Kursantlar toplu silinərkən xəta baş verdi' });
  }
}
