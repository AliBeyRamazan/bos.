import { Request, Response, NextFunction } from 'express';
import { ATTENDANCE_LESSON_TYPES, LESSON_KINDS, LESSON_KIND_LABELS } from '../services/lessonKinds.js';
import { resolveRequestPrincipal } from './accessControl.js';
import { isCalendarDay } from '../utils/calendarDay.js';

// Schema-based request validation preventing mass assignment.

interface ValidationSchema {
  [key: string]: {
    type: 'string' | 'number' | 'boolean' | 'object' | 'array';
    required?: boolean;
    min?: number;
    max?: number;
    pattern?: RegExp;
    calendarDay?: boolean;
    integer?: boolean;
    nullable?: boolean;
    allowedValues?: any[];
    itemPattern?: RegExp;
  };
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9][0-9\s\-()]{6,24}$/;
// Letters, digits and dashes: imported/migrated numbers look like "STD-12" or "PA-2024-001".
const STUDENT_NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9\-/]{0,39}$/;
const TIME_PATTERN = /^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/;
const UUID_PATTERN = /^[0-9a-fA-F-]{36}$/;

// Readable names for the fields users fill in; unknown fields are shown by their key.
const FIELD_LABELS: Record<string, string> = {
  name: 'Ad',
  surname: 'Soyad',
  course: 'Kurs',
  team: 'Taqım',
  studentNumber: 'Vəsiqə nömrəsi',
  email: 'E-poçt',
  phone: 'Telefon',
  username: 'Pasport ID',
  userNumber: 'Pasport ID',
  password: 'Şifrə',
  newPassword: 'Yeni şifrə',
  title: 'Vəzifə',
  rank: 'Rütbə',
  rights: 'Səlahiyyətlər',
  academicDegree: 'Elmi dərəcə',
  kafedra: 'Kafedra',
  role: 'Rol',
  grade: 'Qiymət',
  subject: 'Fənn',
  date: 'Tarix',
  note: 'Qeyd',
  status: 'Status',
  startTime: 'Başlama vaxtı',
  endTime: 'Bitmə vaxtı',
  teacher: 'Müəllim',
  teacherIds: 'Müəllim siyahısı',
  teacherName: 'Müəllim',
  topic: 'Mövzu',
  room: 'Otaq',
  code: 'Kod',
  message: 'Mesaj',
  studentId: 'Kursant',
  capacity: 'Yer sayı',
  leaderId: 'Rəhbər',
  description: 'Təsvir',
  meetingTime: 'Məşğələ vaxtı',
  requirements: 'Qəbul şərtləri',
  skills: 'Yoxlanılan bilik və bacarıqlar',
  courses: 'Kurslar',
  active: 'Status',
  entryScore: 'Qəbul balı',
  students: 'Kursant siyahısı',
  ids: 'Kursant siyahısı',
  q: 'Axtarış sorğusu',
  dateFrom: 'Başlanğıc tarixi',
  dateTo: 'Bitmə tarixi',
  archivedFrom: 'Başlanğıc tarixi',
  archivedTo: 'Bitmə tarixi',
  graduationYear: 'Buraxılış ili',
  referenceDate: 'İstinad tarixi',
};

const TYPE_LABELS: Record<ValidationSchema[string]['type'], string> = {
  string: 'mətn',
  number: 'rəqəm',
  boolean: 'bəli/xeyr dəyəri',
  object: 'obyekt',
  array: 'siyahı',
};

const fieldLabel = (field: string) => FIELD_LABELS[field] || field;

