import { Request, Response } from 'express';
import { normalizeLessonKind } from './lessonKinds.js';
import { randomUUID } from 'crypto';
import { updateDatabase } from '../database/init.js';
import { structureRevision } from '../database/revision.js';
import { academyDay } from './dates.js';
import { getAccessContext, requireManager } from '../middleware/accessControl.js';
import {
  getTeacherIdentity,
  getUserRole,
  type ViewerAccess,
} from '../security/accessControl.js';
import {
  normalizePersonName,
  normalizeReplacementText,
  REPLACEMENT_NOTE,
  teacherFullName,
} from './teacherNames.js';
import { parseScheduleUpload } from './scheduleUpload.js';
import { validScheduleTimeRange } from './scheduleTimes.js';
import { withoutLoginIds } from './journal.js';
import { carryHandoversOver } from './requests.js';
import { paginate } from '../utils/pagination.js';
import { ordinal } from './ordinals.js';
import { isCalendarDay } from '../utils/calendarDay.js';
import { linkScheduleTeachers, scheduleTeacherAccount, teachersOfScheduleRow } from './scheduleTeachers.js';

class AssignmentError extends Error {}

function assignTeacherIds(state: any, entry: any, ids?: unknown) {
  if (ids !== undefined) {
    if (!Array.isArray(ids) || ids.length > 10 || ids.some((id) => typeof id !== 'string' || !id || id.length > 100)) {
      throw new AssignmentError('Müəllim siyahısı düzgün deyil');
    }
    const accounts = [...new Set<string>(ids)].map((id) => scheduleTeacherAccount(state, id));
    if (accounts.some((teacher) => !teacher || getUserRole(teacher) !== 'teacher' || teacher.isActive === false)) {
      throw new AssignmentError('Seçilmiş müəllim hesabı tapılmadı və ya aktiv deyil');
    }
    entry.teacherIds = [...new Set<string>(ids)];
    entry.teacher = accounts.map(teacherFullName).join(' / ') || entry.teacher;
    delete entry.unresolvedTeacherNames;
  } else {
    delete entry.teacherIds;
    delete entry.unresolvedTeacherNames;
    linkScheduleTeachers(state, [entry]);
  }
}

// Dates (YYYY-MM-DD) and times (HH:MM) sort as plain text; a semester's tens of thousands of rows
// sort many times faster than with the language's collation.
const byText = (left: unknown, right: unknown) => {
  const a = String(left || '');
  const b = String(right || '');
  return a < b ? -1 : a > b ? 1 : 0;
};

function sortSchedule(rows: any[]) {
  return rows.sort((left, right) => byText(left.date, right.date) || byText(left.startTime, right.startTime));
}

function canViewScheduleItem(viewer: ViewerAccess, item: any) {
  if (viewer.isAdmin) return true;
  return viewer.managesTeam(item.course, item.team);
}

// Names in the schedule that match no teacher account exactly: their lessons reach nobody's journal.
function findUnmatchedTeacherNames(db: any, rows: any[]) {
  const names = new Set<string>();
  for (const row of rows) {
    const text = String(row?.teacher || '').trim();
    if (text && (teachersOfScheduleRow(db, row).length === 0 || row.unresolvedTeacherNames?.length)) names.add(text);
  }
  return [...names].sort((left, right) => left.localeCompare(right, 'az'));
}

// What the site's screens read of a lesson: a semester's timetable is tens of thousands of them,
// and the authors and times of each record would double the answer.
const COMPACT_FIELDS = ['id', 'date', 'course', 'team', 'subject', 'topic', 'teacher', 'teacherIds', 'unresolvedTeacherNames', 'replacedTeacher', 'replacedTeacherIds', 'kafedra', 'startTime', 'endTime', 'room', 'lessonKind'];
function compactLesson(item: Record<string, unknown>) {
  const lesson: Record<string, unknown> = {};
  for (const field of COMPACT_FIELDS) {
    if (item[field] !== undefined && item[field] !== null && item[field] !== '') lesson[field] = item[field];
  }
  return lesson;
}

const isItSubjectName = (subject: unknown) => /\[\s*[İI]T\s*\]/u.test(String(subject || ''));
const byNumericText = (left: string, right: string) => Number(left) - Number(right);

