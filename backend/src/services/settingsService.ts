// GET /api/settings and PUT /api/admin/settings: the academy's settings (academySettings.ts) and the
// course lifecycle's dates (the day the courses move up, how many courses there are). Everyone signed
// in or not reads them (nothing in them is secret: times, rules, names); only admins change them.
import { Request, Response } from 'express';
import { getDatabase, updateDatabase, type Database } from '../database/init.js';
import { ACADEMIC_PARTS, SettingsError, applyAcademySettings, normalizeAcademySettings, type AcademySettings } from './academySettings.js';
import { formatDate } from './dates.js';
import { normalizePersonnel } from './personnel.js';
import { describeRights } from './accessRights.js';

const ROLE_NAMES = { admin: 'Rəhbərlik', inspector: 'İnspektor', teacher: 'Müəllim' } as const;

type Lifecycle = { promotionMonth: number; promotionDay: number; maxCourse: number };

function lifecycleOf(db: Database): Lifecycle {
  const raw = db.courseLifecycle || {};
  return {
    promotionMonth: Number(raw.promotionMonth) || 8,
    promotionDay: Number(raw.promotionDay) || 30,
    maxCourse: Number(raw.maxCourse) || 4,
  };
}

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function checkLifecycle(raw: any, current: Lifecycle): Lifecycle {
  if (!raw || typeof raw !== 'object') return current;
  const month = raw.promotionMonth === undefined ? current.promotionMonth : Number(raw.promotionMonth);
  const day = raw.promotionDay === undefined ? current.promotionDay : Number(raw.promotionDay);
  const maxCourse = raw.maxCourse === undefined ? current.maxCourse : Number(raw.maxCourse);
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(day) || day < 1 || day > DAYS_IN_MONTH[month - 1]) {
    throw new SettingsError('Kursların keçirilməsi günü düzgün tarix olmalıdır');
  }
  if (!Number.isInteger(maxCourse) || maxCourse < 1 || maxCourse > 6) throw new SettingsError('Kursların sayı 1–6 olmalıdır');
  return { promotionMonth: month, promotionDay: day, maxCourse };
}

export function readSettings(db: Database) {
  return { settings: normalizeAcademySettings(db.settings), lifecycle: lifecycleOf(db) };
}

export function getSettings(req: Request, res: Response) {
  const answer = readSettings(getDatabase());
  // The announcement is for the signed-in users, not for the sign-in page.
  if (!req.teacher) answer.settings.notice = { ...answer.settings.notice, announcement: { ...answer.settings.notice.announcement, show: false, text: '' } };
  res.json(answer);
}

export async function updateSettings(req: Request, res: Response) {
  try {
    const db = getDatabase();
    // Leadership's part only: the technical part (Texniki panel) stays as stored.
    const sent = req.body?.settings && typeof req.body.settings === 'object' ? req.body.settings : {};
    const stored = normalizeAcademySettings(db.settings);
    const settings = normalizeAcademySettings({ ...stored, ...Object.fromEntries(ACADEMIC_PARTS.filter((part) => part in sent).map((part) => [part, sent[part]])) }, true);
    const lifecycle = checkLifecycle(req.body?.lifecycle, lifecycleOf(db));
    // Fewer courses than the cadets are in would leave the last ones nowhere to go.
    const highest = Math.max(0, ...(db.students || []).map((student) => Number(student.course) || 0));
    if (lifecycle.maxCourse < highest) {
      return res.status(400).json({ error: `Kursların sayı ${highest}-dən az ola bilməz: ${highest}-ci kursda kursantlar var` });
    }
    await updateDatabase((state) => {
      state.settings = settings;
      state.courseLifecycle = { ...(state.courseLifecycle || {}), ...lifecycle };
    });
    applyAcademySettings(getDatabase().settings);
    res.json(readSettings(getDatabase()));
  } catch (error) {
    if (error instanceof SettingsError) return res.status(400).json({ error: error.message });
    console.error('Update settings error:', error);
    res.status(500).json({ error: 'Tənzimləmələr yadda saxlanmadı' });
  }
}

