// The academy's own settings, kept in the database (state.settings) and changed on the site instead
// of in the code. Leadership's part (İdarəetmə → Tənzimləmələr): the lesson times, the semesters'
// dates, the admission rule and the warning levels, the subjects' full names and the texts of
// documents. The technical part (Texniki panel, technical administrators only): the site's name and
// emblem, the grade and letter scales, sessions, the maintenance mode and the
// announcement over every page.
// Pure: the server and the web client read the same module; each applies the stored settings when it
// gets them (the server on every change of state.settings, the client when the site opens).
import { setAdmissionRule, setLetterScale } from './examScoring.js';

export type LessonTime = { start: string; end: string };
export type SemesterDates = { name: string; start: string; end: string };
export type AcademyRules = {
  // Admission to the semester exam: at least this many pre-exam points and grades in a subject.
  admissionMinScore: number;
  admissionMinGrades: number;
  // Attendance below these rates (%) is marked as a warning and as an alarm.
  attendanceWarnBelow: number;
  attendanceAlarmBelow: number;
  // Cadets a platoon holds.
  platoonLimit: number;
  // The day the academy began keeping this journal ('' for the semester's start): the lessons before
  // it were written on paper, so none of them is counted as a journal left unwritten (a teacher may
  // still fill one in).
  journalStart: string;
};
export type SubjectName = { short: string; full: string };
export type AcademyTexts = {
  // The heading of the protocols and the personal file.
  academyName: string;
  // Printed under the weekly reports for the signature (position, rank, name), or the blank line.
  reportSigner: string;
};
export type Branding = {
  // The site's name in the header, on the sign-in page and in the browser's tab.
  systemName: string;
  // The academy's name on the sign-in page and the home pages, and under the site's name.
  academyName: string;
  academyLine: string;
  // Whose academy it is, on the sign-in page.
  ministryLine: string;
  // The emblem: a picture (data URL) or '' for the built-in one.
  logo: string;
  // The words on the home pages, their author and portrait ('' for the built-in one); hidden when off.
  quote: { show: boolean; text: string; author: string; portrait: string };
};
export type Grading = {
  // The least 100-point total of each letter (F below E).
  letters: { A: number; B: number; C: number; D: number; E: number };
  // The 10-point scale's bands: qeyri-kafi up to failMax, kafi up to satisfactoryMax, yaxşı up to
  // excellentMin - 1, əla from excellentMin.
  failMax: number;
  satisfactoryMax: number;
  excellentMin: number;
  // The weekly report's "əla": 9–10 in at least this many subjects.
  weeklyExcellentSubjects: number;
};
export type Access = {
  // Minutes of inactivity after which a session ends, per role; null keeps the server's.
  idleMinutes: { admin: number; inspector: number; teacher: number } | null;
  // Hours a sign-in lasts at most; null keeps the server's.
  sessionHours: number | null;
};
export type NoticeRole = 'admin' | 'inspector' | 'teacher';
export type Notice = {
  // Texniki iş rejimi: only technical administrators sign in and work; everyone else is signed out
  // and reads this text on the sign-in page.
  maintenance: boolean;
  maintenanceText: string;
  // Elan: a line over every page for the chosen roles, until the day (inclusive; '' for no end).
  announcement: { show: boolean; text: string; tone: 'info' | 'warning'; roles: NoticeRole[]; until: string };
};
export type AcademySettings = {
  lessonTimes: LessonTime[];
  semesters: SemesterDates[];
  rules: AcademyRules;
  subjectNames: SubjectName[];
  texts: AcademyTexts;
  branding: Branding;
  grading: Grading;
  access: Access;
  notice: Notice;
};
// What each panel changes: leadership's settings and the technical ones are saved apart.
export const ACADEMIC_PARTS = ['lessonTimes', 'semesters', 'rules', 'subjectNames', 'texts'] as const;
export const TECHNICAL_PARTS = ['branding', 'grading', 'access', 'notice'] as const;

