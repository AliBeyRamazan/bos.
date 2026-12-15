// Audit log for leadership: who changed what and when. A middleware notes every successful change
// (and every login attempt) with a readable action, the record it touched and the changed fields.
import { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { getDatabase, updateDatabase, type Database } from '../database/init.js';
import { AUTH_ROUTE_PATTERNS } from '../middleware/apiRequestLog.js';
import { getUserRole } from '../security/accessControl.js';
import { schemeForSubject, semesterKeyFor } from './exams.js';
import { ordinal } from './ordinals.js';
import { academyDay } from './dates.js';
import { subjectKey } from '../utils/subjectKey.js';
import { applyPaginationHeaders, resolvePaginationParams } from '../utils/pagination.js';
import { LESSON_KIND_LABELS } from './lessonKinds.js';
import { describeStoredSettings } from './settingsService.js';
import { describeRights } from './accessRights.js';
import { attendanceOf, gradesOf } from './journal.js';

type AnyRecord = Record<string, any>;

export type AuditChange = { field: string; before: string; after: string };
export type AuditEntry = {
  id: string;
  at: string;
  actorId: string | null;
  actorUsername: string;
  actorName: string;
  actorRole: 'admin' | 'inspector' | 'teacher' | null;
  category: string;
  action: string;
  target: string;
  method: string;
  path: string;
  status: number;
  changes: AuditChange[];
  details: Array<{ label: string; value: string }>;
  importance?: AuditImportance;
};

// What an entry is worth when the log is full. Kept longest: any deletion, a change of something
// already written (a grade, a mark, a cadet, an account), decisions on requests, the timetable,
// accounts, exams and restores. Then new journal records and requests. First to go: logins,
// logouts and reports.
export type AuditImportance = 'high' | 'normal' | 'low';
const HIGH_CATEGORIES = new Set(['İstifadəçilər', 'Dərs cədvəli', 'İmtahanlar', 'Fənlər və kafedralar', 'Arxiv']);

export function importanceOf(entry: Pick<AuditEntry, 'category' | 'action' | 'method' | 'changes'>): AuditImportance {
  if (entry.method === 'DELETE') return 'high';
  if (entry.action === 'Şifrə bərpa edildi') return 'high';
  if (entry.category === 'Giriş' || entry.category === 'Hesabatlar') return 'low';
  if (HIGH_CATEGORIES.has(entry.category) || entry.action.startsWith('Sorğu:')) return 'high';
  if (entry.changes.some((change) => change.before !== '—')) return 'high';
  return 'normal';
}

// The log keeps this many entries; beyond it the least important oldest ones go first, so a flood
// of logins or new records cannot push a deletion or a changed grade out of it.
export const AUDIT_LIMIT = 20000;
// Trimmed in steps, not one entry per save.
const AUDIT_TRIM_STEP = 500;
// Failed logins need no account, so they have their own, smaller share of the log: a flood of
// wrong passwords must not push the record of real changes out of it.
export const FAILED_LOGIN_LIMIT = 2000;
const MAX_CHANGES = 60;
const MAX_TEXT = 160;

type Collection = 'grades' | 'attendance' | 'students' | 'teachers' | 'subjects' | 'kafedras' | 'schedule' | 'requests' | 'clubs';
type RouteRule = { method: string; pattern: RegExp; category: string; action: string; collection?: Collection };

const ROUTE_RULES: RouteRule[] = [
  { method: 'POST', pattern: AUTH_ROUTE_PATTERNS.login, category: 'Giriş', action: 'Sistemə daxil oldu' },
  { method: 'POST', pattern: AUTH_ROUTE_PATTERNS.logout, category: 'Giriş', action: 'Sistemdən çıxdı' },
  { method: 'POST', pattern: AUTH_ROUTE_PATTERNS.rotate, category: 'Giriş', action: 'Sessiya tokeni yeniləndi' },
  { method: 'POST', pattern: /^\/api\/auth\/password$/, category: 'Giriş', action: 'Öz şifrəsini dəyişdi' },
  { method: 'POST', pattern: /^\/api\/alerts\/remind$/, category: 'Nəzarət', action: 'Müəllimlərə jurnal xatırlatması göndərildi' },

  { method: 'POST', pattern: /^\/api\/grades$/, category: 'Qiymətlər', action: 'Qiymət yazıldı' },
  { method: 'PUT', pattern: /^\/api\/grades\/([^/]+)$/, category: 'Qiymətlər', action: 'Qiymət dəyişdirildi', collection: 'grades' },
  { method: 'DELETE', pattern: /^\/api\/grades\/([^/]+)$/, category: 'Qiymətlər', action: 'Qiymət silindi', collection: 'grades' },
  { method: 'POST', pattern: /^\/api\/attendance$/, category: 'Davamiyyət', action: 'Davamiyyət qeyd edildi' },
  { method: 'POST', pattern: /^\/api\/journal\/lesson$/, category: 'Jurnal', action: 'Dərsin jurnalı yadda saxlanıldı' },
  { method: 'POST', pattern: /^\/api\/v1\/categories\/journal\/department\/approve$/, category: 'Jurnal', action: 'Kafedra üzrə dərs jurnalı təsdiqləndi' },
  { method: 'PUT', pattern: /^\/api\/attendance\/([^/]+)$/, category: 'Davamiyyət', action: 'Davamiyyət dəyişdirildi', collection: 'attendance' },
  { method: 'DELETE', pattern: /^\/api\/attendance\/([^/]+)$/, category: 'Davamiyyət', action: 'Davamiyyət qeydi silindi', collection: 'attendance' },

  { method: 'PUT', pattern: /^\/api\/exams\/results$/, category: 'İmtahanlar', action: 'İmtahan nəticələri saxlanıldı' },
  { method: 'PUT', pattern: /^\/api\/exams\/configs\/([^/]+)$/, category: 'İmtahanlar', action: 'Qiymətləndirmə sxemi dəyişdirildi' },
  { method: 'PUT', pattern: /^\/api\/admin\/settings$/, category: 'İdarəetmə', action: 'Tənzimləmələr dəyişdirildi' },
  { method: 'PUT', pattern: /^\/api\/system\/settings$/, category: 'Texniki panel', action: 'Texniki tənzimləmələr dəyişdirildi' },
  { method: 'PUT', pattern: /^\/api\/system\/personnel$/, category: 'Texniki panel', action: 'Vəzifələr və rütbələr dəyişdirildi' },
  { method: 'POST', pattern: /^\/api\/system\/sessions\/end-all$/, category: 'Texniki panel', action: 'Bütün sessiyalar bağlandı' },
  { method: 'POST', pattern: /^\/api\/system\/backup$/, category: 'Texniki panel', action: 'Ehtiyat nüsxə alındı' },
  { method: 'POST', pattern: /^\/api\/system\/cache\/clear$/, category: 'Texniki panel', action: 'Hesabatların yaddaşı təmizləndi' },
  { method: 'POST', pattern: /^\/api\/system\/import$/, category: 'Texniki panel', action: 'Konfiqurasiya fayldan yükləndi' },
  { method: 'PUT', pattern: /^\/api\/system\/admins\/([^/]+)$/, category: 'Texniki panel', action: 'Texniki administrator icazəsi dəyişdirildi', collection: 'teachers' },
  { method: 'PUT', pattern: /^\/api\/admin\/calendar$/, category: 'İdarəetmə', action: 'Akademik təqvim dəyişdirildi' },
  { method: 'PUT', pattern: /^\/api\/admin\/rooms$/, category: 'İdarəetmə', action: 'Otaqların siyahısı dəyişdirildi' },
  { method: 'PUT', pattern: /^\/api\/admin\/subjects\/([^/]+)\/plan$/, category: 'Fənlər və kafedralar', action: 'Fənnin MTP saatları dəyişdirildi', collection: 'subjects' },
  { method: 'PUT', pattern: /^\/api\/exams\/commission$/, category: 'İmtahanlar', action: 'İmtahan komissiyası saxlanıldı' },

  { method: 'POST', pattern: /^\/api\/students$/, category: 'Kursantlar', action: 'Kursant əlavə edildi' },
  { method: 'POST', pattern: /^\/api\/students\/import$/, category: 'Kursantlar', action: 'Kursantlar fayldan idxal edildi' },
  { method: 'POST', pattern: /^\/api\/students\/bulk-delete$/, category: 'Kursantlar', action: 'Kursantlar toplu silindi' },
  { method: 'POST', pattern: /^\/api\/students\/move$/, category: 'Kursantlar', action: 'Kursantlar başqa taqıma köçürüldü' },
  { method: 'POST', pattern: /^\/api\/students\/promote$/, category: 'Kursantlar', action: 'Kursantlar növbəti kursa keçirildi' },
  { method: 'POST', pattern: /^\/api\/students\/teams$/, category: 'Kursantlar', action: 'Taqım əlavə edildi' },
  { method: 'DELETE', pattern: /^\/api\/students\/teams\/(\d+)\/(\d+)$/, category: 'Kursantlar', action: 'Taqım silindi' },
  { method: 'POST', pattern: /^\/api\/students\/archive\/([^/]+)\/restore$/, category: 'Kursantlar', action: 'Kursant arxivdən bərpa edildi' },
  { method: 'POST', pattern: /^\/api\/students\/(\d+)\/notes$/, category: 'Kursantlar', action: 'Kursant haqqında qeyd yazıldı' },
  { method: 'PUT', pattern: /^\/api\/students\/(\d+)$/, category: 'Kursantlar', action: 'Kursant məlumatları dəyişdirildi', collection: 'students' },
  { method: 'PUT', pattern: /^\/api\/students\/(\d+)\/family$/, category: 'Kursantlar', action: 'Kursantın ailə vəziyyəti qeyd edildi' },
  { method: 'DELETE', pattern: /^\/api\/students\/(\d+)$/, category: 'Kursantlar', action: 'Kursant silindi', collection: 'students' },

  { method: 'POST', pattern: /^\/api\/admin\/teachers$/, category: 'İstifadəçilər', action: 'İstifadəçi yaradıldı' },
  { method: 'POST', pattern: /^\/api\/admin\/teachers\/import$/, category: 'İstifadəçilər', action: 'Hesablar fayldan idxal edildi' },
  { method: 'POST', pattern: /^\/api\/admin\/teachers\/([^/]+)\/sessions\/end$/, category: 'İstifadəçilər', action: 'Hesabın sessiyaları bağlandı', collection: 'teachers' },
  { method: 'PUT', pattern: /^\/api\/admin\/teachers\/([^/]+)$/, category: 'İstifadəçilər', action: 'İstifadəçi məlumatları dəyişdirildi', collection: 'teachers' },
  { method: 'DELETE', pattern: /^\/api\/admin\/teachers\/([^/]+)$/, category: 'İstifadəçilər', action: 'İstifadəçi silindi', collection: 'teachers' },
  { method: 'POST', pattern: /^\/api\/admin\/teachers\/([^/]+)\/deactivate$/, category: 'İstifadəçilər', action: 'Hesab deaktiv edildi', collection: 'teachers' },
  { method: 'POST', pattern: /^\/api\/admin\/teachers\/([^/]+)\/reactivate$/, category: 'İstifadəçilər', action: 'Hesab bərpa edildi', collection: 'teachers' },
  { method: 'POST', pattern: /^\/api\/admin\/subjects$/, category: 'Fənlər və kafedralar', action: 'Fənn əlavə edildi' },
  { method: 'PUT', pattern: /^\/api\/admin\/subjects\/([^/]+)$/, category: 'Fənlər və kafedralar', action: 'Fənn dəyişdirildi', collection: 'subjects' },
  { method: 'DELETE', pattern: /^\/api\/admin\/subjects\/([^/]+)$/, category: 'Fənlər və kafedralar', action: 'Fənn silindi', collection: 'subjects' },
  { method: 'POST', pattern: /^\/api\/admin\/kafedras$/, category: 'Fənlər və kafedralar', action: 'Kafedra əlavə edildi' },
  { method: 'PUT', pattern: /^\/api\/admin\/kafedras\/([^/]+)$/, category: 'Fənlər və kafedralar', action: 'Kafedra dəyişdirildi', collection: 'kafedras' },
  { method: 'DELETE', pattern: /^\/api\/admin\/kafedras\/([^/]+)$/, category: 'Fənlər və kafedralar', action: 'Kafedra silindi', collection: 'kafedras' },
  { method: 'POST', pattern: /^\/api\/admin\/catalog\/import$/, category: 'Fənlər və kafedralar', action: 'Kafedra, fənn və taqımlar elektron cədvəldən əlavə edildi' },

  { method: 'POST', pattern: /^\/api\/schedule$/, category: 'Dərs cədvəli', action: 'Dərs əlavə edildi' },
  { method: 'POST', pattern: /^\/api\/schedule\/batch-delete$/, category: 'Dərs cədvəli', action: 'Dərs cədvəli sətirləri toplu silindi' },
  { method: 'POST', pattern: /^\/api\/schedule\/upload$/, category: 'Dərs cədvəli', action: 'Dərs cədvəli fayldan yükləndi' },
  { method: 'POST', pattern: /^\/api\/schedule\/calendar\/midterms$/, category: 'Dərs cədvəli', action: 'Aralıq yoxlamaların cədvəli fayldan idxal edildi' },
  { method: 'PUT', pattern: /^\/api\/schedule\/([^/]+)$/, category: 'Dərs cədvəli', action: 'Dərs dəyişdirildi', collection: 'schedule' },
  { method: 'DELETE', pattern: /^\/api\/schedule\/course\/(\d+)$/, category: 'Dərs cədvəli', action: 'Kursun dərs cədvəli silindi' },
  { method: 'DELETE', pattern: /^\/api\/schedule\/([^/]+)$/, category: 'Dərs cədvəli', action: 'Dərs silindi', collection: 'schedule' },

  { method: 'POST', pattern: /^\/api\/requests$/, category: 'Sorğular', action: 'Sorğu göndərildi' },
  { method: 'PUT', pattern: /^\/api\/requests\/([^/]+)$/, category: 'Sorğular', action: 'Sorğuya baxıldı', collection: 'requests' },
  { method: 'DELETE', pattern: /^\/api\/requests\/([^/]+)$/, category: 'Sorğular', action: 'Sorğu silindi', collection: 'requests' },

  { method: 'POST', pattern: /^\/api\/clubs$/, category: 'Dərnəklər', action: 'Dərnək yaradıldı' },
  { method: 'PUT', pattern: /^\/api\/clubs\/([^/]+)$/, category: 'Dərnəklər', action: 'Dərnək dəyişdirildi', collection: 'clubs' },
  { method: 'DELETE', pattern: /^\/api\/clubs\/([^/]+)$/, category: 'Dərnəklər', action: 'Dərnək silindi', collection: 'clubs' },
  { method: 'POST', pattern: /^\/api\/clubs\/([^/]+)\/members$/, category: 'Dərnəklər', action: 'Kursant dərnəyə qəbul edildi' },
  { method: 'POST', pattern: /^\/api\/clubs\/([^/]+)\/sessions$/, category: 'Dərnəklər', action: 'Dərnək məşğələsi qeyd edildi' },
  { method: 'DELETE', pattern: /^\/api\/clubs\/([^/]+)\/members\/(\d+)$/, category: 'Dərnəklər', action: 'Kursant dərnəkdən çıxarıldı' },

  { method: 'POST', pattern: /^\/api\/archive\/deleted\/([^/]+)\/restore$/, category: 'Arxiv', action: 'Silinmiş məlumat bərpa edildi' },
  { method: 'POST', pattern: /^\/api\/ai\/student-report$/, category: 'Hesabatlar', action: 'Kursant üzrə AI hesabatı hazırlandı' },
  { method: 'POST', pattern: /^\/api\/ai\/ingest$/, category: 'Hesabatlar', action: 'AI məlumatları yeniləndi' },
];
// Express matches routes regardless of letter case (/api/Grades reaches the grades router), so the
// audit rules must too: otherwise a change sent with an odd spelling would leave no trace.
const RULES: RouteRule[] = ROUTE_RULES.map((rule) => ({
  ...rule,
  pattern: new RegExp(rule.pattern.source, rule.pattern.flags.includes('i') ? rule.pattern.flags : `${rule.pattern.flags}i`),
}));

export const AUDIT_CATEGORIES = [...new Set(RULES.map((rule) => rule.category))];

const FIELD_LABELS: Record<string, string> = {
  familyStatus: 'Ailə vəziyyəti',
  guardian: 'Himayə',
  familyNote: 'Ailə haqqında qeyd',
  capacity: 'Yer sayı',
  courses: 'Kurslar',
  requirements: 'Qəbul şərtləri',
  skills: 'Yoxlanılan bilik və bacarıqlar',
  leaderId: 'Rəhbər',
  meetingTime: 'Məşğələ vaxtı',
  description: 'Təsvir',
  active: 'Aktivdir',
  isActive: 'Hesab aktivdir',
  members: 'Üzvlər',
  grade: 'Qiymət',
  status: 'Status',
  subject: 'Fənn',
  date: 'Tarix',
  name: 'Ad',
  surname: 'Soyad',
  studentNumber: 'Vəsiqə nömrəsi',
  phone: 'Telefon',
  email: 'E-poçt',
  course: 'Kurs',
  team: 'Taqım',
  note: 'Qeyd',
  username: 'Pasport ID',
  title: 'Vəzifə',
  rank: 'Rütbə',
  kafedra: 'Kafedra',
  code: 'Kod',
  midterms: 'Aralıq imtahanlar',
  coefficient: 'Əmsal',
  teacher: 'Müəllim',
  teacherName: 'Müəllim',
  time: 'Vaxt',
  day: 'Gün',
  room: 'Otaq',
  message: 'Mesaj',
  response: 'Cavab',
  isAdmin: 'Rəhbərlik',
  isInspector: 'İnspektor',
  managedCourses: 'İnspektor kursları',
  rights: 'Səlahiyyətlər',
  systemAdmin: 'Texniki administrator',
};
// Bookkeeping fields and anything secret never reach the log.
const SKIPPED_FIELD = /^(id|_id|createdAt|updatedAt|createdBy.*|updatedBy.*|submittedAt|lockedAt|authVersion|failedLoginAttempts|lockedUntil|academicArchive)$/i;
const SECRET_FIELD = /pass|token|secret|image|photo|file|base64/i;

const text = (value: unknown): string => {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'bəli' : 'xeyr';
  if (Array.isArray(value)) return value.length > 8 ? `${value.length} element` : value.map(text).join(', ');
  if (typeof value === 'object') {
    const record = value as AnyRecord;
    if (record.entryType === 'free-work') return `sərbəst iş${record.totalScore !== undefined ? ` (${record.totalScore} bal)` : ''}`;
    const json = JSON.stringify(value);
    return json.length > MAX_TEXT ? `${json.slice(0, MAX_TEXT)}…` : json;
  }
  const value_ = String(value);
  return value_.length > MAX_TEXT ? `${value_.slice(0, MAX_TEXT)}…` : value_;
};

const studentLabel = (student: AnyRecord | undefined) =>
  student ? `${student.surname || ''} ${student.name || ''}`.trim() + (student.studentNumber ? ` (${student.studentNumber}, ${student.course}/${student.team})` : '') : '';
const personLabel = (person: AnyRecord | undefined) =>
  person ? `${person.surname || ''} ${person.name || ''}`.trim() || String(person.username || '') : '';

function findStudent(db: Database, id: unknown) {
  return [...(db.students || []), ...(db.archivedStudents || [])].find((item: AnyRecord) => Number(item.id) === Number(id));
}

function findRecord(db: Database, collection: Collection, id: string): AnyRecord | undefined {
  if (collection === 'teachers') return db.teachers?.[id] || Object.values(db.teachers || {}).find((item: AnyRecord) => String(item.id) === id);
  return (db[collection] as AnyRecord[] | undefined)?.find((item: AnyRecord) => String(item.id) === id);
}

function describeRecord(db: Database, collection: Collection, record: AnyRecord | undefined) {
  if (!record) return '';
  switch (collection) {
    case 'grades':
    case 'attendance':
      return [studentLabel(findStudent(db, record.studentId)), record.subject, record.date ? String(record.date).slice(0, 10) : '']
        .filter(Boolean)
        .join(' · ');
    case 'students':
      return studentLabel(record);
    case 'teachers':
      return `${personLabel(record)}${record.username ? ` (${record.username})` : ''}`;
    case 'schedule':
      return [record.course && record.team ? `${record.course}/${record.team}` : '', record.subject, record.date || record.day].filter(Boolean).join(' · ');
    case 'requests':
      return [record.teacherName, record.subject, record.course, record.team].filter(Boolean).join(' · ');
    default:
      return String(record.name || record.title || record.id || '');
  }
}

// An account's own rights read as the sections they narrow ("Qiymətlər: Baxış"), not as JSON.
const fieldText = (key: string, record: AnyRecord) => {
  if (key === 'status') return REQUEST_STATUS[String(record[key])] || text(record[key]);
  if (key === 'rights') return record.rights ? describeRights(getUserRole(record), record.rights) : 'vəzifəyə görə';
  return text(record[key]);
};

function diff(before: AnyRecord | undefined, after: AnyRecord | undefined): AuditChange[] {
  if (!before || !after) return [];
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return keys
    .filter((key) => !SKIPPED_FIELD.test(key) && !SECRET_FIELD.test(key))
    .filter((key) => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null))
    .map((key) => ({ field: FIELD_LABELS[key] || key, before: fieldText(key, before), after: fieldText(key, after) }));
}

