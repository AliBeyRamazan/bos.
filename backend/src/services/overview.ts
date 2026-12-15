// The leadership home page: this semester's figures per course and platoon (with the change since a
// week ago), today's or the next lessons and the counts of what needs attention — all within what
// the viewer manages (an inspector sees their courses).
import { Request, Response } from 'express';
import { getDatabase, type Database } from '../database/init.js';
import { resolvePrincipal, type Principal } from '../security/accessControl.js';
import { currentSemesterRange, scheduleSemesterRange, scoreTotals, scoreTotalsAt } from './exams.js';
import { riskCadets, unfilledLessons } from './alerts.js';
import { lessonRecordsIndex } from './journal.js';
import { rememberReport } from '../middleware/responseCache.js';

type AnyRecord = Record<string, any>;
type Sum = { sum: number; count: number };

const PRESENT = 'iştirak edir';
const COMPARE_DAYS = 7;
const TREND_WEEKS = 8;
const isoDay = (value: unknown) => String(value || '').slice(0, 10);
const round = (value: number) => Math.round(value * 10) / 10;
const localDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const average = (entry?: Sum) => (entry && entry.count ? round(entry.sum / entry.count) : null);
const rate = (entry?: { present: number; total: number }) => (entry && entry.total ? round((entry.present / entry.total) * 100) : null);
// GET /api/statistics/overview
export function getLeadershipOverview(req: Request, res: Response) {
  const db = getDatabase();
  const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
  if (!viewer?.isManager) return res.status(403).json({ error: 'Bu səhifə rəhbərlik və inspektorlar üçündür' });

  const now = new Date();
  const today = localDay(now);
  const range = currentSemesterRange(new Date(`${today}T12:00:00`));
  const students = (db.students || []).filter((student: AnyRecord) => viewer.managesTeam(student.course, student.team));
  const byId = new Map<number, AnyRecord>(students.map((student: AnyRecord) => [Number(student.id), student]));
  // The change is measured over the last teaching week: 7 days back from the latest journal entry
  // (today on a working day; after a holiday the week before it rather than an empty week).
  let lastEntry = '';
  for (const records of [db.grades || [], db.attendance || []]) {
    for (const record of records) {
      const day = isoDay(record.date);
      if (day > lastEntry && day <= today && day >= range.startDate && byId.has(Number(record.studentId))) lastEntry = day;
    }
  }
  const weekAgo = localDay(new Date(new Date(`${lastEntry || today}T12:00:00`).getTime() - COMPARE_DAYS * 86400000));
  const teamOf = (student: AnyRecord) => `${Number(student.course)}:${Number(student.team)}`;

  // Platoons first; courses and the academy are their sums.
  const teams = new Map<string, { course: number; team: number; students: number; risk: number; unfilled: number }>();
  for (const student of students) {
    const key = teamOf(student);
    const entry = teams.get(key) || { course: Number(student.course), team: Number(student.team), students: 0, risk: 0, unfilled: 0 };
    entry.students += 1;
    teams.set(key, entry);
  }

  // The average score per course at the end of each of the last weeks: the sparkline next to a course.
  const trendWeeks = Array.from({ length: TREND_WEEKS }, (_, index) => {
    const end = new Date(new Date(`${lastEntry || today}T12:00:00`).getTime() - (TREND_WEEKS - 1 - index) * COMPARE_DAYS * 86400000);
    return localDay(end);
  }).filter((end) => end >= range.startDate);
  // Today, a week ago and the trend's weeks in one pass over the semester's grades.
  const beforeEnd = weekAgo < range.startDate ? range.startDate : weekAgo;
  const scores = scoreTotalsAt(db, students, range.startDate, [range.endDate, beforeEnd, ...trendWeeks], teamOf);
  const scoreNow = scores.get(range.endDate)!;
  const scoreBefore = scores.get(beforeEnd)!;

  const attendanceNow = new Map<string, { present: number; total: number }>();
  const attendanceBefore = new Map<string, { present: number; total: number }>();
  // The last teaching week on its own: a week barely moves the semester's rate, its own rate does.
  const attendanceWeek = new Map<string, { present: number; total: number }>();
  const add = (map: Map<string, { present: number; total: number }>, key: string, present: number) => {
    let entry = map.get(key);
    if (!entry) {
      entry = { present: 0, total: 0 };
      map.set(key, entry);
    }
    entry.present += present;
    entry.total += 1;
  };
  // Who was not in class: today, or the last day with attendance marks if there are none today.
  // Found in the same pass: the marks of the latest day so far are kept.
  let absenceDay = '';
  let marksOfDay: AnyRecord[] = [];
  for (const item of db.attendance || []) {
    const student = byId.get(Number(item.studentId));
    if (!student) continue;
    const day = isoDay(item.date);
    if (day <= today) {
      if (day > absenceDay) {
        absenceDay = day;
        marksOfDay = [item];
      } else if (day === absenceDay) marksOfDay.push(item);
    }
    if (day < range.startDate || day > range.endDate) continue;
    if (item.courseId !== undefined && Number(item.courseId) !== Number(student.course)) continue;
    const present = String(item.status || '').trim() === PRESENT ? 1 : 0;
    const key = teamOf(student);
    add(attendanceNow, key, present);
    if (day <= weekAgo) add(attendanceBefore, key, present);
    else add(attendanceWeek, key, present);
  }

  const unfilled = unfilledLessons(db, viewer, today, Infinity);
  const risk = riskCadets(db, viewer, today, Infinity);
  unfilled.lessons.forEach((lesson) => {
    const entry = teams.get(`${lesson.course}:${lesson.team}`);
    if (entry) entry.unfilled += 1;
  });
  risk.cadets.forEach((cadet) => {
    const entry = teams.get(`${cadet.course}:${cadet.team}`);
    if (entry) entry.risk += 1;
  });

  type Figures = {
    students: number;
    teams: number;
    risk: number;
    unfilled: number;
    scoreNow: Sum;
    scoreBefore: Sum;
    attendanceNow: { present: number; total: number };
    attendanceBefore: { present: number; total: number };
    attendanceWeek: { present: number; total: number };
  };
  const empty = (): Figures => ({
    students: 0,
    teams: 0,
    risk: 0,
    unfilled: 0,
    scoreNow: { sum: 0, count: 0 },
    scoreBefore: { sum: 0, count: 0 },
    attendanceNow: { present: 0, total: 0 },
    attendanceBefore: { present: 0, total: 0 },
    attendanceWeek: { present: 0, total: 0 },
  });
  const merge = (target: Figures, key: string, team: { students: number; risk: number; unfilled: number }) => {
    target.students += team.students;
    target.teams += 1;
    target.risk += team.risk;
    target.unfilled += team.unfilled;
    const sumInto = (into: Sum, from?: Sum) => {
      into.sum += from?.sum || 0;
      into.count += from?.count || 0;
    };
    sumInto(target.scoreNow, scoreNow.get(key));
    sumInto(target.scoreBefore, scoreBefore.get(key));
    target.attendanceNow.present += attendanceNow.get(key)?.present || 0;
    target.attendanceNow.total += attendanceNow.get(key)?.total || 0;
    target.attendanceBefore.present += attendanceBefore.get(key)?.present || 0;
    target.attendanceBefore.total += attendanceBefore.get(key)?.total || 0;
    target.attendanceWeek.present += attendanceWeek.get(key)?.present || 0;
    target.attendanceWeek.total += attendanceWeek.get(key)?.total || 0;
  };
  const describe = (figures: Figures) => ({
    students: figures.students,
    teams: figures.teams,
    averageScore: average(figures.scoreNow),
    averageScoreWeekAgo: average(figures.scoreBefore),
    attendanceRate: rate(figures.attendanceNow),
    attendanceRateWeekAgo: rate(figures.attendanceBefore),
    attendanceRateLastWeek: rate(figures.attendanceWeek),
    risk: figures.risk,
    unfilled: figures.unfilled,
  });

  const courseFigures = new Map<number, Figures>();
  const academy = empty();
  const teamRows = [...teams.entries()]
    .sort((a, b) => a[1].course - b[1].course || a[1].team - b[1].team)
    .map(([key, team]) => {
      const own = empty();
      merge(own, key, team);
      const course = courseFigures.get(team.course) || empty();
      merge(course, key, team);
      courseFigures.set(team.course, course);
      merge(academy, key, team);
      return { course: team.course, team: team.team, ...describe(own) };
    });

  // Today's lessons and whether their journal already has entries of their kind (a lecture's attendance
  // does not fill the seminar of that day); without lessons today, the next teaching day.
  const filledToday = lessonRecordsIndex(db, { from: today, to: today });
  const visibleLessons = (db.schedule || []).filter((lesson: AnyRecord) => viewer.managesTeam(lesson.course, lesson.team));
  const todayLessons = visibleLessons
    .filter((lesson: AnyRecord) => isoDay(lesson.date) === today)
    .map((lesson: AnyRecord) => ({
      id: String(lesson.id),
      startTime: String(lesson.startTime || ''),
      endTime: String(lesson.endTime || ''),
      course: Number(lesson.course),
      team: Number(lesson.team),
      subject: String(lesson.subject || ''),
      teacher: String(lesson.teacher || ''),
      room: String(lesson.room || ''),
      filled: filledToday.hasRecords(lesson),
    }))
    .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.course - b.course || a.team - b.team);
  const nextDate = todayLessons.length
    ? null
    : visibleLessons.map((lesson: AnyRecord) => isoDay(lesson.date)).filter((day: string) => day > today).sort()[0] || null;
  const nextLessonDay = nextDate
    ? {
        date: nextDate,
        lessons: visibleLessons.filter((lesson: AnyRecord) => isoDay(lesson.date) === nextDate).length,
        teachers: new Set(visibleLessons.filter((lesson: AnyRecord) => isoDay(lesson.date) === nextDate).map((lesson: AnyRecord) => String(lesson.teacher || ''))).size,
      }
    : null;

  const trendByCourse = new Map<number, Array<{ date: string; score: number | null }>>();
  for (const end of trendWeeks) {
    // A course's sum is the sum of its platoons'.
    const byCourse = new Map<string, Sum>();
    for (const [key, entry] of scores.get(end)!) {
      const course = key.split(':')[0];
      const total = byCourse.get(course) || { sum: 0, count: 0 };
      total.sum += entry.sum;
      total.count += entry.count;
      byCourse.set(course, total);
    }
    for (const course of courseFigures.keys()) {
      const list = trendByCourse.get(course) || [];
      list.push({ date: end, score: average(byCourse.get(String(course))) });
      trendByCourse.set(course, list);
    }
  }

  const absences = new Map<number, { student: AnyRecord; statuses: Map<string, number>; subjects: Set<string> }>();
  const byStatus: Record<string, number> = {};
  let marksThatDay = 0;
  for (const item of marksOfDay) {
    const student = byId.get(Number(item.studentId))!;
    marksThatDay += 1;
    const status = String(item.status || '').trim();
    if (status === PRESENT) continue;
    byStatus[status] = (byStatus[status] || 0) + 1;
    const entry = absences.get(Number(student.id)) || { student, statuses: new Map(), subjects: new Set() };
    entry.statuses.set(status, (entry.statuses.get(status) || 0) + 1);
    entry.subjects.add(String(item.subject || ''));
    absences.set(Number(student.id), entry);
  }

  res.json({
    today,
    weekAgo,
    range,
    semester: scheduleSemesterRange(db),
    totals: {
      ...describe(academy),
      lessonsToday: todayLessons.length,
      teachersToday: new Set(todayLessons.map((lesson) => lesson.teacher)).size,
    },
    courses: [...courseFigures.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([course, figures]) => ({ course, ...describe(figures), trend: trendByCourse.get(course) || [] })),
    teams: teamRows,
    attention: { unfilledLessons: unfilled.total, riskCadets: risk.total, riskHigh: risk.highTotal },
    todayLessons,
    nextLessonDay,
    absences: absenceDay
      ? {
          date: absenceDay,
          isToday: absenceDay === today,
          marks: marksThatDay,
          cadets: absences.size,
          byStatus,
          list: [...absences.values()]
            .map(({ student, statuses, subjects }) => ({
              studentId: Number(student.id),
              studentName: `${student.surname || ''} ${student.name || ''}`.trim(),
              studentNumber: String(student.studentNumber || ''),
              course: Number(student.course),
              team: Number(student.team),
              statuses: Object.fromEntries(statuses),
              subjects: [...subjects],
            }))
            .sort((a, b) => a.course - b.course || a.team - b.team || a.studentName.localeCompare(b.studentName, 'az'))
            .slice(0, 300),
        }
      : null,
  });
}