export const DEFAULT_ACADEMY_SETTINGS: AcademySettings = {
  lessonTimes: [
    { start: '09:00', end: '10:20' },
    { start: '10:35', end: '11:55' },
    { start: '12:10', end: '13:30' },
    { start: '15:30', end: '16:50' },
  ],
  // None stored: a semester is the calendar half-year, narrowed by the timetable's first and last lesson.
  semesters: [],
  rules: { admissionMinScore: 17, admissionMinGrades: 3, attendanceWarnBelow: 90, attendanceAlarmBelow: 85, platoonLimit: 25, journalStart: '' },
  subjectNames: [
    { short: 'ADİAK', full: 'Azərbaycan dilində işgüzar və akademik kommunikasiya' },
    { short: 'XDİAK', full: 'Xarici dildə işgüzar və akademik kommunikasiya' },
  ],
  texts: {
    academyName: 'AZƏRBAYCAN RESPUBLİKASI DAXİLİ İŞLƏR NAZİRLİYİNİN POLİS AKADEMİYASI',
    reportSigner: '',
  },
  branding: {
    systemName: 'Elektron jurnal sistemi',
    academyName: 'Polis Akademiyası',
    academyLine: 'Azərbaycan Polis Akademiyası',
    ministryLine: 'Azərbaycan Respublikası · Daxili İşlər Nazirliyi',
    logo: '',
    quote: { show: true, text: 'Mən yer üzündə müəllimdən yüksək ad tanımıram!', author: 'Ümummilli lider Heydər Əliyev', portrait: '' },
  },
  grading: { letters: { A: 91, B: 81, C: 71, D: 61, E: 51 }, failMax: 4, satisfactoryMax: 6, excellentMin: 9, weeklyExcellentSubjects: 2 },
  access: {
    idleMinutes: null,
    sessionHours: null,
  },
  notice: {
    maintenance: false,
    maintenanceText: 'Saytda texniki işlər aparılır. Bir azdan yenidən daxil olun.',
    announcement: { show: false, text: '', tone: 'info', roles: ['admin', 'inspector', 'teacher'], until: '' },
  },
};

// A picture stored in the settings (the emblem, the portrait): PNG, JPEG or WebP, at most ~300 KB.
const PICTURE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_PICTURE = 400_000;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LESSONS_A_DAY = 8;
const MAX_SEMESTERS = 12;
const MAX_SUBJECT_NAMES = 100;

export class SettingsError extends Error {}

const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isDay = (value: string) => DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

function number(value: unknown, fallback: number, min: number, max: number, label: string, strict: boolean) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    if (strict) throw new SettingsError(`${label} ${min}–${max} arasında olmalıdır`);
    return fallback;
  }
  return parsed;
}

/**
 * The settings as stored, completed with the defaults. `strict` (a change sent by an admin) refuses
 * what does not make sense with an Azerbaijani message; otherwise (reading the database) a part that
 * does not make sense falls back to its default.
 */