// The parts of a request body worth showing: no secrets, short values, readable names.
function bodyDetails(db: Database, body: AnyRecord) {
  if (!body || typeof body !== 'object') return [];
  const details: Array<{ label: string; value: string }> = [];
  for (const [key, value] of Object.entries(body)) {
    if (SECRET_FIELD.test(key) || SKIPPED_FIELD.test(key) || key === 'entries' || key === 'students' || key === 'ids') continue;
    if (key === 'studentId') {
      details.push({ label: 'Kursant', value: studentLabel(findStudent(db, value)) || text(value) });
      continue;
    }
    details.push({ label: FIELD_LABELS[key] || key, value: text(value) });
  }
  if (Array.isArray(body.students)) details.push({ label: 'Kursant sayı', value: String(body.students.length) });
  if (Array.isArray(body.ids)) details.push({ label: 'Kursant sayı', value: String(body.ids.length) });
  return details.slice(0, 20);
}

// Request statuses are stored without Azerbaijani letters; the log shows them properly.
const REQUEST_STATUS: Record<string, string> = { Gozlemede: 'Gözləmədə', Tesdiqlendi: 'Təsdiqləndi', Reddedildi: 'Rədd edildi' };
const LOGIN_PATH = AUTH_ROUTE_PATTERNS.anyLogin;

