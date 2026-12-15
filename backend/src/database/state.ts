// The application state shape and the pure helpers around it. No database or Node APIs here:
// the demo mode runs the same backend code in the browser on top of this module.

import { STUDENT_NUMBER_FORMAT, normalizeStudentNumber } from '../services/studentNumber.js';
import { linkScheduleTeachers } from '../services/scheduleTeachers.js';

export type AnyRecord = Record<string, any>;

export interface Database {
  teachers: Record<string, AnyRecord>;
  students: AnyRecord[];
  archivedStudents: AnyRecord[];
  subjects: AnyRecord[];
  kafedras: AnyRecord[];
  grades: AnyRecord[];
  attendance: AnyRecord[];
  schedule: AnyRecord[];
  requests: AnyRecord[];
  notifications: AnyRecord[];
  departmentApprovals: AnyRecord[];
  studentNotes: AnyRecord[];
  aiReports: AnyRecord[];
  revokedTokens: AnyRecord[];
  courseLifecycle: AnyRecord;
  deletedSubjectKeys: string[];
  // Snapshots of deleted cadets, teams, subjects and kafedras with their grades and attendance.
  deletedArchive: AnyRecord[];
  // Per-subject score scheme (midterm exams, average coefficient); see services/examScoring.ts.
  examConfigs: AnyRecord[];
  // Midterm and semester exam scores, entered by hand or imported.
  examResults: AnyRecord[];
  // Midterms a cadet missed ("gəlmədi"), as imported: { studentId, subject, type, sequence, date }.
  // Kept apart from the results, so the scores and admission do not change.
  examAbsences: AnyRecord[];
  auditLog: AnyRecord[];
  // Clubs (dərnəklər) and extracurricular courses with their entry conditions and members.
  clubs: AnyRecord[];
  // The academic calendar: oath, days without lessons, field training, midterm checks ({ start, end,
  // name, courses: [] for all, kind, blocksLessons }).
  calendarEvents: AnyRecord[];
  // The rooms of the timetable: { name (as lessons name it), title, kind, capacity }.
  rooms: AnyRecord[];
  // The academy's own settings (lesson times, semesters, rules, names, texts): services/academySettings.ts.
  settings: AnyRecord;
  // Who signs a subject's exam record sheets: { subject, chair, members, head } (referenceData.ts).
  examCommissions: AnyRecord[];
  // The ranks and positions the account forms choose from, positions with their rights (personnel.ts).
  personnel: AnyRecord;
}

export const emptyDatabase: Database = {
  teachers: {},
  students: [],
  archivedStudents: [],
  subjects: [],
  kafedras: [],
  grades: [],
  attendance: [],
  schedule: [],
  requests: [],
  notifications: [],
  departmentApprovals: [],
  studentNotes: [],
  aiReports: [],
  revokedTokens: [],
  courseLifecycle: {
    maxCourse: 4,
    promotionMonth: 8,
    promotionDay: 30,
    lastPromotionYear: null,
  },
  deletedSubjectKeys: [],
  deletedArchive: [],
  examConfigs: [],
  examResults: [],
  examAbsences: [],
  auditLog: [],
  clubs: [],
  calendarEvents: [],
  rooms: [],
  settings: {},
  examCommissions: [],
  personnel: {},
};

export function cloneDatabase(value: Database): Database {
  return JSON.parse(JSON.stringify(value)) as Database;
}

export function normalizeDeletionKey(value: unknown) {
  return String(value || '').trim().toLowerCase();
}