function validatePayload(payload: Record<string, any>, schema: ValidationSchema, strict: boolean) {
  const errors: string[] = [];
  const allowedFields = Object.keys(schema);

  if (strict) {
    const extraFields = Object.keys(payload || {}).filter(key => !allowedFields.includes(key));
    if (extraFields.length > 0) {
      return {
        errors: [`İcazə verilməyən sahələr: ${extraFields.join(', ')}`]
      };
    }
  }

  for (const [field, rules] of Object.entries(schema)) {
    const value = payload ? payload[field] : undefined;
    const label = fieldLabel(field);

    if (rules.required && (value === undefined || value === null || value === '')) {
      errors.push(`${label} sahəsi tələb olunur`);
      continue;
    }

    if (value === undefined || (value === null && rules.nullable !== false)) {
      continue;
    }

    const actualType = Array.isArray(value) ? 'array' : typeof value;
    if (actualType !== rules.type) {
      errors.push(`${label} sahəsi ${TYPE_LABELS[rules.type]} olmalıdır`);
      continue;
    }

    if (rules.type === 'string') {
      if (rules.min && value.length < rules.min) {
        errors.push(`${label} ən azı ${rules.min} simvoldan ibarət olmalıdır`);
      }

      if (rules.max && value.length > rules.max) {
        errors.push(`${label} ən çoxu ${rules.max} simvoldan ibarət ola bilər`);
      }

      if ((rules.pattern && !rules.pattern.test(value)) || (rules.calendarDay && !isCalendarDay(value))) {
        errors.push(`${label} düzgün formatda deyil`);
      }
    }

    if (rules.type === 'number') {
      if (rules.integer && !Number.isInteger(value)) {
        errors.push(`${label} tam ədəd olmalıdır`);
      }
      if (rules.min !== undefined && value < rules.min) {
        errors.push(`${label} ən azı ${rules.min} olmalıdır`);
      }

      if (rules.max !== undefined && value > rules.max) {
        errors.push(`${label} ən çoxu ${rules.max} ola bilər`);
      }
    }

    if (rules.type === 'array') {
      if (rules.min !== undefined && value.length < rules.min) {
        errors.push(`${label} ən azı ${rules.min} elementdən ibarət olmalıdır`);
      }
      if (rules.max !== undefined && value.length > rules.max) {
        errors.push(`${label} ən çoxu ${rules.max} elementdən ibarət ola bilər`);
      }
      if (rules.itemPattern && value.some((item: unknown) => typeof item !== 'string' || !rules.itemPattern!.test(item))) {
        errors.push(`${label} elementləri düzgün formatda deyil`);
      }
    }

    if (rules.allowedValues && !rules.allowedValues.includes(value)) {
      errors.push(`${label} sahəsinin dəyəri yolverilməzdir`);
    }
  }

  return { errors };
}

export function validateRequestBody(schema: ValidationSchema, options?: { strict?: boolean }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const { strict = true } = options || {};
    const { errors } = validatePayload(req.body, schema, strict);
    if (errors.length > 0) {
      return res.status(400).json({ error: errors.join('; ') });
    }

    next();
  };
}

export function validateRequestQuery(schema: ValidationSchema, options?: { strict?: boolean }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const { strict = true } = options || {};
    const queryPayload: Record<string, any> = {};

    Object.keys(req.query || {}).forEach((key) => {
      const value = req.query[key];
      if (Array.isArray(value)) {
        queryPayload[key] = value;
      } else if (value !== undefined) {
        queryPayload[key] = value;
      }
    });

    const { errors } = validatePayload(queryPayload, schema, strict);
    if (errors.length > 0) {
      return res.status(400).json({ error: errors.join('; ') });
    }

    next();
  };
}

export function validateRequestParams(schema: ValidationSchema, options?: { strict?: boolean }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const { strict = true } = options || {};
    const { errors } = validatePayload(req.params as Record<string, any>, schema, strict);
    if (errors.length > 0) {
      return res.status(400).json({ error: errors.join('; ') });
    }

    next();
  };
}

// Hazır validation şemaları
export const studentCreateSchema: ValidationSchema = {
  name: { type: 'string', required: true, min: 2, max: 50 },
  surname: { type: 'string', required: true, min: 2, max: 50 },
  course: { type: 'number', integer: true, nullable: false, required: true, min: 1, max: 5 },
  team: { type: 'number', integer: true, nullable: false, required: true, min: 1, max: 50 },
  studentNumber: { type: 'string', required: true, pattern: STUDENT_NUMBER_PATTERN },
  email: { type: 'string', required: false, pattern: EMAIL_PATTERN, max: 254 },
  phone: { type: 'string', required: false, pattern: PHONE_PATTERN },
};

