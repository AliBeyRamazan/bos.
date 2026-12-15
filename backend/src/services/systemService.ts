// The technical panel (Texniki panel): what a technical administrator changes and does that is no
// everyday business of leadership. The site's name and emblem, the grade and letter scales, sessions,
// the maintenance mode and the announcement; a backup now, emptying the remembered
// reports; the system's state; the whole configuration as a file to keep or to carry to another
// server; who else is a technical administrator. Every change goes to the audit log.
//
// PUT  /api/system/settings      { settings }  the technical part of the settings
// GET  /api/system/info                         versions, uptime, memory, data sizes
// POST /api/system/backup                       a backup now
// POST /api/system/cache/clear                  remembered reports forgotten
// GET  /api/system/export                       the configuration as JSON
// POST /api/system/import        { config }    a configuration file back
// GET  /api/system/admins                      the leadership accounts and which are technical administrators
// PUT  /api/system/admins/:id    { systemAdmin }
// GET  /api/system/server-info                  the server's own settings (serverInfo.ts)
// GET  /api/system/personnel                    ranks and positions with their rights, and who holds them
// PUT  /api/system/personnel     { ranks, positions }  positions may carry `was`: their name before
// POST /api/system/sessions/end-all             everyone but the one asking signs in again
import { Request, Response } from 'express';
import { getDatabase, updateDatabase } from '../database/init.js';
import { SettingsError, TECHNICAL_PARTS, applyAcademySettings, normalizeAcademySettings, type AcademySettings } from './academySettings.js';
import { readSettings } from './settingsService.js';
import { takeBackupNow } from './backupStatus.js';
import { clearReportCache } from '../middleware/responseCache.js';
import { anySystemAdmin, getUserRole, personnelOf } from '../security/accessControl.js';
import { InputError, checkedCalendar, checkedRooms } from './referenceData.js';
import { PersonnelError, normalizePersonnel, personnelKey, type Personnel } from './personnel.js';
import { sessionStore } from '../security/sessionStore.js';

type AnyRecord = Record<string, any>;
const CONFIG_KIND = 'elektron-jurnal-konfiqurasiya';

const fail = (res: Response, error: unknown, fallback: string) => {
  if (error instanceof SettingsError || error instanceof InputError || error instanceof PersonnelError) return res.status(400).json({ error: error.message });
  console.error(`${fallback}:`, error);
  return res.status(500).json({ error: fallback });
};

export async function updateTechnicalSettings(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const sent = req.body?.settings && typeof req.body.settings === 'object' ? req.body.settings : {};
    const stored = normalizeAcademySettings(db.settings);
    const settings = normalizeAcademySettings({ ...stored, ...Object.fromEntries(TECHNICAL_PARTS.filter((part) => part in sent).map((part) => [part, sent[part]])) }, true);
    await updateDatabase((state) => {
      state.settings = settings;
    });
    applyAcademySettings(getDatabase().settings);
    res.json(readSettings(getDatabase()));
  } catch (error) {
    fail(res, error, 'Texniki tənzimləmələr saxlanılmadı');
  }
}

const VERSION = typeof process !== 'undefined' ? String(process.env?.npm_package_version || '') : '';

export function getSystemInfo(_req: Request, res: Response) {
  const db = getDatabase();
  const node = typeof process !== 'undefined' && process.versions ? process.versions.node : null;
  const memory = typeof process !== 'undefined' && typeof process.memoryUsage === 'function' ? process.memoryUsage() : null;
  res.json({
    version: VERSION || null,
    node,
    uptimeSeconds: typeof process !== 'undefined' && typeof process.uptime === 'function' ? Math.round(process.uptime()) : null,
    memoryMb: memory ? Math.round(memory.rss / 1048576) : null,
    records: {
      accounts: Object.keys(db.teachers || {}).length,
      cadets: (db.students || []).length,
      graduates: (db.archivedStudents || []).length,
      grades: (db.grades || []).length,
      attendance: (db.attendance || []).length,
      lessons: (db.schedule || []).length,
      auditEntries: (db.auditLog || []).length,
    },
  });
}

export async function backupNow(_req: Request, res: Response) {
  const result = await takeBackupNow();
  if (!result) return res.status(409).json({ error: 'Bu serverdə ehtiyat nüsxə qurulmayıb (BACKUP_DIR)' });
  if (!result.ok) return res.status(500).json({ error: `Ehtiyat nüsxə alınmadı: ${result.error || 'naməlum xəta'}` });
  res.json(result);
}