// GET /api/statistics/overview/platoon?course=&team=: the cadets of one platoon with their
// 100-point average, attendance and why they are at risk.
export function getPlatoonOverview(req: Request, res: Response) {
  const db = getDatabase();
  const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
  if (!viewer?.isManager) return res.status(403).json({ error: 'Bu səhifə rəhbərlik və inspektorlar üçündür' });
  const course = Number(req.query.course);
  const team = Number(req.query.team);
  if (!Number.isInteger(course) || !Number.isInteger(team) || !viewer.managesTeam(course, team)) {
    return res.status(404).json({ error: 'Taqım tapılmadı' });
  }
  const today = localDay(new Date());
  const range = currentSemesterRange(new Date(`${today}T12:00:00`));
  const students = (db.students || []).filter((student: AnyRecord) => Number(student.course) === course && Number(student.team) === team);
  const ids = new Set(students.map((student: AnyRecord) => Number(student.id)));
  const scores = scoreTotals(db, students, range, (student) => String(student.id));
  const attendance = new Map<number, { present: number; total: number }>();
  for (const item of db.attendance || []) {
    const day = isoDay(item.date);
    if (!ids.has(Number(item.studentId)) || day < range.startDate || day > range.endDate) continue;
    if (item.courseId !== undefined && Number(item.courseId) !== course) continue;
    const entry = attendance.get(Number(item.studentId)) || { present: 0, total: 0 };
    entry.total += 1;
    if (String(item.status || '').trim() === PRESENT) entry.present += 1;
    attendance.set(Number(item.studentId), entry);
  }
  const reasons = new Map(riskCadets(db, viewer, today, Infinity).cadets.map((cadet) => [cadet.studentId, cadet]));
  const rows = students
    .map((student: AnyRecord) => ({
      studentId: Number(student.id),
      studentName: `${student.surname || ''} ${student.name || ''}`.trim(),
      studentNumber: String(student.studentNumber || ''),
      averageScore: average(scores.get(String(student.id))),
      attendanceRate: rate(attendance.get(Number(student.id))),
      riskReasons: reasons.get(Number(student.id))?.reasons || [],
      riskLevel: reasons.get(Number(student.id))?.level || null,
      // Leadership and inspectors read this; teachers do not reach the platoon overview.
      family: student.family || null,
    }))
    .sort((a, b) => (a.averageScore ?? -1) - (b.averageScore ?? -1) || a.studentName.localeCompare(b.studentName, 'az'));
  res.json({ course, team, range, semester: scheduleSemesterRange(db, course), students: rows });
}