// Exam scores before the save, keyed by cadet, so the log can show 7 → 9 for each one.
function examScoresBefore(db: Database, body: AnyRecord) {
  const type = body?.type === 'semester' ? 'semester' : 'midterm';
  const sequence = type === 'semester' ? 1 : Number(body?.sequence) || 1;
  const date = typeof body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : new Date().toISOString().slice(0, 10);
  const semester = semesterKeyFor(date);
  const key = subjectKey(body?.subject);
  const scores = new Map<number, number>();
  for (const result of db.examResults || []) {
    if (result.type === type && Number(result.sequence) === sequence && result.semester === semester && subjectKey(result.subject) === key) {
      scores.set(Number(result.studentId), Number(result.score));
    }
  }
  return { type, sequence, semester, key, scores };
}

function examStudent(db: Database, body: AnyRecord, entry: AnyRecord) {
  if (entry?.studentId !== undefined) return findStudent(db, entry.studentId);
  const number = String(entry?.studentNumber || '').trim().toUpperCase();
  return (db.students || []).find(
    (student: AnyRecord) => String(student.studentNumber || '').toUpperCase() === number && Number(student.course) === Number(body?.course)
  );
}

// A cadet's records of one subject and day (the cell a single save goes to, of any lesson kind).
function cellRecords(db: Database, collection: 'grades' | 'attendance', body: AnyRecord) {
  const day = String(body?.date || academyDay(new Date())).slice(0, 10);
  const key = subjectKey(body?.subject);
  return ((db[collection] || []) as AnyRecord[]).filter(
    (record) => Number(record.studentId) === Number(body?.studentId) && String(record.date || '').slice(0, 10) === day && subjectKey(record.subject) === key
  );
}