type ScheduleMeta = {
  platoons: Array<{ course: string; team: string }>;
  itPlatoons: string[];
  lectureGroupsByCourse: Record<string, string[][]>;
  teachers: Array<{ name: string; subjects: string[] }>;
  lessonDays: string[];
  today: string;
  todayLessonsCount: number;
  todayPairCounts: Record<string, number>;
};

type ScheduleIndex = {
  revision: number;
  raw: any[];
  sorted: any[];
  byCourse: Map<number, any[]>;
  byDate: Map<string, any[]>;
  meta?: ScheduleMeta;
};

let scheduleIndexCache: ScheduleIndex | null = null;
const indexCacheDisabled = () => typeof process !== 'undefined' && process.env?.REPORT_CACHE === 'off';

function pushIndexed<K>(map: Map<K, any[]>, key: K, item: any) {
  const list = map.get(key);
  if (list) list.push(item);
  else map.set(key, [item]);
}

function getScheduleIndex(db: any): ScheduleIndex {
  const raw = Array.isArray(db?.schedule) ? db.schedule : [];
  const revision = structureRevision();
  if (!indexCacheDisabled() && scheduleIndexCache && scheduleIndexCache.revision === revision && scheduleIndexCache.raw === raw) {
    return scheduleIndexCache;
  }
  const sorted = sortSchedule([...raw]);
  const byCourse = new Map<number, any[]>();
  const byDate = new Map<string, any[]>();
  for (const item of sorted) {
    pushIndexed(byCourse, Number(item.course), item);
    pushIndexed(byDate, String(item.date || ''), item);
  }
  const built: ScheduleIndex = { revision, raw, sorted, byCourse, byDate };
  if (!indexCacheDisabled()) scheduleIndexCache = built;
  return built;
}