type Viewer = Principal;

/** This semester's 100-point average, attendance rate and risk reasons of each given cadet: the
 *  columns of the cadet search. A cadet's figures do not depend on the others': they are worked out
 *  for all the viewer's cadets once per day while the data stays the same, and read from there. */
export function semesterFiguresByStudent(db: Database, viewer: Viewer, students: AnyRecord[]) {
  const today = localDay(new Date());
  const all = rememberReport(`semester-figures|${viewer.id}|${today}`, () =>
    figuresOfStudents(db, viewer, (db.students || []).filter((student: AnyRecord) => viewer.managesTeam(student.course, student.team))));
  const missing = students.filter((student) => !all.has(Number(student.id)));
  const extra = missing.length ? figuresOfStudents(db, viewer, missing) : null;
  return new Map(students.map((student) => [Number(student.id), all.get(Number(student.id)) ?? extra!.get(Number(student.id))!]));
}

function figuresOfStudents(db: Database, viewer: Viewer, students: AnyRecord[]) {
  const today = localDay(new Date());
  const range = currentSemesterRange(new Date(`${today}T12:00:00`));
  const ids = new Set(students.map((student) => Number(student.id)));
  const scores = scoreTotals(db, students, range, (student) => String(student.id));
  const attendance = new Map<number, { present: number; total: number }>();
  const courseOf = new Map(students.map((student) => [Number(student.id), Number(student.course)]));
  for (const item of db.attendance || []) {
    const id = Number(item.studentId);
    const day = isoDay(item.date);
    if (!ids.has(id) || day < range.startDate || day > range.endDate) continue;
    if (item.courseId !== undefined && Number(item.courseId) !== courseOf.get(id)) continue;
    const entry = attendance.get(id) || { present: 0, total: 0 };
    entry.total += 1;
    if (String(item.status || '').trim() === PRESENT) entry.present += 1;
    attendance.set(id, entry);
  }
  const reasons = new Map(riskCadets(db, viewer, today, Infinity).cadets.map((cadet) => [cadet.studentId, cadet]));
  return new Map(
    students.map((student) => [
      Number(student.id),
      {
        averageScore: average(scores.get(String(student.id))),
        attendanceRate: rate(attendance.get(Number(student.id))),
        riskReasons: reasons.get(Number(student.id))?.reasons || [],
        riskLevel: reasons.get(Number(student.id))?.level || null,
      },
    ])
  );
}