// "iştirak edir · 8" for each cadet of a lesson save, by the kind of the lesson. The day's records of
// the subject are picked out once, not once per cadet.
function lessonValues(db: Database, body: AnyRecord) {
  const entries: AnyRecord[] = Array.isArray(body?.entries) ? body.entries : [];
  const kind = String(body?.lessonKind || '');
  const label = LESSON_KIND_LABELS[kind as keyof typeof LESSON_KIND_LABELS] || '';
  const day = String(body?.date || '').slice(0, 10);
  const key = subjectKey(body?.subject);
  // The cadets' own records of that day and subject (journal.ts), not the whole journal.
  const ofLesson = (records: Iterable<AnyRecord>) => [...records].filter((record) => String(record.date || '').slice(0, 10) === day && subjectKey(record.subject) === key);
  const values = new Map<number, string>();
  for (const entry of entries.slice(0, 500)) {
    const id = Number(entry?.studentId);
    const mark = ofLesson(attendanceOf(db, id)).find((record) => (record.lessonType || 'Seminar') === label || (kind === 'seminar' && record.lessonType === 'Adi dərs'));
    const grade = kind === 'lecture' ? undefined : ofLesson(gradesOf(db, id)).find((record) => record.note?.entryType !== 'free-work' && (!record.note?.lessonType || record.note.lessonType === label));
    values.set(id, [mark?.status, grade?.grade].filter((value) => value !== undefined && value !== null && value !== '').join(' · ') || '—');
  }
  return values;
}