function buildScheduleMeta(rows: any[], today: string): ScheduleMeta {
  const platoonMap = new Map<string, { course: string; team: string }>();
  const itCounts = new Map<string, { it: number; all: number }>();
  const lectureSlotsByCourse = new Map<string, Map<string, Set<string>>>();
  const teachersByKey = new Map<string, { name: string; subjects: Set<string> }>();
  const teacherNamesCache = new Map<string, Array<[string, string]>>();
  const lessonDaySet = new Set<string>();
  const todayPairCounts: Record<string, number> = {};
  let todayLessonsCount = 0;

  for (const entry of rows) {
    const course = String(entry?.course || '');
    const team = String(entry?.team || '');
    const date = String(entry?.date || '');
    const subject = String(entry?.subject || '');

    if (date) {
      lessonDaySet.add(date);
      if (date === today) {
        todayLessonsCount += 1;
        const startTime = String(entry?.startTime || '');
        if (startTime) todayPairCounts[startTime] = (todayPairCounts[startTime] || 0) + 1;
      }
    }

    if (course && team) {
      const platoonKey = `${course}|${team}`;
      if (!platoonMap.has(platoonKey)) platoonMap.set(platoonKey, { course, team });
      let itEntry = itCounts.get(platoonKey);
      if (!itEntry) {
        itEntry = { it: 0, all: 0 };
        itCounts.set(platoonKey, itEntry);
      }
      itEntry.all += 1;
      if (isItSubjectName(subject)) itEntry.it += 1;

      if (normalizeLessonKind(entry?.lessonKind) === 'lecture') {
        let slots = lectureSlotsByCourse.get(course);
        if (!slots) {
          slots = new Map<string, Set<string>>();
          lectureSlotsByCourse.set(course, slots);
        }
        const slotKey = `${date}|${String(entry?.startTime || '')}|${subject}`;
        let teams = slots.get(slotKey);
        if (!teams) {
          teams = new Set<string>();
          slots.set(slotKey, teams);
        }
        teams.add(team);
      }
    }

    const rawTeacher = String(entry?.teacher || '');
    let parsedNames = teacherNamesCache.get(rawTeacher);
    if (!parsedNames) {
      parsedNames = normalizeReplacementText(rawTeacher)
        .split('/')
        .map((part) => part.replace(REPLACEMENT_NOTE, '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .map((name): [string, string] => [normalizePersonName(name), name]);
      teacherNamesCache.set(rawTeacher, parsedNames);
    }
    for (const [key, name] of parsedNames) {
      let teacherEntry = teachersByKey.get(key);
      if (!teacherEntry) {
        teacherEntry = { name, subjects: new Set<string>() };
        teachersByKey.set(key, teacherEntry);
      }
      if (subject) teacherEntry.subjects.add(subject);
    }
  }

  const platoons = [...platoonMap.values()].sort(
    (left, right) => Number(left.course) - Number(right.course) || Number(left.team) - Number(right.team),
  );
  const itPlatoons = [...itCounts.entries()]
    .filter(([, entry]) => entry.it * 2 > entry.all)
    .map(([key]) => key)
    .sort((left, right) => {
      const [lc, lt] = left.split('|');
      const [rc, rt] = right.split('|');
      return Number(lc) - Number(rc) || Number(lt) - Number(rt);
    });

  const lectureGroupsByCourse: Record<string, string[][]> = {};
  for (const [course, slots] of lectureSlotsByCourse.entries()) {
    const counts = new Map<string, number>();
    for (const teams of slots.values()) {
      const key = [...teams].sort(byNumericText).join(',');
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const taken = new Set<string>();
    const groups: string[][] = [];
    for (const [key] of [...counts].sort((left, right) => right[1] - left[1] || right[0].split(',').length - left[0].split(',').length)) {
      const teams = key.split(',').filter((team) => !taken.has(team));
      if (!teams.length) continue;
      teams.forEach((team) => taken.add(team));
      groups.push(teams);
    }
    lectureGroupsByCourse[course] = groups.sort((left, right) => Number(left[0]) - Number(right[0]));
  }

  const teachers = [...teachersByKey.values()]
    .map((item) => ({ name: item.name, subjects: [...item.subjects].sort((a, b) => a.localeCompare(b, 'az')) }))
    .sort((left, right) => left.name.localeCompare(right.name, 'az'));

  return {
    platoons,
    itPlatoons,
    lectureGroupsByCourse,
    teachers,
    lessonDays: [...lessonDaySet].sort(byText),
    today,
    todayLessonsCount,
    todayPairCounts,
  };
}

export function getScheduleMeta(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    const today = academyDay(new Date());
    if (viewer.isTeacher) {
      return res.json(buildScheduleMeta(viewer.ownLessons, today));
    }

    const index = getScheduleIndex(db);
    if (viewer.isAdmin) {
      if (!index.meta || index.meta.today !== today) {
        index.meta = buildScheduleMeta(index.sorted, today);
      }
      return res.json(index.meta);
    }

    return res.json(buildScheduleMeta(index.sorted.filter((item) => canViewScheduleItem(viewer, item)), today));
  } catch (error) {
    console.error('Get schedule meta error:', error);
    return res.status(500).json({ error: 'Cədvəl xülasəsi yüklənərkən xəta baş verdi' });
  }
}

export function listSchedule(req: Request, res: Response) {
  try {
    const { course, team, date, dateFrom, dateTo, teacher } = req.query;

    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    let schedule: any[];
    if (viewer.isTeacher) {
      schedule = sortSchedule([...viewer.ownLessons]);
    } else {
      const index = getScheduleIndex(db);
      const base = date
        ? index.byDate.get(String(date)) || []
        : course
          ? index.byCourse.get(parseInt(course as string, 10)) || []
          : index.sorted;
      schedule = viewer.isAdmin ? base : base.filter((item) => canViewScheduleItem(viewer, item));
    }

    if (course) {
      const courseNum = parseInt(course as string, 10);
      schedule = schedule.filter((item) => Number(item.course) === courseNum);
    }

    if (team) {
      const teamNum = parseInt(team as string, 10);
      schedule = schedule.filter((item) => Number(item.team) === teamNum);
    }

    if (date) {
      schedule = schedule.filter((item) => item.date === date);
    }

    if (dateFrom) {
      const from = String(dateFrom);
      schedule = schedule.filter((item) => String(item.date || '') >= from);
    }

    if (dateTo) {
      const to = String(dateTo);
      schedule = schedule.filter((item) => String(item.date || '') <= to);
    }

    if (teacher) {
      const needle = String(teacher).toLocaleLowerCase('az');
      schedule = schedule.filter((item) => String(item.teacher || '').toLocaleLowerCase('az').includes(needle));
    }

    const page = paginate(req, res, schedule);
    if (req.query.compact === '1') return res.json(page.map(compactLesson));
    // Logins are passport numbers: teachers do not learn who uploaded the timetable.
    res.json(page.map((item) => (viewer.isTeacher ? withoutLoginIds(item) : item)));
  } catch (error) {
    console.error('Get schedule error:', error);
    res.status(500).json({ error: 'Cədvəl yüklənərkən xəta baş verdi' });
  }
}

// GET /api/schedule/calendar: the academic calendar's events, by start date. Inspectors see the
// events of their courses (and those of every course); teachers and leadership all of them.
export function listCalendarEvents(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const own = viewer.isInspector ? viewer.managedCourses : null;
    const events = (db.calendarEvents || [])
      .map((event: any) => ({
        start: String(event.start || ''),
        end: String(event.end || event.start || ''),
        name: String(event.name || ''),
        courses: Array.isArray(event.courses) ? event.courses.map(Number).filter(Number.isFinite) : [],
        kind: String(event.kind || ''),
        blocksLessons: Boolean(event.blocksLessons),
        // A subject's midterm check, from an imported midterm timetable.
        ...(event.subject ? { subject: String(event.subject), sequence: Number(event.sequence) || 1, time: String(event.time || ''), topics: String(event.topics || '') } : {}),
      }))
      .filter((event: any) => /^\d{4}-\d{2}-\d{2}$/.test(event.start) && event.name)
      .filter((event: any) => !own || event.courses.length === 0 || event.courses.some((course: number) => own.has(course)))
      .sort((left: any, right: any) => left.start.localeCompare(right.start) || left.name.localeCompare(right.name, 'az'));
    res.json({ events });
  } catch (error) {
    console.error('List calendar events error:', error);
    res.status(500).json({ error: 'Akademik təqvimi yükləmək mümkün olmadı' });
  }
}

const MAX_MIDTERM_EVENTS = 400;

// POST /api/schedule/calendar/midterms: the midterm checks of a midterm timetable (the academy's
// "aralıq yoxlamaların cədvəli"), one event per course, subject and stage. An import replaces the
// imported checks of the same course, subject and stage; the calendar's own events stay.
export async function importMidtermSchedule(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { viewer } = context;
    if (!requireManager(res, viewer)) return;
    const items = Array.isArray(req.body?.events) ? req.body.events : null;
    if (!items || items.length === 0) return res.status(400).json({ error: 'İdxal ediləcək aralıq yoxlama yoxdur' });
    if (items.length > MAX_MIDTERM_EVENTS) return res.status(413).json({ error: `Bir dəfəyə ən çox ${MAX_MIDTERM_EVENTS} aralıq yoxlama idxal edilə bilər` });
    const events: any[] = [];
    for (const [index, item] of items.entries()) {
      const course = Number(item?.course);
      const sequence = Number(item?.sequence);
      const subject = String(item?.subject || '').trim();
      const date = String(item?.date || '');
      if (!Number.isInteger(course) || course < 1 || course > 6 || ![1, 2].includes(sequence) || !subject || subject.length > 200 || !isCalendarDay(date)) {
        return res.status(400).json({ error: `${ordinal(index + 1)} sətir düzgün deyil (kurs, fənn, mərhələ və tarix)` });
      }
      if (!viewer.isAdmin && !viewer.managedCourses.has(course)) {
        return res.status(403).json({ error: `${ordinal(course)} kurs sizin səlahiyyətinizə aid deyil` });
      }
      const time = String(item?.time || '').slice(0, 40);
      const topics = String(item?.topics || '').slice(0, 60);
      events.push({
        start: date,
        end: date,
        name: `Aralıq yoxlama: ${subject} (${ordinal(sequence)} mərhələ${topics ? `, mövzular ${topics}` : ''})`,
        courses: [course],
        kind: 'araliq_imtahani',
        blocksLessons: false,
        subject,
        sequence,
        time,
        topics,
        source: 'import',
      });
    }
    const keyOf = (event: any) => `${(event.courses || [])[0]}|${String(event.subject || '').toLocaleLowerCase('az')}|${event.sequence}`;
    const incoming = new Set(events.map(keyOf));
    let replaced = 0;
    await updateDatabase((state) => {
      const kept = (state.calendarEvents || []).filter((event: any) => {
        const drop = event.source === 'import' && event.subject && incoming.has(keyOf(event));
        if (drop) replaced += 1;
        return !drop;
      });
      state.calendarEvents = [...kept, ...events];
    });
    res.json({ added: events.length - Math.min(replaced, events.length), replaced, total: events.length });
  } catch (error) {
    console.error('Import midterm schedule error:', error);
    res.status(500).json({ error: 'Aralıq yoxlamaların cədvəlini idxal etmək mümkün olmadı' });
  }
}