export const studentUpdateSchema: ValidationSchema = {
  name: { type: 'string', required: false, min: 2, max: 50 },
  surname: { type: 'string', required: false, min: 2, max: 50 },
  course: { type: 'number', integer: true, nullable: false, required: false, min: 1, max: 5 },
  team: { type: 'number', integer: true, nullable: false, required: false, min: 1, max: 50 },
  studentNumber: { type: 'string', required: false, pattern: STUDENT_NUMBER_PATTERN },
  email: { type: 'string', required: false, pattern: EMAIL_PATTERN, max: 254 },
  phone: { type: 'string', required: false, pattern: PHONE_PATTERN },
};

// A cadet's family situation (see services/family.ts); empty values clear it.
export const studentFamilySchema: ValidationSchema = {
  familyStatus: { type: 'string', required: false, allowedValues: ['', 'tam', 'ata-yoxdur', 'ana-yoxdur', 'ayri', 'valideynsiz'] },
  guardian: { type: 'string', required: false, allowedValues: ['', 'emi', 'dayi', 'bibi', 'xala', 'nene', 'baba', 'qardas', 'baci', 'diger'] },
  familyNote: { type: 'string', required: false, max: 300 },
};

export const teacherCreateSchema: ValidationSchema = {
  username: { type: 'string', required: true, min: 3, max: 50 },
  password: { type: 'string', required: true, min: 1, max: 100 },
  name: { type: 'string', required: true, min: 2, max: 50 },
  surname: { type: 'string', required: true, min: 2, max: 50 },
  title: { type: 'string', required: true, min: 2, max: 100 },
  rank: { type: 'string', required: false, max: 100 },
  academicDegree: { type: 'string', required: false, max: 100 },
  kafedra: { type: 'string', required: true, min: 2, max: 100 },
  email: { type: 'string', required: false, pattern: EMAIL_PATTERN, max: 254 },
  phone: { type: 'string', required: false, pattern: PHONE_PATTERN },
  isAdmin: { type: 'boolean', required: false },
  isInspector: { type: 'boolean', required: false },
  isSeniorTeacher: { type: 'boolean', required: false },
  role: { type: 'string', required: false, allowedValues: ['admin', 'director', 'teacher', 'senior_teacher', 'inspector'] },
  assignedCourses: { type: 'array', required: false },
  assignedSubjectIds: { type: 'array', required: false },
  rights: { type: 'object', required: false },
};

export const teacherUpdateSchema: ValidationSchema = {
  username: { type: 'string', required: false, min: 3, max: 50 },
  password: { type: 'string', required: false, min: 1, max: 100 },
  name: { type: 'string', required: false, min: 2, max: 50 },
  surname: { type: 'string', required: false, min: 2, max: 50 },
  title: { type: 'string', required: false, min: 2, max: 100 },
  rank: { type: 'string', required: false, max: 100 },
  academicDegree: { type: 'string', required: false, max: 100 },
  kafedra: { type: 'string', required: false, min: 2, max: 100 },
  email: { type: 'string', required: false, pattern: EMAIL_PATTERN, max: 254 },
  phone: { type: 'string', required: false, pattern: PHONE_PATTERN },
  isAdmin: { type: 'boolean', required: false },
  isInspector: { type: 'boolean', required: false },
  isSeniorTeacher: { type: 'boolean', required: false },
  role: { type: 'string', required: false, allowedValues: ['admin', 'director', 'teacher', 'senior_teacher', 'inspector'] },
  assignedCourses: { type: 'array', required: false },
  assignedSubjectIds: { type: 'array', required: false },
  rights: { type: 'object', required: false },
};

export const gradeCreateSchema: ValidationSchema = {
  studentId: { type: 'number', required: true },
  grade: { type: 'number', required: true, min: 0, max: 10 },
  subject: { type: 'string', required: true, min: 1, max: 200 },
  // Taken from the cadet on the server; accepted for older clients.
  courseId: { type: 'string', required: false, max: 10 },
  teamId: { type: 'string', required: false, max: 10 },
  date: { type: 'string', required: false, calendarDay: true, nullable: false },
  note: { type: 'object', required: false },
};