type Prepared = {
  rule: RouteRule;
  path: string;
  before?: AnyRecord;
  recordId?: string;
  // A single grade or mark saved by POST: the cadet's records of that subject and day before it,
  // so an overwrite shows what it replaced.
  cellBefore?: { collection: 'grades' | 'attendance'; records: Map<string, AnyRecord> };
  // A whole lesson: each cadet's mark and grade before the save.
  lessonBefore?: Map<number, string>;
  examBefore?: ReturnType<typeof examScoresBefore>;
  schemeBefore?: AnyRecord;
  subjectName?: string;
  settingsBefore?: Record<string, string>;
  scheduleBatchBefore?: { count: number; target: string };
};

function prepare(req: Request): Prepared | null {
  const path = (req.originalUrl || req.url || '').split('?')[0].replace(/\/+$/, '');
  const routePath = path.toLowerCase();
  const rule = RULES.find((item) => item.method === req.method && item.pattern.test(path));
  if (!rule) return null;
  const db = getDatabase();
  const match = path.match(rule.pattern);
  const prepared: Prepared = { rule, path };
  if (rule.collection && match?.[1]) {
    prepared.recordId = decodeURIComponent(match[1]);
    const record = findRecord(db, rule.collection, prepared.recordId);
    prepared.before = record ? JSON.parse(JSON.stringify(record)) : undefined;
  }
  if (routePath === '/api/exams/results') prepared.examBefore = examScoresBefore(db, req.body);
  if ((routePath === '/api/grades' || routePath === '/api/attendance') && req.method === 'POST' && req.body?.studentId !== undefined) {
    const collection = routePath === '/api/grades' ? 'grades' : 'attendance';
    prepared.cellBefore = { collection, records: new Map(cellRecords(db, collection, req.body).map((record) => [String(record.id), JSON.parse(JSON.stringify(record))])) };
  }
  if (routePath === '/api/journal/lesson') prepared.lessonBefore = lessonValues(db, req.body);
  if (routePath === '/api/schedule/batch-delete' && Array.isArray(req.body?.ids)) {
    const idSet = new Set(req.body.ids.map((item: unknown) => String(item || '')));
    const rows = (db.schedule || []).filter((item: AnyRecord) => idSet.has(String(item?.id || '')));
    const groups = [...new Set(rows.map((item: AnyRecord) => `${ordinal(item.course)}/${item.team}`))];
    prepared.scheduleBatchBefore = {
      count: rows.length,
      target: groups.slice(0, 6).join(', ') + (groups.length > 6 ? '...' : ''),
    };
  }
  if (['/api/admin/settings', '/api/system/settings', '/api/system/personnel', '/api/system/import'].includes(routePath)) prepared.settingsBefore = describeStoredSettings(db);
  if (routePath.startsWith('/api/exams/configs/') && match?.[1]) {
    const subject = (db.subjects || []).find((item: AnyRecord) => String(item.id) === decodeURIComponent(match[1]));
    prepared.subjectName = subject?.name;
    if (subject) prepared.schemeBefore = schemeForSubject(db, subject.name);
  }
  return prepared;
}