// GET /api/schedule/rooms: the timetable's rooms with their kind and seats.
export function listRooms(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const rooms = (context.db.rooms || [])
      .map((room: any) => ({ name: String(room.name || ''), title: String(room.title || room.name || ''), kind: String(room.kind || ''), capacity: Number(room.capacity) || 0 }))
      .filter((room: any) => room.name);
    res.json({ rooms });
  } catch (error) {
    console.error('List rooms error:', error);
    res.status(500).json({ error: 'Otaqları yükləmək mümkün olmadı' });
  }
}

// Teacher accounts for the schedule editor: picking a name from the list keeps it exact.
export function listScheduleTeachers(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    if (!requireManager(res, viewer)) return;

    const teachers = Object.values(db.teachers || {})
      .filter((item: any) => item && getUserRole(item) === 'teacher')
      .map((item: any) => ({
        id: String(item.id || ''),
        fullName: teacherFullName(item),
        kafedra: String(item.kafedra || ''),
        title: String(item.title || ''),
      }))
      .filter((item) => item.fullName)
      .sort((left, right) => left.fullName.localeCompare(right.fullName, 'az'));
    res.json(teachers);
  } catch (error) {
    console.error('List schedule teachers error:', error);
    res.status(500).json({ error: 'Müəllim siyahısını yükləmək mümkün olmadı' });
  }
}