export function clearCaches(_req: Request, res: Response) {
  clearReportCache();
  res.json({ ok: true });
}

// What a configuration file carries: the settings, the school year's dates, the calendar, the rooms,
// the exam schemes and commissions, the ranks and positions. No accounts, cadets or journal records.
export function exportConfiguration(_req: Request, res: Response) {
  const db = getDatabase();
  const { settings, lifecycle } = readSettings(db);
  const config = {
    kind: CONFIG_KIND,
    version: 1,
    exportedAt: new Date().toISOString(),
    settings,
    lifecycle,
    calendarEvents: db.calendarEvents || [],
    rooms: db.rooms || [],
    examConfigs: db.examConfigs || [],
    examCommissions: db.examCommissions || [],
    personnel: personnelOf(db),
  };
  res.setHeader('Content-Disposition', `attachment; filename="jurnal-konfiqurasiya-${config.exportedAt.slice(0, 10)}.json"`);
  res.json(config);
}

export async function importConfiguration(req: Request, res: Response) {
  try {
    const config = req.body?.config;
    if (!config || typeof config !== 'object' || config.kind !== CONFIG_KIND) {
      return res.status(400).json({ error: 'Bu fayl elektron jurnalın konfiqurasiya faylı deyil' });
    }
    const settings: AcademySettings = normalizeAcademySettings(config.settings, true);
    const list = (value: unknown, label: string) => {
      if (value === undefined) return null;
      if (!Array.isArray(value) || value.length > 5000) throw new SettingsError(`${label}: siyahı olmalıdır`);
      return value as AnyRecord[];
    };
    const calendar = config.calendarEvents === undefined ? null : checkedCalendar(config.calendarEvents);
    const rooms = config.rooms === undefined ? null : checkedRooms(config.rooms);
    const schemes = list(config.examConfigs, 'İmtahan sxemləri');
    const commissions = list(config.examCommissions, 'Komissiyalar');
    // The positions come back only where no account holds one the file lacks (its holders would lose
    // their template and get the whole role).
    const personnel = config.personnel === undefined ? null : normalizePersonnel(config.personnel, true);
    if (personnel) {
      const lost = heldPositionsMissing(getDatabase(), personnel);
      if (lost.length) throw new PersonnelError(`Faylda bu vəzifələr yoxdur, amma onlarda hesab var: ${lost.join(', ')}`);
    }
    const lifecycle = config.lifecycle && typeof config.lifecycle === 'object' ? config.lifecycle : null;
    await updateDatabase((state) => {
      state.settings = settings;
      if (lifecycle) {
        const month = Number(lifecycle.promotionMonth);
        const day = Number(lifecycle.promotionDay);
        const max = Number(lifecycle.maxCourse);
        state.courseLifecycle = {
          ...(state.courseLifecycle || {}),
          ...(Number.isInteger(month) && month >= 1 && month <= 12 ? { promotionMonth: month } : {}),
          ...(Number.isInteger(day) && day >= 1 && day <= 31 ? { promotionDay: day } : {}),
          ...(Number.isInteger(max) && max >= 1 && max <= 6 ? { maxCourse: max } : {}),
        };
      }
      if (calendar) state.calendarEvents = calendar;
      if (rooms) state.rooms = rooms;
      if (schemes) state.examConfigs = schemes;
      if (commissions) state.examCommissions = commissions;
      if (personnel) state.personnel = personnel;
    });
    applyAcademySettings(getDatabase().settings);
    res.json(readSettings(getDatabase()));
  } catch (error) {
    fail(res, error, 'Konfiqurasiya faylı yüklənmədi');
  }
}

export function listSystemAdmins(_req: Request, res: Response) {
  const db = getDatabase();
  res.json(Object.values(db.teachers || {})
    .filter((teacher: AnyRecord) => getUserRole(teacher) === 'admin')
    .map((teacher: AnyRecord) => ({ id: teacher.id, username: teacher.username, name: teacher.name, surname: teacher.surname, title: teacher.title || '', isActive: teacher.isActive !== false, systemAdmin: teacher.systemAdmin === true })));
}