function buildEntry(req: Request, res: Response, prepared: Prepared): AuditEntry {
  const db = getDatabase();
  const { rule } = prepared;
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as AnyRecord;
  let actorId = req.teacher?.id || null;
  let action = rule.action;
  let target = '';
  let changes: AuditChange[] = [];
  let details = bodyDetails(db, body);

  if (LOGIN_PATH.test(prepared.path)) {
    // The login request carries no token: the account comes from the typed login.
    const login = String(body.userNumber || '').trim().toLowerCase();
    const account = Object.values(db.teachers || {}).find((item: AnyRecord) => String(item.username || '').toLowerCase() === login);
    actorId = actorId || account?.id || null;
    if (res.statusCode >= 400) {
      action = 'Uğursuz giriş cəhdi';
      target = `Pasport ID: ${String(body.userNumber || '—').slice(0, 40)}`;
    }
    details = [];
  }

  if (rule.collection) {
    const after = prepared.recordId ? findRecord(db, rule.collection, prepared.recordId) : undefined;
    target = describeRecord(db, rule.collection, prepared.before || after);
    if (req.method === 'PUT' || req.method === 'POST') changes = diff(prepared.before, after);
    if (req.method === 'DELETE' && prepared.before) {
      changes = Object.entries(prepared.before)
        .filter(([key]) => !SKIPPED_FIELD.test(key) && !SECRET_FIELD.test(key) && FIELD_LABELS[key])
        .map(([key, value]) => ({ field: FIELD_LABELS[key], before: text(value), after: '—' }));
    }
    if (rule.collection === 'requests' && after?.status) action = `Sorğu: ${REQUEST_STATUS[String(after.status)] || after.status}`;
    details = [];
  } else if (prepared.examBefore) {
    const exam = prepared.examBefore;
    const label = exam.type === 'semester' ? 'Semestr imtahanı' : `${ordinal(exam.sequence)} aralıq imtahan`;
    target = [body.subject, label, body.course && body.team ? `${body.course}/${body.team}` : ''].filter(Boolean).join(' · ');
    const entries = Array.isArray(body.entries) ? body.entries : [];
    changes = entries
      .map((entry: AnyRecord) => {
        const student = examStudent(db, body, entry);
        const before = student ? exam.scores.get(Number(student.id)) : undefined;
        const after = entry?.score === null || entry?.score === '' || entry?.score === undefined ? null : Number(entry.score);
        return { field: studentLabel(student) || text(entry?.studentNumber), before: text(before), after: after === null ? 'silindi' : text(after) };
      })
      .filter((change: AuditChange) => change.before !== change.after);
    details = [
      { label: 'Mənbə', value: body.source === 'import' ? 'fayldan idxal' : 'əl ilə' },
      ...(body.date ? [{ label: 'İmtahan tarixi', value: text(body.date) }] : []),
      { label: 'Nəticə sayı', value: String(entries.length) },
    ];
  } else if (prepared.cellBefore) {
    const { collection, records } = prepared.cellBefore;
    target = [studentLabel(findStudent(db, body.studentId)), body.subject, body.date ? String(body.date).slice(0, 10) : ''].filter(Boolean).join(' · ');
    changes = cellRecords(db, collection, body).flatMap((after) => {
      const before = records.get(String(after.id));
      if (before) return diff(before, after);
      // A new record: its values against nothing.
      return ['grade', 'status', 'lessonType'].filter((key) => after[key] !== undefined).map((key) => ({ field: FIELD_LABELS[key] || key, before: '—', after: text(after[key]) }));
    });
    details = [];
  } else if (prepared.lessonBefore) {
    const kind = LESSON_KIND_LABELS[String(body.lessonKind) as keyof typeof LESSON_KIND_LABELS] || '';
    const after = lessonValues(db, body);
    const students = [...after.keys()].map((id) => findStudent(db, id));
    const platoons = [...new Set(students.filter(Boolean).map((student) => `${student!.course}/${student!.team}`))];
    target = [body.subject, kind, body.date, platoons.join(', ')].filter(Boolean).join(' · ');
    changes = [...after.entries()]
      .filter(([id, value]) => prepared.lessonBefore!.get(id) !== value)
      .map(([id, value]) => ({ field: studentLabel(findStudent(db, id)) || String(id), before: prepared.lessonBefore!.get(id) || '—', after: value }));
    details = [{ label: 'Kursant sayı', value: String(after.size) }];
  } else if (prepared.path.toLowerCase() === '/api/students/promote') {
    // What the move did: who graduated and moved up, and where each inspector went.
    const done = db.courseLifecycle?.lastPromotion;
    target = 'Yeni tədris ili';
    changes = (done?.inspectors || [])
      .filter((item: AnyRecord) => item.before !== item.after)
      .map((item: AnyRecord) => ({ field: `${item.name} (inspektor)`, before: item.before, after: item.after }));
    details = done ? [
      { label: 'Məzun oldu', value: String(done.graduated) },
      { label: 'Növbəti kursa keçdi', value: String(done.promoted) },
      { label: 'Dərnəklərdən çıxdı', value: String(done.clubMembersRemoved) },
    ] : [];
  } else if (prepared.scheduleBatchBefore) {
    const total = Array.isArray(body.ids) ? body.ids.length : prepared.scheduleBatchBefore.count;
    target = prepared.scheduleBatchBefore.target || `${total} dərs`;
    details = [{ label: 'Dərs sayı', value: String(prepared.scheduleBatchBefore.count || total) }];
  } else if (prepared.settingsBefore) {
    target = 'Akademiyanın tənzimləmələri';
    changes = diff(prepared.settingsBefore, describeStoredSettings(db));
    details = [];
  } else if (prepared.schemeBefore && prepared.subjectName) {
    target = prepared.subjectName;
    changes = diff(prepared.schemeBefore, schemeForSubject(db, prepared.subjectName));
    details = [];
  } else if (body.studentId !== undefined) {
    target = [studentLabel(findStudent(db, body.studentId)), body.subject, body.date ? String(body.date).slice(0, 10) : ''].filter(Boolean).join(' · ');
    details = details.filter((detail) => detail.label !== 'Kursant');
  } else if (body.name && body.surname) {
    target = `${body.surname} ${body.name}${body.studentNumber ? ` (${String(body.studentNumber).toUpperCase()})` : ''}`;
  } else if (body.course && body.team) {
    target = `${ordinal(body.course)} kurs, ${ordinal(body.team)} taqım`;
  } else if (body.name) {
    target = String(body.name);
  }

  const actor = actorId ? db.teachers?.[actorId] || Object.values(db.teachers || {}).find((item: AnyRecord) => String(item.id) === actorId) : undefined;
  return {
    id: randomUUID(),
    at: new Date().toISOString(),
    actorId: actor ? String(actor.id) : actorId,
    actorUsername: String(actor?.username || req.teacher?.username || ''),
    actorName: personLabel(actor) || String(req.teacher?.username || ''),
    actorRole: actor ? getUserRole(actor) : null,
    category: rule.category,
    action,
    target: target.slice(0, 240),
    method: req.method,
    path: prepared.path,
    status: res.statusCode,
    changes: changes.slice(0, MAX_CHANGES),
    details,
  };
}