export async function createScheduleEntry(req: Request, res: Response) {
  try {
    const { course, team, date, startTime, endTime, teacher, subject, topic, room, lessonKind } = req.body;

    if (!course || !team || !date || !startTime || !endTime || !teacher || !subject) {
      return res.status(400).json({ error: 'Zəhmət olmasa, bütün tələb olunan xanaları doldurun' });
    }
    if (!validScheduleTimeRange(startTime, endTime)) {
      return res.status(400).json({ error: 'Dərsin bitmə vaxtı başlama vaxtından sonra olmalıdır' });
    }

    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    if (!requireManager(res, viewer, 'Cədvələ dərs əlavə etmək üçün icazəniz yoxdur')) return;
    if (!viewer.managesTeam(course, team)) {
      return res.status(403).json({ error: 'Bu kurs/taqım sizin səlahiyyətinizdə deyil' });
    }

    const now = new Date().toISOString();
    const teacherIdentity = getTeacherIdentity(req.teacher);

    const entry = {
      id: randomUUID(),
      course,
      team,
      date,
      startTime,
      endTime,
      teacher: String(teacher).replace(/\s+/g, ' ').trim(),
      subject: String(subject).trim(),
      topic: typeof topic === 'string' ? topic.trim() : '',
      room: room || null,
      ...(normalizeLessonKind(lessonKind) ? { lessonKind: normalizeLessonKind(lessonKind) } : {}),
      createdById: teacherIdentity.id,
      createdByUsername: teacherIdentity.username,
      createdAt: now,
      updatedAt: now,
    };

    await updateDatabase((state) => {
      assignTeacherIds(state, entry, req.body.teacherIds);
      if (!state.schedule) state.schedule = [];
      state.schedule.push(entry);
    });

    res.status(201).json({ ...entry, teacherMatched: teachersOfScheduleRow(db, entry).length > 0 });
  } catch (error) {
    if (error instanceof AssignmentError) return res.status(400).json({ error: error.message });
    console.error('Add schedule entry error:', error);
    res.status(500).json({ error: 'Cədvələ dərs əlavə edilərkən xəta baş verdi' });
  }
}