export const gradeUpdateSchema: ValidationSchema = {
  grade: { type: 'number', required: true, min: 0, max: 10 },
  note: { type: 'object', required: false },
};

export const kafedraCreateSchema: ValidationSchema = {
  name: { type: 'string', required: true, min: 2, max: 100 },
};

export const subjectCreateSchema: ValidationSchema = {
  name: { type: 'string', required: true, min: 2, max: 200 },
  kafedra: { type: 'string', required: true, min: 2, max: 100 },
  code: { type: 'string', required: true, min: 2, max: 20 },
};

export const attendanceCreateSchema: ValidationSchema = {
  studentId: { type: 'number', required: true },
  date: { type: 'string', required: false, calendarDay: true, nullable: false },
  status: { 
    type: 'string', 
    required: true, 
    allowedValues: ['iştirak edir', 'qayıb', 'xəstə', 'ezamiyyət', 'məzuniyyət', 'xidmət'] 
  },
  subject: { type: 'string', required: true, min: 1, max: 200 },
  lessonType: { type: 'string', required: false, allowedValues: ATTENDANCE_LESSON_TYPES },
  submittedAt: { type: 'string', required: false, max: 40 },
  lockedAt: { type: 'string', required: false, max: 40 },
};

// A lesson's journal saved at once (services/journalSave.ts checks each entry).
export const journalLessonSchema: ValidationSchema = {
  subject: { type: 'string', required: true, min: 1, max: 200 },
  date: { type: 'string', required: true, calendarDay: true, nullable: false },
  lessonKind: { type: 'string', required: true, allowedValues: ['lecture', 'seminar', 'practice', 'kollokvium'] },
  entries: { type: 'array', required: true },
};

export const attendanceUpdateSchema: ValidationSchema = {
  status: { 
    type: 'string', 
    required: true, 
    allowedValues: ['iştirak edir', 'qayıb', 'xəstə', 'ezamiyyət', 'məzuniyyət', 'xidmət'] 
  },
  lessonType: { type: 'string', required: false, allowedValues: ATTENDANCE_LESSON_TYPES },
  submittedAt: { type: 'string', required: false, max: 40 },
  lockedAt: { type: 'string', required: false, max: 40 },
};

export const scheduleCreateSchema: ValidationSchema = {
  teacherIds: { type: 'array', required: false },
  course: { type: 'number', integer: true, nullable: false, required: true, min: 1, max: 5 },
  team: { type: 'number', integer: true, nullable: false, required: true, min: 1, max: 50 },
  date: { type: 'string', required: true, calendarDay: true, nullable: false },
  startTime: { type: 'string', required: true, pattern: TIME_PATTERN },
  endTime: { type: 'string', required: true, pattern: TIME_PATTERN },
  teacher: { type: 'string', required: true, min: 2, max: 100 },
  subject: { type: 'string', required: true, min: 2, max: 100 },
  topic: { type: 'string', required: false, max: 300 },
  room: { type: 'string', required: false, max: 50 },
  lessonKind: { type: 'string', required: false, allowedValues: LESSON_KINDS },
};

export const scheduleUpdateSchema: ValidationSchema = {
  teacherIds: { type: 'array', required: false, nullable: false },
  course: { type: 'number', integer: true, nullable: false, required: false, min: 1, max: 5 },
  team: { type: 'number', integer: true, nullable: false, required: false, min: 1, max: 50 },
  date: { type: 'string', required: false, calendarDay: true, nullable: false },
  startTime: { type: 'string', required: false, nullable: false, pattern: TIME_PATTERN },
  endTime: { type: 'string', required: false, nullable: false, pattern: TIME_PATTERN },
  teacher: { type: 'string', required: false, nullable: false, min: 2, max: 100 },
  subject: { type: 'string', required: false, nullable: false, min: 2, max: 100 },
  topic: { type: 'string', required: false, max: 300 },
  room: { type: 'string', required: false, max: 50 },
  lessonKind: { type: 'string', required: false, nullable: false, allowedValues: LESSON_KINDS },
};

export const loginSchema: ValidationSchema = {
  userNumber: { type: 'string', required: true, min: 3, max: 50 },
  password: { type: 'string', required: true, min: 1, max: 100 },
};