export function normalizeDatabaseShape(raw: any): Database {
  const normalizedTeachers: Record<string, AnyRecord> = {};
  if (raw?.teachers && typeof raw.teachers === 'object' && !Array.isArray(raw.teachers)) {
    Object.entries(raw.teachers).forEach(([key, teacher]) => {
      if (teacher && typeof teacher === 'object') {
        normalizedTeachers[key] = teacher as AnyRecord;
      }
    });
  }

  return {
    teachers: normalizedTeachers,
    students: Array.isArray(raw?.students) ? raw.students : [],
    archivedStudents: Array.isArray(raw?.archivedStudents) ? raw.archivedStudents : [],
    subjects: Array.isArray(raw?.subjects) ? raw.subjects : [],
    kafedras: Array.isArray(raw?.kafedras) ? raw.kafedras : [],
    grades: Array.isArray(raw?.grades) ? raw.grades : [],
    attendance: Array.isArray(raw?.attendance) ? raw.attendance : [],
    schedule: Array.isArray(raw?.schedule) ? raw.schedule : [],
    requests: Array.isArray(raw?.requests) ? raw.requests : [],
    notifications: Array.isArray(raw?.notifications) ? raw.notifications : [],
    departmentApprovals: Array.isArray(raw?.departmentApprovals) ? raw.departmentApprovals : [],
    studentNotes: Array.isArray(raw?.studentNotes) ? raw.studentNotes : [],
    aiReports: Array.isArray(raw?.aiReports) ? raw.aiReports : [],
    revokedTokens: Array.isArray(raw?.revokedTokens) ? raw.revokedTokens : [],
    courseLifecycle:
      raw?.courseLifecycle && typeof raw.courseLifecycle === 'object'
        ? raw.courseLifecycle
        : {
            maxCourse: 4,
            promotionMonth: 8,
            promotionDay: 30,
            lastPromotionYear: null,
          },
    deletedSubjectKeys: Array.isArray(raw?.deletedSubjectKeys)
      ? raw.deletedSubjectKeys.map(normalizeDeletionKey).filter(Boolean)
      : [],
    deletedArchive: Array.isArray(raw?.deletedArchive) ? raw.deletedArchive : [],
    examConfigs: Array.isArray(raw?.examConfigs) ? raw.examConfigs : [],
    examResults: Array.isArray(raw?.examResults) ? raw.examResults : [],
    examAbsences: Array.isArray(raw?.examAbsences) ? raw.examAbsences : [],
    auditLog: Array.isArray(raw?.auditLog) ? raw.auditLog : [],
    clubs: Array.isArray(raw?.clubs) ? raw.clubs : [],
    calendarEvents: Array.isArray(raw?.calendarEvents) ? raw.calendarEvents : [],
    rooms: Array.isArray(raw?.rooms) ? raw.rooms : [],
    settings: raw?.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings) ? raw.settings : {},
    examCommissions: Array.isArray(raw?.examCommissions) ? raw.examCommissions : [],
    personnel: raw?.personnel && typeof raw.personnel === 'object' && !Array.isArray(raw.personnel) ? raw.personnel : {},
  };
}

/** Card numbers are "AZ" and five digits. Older numbers in any other format (PA2501001,
 *  STD-17) get a free AZ number, preferably AZ{10000 + id}; the same old number gets the same new
 *  one everywhere (active cadets, graduates and copies kept in the deleted archive). */
export function migrateStudentNumbers(state: Database) {
  const archived = (state.deletedArchive || []).flatMap((entry: AnyRecord) =>
    Array.isArray(entry?.data?.students) ? entry.data.students : []
  );
  const records: AnyRecord[] = [...(state.students || []), ...(state.archivedStudents || []), ...archived].filter(
    (record) => record && typeof record === 'object'
  );
  const used = new Set(records.map((record) => normalizeStudentNumber(record.studentNumber)).filter((number) => STUDENT_NUMBER_FORMAT.test(number)));
  const renamed = new Map<string, string>();
  let next = 10000;
  const freeNumber = (id: unknown) => {
    const preferred = 10000 + Number(id);
    if (Number.isInteger(preferred) && preferred <= 99999 && !used.has(`AZ${preferred}`)) return `AZ${preferred}`;
    while (used.has(`AZ${next}`)) next += 1;
    return `AZ${next}`;
  };
  let changed = false;
  for (const record of records) {
    const current = normalizeStudentNumber(record.studentNumber);
    if (STUDENT_NUMBER_FORMAT.test(current)) {
      if (record.studentNumber !== current) {
        record.studentNumber = current;
        changed = true;
      }
      continue;
    }
    let number = current ? renamed.get(current) : undefined;
    if (!number) {
      number = freeNumber(record.id);
      used.add(number);
      if (current) renamed.set(current, number);
    }
    record.studentNumber = number;
    changed = true;
  }
  return changed;
}