export async function updateScheduleEntry(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const { course, team, date, startTime, endTime, teacher, subject, topic, room, lessonKind } = req.body;

    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    if (!requireManager(res, viewer, 'Cədvəli dəyişmək üçün icazəniz yoxdur')) return;

    const existing = (db.schedule || []).find((item) => item.id === id);
    if (!existing) {
      return res.status(404).json({ error: 'Cədvəl qeydi tapılmadı' });
    }
    if (!validScheduleTimeRange(startTime ?? existing.startTime, endTime ?? existing.endTime)) {
      return res.status(400).json({ error: 'Dərsin bitmə vaxtı başlama vaxtından sonra olmalıdır' });
    }

    const nextCourse = course !== undefined ? course : existing.course;
    const nextTeam = team !== undefined ? team : existing.team;
    if (!viewer.managesTeam(existing.course, existing.team) || !viewer.managesTeam(nextCourse, nextTeam)) {
      return res.status(403).json({ error: 'Bu kurs/taqım sizin səlahiyyətinizdə deyil' });
    }

    const now = new Date().toISOString();
    let updatedEntry: any = null;

    await updateDatabase((state) => {
      if (!state.schedule) state.schedule = [];
      const target = state.schedule.find((item) => item.id === id);
      if (!target) return;

      // Validate the complete change before touching the stored row.
      const next: Record<string, any> = { ...target, ...(teacher !== undefined ? { teacher: String(teacher).replace(/\s+/g, ' ').trim() } : {}) };
      const sameIds = Array.isArray(req.body.teacherIds) && req.body.teacherIds.length <= 10
        && req.body.teacherIds.every((id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= 100)
        && Array.isArray(target.teacherIds)
        && JSON.stringify([...new Set(req.body.teacherIds)].sort()) === JSON.stringify([...target.teacherIds].sort());
      if ((req.body.teacherIds !== undefined && !sameIds) || (teacher !== undefined && next.teacher !== target.teacher)) {
        assignTeacherIds(state, next, req.body.teacherIds);
        for (const field of ['replacedTeacher', 'replacedTeacherIds', 'replacementRequestId', 'unresolvedReplacedTeacherNames']) delete next[field];
      } else linkScheduleTeachers(state, [next]);

      if (course !== undefined) target.course = course;
      if (team !== undefined) target.team = team;
      if (date !== undefined) target.date = date;
      if (startTime !== undefined) target.startTime = startTime;
      if (endTime !== undefined) target.endTime = endTime;
      target.teacher = next.teacher;
      target.teacherIds = next.teacherIds;
      for (const field of ['unresolvedTeacherNames', 'replacedTeacher', 'replacedTeacherIds', 'replacementRequestId', 'unresolvedReplacedTeacherNames']) {
        if (next[field] !== undefined) target[field] = next[field];
        else delete target[field];
      }
      if (subject !== undefined) target.subject = String(subject).trim();
      if (topic !== undefined) target.topic = String(topic || '').trim();
      if (room !== undefined) target.room = room;
      if (lessonKind !== undefined) {
        const kind = normalizeLessonKind(lessonKind);
        if (kind) target.lessonKind = kind;
        else delete target.lessonKind;
      }
      target.updatedAt = now;
      updatedEntry = { ...target };
    });

    if (!updatedEntry) {
      return res.status(404).json({ error: 'Cədvəl qeydi tapılmadı' });
    }

    res.json({ ...updatedEntry, teacherMatched: teachersOfScheduleRow(db, updatedEntry).length > 0 });
  } catch (error) {
    if (error instanceof AssignmentError) return res.status(400).json({ error: error.message });
    console.error('Update schedule entry error:', error);
    res.status(500).json({ error: 'Cədvəl yenilənərkən xəta baş verdi' });
  }
}