export const clientLogSchema: ValidationSchema = {
  level: { type: 'string', required: false, allowedValues: ['info', 'warn', 'error'] },
  message: { type: 'string', required: true, min: 1, max: 500 },
  context: { type: 'object', required: false },
};

// id, status and createdAt are accepted for compatibility but set by the server.
export const teacherRequestCreateSchema: ValidationSchema = {
  id: { type: 'number', required: false, min: 1 },
  teacherName: { type: 'string', required: true, min: 2, max: 120 },
  course: { type: 'string', required: true, min: 1, max: 60 },
  team: { type: 'string', required: true, min: 1, max: 60 },
  subject: { type: 'string', required: true, min: 1, max: 200 },
  date: { type: 'string', required: true, min: 1, max: 40 },
  message: { type: 'string', required: true, min: 5, max: 500 },
  createdAt: { type: 'string', required: false, min: 1, max: 60 },
  status: { type: 'string', required: false, min: 2, max: 40 },
  // The kinds the journal files (stored lower-case): a correction, or a hand-over to a colleague.
  requestType: { type: 'string', required: false, pattern: /^\s*(grade-edit|replacement-teacher)\s*$/i },
  // The substitute, by account id; the username form stays for older clients. targetTeacherName is
  // accepted from older clients but the server stores the account's name.
  targetTeacherId: { type: 'string', required: false, min: 1, max: 128 },
  targetTeacherUsername: { type: 'string', required: false, min: 2, max: 120 },
  // The lesson a replacement request hands over (every platoon of a joint lecture goes with it).
  lessonId: { type: 'string', required: false, min: 1, max: 100 },
  targetTeacherName: { type: 'string', required: false, min: 2, max: 120 },
  studentId: { type: 'number', required: false, min: 1 },
  // 'cell' sets the whole journal cell (a grade or an attendance status); 'grade' and 'attendance'
  // are the older forms, applied the same way.
  changeField: { type: 'string', required: false, allowedValues: ['grade', 'attendance', 'cell'] },
  // Accepted from older clients; the server stores the cell's value as it is when the request is filed.
  currentValue: { type: 'string', required: false, max: 80 },
  proposedValue: { type: 'string', required: false, max: 80 },
  // The kind of lesson a correction is about ("Mühazirə", "Seminar", "Təcrübə", "Kollokvium").
  lessonType: { type: 'string', required: false, allowedValues: Object.values(LESSON_KIND_LABELS) },
};

export const teacherRequestUpdateSchema: ValidationSchema = {
  status: { type: 'string', required: true, allowedValues: ['Gozlemede', 'Tesdiqlendi', 'Reddedildi'] },
  // The decider's note to the teacher (the reason of a rejection, say).
  note: { type: 'string', required: false, max: 500 },
};

export const studentsListQuerySchema: ValidationSchema = {
  page: { type: 'string', required: false, pattern: /^[1-9][0-9]{0,5}$/ },
  limit: { type: 'string', required: false, pattern: /^[0-9]{1,4}$/ },
  offset: { type: 'string', required: false, pattern: /^[0-9]{1,7}$/ },
  course: { type: 'string', required: false, pattern: /^[0-9]+$/ },
  team: { type: 'string', required: false, pattern: /^[0-9]+$/ },
};

export const studentSearchQuerySchema: ValidationSchema = {
  page: { type: 'string', required: false, pattern: /^[1-9][0-9]{0,5}$/ },
  limit: { type: 'string', required: false, pattern: /^[0-9]{1,4}$/ },
  offset: { type: 'string', required: false, pattern: /^[0-9]{1,7}$/ },
  q: { type: 'string', required: false, min: 1, max: 120 },
  name: { type: 'string', required: false, min: 1, max: 80 },
  surname: { type: 'string', required: false, min: 1, max: 80 },
  studentNumber: { type: 'string', required: false, min: 1, max: 80 },
  kafedra: { type: 'string', required: false, min: 1, max: 120 },
  course: { type: 'string', required: false, pattern: /^[0-9]+$/ },
  team: { type: 'string', required: false, pattern: /^[0-9]+$/ },
  graduationYear: { type: 'string', required: false, pattern: /^[0-9]{4}$/ },
  archiveReason: { type: 'string', required: false, min: 1, max: 80 },
  archivedFrom: { type: 'string', required: false, calendarDay: true, nullable: false },
  archivedTo: { type: 'string', required: false, calendarDay: true, nullable: false },
};