// An event the system itself noticed (no request of a user behind it): kept like a deletion.
export async function recordSecurityEvent(action: string, target: string, details: Array<{ label: string; value: string }> = []) {
  const entry: AuditEntry = {
    id: randomUUID(),
    at: new Date().toISOString(),
    actorId: null,
    actorUsername: '',
    actorName: 'Sistem',
    actorRole: null,
    category: 'Giriş',
    action,
    target: target.slice(0, 240),
    method: 'POST',
    path: '/api/security',
    status: 200,
    changes: [],
    details: details.slice(0, 20),
    importance: 'high',
  };
  await updateDatabase((state) => {
    state.auditLog = Array.isArray(state.auditLog) ? state.auditLog : [];
    state.auditLog.push(entry);
    if (state.auditLog.length > AUDIT_LIMIT) state.auditLog = trimAuditLog(state.auditLog as AuditEntry[]);
  }, { recordsOnly: true, journalUntouched: true });
}

// Beyond the limit the oldest entries go, the least important first (see importanceOf).
export function trimAuditLog(log: AuditEntry[]): AuditEntry[] {
  if (log.length <= AUDIT_LIMIT) return log;
  let excess = log.length - (AUDIT_LIMIT - AUDIT_TRIM_STEP);
  const dropped = new Set<AuditEntry>();
  for (const level of ['low', 'normal', 'high'] as AuditImportance[]) {
    for (const entry of log) {
      if (excess <= 0) break;
      if ((entry.importance || importanceOf(entry)) === level && !dropped.has(entry)) {
        dropped.add(entry);
        excess -= 1;
      }
    }
  }
  return log.filter((entry) => !dropped.has(entry));
}

const isFailedLoginEntry = (entry: any) => Number(entry?.status) === 401 && LOGIN_PATH.test(String(entry?.path || ''));