export async function setSystemAdmin(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const id = String(req.params.id || '');
    const target = db.teachers[id];
    if (!target || getUserRole(target) !== 'admin') return res.status(400).json({ error: 'Texniki administrator yalnız rəhbərlik hesabı ola bilər' });
    const on = req.body?.systemAdmin === true;
    // While nobody is marked every admin is one: the first mark makes the others plain admins.
    const marked = Object.values(db.teachers || {}).filter((teacher: AnyRecord) => teacher.systemAdmin === true && getUserRole(teacher) === 'admin' && teacher.isActive !== false);
    if (!on && marked.length === 1 && marked[0].id === id) return res.status(409).json({ error: 'Sonuncu texniki administratorun icazəsi götürülə bilməz' });
    const first = on && !anySystemAdmin(db);
    await updateDatabase((state) => {
      const teacher = state.teachers[id];
      if (!teacher) return;
      teacher.systemAdmin = on;
      // The first mark goes to the one marking as well, so they do not lock themselves out.
      if (first && req.teacher?.id && state.teachers[req.teacher.id]) state.teachers[req.teacher.id].systemAdmin = true;
    });
    res.json({ id, systemAdmin: on });
  } catch (error) {
    fail(res, error, 'Texniki administrator icazəsi dəyişmədi');
  }
}

// ---------------------------------------------------------------------------------------------
// Vəzifələr və rütbələr (personnel.ts).

type AnyAccount = Record<string, any>;
const accountsOf = (db: ReturnType<typeof getDatabase>) => Object.values(db.teachers || {}) as AnyAccount[];
const holds = (account: AnyAccount, name: string, role: string) => getUserRole(account) === role && personnelKey(account.title) === personnelKey(name);

// Positions an account holds (its vəzifə and role) that `next` does not have: their holders would
// quietly get the whole role's rights.
function heldPositionsMissing(db: ReturnType<typeof getDatabase>, next: Personnel, renamed = new Map<string, string>()) {
  const current = personnelOf(db);
  return current.positions
    .filter((position) => !next.positions.some((item) => item.role === position.role && personnelKey(item.name) === personnelKey(renamed.get(personnelKey(position.name)) ?? position.name)))
    .filter((position) => accountsOf(db).some((account) => holds(account, position.name, position.role)))
    .map((position) => position.name);
}

export function getPersonnel(_req: Request, res: Response) {
  const db = getDatabase();
  const personnel = personnelOf(db);
  // How many accounts hold each position, and how many have rights of their own.
  const holders = Object.fromEntries(personnel.positions.map((position) => [position.name, accountsOf(db).filter((account) => holds(account, position.name, position.role)).length]));
  const ownRights = accountsOf(db).filter((account) => account.rights && typeof account.rights === 'object').length;
  res.json({ ...personnel, holders, ownRights });
}

export async function updatePersonnel(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const sentPositions = Array.isArray(req.body?.positions) ? req.body.positions : undefined;
    const next = normalizePersonnel({ ranks: req.body?.ranks, positions: sentPositions }, true);
    // A renamed position takes its holders along: `was` is its name before.
    const renamed = new Map<string, string>();
    for (const item of sentPositions || []) {
      const was = String(item?.was ?? '').trim();
      if (was && personnelKey(was) !== personnelKey(item?.name)) renamed.set(personnelKey(was), String(item.name).replace(/\s+/g, ' ').trim());
    }
    const lost = heldPositionsMissing(db, next, renamed);
    if (lost.length) {
      return res.status(409).json({ error: `Bu vəzifələrdə hesab var, onları silmək və ya rolunu dəyişmək olmaz: ${lost.join(', ')}. Əvvəlcə hesabları başqa vəzifəyə keçirin.` });
    }
    const before = personnelOf(db);
    await updateDatabase((state) => {
      state.personnel = next;
      for (const position of before.positions) {
        const name = renamed.get(personnelKey(position.name));
        if (!name) continue;
        for (const account of Object.values(state.teachers || {}) as AnyAccount[]) {
          if (holds(account, position.name, position.role)) {
            account.title = name;
            account.updatedAt = new Date().toISOString();
          }
        }
      }
    });
    getPersonnel(req, res);
  } catch (error) {
    fail(res, error, 'Vəzifələr və rütbələr saxlanılmadı');
  }
}

// After a leak or before an update: every account but the one asking signs in again.
export async function endAllSessions(req: Request, res: Response) {
  try {
    const own = req.teacher?.id;
    const ids = Object.keys(getDatabase().teachers || {}).filter((id) => id !== own);
    await updateDatabase((state) => {
      for (const id of ids) {
        const account = state.teachers[id];
        if (account) account.authVersion = Number(account.authVersion || 1) + 1;
      }
    });
    await Promise.all(ids.map((id) => sessionStore.revokeUser(id, 'system_end_all_sessions')));
    res.json({ ended: ids.length });
  } catch (error) {
    fail(res, error, 'Sessiyalar bağlanmadı');
  }
}