export const studentTeamConfigSchema: ValidationSchema = {
  course: { type: 'number', integer: true, nullable: false, required: true, min: 1, max: 20 },
  team: { type: 'number', integer: true, nullable: false, required: true, min: 1, max: 50 },
};

export const studentNoteCreateSchema: ValidationSchema = {
  note: { type: 'string', required: true, min: 1, max: 1000 },
};

export const studentBulkDeleteSchema: ValidationSchema = {
  ids: { type: 'array', required: true },
};

export const studentMoveSchema: ValidationSchema = {
  ids: { type: 'array', required: true },
  course: { type: 'number', integer: true, nullable: false, required: true, min: 1, max: 10 },
  team: { type: 'number', integer: true, nullable: false, required: true, min: 1, max: 999 },
};

export const studentImportSchema: ValidationSchema = {
  course: { type: 'number', integer: true, nullable: false, required: true, min: 1, max: 5 },
  team: { type: 'number', integer: true, nullable: false, required: true, min: 1, max: 50 },
  students: { type: 'array', required: true },
};

export const deletedArchiveQuerySchema: ValidationSchema = {
  kind: { type: 'string', required: false, allowedValues: ['student', 'students', 'team', 'subject', 'kafedra'] },
  q: { type: 'string', required: false, min: 1, max: 120 },
  page: { type: 'string', required: false, pattern: /^[1-9][0-9]{0,5}$/ },
  limit: { type: 'string', required: false, pattern: /^[0-9]{1,4}$/ },
  offset: { type: 'string', required: false, pattern: /^[0-9]{1,7}$/ },
};

export const courseTeamParamSchema: ValidationSchema = {
  course: { type: 'string', required: true, pattern: /^[0-9]+$/ },
  team: { type: 'string', required: true, pattern: /^[0-9]+$/ },
};

// A club (dərnək): the lists are checked line by line by the club service.
export const clubSchema: ValidationSchema = {
  name: { type: 'string', required: true, min: 2, max: 120 },
  description: { type: 'string', required: false, max: 600 },
  leaderId: { type: 'string', required: false, max: 128 },
  capacity: { type: 'number', required: true, min: 1, max: 500 },
  courses: { type: 'array', required: false },
  requirements: { type: 'array', required: false },
  skills: { type: 'array', required: false },
  meetingTime: { type: 'string', required: false, max: 120 },
  active: { type: 'boolean', required: false },
};

export const clubMemberSchema: ValidationSchema = {
  studentId: { type: 'number', required: true, min: 1 },
  entryScore: { type: 'number', required: false, min: 0, max: 100 },
};

// A club meeting: its day and the members present.
export const clubSessionSchema: ValidationSchema = {
  date: { type: 'string', required: true, calendarDay: true, nullable: false },
  present: { type: 'array', required: true },
};

export const clubMemberParamSchema: ValidationSchema = {
  id: { type: 'string', required: true, min: 1, max: 128 },
  studentId: { type: 'string', required: true, pattern: /^[0-9]{1,9}$/ },
};

export const entityIdParamSchema: ValidationSchema = {
  id: { type: 'string', required: true, min: 1, max: 128 },
};

export const gradesListQuerySchema: ValidationSchema = {
  page: { type: 'string', required: false, pattern: /^[1-9][0-9]{0,5}$/ },
  limit: { type: 'string', required: false, pattern: /^[0-9]{1,4}$/ },
  offset: { type: 'string', required: false, pattern: /^[0-9]{1,7}$/ },
  studentId: { type: 'string', required: false, pattern: /^[0-9]+$/ },
  course: { type: 'string', required: false, min: 1, max: 50 },
  team: { type: 'string', required: false, min: 1, max: 50 },
  subject: { type: 'string', required: false, min: 1, max: 200 },
  date: { type: 'string', required: false, calendarDay: true, nullable: false },
};