export function normalizeAcademySettings(raw: unknown, strict = false): AcademySettings {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const fail = (message: string) => {
    if (strict) throw new SettingsError(message);
  };

  let lessonTimes = DEFAULT_ACADEMY_SETTINGS.lessonTimes;
  if (Array.isArray(source.lessonTimes)) {
    const times = source.lessonTimes.map((item: any) => ({ start: text(item?.start, 5), end: text(item?.end, 5) }));
    const valid = times.length > 0 && times.length <= MAX_LESSONS_A_DAY
      && times.every((item, index) => TIME.test(item.start) && TIME.test(item.end) && item.start < item.end && (index === 0 || times[index - 1].end <= item.start));
    if (valid) lessonTimes = times;
    else fail(`Dərs saatları ardıcıl olmalıdır (1–${MAX_LESSONS_A_DAY} dərs, hər biri SS:DD formatında, başlanğıc bitmədən əvvəl, dərslər üst-üstə düşmədən)`);
  }

  let semesters = DEFAULT_ACADEMY_SETTINGS.semesters;
  if (Array.isArray(source.semesters)) {
    const list = source.semesters
      .map((item: any) => ({ name: text(item?.name, 60), start: text(item?.start, 10), end: text(item?.end, 10) }))
      .sort((left: SemesterDates, right: SemesterDates) => left.start.localeCompare(right.start));
    const valid = list.length <= MAX_SEMESTERS && list.every((item: SemesterDates, index: number) =>
      item.name && isDay(item.start) && isDay(item.end) && item.start <= item.end
      // A semester stays within one half-year (the results of an exam are kept per half-year), and
      // two semesters do not overlap.
      && item.start.slice(0, 4) === item.end.slice(0, 4) && (Number(item.start.slice(5, 7)) <= 6) === (Number(item.end.slice(5, 7)) <= 6)
      && (index === 0 || list[index - 1].end < item.start));
    if (valid) semesters = list;
    else fail('Semestrin adı, başlanğıcı və sonu olmalıdır; semestr bir yarımilin içində qalır və başqası ilə üst-üstə düşmür');
  }

  const rawRules = source.rules && typeof source.rules === 'object' ? source.rules : {};
  const defaults = DEFAULT_ACADEMY_SETTINGS.rules;
  const rules: AcademyRules = {
    admissionMinScore: number(rawRules.admissionMinScore, defaults.admissionMinScore, 0, 50, 'İmtahana buraxılma üçün bal', strict),
    admissionMinGrades: number(rawRules.admissionMinGrades, defaults.admissionMinGrades, 0, 20, 'İmtahana buraxılma üçün qiymət sayı', strict),
    attendanceWarnBelow: number(rawRules.attendanceWarnBelow, defaults.attendanceWarnBelow, 1, 100, 'Davamiyyət xəbərdarlığı (%)', strict),
    attendanceAlarmBelow: number(rawRules.attendanceAlarmBelow, defaults.attendanceAlarmBelow, 1, 100, 'Davamiyyət həyəcanı (%)', strict),
    platoonLimit: number(rawRules.platoonLimit, defaults.platoonLimit, 1, 200, 'Taqımın tutumu', strict),
    journalStart: String(rawRules.journalStart ?? '').trim(),
  };
  if (rules.journalStart && !isDay(rules.journalStart)) {
    fail('Elektron jurnalın başlanğıcı tarix olmalıdır');
    rules.journalStart = '';
  }
  rules.admissionMinGrades = Math.round(rules.admissionMinGrades);
  rules.platoonLimit = Math.round(rules.platoonLimit);
  if (rules.attendanceAlarmBelow > rules.attendanceWarnBelow) {
    fail('Davamiyyətin həyəcan həddi xəbərdarlıq həddindən yuxarı ola bilməz');
    rules.attendanceAlarmBelow = rules.attendanceWarnBelow;
  }

  let subjectNames = DEFAULT_ACADEMY_SETTINGS.subjectNames;
  if (Array.isArray(source.subjectNames)) {
    const list = source.subjectNames
      .map((item: any) => ({ short: text(item?.short, 30), full: text(item?.full, 160) }))
      .filter((item: SubjectName) => item.short || item.full);
    const keys = list.map((item: SubjectName) => subjectNameKey(item.short));
    const valid = list.length <= MAX_SUBJECT_NAMES
      && list.every((item: SubjectName) => /^[\p{L}\p{N}-]{2,30}$/u.test(item.short) && item.full.length >= 3 && !/["\\]/.test(item.full))
      && new Set(keys).size === keys.length;
    if (valid) subjectNames = list;
    else fail('Hər qısaltma (məs. ADİAK) bir söz olmalı və bir dəfə yazılmalı, tam adı ən azı 3 hərf olmalıdır (dırnaqsız)');
  }

  const rawTexts = source.texts && typeof source.texts === 'object' ? source.texts : {};
  const texts: AcademyTexts = {
    academyName: text(rawTexts.academyName, 200) || DEFAULT_ACADEMY_SETTINGS.texts.academyName,
    reportSigner: text(rawTexts.reportSigner, 200),
  };

  const rawBranding = source.branding && typeof source.branding === 'object' ? source.branding : {};
  const brandingDefaults = DEFAULT_ACADEMY_SETTINGS.branding;
  const picture = (value: unknown, label: string) => {
    const data = String(value ?? '');
    if (!data) return '';
    if (data.length <= MAX_PICTURE && PICTURE.test(data)) return data;
    fail(`${label}: PNG, JPEG və ya WebP şəkli olmalıdır, ən çoxu 300 KB`);
    return '';
  };
  const rawQuote = rawBranding.quote && typeof rawBranding.quote === 'object' ? rawBranding.quote : {};
  const branding: Branding = {
    systemName: text(rawBranding.systemName, 80) || brandingDefaults.systemName,
    academyName: text(rawBranding.academyName, 80) || brandingDefaults.academyName,
    academyLine: text(rawBranding.academyLine, 120) || brandingDefaults.academyLine,
    ministryLine: text(rawBranding.ministryLine, 120) || brandingDefaults.ministryLine,
    logo: picture(rawBranding.logo, 'Gerb'),
    quote: {
      show: rawQuote.show === undefined ? brandingDefaults.quote.show : Boolean(rawQuote.show),
      text: text(rawQuote.text, 300) || brandingDefaults.quote.text,
      author: text(rawQuote.author, 120) || brandingDefaults.quote.author,
      portrait: picture(rawQuote.portrait, 'Portret'),
    },
  };

  const rawGrading = source.grading && typeof source.grading === 'object' ? source.grading : {};
  const gradingDefaults = DEFAULT_ACADEMY_SETTINGS.grading;
  const rawLetters = rawGrading.letters && typeof rawGrading.letters === 'object' ? rawGrading.letters : {};
  const letters = Object.fromEntries((['A', 'B', 'C', 'D', 'E'] as const).map((letter) => [letter, Math.round(number(rawLetters[letter], gradingDefaults.letters[letter], 1, 100, `${letter} hərfi üçün bal`, strict))])) as Grading['letters'];
  const grading: Grading = {
    letters,
    failMax: Math.round(number(rawGrading.failMax, gradingDefaults.failMax, 0, 9, 'Qeyri-kafinin ən yuxarı qiyməti', strict)),
    satisfactoryMax: Math.round(number(rawGrading.satisfactoryMax, gradingDefaults.satisfactoryMax, 1, 9, 'Kafinin ən yuxarı qiyməti', strict)),
    excellentMin: Math.round(number(rawGrading.excellentMin, gradingDefaults.excellentMin, 1, 10, 'Əlanın ən aşağı qiyməti', strict)),
    weeklyExcellentSubjects: Math.round(number(rawGrading.weeklyExcellentSubjects, gradingDefaults.weeklyExcellentSubjects, 1, 10, 'Həftəlik «əla» üçün fənn sayı', strict)),
  };
  if (!(letters.A > letters.B && letters.B > letters.C && letters.C > letters.D && letters.D > letters.E)) {
    fail('Hərflərin balları azalan sıra ilə olmalıdır: A > B > C > D > E');
    grading.letters = gradingDefaults.letters;
  }
  if (!(grading.failMax < grading.satisfactoryMax && grading.satisfactoryMax < grading.excellentMin)) {
    fail('Qiymət şkalası ardıcıl olmalıdır: qeyri-kafi < kafi < əla');
    Object.assign(grading, { failMax: gradingDefaults.failMax, satisfactoryMax: gradingDefaults.satisfactoryMax, excellentMin: gradingDefaults.excellentMin });
  }

  const rawAccess = source.access && typeof source.access === 'object' ? source.access : {};
  let idleMinutes: Access['idleMinutes'] = null;
  if (rawAccess.idleMinutes && typeof rawAccess.idleMinutes === 'object') {
    idleMinutes = {
      admin: Math.round(number(rawAccess.idleMinutes.admin, 30, 5, 480, 'Rəhbərlik üçün fəaliyyətsizlik (dəq)', strict)),
      inspector: Math.round(number(rawAccess.idleMinutes.inspector, 30, 5, 480, 'İnspektor üçün fəaliyyətsizlik (dəq)', strict)),
      teacher: Math.round(number(rawAccess.idleMinutes.teacher, 60, 5, 480, 'Müəllim üçün fəaliyyətsizlik (dəq)', strict)),
    };
  }
  const sessionHours = rawAccess.sessionHours === null || rawAccess.sessionHours === undefined || rawAccess.sessionHours === ''
    ? null
    : Math.round(number(rawAccess.sessionHours, 8, 1, 24, 'Sessiyanın ən uzun müddəti (saat)', strict));
  const access: Access = {
    idleMinutes,
    sessionHours,
  };

  const rawNotice = source.notice && typeof source.notice === 'object' ? source.notice : {};
  const noticeDefaults = DEFAULT_ACADEMY_SETTINGS.notice;
  const rawAnnouncement = rawNotice.announcement && typeof rawNotice.announcement === 'object' ? rawNotice.announcement : {};
  const roles = Array.isArray(rawAnnouncement.roles)
    ? (['admin', 'inspector', 'teacher'] as const).filter((role) => rawAnnouncement.roles.includes(role))
    : noticeDefaults.announcement.roles;
  const until = text(rawAnnouncement.until, 10);
  if (until && !isDay(until)) fail('Elanın son günü düzgün tarix olmalıdır');
  const announcement: Notice['announcement'] = {
    show: Boolean(rawAnnouncement.show),
    text: text(rawAnnouncement.text, 300),
    tone: rawAnnouncement.tone === 'warning' ? 'warning' : 'info',
    roles,
    until: until && isDay(until) ? until : '',
  };
  if (announcement.show && !announcement.text) fail('Elanın mətni boş ola bilməz');
  if (announcement.show && !announcement.roles.length) fail('Elan kimə görünəcək: ən azı bir rol seçin');
  if (announcement.show && (!announcement.text || !announcement.roles.length)) announcement.show = false;
  const notice: Notice = {
    maintenance: Boolean(rawNotice.maintenance),
    maintenanceText: text(rawNotice.maintenanceText, 300) || noticeDefaults.maintenanceText,
    announcement,
  };

  return { lessonTimes, semesters, rules, subjectNames, texts, branding, grading, access, notice };
}

// "ADİAk", "ADIAK", "adiak" are one abbreviation.
export const subjectNameKey = (value: string) => value.toLocaleUpperCase('en-US').replace(/[İı]/g, 'I');

let current: AcademySettings = DEFAULT_ACADEMY_SETTINGS;
let appliedFrom: unknown = Symbol('none');
const listeners = new Set<(settings: AcademySettings) => void>();

/** Makes the stored settings the ones every rule reads. Cheap when nothing changed. */
export function applyAcademySettings(raw: unknown) {
  if (raw === appliedFrom) return current;
  appliedFrom = raw;
  current = normalizeAcademySettings(raw);
  setAdmissionRule(current.rules.admissionMinScore, current.rules.admissionMinGrades);
  setLetterScale(current.grading.letters);
  listeners.forEach((listener) => listener(current));
  return current;
}

export function academySettings() {
  return current;
}

/** The first day from `from` on whose lessons must have their journal written (journalStart). */
export function journalDueFrom(from: string) {
  const start = current.rules.journalStart;
  return start && start > from ? start : from;
}

/** Called with the settings now and after every change (the client's lesson clock, thresholds...). */
export function onAcademySettings(listener: (settings: AcademySettings) => void) {
  listeners.add(listener);
  listener(current);
  return () => listeners.delete(listener);
}

/** The semester a day falls in, when the academy has stored its dates; null otherwise. */
export function storedSemesterOf(day: string) {
  return current.semesters.find((semester) => semester.start <= day && day <= semester.end) || null;
}

/** A 10-point grade's band: 0 qeyri-kafi, 1 kafi, 2 yaxşı, 3 əla (the value rounded). */
export function gradeBandIndex(value: number) {
  const rounded = Math.round(value);
  const { failMax, satisfactoryMax, excellentMin } = current.grading;
  return rounded <= failMax ? 0 : rounded <= satisfactoryMax ? 1 : rounded < excellentMin ? 2 : 3;
}

/** The grades of a band as the screens write them: "0–4", "5–6", "7–8", "9–10". */
export function gradeBandRange(band: 0 | 1 | 2 | 3) {
  const { failMax, satisfactoryMax, excellentMin } = current.grading;
  const ranges: Array<[number, number]> = [[0, failMax], [failMax + 1, satisfactoryMax], [satisfactoryMax + 1, excellentMin - 1], [excellentMin, 10]];
  const [from, to] = ranges[band];
  return from === to ? String(from) : `${from}–${to}`;
}