const pad = (value: number) => String(value).padStart(2, '0');

/** The settings as the audit log shows them: one line per part, so a change reads before → after. */
export function describeSettings(settings: AcademySettings, lifecycle: Lifecycle): Record<string, string> {
  return {
    'Dərs saatları': settings.lessonTimes.map((time) => `${time.start}–${time.end}`).join(', '),
    Semestrlər: settings.semesters.map((semester) => `${semester.name}: ${formatDate(semester.start)}–${formatDate(semester.end)}`).join('; ') || 'yarımil üzrə',
    'İmtahana buraxılma': `${settings.rules.admissionMinScore} bal, ${settings.rules.admissionMinGrades} qiymət`,
    'Davamiyyət hədləri': `xəbərdarlıq < ${settings.rules.attendanceWarnBelow}%, həyəcan < ${settings.rules.attendanceAlarmBelow}%`,
    'Taqımın tutumu': String(settings.rules.platoonLimit),
    'Fənlərin tam adları': settings.subjectNames.map((item) => `${item.short} — ${item.full}`).join('; ') || '—',
    'Akademiyanın adı': settings.texts.academyName,
    'Hesabatı imzalayan': settings.texts.reportSigner || '—',
    'Kursların keçirilməsi günü': `${pad(lifecycle.promotionDay)}.${pad(lifecycle.promotionMonth)}`,
    'Kursların sayı': String(lifecycle.maxCourse),
    // The technical part (Texniki panel).
    'Saytın adı': `${settings.branding.systemName} · ${settings.branding.academyName} · ${settings.branding.academyLine}`,
    'Giriş səhifəsinin alt sətri': settings.branding.ministryLine,
    Gerb: settings.branding.logo ? 'yüklənmiş şəkil' : 'standart',
    'Ana səhifənin sitatı': settings.branding.quote.show ? `${settings.branding.quote.text} — ${settings.branding.quote.author}${settings.branding.quote.portrait ? ' (yüklənmiş portret)' : ''}` : 'göstərilmir',
    Hərflər: Object.entries(settings.grading.letters).map(([letter, min]) => `${letter} ≥ ${min}`).join(', '),
    'Qiymət şkalası': `qeyri-kafi ≤ ${settings.grading.failMax}, kafi ≤ ${settings.grading.satisfactoryMax}, əla ≥ ${settings.grading.excellentMin}; həftəlik əla: ${settings.grading.weeklyExcellentSubjects} fən`,
    'Fəaliyyətsizlik həddi': settings.access.idleMinutes ? `rəhbərlik ${settings.access.idleMinutes.admin}, inspektor ${settings.access.idleMinutes.inspector}, müəllim ${settings.access.idleMinutes.teacher} dəq` : 'serverin',
    'Sessiyanın ən uzun müddəti': settings.access.sessionHours ? `${settings.access.sessionHours} saat` : 'serverin',
    'Texniki iş rejimi': settings.notice.maintenance ? `açıq: ${settings.notice.maintenanceText}` : 'söndürülüb',
    Elan: settings.notice.announcement.show
      ? `${settings.notice.announcement.text} (${settings.notice.announcement.roles.map((role) => ROLE_NAMES[role]).join(', ')}${settings.notice.announcement.until ? `, ${formatDate(settings.notice.announcement.until)} tarixinədək` : ''})`
      : 'yoxdur',
  };
}

/** The ranks and positions as the audit log shows them: the ranks on one line, each position on its own. */
export function describePersonnel(raw: unknown): Record<string, string> {
  const personnel = normalizePersonnel(raw);
  return {
    Rütbələr: personnel.ranks.join(', ') || '—',
    ...Object.fromEntries(personnel.positions.map((position) => [`Vəzifə: ${position.name}`, `${ROLE_NAMES[position.role]} · ${describeRights(position.role, position.rights)}`])),
  };
}

export function describeStoredSettings(db: Database) {
  const { settings, lifecycle } = readSettings(db);
  return { ...describeSettings(settings, lifecycle), ...describePersonnel(db.personnel) };
}