export const attendanceListQuerySchema: ValidationSchema = {
  page: { type: 'string', required: false, pattern: /^[1-9][0-9]{0,5}$/ },
  limit: { type: 'string', required: false, pattern: /^[0-9]{1,4}$/ },
  offset: { type: 'string', required: false, pattern: /^[0-9]{1,7}$/ },
  studentId: { type: 'string', required: false, pattern: /^[0-9]+$/ },
  course: { type: 'string', required: false, pattern: /^[0-9]+$/ },
  team: { type: 'string', required: false, pattern: /^[0-9]+$/ },
  subject: { type: 'string', required: false, min: 1, max: 200 },
  date: { type: 'string', required: false, calendarDay: true, nullable: false },
};

export const scheduleListQuerySchema: ValidationSchema = {
  page: { type: 'string', required: false, pattern: /^[1-9][0-9]{0,5}$/ },
  limit: { type: 'string', required: false, pattern: /^[0-9]{1,4}$/ },
  offset: { type: 'string', required: false, pattern: /^[0-9]{1,7}$/ },
  course: { type: 'string', required: false, pattern: /^[0-9]+$/ },
  team: { type: 'string', required: false, pattern: /^[0-9]+$/ },
  date: { type: 'string', required: false, calendarDay: true, nullable: false },
  dateFrom: { type: 'string', required: false, calendarDay: true, nullable: false },
  dateTo: { type: 'string', required: false, calendarDay: true, nullable: false },
  teacher: { type: 'string', required: false, min: 1, max: 100 },
  // compact=1: only what the site's screens read of a lesson.
  compact: { type: 'string', required: false, allowedValues: ['0', '1'] },
};

export const scheduleBatchDeleteSchema: ValidationSchema = {
  ids: { type: 'array', required: true, min: 1, max: 5000, itemPattern: UUID_PATTERN },
};

export const statisticsQuerySchema: ValidationSchema = {
  course: { type: 'string', required: false, pattern: /^[0-9]+$/ },
  team: { type: 'string', required: false, pattern: /^[0-9]+$/ },
  // Several platoons at once: a birləşmə or the İT platoons ("1,2,3,4").
  teams: { type: 'string', required: false, pattern: /^[0-9]+(,[0-9]+){0,49}$/ },
  period: { type: 'string', required: false, allowedValues: ['daily', 'weekly', 'monthly', 'half-year'] },
  subject: { type: 'string', required: false, min: 1, max: 200 },
  status: { type: 'string', required: false, min: 1, max: 80 },
  teacher: { type: 'string', required: false, min: 1, max: 120 },
  student: { type: 'string', required: false, pattern: /^[0-9]+$/ },
  referenceDate: { type: 'string', required: false, calendarDay: true, nullable: false },
  dateFrom: { type: 'string', required: false, calendarDay: true, nullable: false },
  dateTo: { type: 'string', required: false, calendarDay: true, nullable: false },
  snapshotId: { type: 'string', required: false, pattern: UUID_PATTERN },
  // records=0: an extract without its record list (the summaries only).
  records: { type: 'string', required: false, allowedValues: ['0', '1'] },
};

// A page of the teacher activity's records (the activity's filters, then the table's).
export const teacherActivityRecordsQuerySchema: ValidationSchema = {
  ...statisticsQuerySchema,
  view: { type: 'string', required: false, allowedValues: ['lessons', 'grades', 'handovers'] },
  person: { type: 'string', required: false, min: 1, max: 120 },
  personUsername: { type: 'string', required: false, min: 1, max: 80 },
  q: { type: 'string', required: false, max: 120 },
  sort: { type: 'string', required: false, allowedValues: ['teacher', 'subject', 'student', 'target', 'courseTeam', 'date', 'grade'] },
  dir: { type: 'string', required: false, allowedValues: ['asc', 'desc'] },
  page: { type: 'string', required: false, pattern: /^[0-9]{1,6}$/ },
  size: { type: 'string', required: false, pattern: /^([0-9]{1,3}|all)$/ },
};