export function ensureBaselineState(state: Database) {
  let changed = migrateStudentNumbers(state);
  changed = linkScheduleTeachers(state) || changed;

  state.revokedTokens = Array.isArray(state.revokedTokens) ? state.revokedTokens : [];
  const nowMs = Date.now();
  const activeRevokedTokens = state.revokedTokens.filter((item: any) => {
    const expiresAt = new Date(item?.expiresAt || 0).getTime();
    return Number.isFinite(expiresAt) && expiresAt > nowMs;
  });
  if (activeRevokedTokens.length !== state.revokedTokens.length) {
    state.revokedTokens = activeRevokedTokens;
    changed = true;
  }

  Object.values(state.teachers || {}).forEach((teacher: any) => {
    if (!teacher || typeof teacher !== 'object') return;
    if (!Number.isFinite(Number(teacher.authVersion)) || Number(teacher.authVersion) < 1) {
      teacher.authVersion = 1;
      changed = true;
    }
  });

  state.kafedras = Array.isArray(state.kafedras) ? state.kafedras : [];
  const hasGeneralKafedra = state.kafedras.some(
    (item: any) => String(item?.name || '').trim().toLowerCase() === 'general'
  );

  if (!hasGeneralKafedra) {
    const now = new Date().toISOString();
    state.kafedras.push({
      id: 'general-kafedra',
      name: 'General',
      createdAt: now,
      updatedAt: now,
    });
    changed = true;
  }

  // Legacy attendance rows without a subject borrow it from the same cadet's grade on the same day,
  // and only when that day has exactly one subject (otherwise the subject is ambiguous).
  type GradeMetadata = { subject: string; teacher: string; teacherName: string; createdById: string; createdByUsername: string };
  const gradeMetadataByStudentDate = new Map<string, GradeMetadata | null>();
  for (const grade of state.grades || []) {
    const date = String((grade as any)?.date || '').slice(0, 10);
    const subject = String((grade as any)?.subject || '').trim();
    if (!date || !subject) continue;
    const key = `${Number((grade as any)?.studentId)}|${date}`;
    const known = gradeMetadataByStudentDate.get(key);
    if (known === null) continue;
    if (known && known.subject !== subject) {
      gradeMetadataByStudentDate.set(key, null);
      continue;
    }
    if (known) continue;
    gradeMetadataByStudentDate.set(key, {
      subject,
      teacher: String((grade as any)?.teacher || '').trim(),
      teacherName: String((grade as any)?.teacherName || '').trim(),
      createdById: String((grade as any)?.createdById || '').trim(),
      createdByUsername: String((grade as any)?.createdByUsername || '').trim(),
    });
  }

  for (const attendance of state.attendance || []) {
    const item = attendance as any;
    if (String(item?.subject || '').trim()) continue;
    const date = String(item?.date || '').slice(0, 10);
    const metadata = gradeMetadataByStudentDate.get(`${Number(item?.studentId)}|${date}`);
    if (!metadata) continue;
    item.subject = metadata.subject;
    item.teacher = item.teacher || metadata.teacher;
    item.teacherName = item.teacherName || metadata.teacherName || undefined;
    item.createdById = item.createdById || metadata.createdById || undefined;
    item.createdByUsername = item.createdByUsername || metadata.createdByUsername || undefined;
    item.updatedAt = item.updatedAt || new Date().toISOString();
    changed = true;
  }

  return changed;
}