// Drops the oldest failed logins beyond their share; every other entry stays where it is.
export function trimFailedLogins(log: any[]) {
  let excess = log.reduce((count, entry) => count + (isFailedLoginEntry(entry) ? 1 : 0), 0) - FAILED_LOGIN_LIMIT;
  if (excess <= 0) return;
  for (let index = 0; index < log.length && excess > 0; ) {
    if (isFailedLoginEntry(log[index])) {
      log.splice(index, 1);
      excess -= 1;
    } else {
      index += 1;
    }
  }
}

export function auditTrail(req: Request, res: Response, next: NextFunction) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  let prepared: Prepared | null = null;
  try {
    prepared = prepare(req);
  } catch (error) {
    console.error('Audit prepare error:', error);
  }
  if (!prepared) return next();
  const isLogin = LOGIN_PATH.test(prepared.path);
  res.on('finish', () => {
    const failedLogin = isLogin && res.statusCode === 401;
    if (!(res.statusCode >= 200 && res.statusCode < 300) && !failedLogin) return;
    try {
      const entry = buildEntry(req, res, prepared!);
      // A save that changed nothing (the same journal again, a repeated request) is not an event.
      const recordWrite = Boolean(prepared!.cellBefore || prepared!.lessonBefore || (prepared!.rule.collection && req.method === 'PUT'));
      if (recordWrite && entry.changes.length === 0) return;
      entry.importance = importanceOf(entry);
      void updateDatabase((state) => {
        state.auditLog = Array.isArray(state.auditLog) ? state.auditLog : [];
        state.auditLog.push(entry);
        if (failedLogin) trimFailedLogins(state.auditLog);
        if (state.auditLog.length > AUDIT_LIMIT) state.auditLog = trimAuditLog(state.auditLog as AuditEntry[]);
      }, { recordsOnly: true, journalUntouched: true }).catch((error) => console.error('Audit write error:', error));
    } catch (error) {
      console.error('Audit entry error:', error);
    }
  });
  next();
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/audit: newest first, filtered by period, user, category and free text.
export function listAuditLog(req: Request, res: Response) {
  const db = getDatabase();
  const query = req.query as Record<string, string | undefined>;
  const from = query.from && ISO_DAY.test(query.from) ? query.from : '';
  const to = query.to && ISO_DAY.test(query.to) ? query.to : '';
  if (from && to && from > to) return res.status(400).json({ error: 'Başlanğıc tarixi son tarixdən sonra ola bilməz' });
  const before = query.before && Number.isFinite(Date.parse(query.before)) ? query.before : '';
  const actor = String(query.actor || '');
  const category = String(query.category || '');
  const needle = String(query.q || '').trim().toLocaleLowerCase('az');
  const resolved = resolvePaginationParams(query as Record<string, unknown>, { defaultLimit: 100, maxLimit: 5000 });
  const limit = resolved.limit;
  const offset = Math.min(AUDIT_LIMIT, resolved.offset);
  const page = Math.floor(offset / limit) + 1;

  const log = (db.auditLog || []) as AuditEntry[];
  const matches: AuditEntry[] = [];
  for (let index = log.length - 1; index >= 0; index -= 1) {
    const entry = log[index];
    if (before && entry.at > before) continue;
    const day = academyDay(entry.at);
    if (from && day < from) continue;
    if (to && day > to) continue;
    if (actor && entry.actorId !== actor) continue;
    if (category && entry.category !== category) continue;
    if (needle) {
      const haystack = [entry.actorName, entry.actorUsername, entry.action, entry.target, entry.category, ...entry.details.map((detail) => `${detail.label} ${detail.value}`), ...entry.changes.map((change) => `${change.field} ${change.before} ${change.after}`)]
        .join(' ')
        .toLocaleLowerCase('az');
      if (!haystack.includes(needle)) continue;
    }
    matches.push(entry);
  }

  const actors = new Map<string, string>();
  for (const entry of log) if (entry.actorId) actors.set(entry.actorId, entry.actorName || entry.actorUsername);
  // The selection at a glance: events per day (failed apart), per section and the busiest users.
  const days = new Map<string, [number, number]>();
  const sections = new Map<string, number>();
  const people = new Map<string, { id: string; name: string; role: string | null; count: number }>();
  for (const entry of matches) {
    const day = academyDay(entry.at);
    const counts = days.get(day) || [0, 0];
    counts[entry.status >= 400 ? 1 : 0] += 1;
    days.set(day, counts);
    sections.set(entry.category, (sections.get(entry.category) || 0) + 1);
    if (entry.actorId) {
      const person = people.get(entry.actorId) || { id: entry.actorId, name: entry.actorName || entry.actorUsername, role: entry.actorRole, count: 0 };
      person.count += 1;
      people.set(entry.actorId, person);
    }
  }
  const pagination = { page, limit, total: matches.length, totalPages: Math.max(1, Math.ceil(matches.length / limit)) };
  applyPaginationHeaders(res, pagination);
  res.json({
    total: matches.length,
    pagination,
    summary: {
      successful: matches.filter((entry) => entry.status >= 200 && entry.status < 300).length,
      failed: matches.filter((entry) => entry.status >= 400).length,
      actors: new Set(matches.map((entry) => entry.actorId).filter(Boolean)).size,
      changes: matches.reduce((sum, entry) => sum + entry.changes.length, 0),
    },
    entries: matches.slice(offset, offset + limit),
    actors: [...actors.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'az')),
    categories: AUDIT_CATEGORIES,
    byDay: [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([day, [done, failed]]) => ({ day, done, failed })),
    byCategory: [...sections.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    topActors: [...people.values()].sort((a, b) => b.count - a.count).slice(0, 5),
  });
}