// A course's summary (the free works of the semester).
export const curriculumQuerySchema: ValidationSchema = {
  course: { type: 'string', required: true, pattern: /^[0-9]+$/ },
  team: { type: 'string', required: false, pattern: /^[0-9]+$/ },
};

export const teacherPlanQuerySchema: ValidationSchema = {
  teacher: { type: 'string', required: true, min: 2, max: 120 },
};

export const weeklyReportQuerySchema: ValidationSchema = {
  course: { type: 'string', required: true, pattern: /^[0-9]+$/ },
  team: { type: 'string', required: false, pattern: /^[0-9]*$/ },
  from: { type: 'string', required: false, pattern: /^\d{4}-\d{2}-\d{2}$/ },
  to: { type: 'string', required: false, pattern: /^\d{4}-\d{2}-\d{2}$/ },
};

export const courseQuerySchema: ValidationSchema = {
  course: { type: 'string', required: true, pattern: /^[0-9]+$/ },
};

// The exams' overview: one course, over its semester unless a range is given.
export const examOverviewQuerySchema: ValidationSchema = {
  course: { type: 'string', required: true, pattern: /^[0-9]+$/ },
  dateFrom: { type: 'string', required: false, calendarDay: true, nullable: false },
  dateTo: { type: 'string', required: false, calendarDay: true, nullable: false },
};

// The grades' overview: one course over a date range.
export const gradeOverviewQuerySchema: ValidationSchema = {
  course: { type: 'string', required: true, pattern: /^[0-9]+$/ },
  dateFrom: { type: 'string', required: true, calendarDay: true, nullable: false },
  dateTo: { type: 'string', required: true, calendarDay: true, nullable: false },
};

// The timetable's journal marks: the lessons of one day or one week.
export const lessonStatusQuerySchema: ValidationSchema = {
  dateFrom: { type: 'string', required: true, calendarDay: true, nullable: false },
  dateTo: { type: 'string', required: true, calendarDay: true, nullable: false },
};

export const uuidParamSchema: ValidationSchema = {
  id: { type: 'string', required: true, pattern: UUID_PATTERN },
};

export const studentIdParamSchema: ValidationSchema = {
  id: { type: 'string', required: true, pattern: /^[0-9]+$/ },
};

export const courseParamSchema: ValidationSchema = {
  course: { type: 'string', required: true, pattern: /^[0-9]+$/ },
};

// Restricts privilege fields to administrators and strips immutable system fields.
export function protectAdminFields(req: Request, res: Response, next: NextFunction) {
  const isCurrentUserAdmin = Boolean(resolveRequestPrincipal(req)?.isAdmin);

  const privilegeFields = [
    'isAdmin',
    'isInspector',
    'isSeniorTeacher',
    'assignedCourses',
    'role',
    'roles',
    'permissions',
    'rights',
    'status',
    'privileges',
  ];

  const privilegeFieldsInRequest = privilegeFields.filter(field => field in req.body);

  if (privilegeFieldsInRequest.length > 0 && !isCurrentUserAdmin) {
    return res.status(403).json({
      error: 'Admin səlahiyyətlərini dəyişmək üçün icazəniz yoxdur',
      deniedFields: privilegeFieldsInRequest,
    });
  }

  const systemProtectedFields = [
    'id',
    'createdAt',
    'updatedAt',
    'failedLoginAttempts',
    'lockedUntil',
    'passwordResetToken',
    'passwordResetExpiry',
  ];

  systemProtectedFields.forEach(field => {
    if (field in req.body) {
      delete req.body[field];
    }
  });

  next();
}

export const auditQuerySchema: ValidationSchema = {
  from: { type: 'string', calendarDay: true, nullable: false },
  to: { type: 'string', calendarDay: true, nullable: false },
  before: { type: 'string', max: 32, pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/ },
  actor: { type: 'string', max: 128 },
  category: { type: 'string', max: 80 },
  q: { type: 'string', max: 120 },
  page: { type: 'string', pattern: /^[1-9][0-9]{0,5}$/ },
  limit: { type: 'string', pattern: /^[0-9]{1,4}$/ },
  offset: { type: 'string', pattern: /^[0-9]{1,5}$/ },
};