export async function deleteScheduleEntry(req: Request, res: Response) {
  try {
    const { id } = req.params;

    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    const existing = (db.schedule || []).find((item) => item.id === id);
    if (!existing) {
      return res.status(404).json({ error: 'Cədvəl qeydi tapılmadı' });
    }

    if (!viewer.managesTeam(existing.course, existing.team)) {
      return res.status(403).json({ error: 'Cədvəli silmək üçün admin və ya bu kursun inspektoru olmalısınız' });
    }

    await updateDatabase((state) => {
      if (!state.schedule) state.schedule = [];
      state.schedule = state.schedule.filter((item) => item.id !== id);
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Delete schedule entry error:', error);
    res.status(500).json({ error: 'Cədvəl qeydi silinərkən xəta baş verdi' });
  }
}

export async function batchDeleteScheduleEntries(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    const uniqueIds = [...new Set<string>(req.body.ids)];
    const targetIds = new Set<string>(uniqueIds);
    const existingRows = (db.schedule || []).filter((item: any) => targetIds.has(String(item?.id || '')));

    if (existingRows.some((item: any) => !viewer.managesTeam(item.course, item.team))) {
      return res.status(403).json({ error: 'Seçilən dərslərin bəzilərini silmək üçün icazəniz yoxdur' });
    }

    const existingSet = new Set<string>(existingRows.map((item: any) => String(item.id)));
    const deletedIds: string[] = [];
    if (existingSet.size > 0) {
      await updateDatabase((state) => {
        state.schedule = Array.isArray(state.schedule) ? state.schedule : [];
        const next: any[] = [];
        for (const item of state.schedule) {
          const id = String(item?.id || '');
          if (existingSet.has(id)) {
            deletedIds.push(id);
          } else {
            next.push(item);
          }
        }
        state.schedule = next;
      });
    }

    const deletedSet = new Set(deletedIds);
    const missingIds = uniqueIds.filter((id) => !deletedSet.has(id));
    return res.json({
      success: true,
      deletedCount: deletedIds.length,
      deletedIds,
      missingIds,
    });
  } catch (error) {
    console.error('Batch delete schedule entries error:', error);
    return res.status(500).json({ error: 'Cədvəl qeydləri toplu silinərkən xəta baş verdi' });
  }
}

export async function deleteScheduleByCourse(req: Request, res: Response) {
  try {
    const course = Number(req.params.course);
    if (!Number.isFinite(course) || course < 1) {
      return res.status(400).json({ error: 'Kurs düzgün rəqəm olmalıdır' });
    }

    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    const matchingEntries = (db.schedule || []).filter((item: any) => Number(item.course) === course);

    // An inspector may clear a course they manage as a whole, or one whose every lesson is theirs.
    const isAllowed = viewer.managesWholeCourse(course)
      || (viewer.isInspector && matchingEntries.length > 0 && matchingEntries.every((item: any) => viewer.managesTeam(item.course, item.team)));
    if (!isAllowed) {
      return res.status(403).json({ error: 'Cədvəli silmək üçün admin və ya bu kursun inspektoru olmalısınız' });
    }

    await updateDatabase((state) => {
      state.schedule = Array.isArray(state.schedule) ? state.schedule : [];
      state.schedule = state.schedule.filter((item: any) => Number(item.course) !== course);
    });

    return res.json({
      success: true,
      deletedCount: matchingEntries.length,
      course,
      message: `${ordinal(course)} kursun cədvəli silindi`,
    });
  } catch (error) {
    console.error('Delete schedule by course error:', error);
    return res.status(500).json({ error: 'Kursun cədvəli silinərkən xəta baş verdi' });
  }
}

export async function uploadSchedule(req: any, res: Response) {
  try {
    if (req.fileValidationError) {
      return res.status(400).json({ error: req.fileValidationError });
    }

    if (!req.file?.buffer) {
      return res.status(400).json({ error: 'Fayl yüklənməyib' });
    }

    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;

    // Authorise before touching the file: parsing untrusted DOCX is the expensive, risky part.
    if (!requireManager(res, viewer, 'Cədvəl yükləmək üçün icazəniz yoxdur')) return;

    const selectedCourse = Number(req.body?.course);
    const courseOverride = Number.isFinite(selectedCourse) && selectedCourse > 0 ? selectedCourse : null;
    if (courseOverride !== null && !viewer.isAdmin && !viewer.managedCourses.has(courseOverride)) {
      return res.status(403).json({ error: 'Bu kursun cədvəlini yükləmək üçün icazəniz yoxdur' });
    }

    const teacherNames = Object.values(db.teachers || {})
      .filter((item: any) => item && getUserRole(item) === 'teacher')
      .map((item: any) => teacherFullName(item))
      .filter(Boolean);
    const subjectNames = (db.subjects || []).map((item: any) => String(item?.name || '')).filter(Boolean);
    const { rows: parsed, error: validationError } = await parseScheduleUpload(
      req.file.buffer,
      req.file.originalname || '',
      courseOverride,
      { teacherNames, subjectNames }
    );
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    // Inspectors import only the lessons of the courses/teams they manage.
    const allowed = parsed.filter((item: any) => viewer.managesTeam(item.course, item.team));
    const skippedOutOfScope = parsed.length - allowed.length;

    if (allowed.length === 0) {
      return res.status(403).json({ error: 'Yüklənən cədvəldə sizin kursunuza aid sətir tapılmadı' });
    }

    const replacedKeys = new Set<string>(allowed.map((item: any) => `${item.course}:${item.team}`));
    const replacedCourses = new Set<number>(
      allowed.map((item: any) => Number(item.course)).filter((item: number) => Number.isFinite(item))
    );
    const now = new Date().toISOString();
    const teacherIdentity = getTeacherIdentity(req.teacher);

    const uploadedEntries = allowed.map((item: any) => ({
      id: randomUUID(),
      course: item.course,
      team: item.team,
      date: item.date,
      startTime: item.startTime,
      endTime: item.endTime,
      teacher: item.teacher,
      subject: item.subject,
      topic: item.topic || '',
      room: item.room || null,
      ...(item.lessonKind ? { lessonKind: item.lessonKind } : {}),
      createdById: teacherIdentity.id,
      createdByUsername: teacherIdentity.username,
      createdAt: now,
      updatedAt: now,
    }));

    // Only lessons inside the uploaded file's date range are replaced. Earlier lessons stay: teachers'
    // access to the grades they already entered is derived from those schedule rows.
    const uploadedDates = uploadedEntries.map((item: any) => String(item.date || '').slice(0, 10)).filter(Boolean).sort();
    const rangeStart = uploadedDates[0] || '';
    const rangeEnd = uploadedDates[uploadedDates.length - 1] || '';
    const isInUploadedRange = (item: any) => {
      const date = String(item?.date || '').slice(0, 10);
      return Boolean(date) && date >= rangeStart && date <= rangeEnd;
    };

    let handovers: { carried: number; unmatched: any[] } = { carried: 0, unmatched: [] };
    await updateDatabase((state) => {
      state.schedule = Array.isArray(state.schedule) ? state.schedule : [];
      const kept: any[] = [];
      const dropped: any[] = [];
      for (const item of state.schedule) {
        const isReplacedGroup = courseOverride
          ? Number(item.course) === courseOverride && viewer.managesTeam(item.course, item.team)
          : replacedKeys.has(`${Number(item.course)}:${Number(item.team)}`);
        (!isReplacedGroup || !isInUploadedRange(item) ? kept : dropped).push(item);
      }
      linkScheduleTeachers(state, uploadedEntries);
      // Lessons handed to a substitute stay handed over in the new timetable.
      handovers = carryHandoversOver(state, dropped, uploadedEntries);
      state.schedule = [...kept, ...uploadedEntries];
    });

    const assignedTeachers = Array.from<string>(
      new Set(
        uploadedEntries
          .map((item: any) => String(item.teacher || '').trim())
          .filter(Boolean)
      )
    ).sort((left, right) => left.localeCompare(right, 'az'));
    const unmatchedTeachers = findUnmatchedTeacherNames(db, uploadedEntries);

    return res.json({
      success: true,
      message: 'Cədvəl uğurla yükləndi və müəllimlər üzrə bölüşdürüldü',
      importedCount: uploadedEntries.length,
      skippedOutOfScope,
      teacherCount: assignedTeachers.length,
      assignedTeachers,
      unmatchedTeachers,
      selectedCourse: courseOverride,
      replacedCourses: [...replacedCourses],
      replacedCourseTeams: [...replacedKeys],
      // Hand-overs carried to the new rows, and those whose lesson the new timetable no longer has
      // (moved, removed or given to another teacher): { requestId, status, course, team, subject,
      // date, startTime, teacher, substitute }. Those lessons are back with the timetable's teacher.
      carriedHandovers: handovers.carried,
      unmatchedHandovers: handovers.unmatched,
    });
  } catch (error) {
    console.error('Upload schedule error:', error);
    return res.status(500).json({ error: 'Cədvəl yüklənərkən xəta baş verdi' });
  }
}
