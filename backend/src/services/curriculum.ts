// The curriculum against the timetable ("Tədris planının icrası"): a course's subjects with the
// hours of their MTP next to the hours the timetable gives each platoon and the hours already held.
// A pair is two academic hours. The MTP hours are the catalog subject's `plan` for the course.
import { Request, Response } from 'express';
import { getAccessContext } from '../middleware/accessControl.js';
import { academyDay } from './dates.js';
import { normalizeLessonKind, type LessonKind } from './lessonKinds.js';
import { normalizePersonName } from './teacherNames.js';
import { subjectKey } from '../utils/subjectKey.js';
import { isReplacementRequest } from './requests.js';

const HOURS_PER_PAIR = 2;
type Hours = Record<LessonKind, number> & { total: number };
const emptyHours = (): Hours => ({ lecture: 0, seminar: 0, practice: 0, kollokvium: 0, total: 0 });
const round = (value: number) => Math.round(value * 10) / 10;
const average = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);

function averageHours(list: Hours[]): Hours {
  const result = emptyHours();
  for (const key of Object.keys(result) as Array<keyof Hours>) result[key] = round(average(list.map((hours) => hours[key])));
  return result;
}

// GET /api/statistics/curriculum?course=1
export function getCurriculumProgress(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const course = Number(req.query.course);
    const onlyTeam = Number(req.query.team) || 0;
    const today = academyDay(new Date());

    // Per subject and platoon: the hours in the timetable and those already held, by kind.
    const subjects = new Map<string, { name: string; teams: Map<number, { scheduled: Hours; held: Hours }> }>();
    let first = '';
    let last = '';
    for (const lesson of db.schedule || []) {
      if (Number(lesson.course) !== course) continue;
      const team = Number(lesson.team);
      if (!viewer.coversTeam(course, team) || (onlyTeam && team !== onlyTeam)) continue;
      const date = String(lesson.date || '').slice(0, 10);
      if (!date) continue;
      if (!first || date < first) first = date;
      if (!last || date > last) last = date;
      const key = subjectKey(lesson.subject);
      const subject = subjects.get(key) || { name: String(lesson.subject || '').trim(), teams: new Map() };
      subjects.set(key, subject);
      const hours = subject.teams.get(team) || { scheduled: emptyHours(), held: emptyHours() };
      subject.teams.set(team, hours);
      const kind = normalizeLessonKind(lesson.lessonKind ?? lesson.kind) || 'seminar';
      hours.scheduled[kind] += HOURS_PER_PAIR;
      hours.scheduled.total += HOURS_PER_PAIR;
      if (date < today) {
        hours.held[kind] += HOURS_PER_PAIR;
        hours.held.total += HOURS_PER_PAIR;
      }
    }

    const catalog = new Map((db.subjects || []).map((item: any) => [subjectKey(item.name), item]));
    const rows = [...subjects.entries()].map(([key, subject]) => {
      const entry: any = catalog.get(key);
      const plan = Array.isArray(entry?.plan) ? entry.plan.find((item: any) => Number(item.course) === course) : null;
      const planned: Hours | null = plan ? {
        lecture: Number(plan.lecture) || 0, seminar: Number(plan.seminar) || 0, practice: Number(plan.practice) || 0,
        kollokvium: Number(plan.kollokvium) || 0, total: Number(plan.total) || 0,
      } : null;
      const teams = [...subject.teams.entries()].sort((a, b) => a[0] - b[0]);
      const scheduledTotals = teams.map(([, hours]) => hours.scheduled.total);
      // Platoons whose timetable falls short of the MTP (or goes over it) by more than a pair.
      const short = planned ? teams.filter(([, hours]) => hours.scheduled.total < planned.total - HOURS_PER_PAIR).map(([team, hours]) => ({ team, hours: hours.scheduled.total })) : [];
      const over = planned ? teams.filter(([, hours]) => hours.scheduled.total > planned.total + HOURS_PER_PAIR).map(([team, hours]) => ({ team, hours: hours.scheduled.total })) : [];
      return {
        subject: subject.name,
        kafedra: String(entry?.kafedra || ''),
        teams: teams.length,
        planned,
        scheduled: averageHours(teams.map(([, hours]) => hours.scheduled)),
        scheduledRange: [Math.min(...scheduledTotals), Math.max(...scheduledTotals)],
        held: averageHours(teams.map(([, hours]) => hours.held)),
        short,
        over,
      };
    }).sort((a, b) => a.subject.localeCompare(b.subject, 'az'));

    // Weeks run Monday to Sunday from the week of the first lesson.
    const WEEK = 7 * 86_400_000;
    const monday = first ? Date.parse(`${first}T00:00:00Z`) - ((new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7) * 86_400_000 : 0;
    const totalWeeks = first && last ? Math.floor((Date.parse(`${last}T00:00:00Z`) - monday) / WEEK) + 1 : 0;
    const currentWeek = first ? Math.min(totalWeeks, Math.max(0, Math.floor((Date.parse(`${today}T00:00:00Z`) - monday) / WEEK) + 1)) : 0;
    res.json({ course, today, range: { startDate: first, endDate: last }, weeks: { current: currentWeek, total: totalWeeks }, hoursPerPair: HOURS_PER_PAIR, subjects: rows });
  } catch (error) {
    console.error('Curriculum progress error:', error);
    res.status(500).json({ error: 'Tədris planının icrasını hesablamaq mümkün olmadı' });
  }
}

// GET /api/statistics/teacher-plan?teacher=…: a teacher's load in the timetable against the MTP
// hours of their subjects, and the lessons handed over or taken over. A joint lecture counts once
// for its birləşmə (the MTP's lecture hours are a birləşmə's), the other kinds once per platoon.
export function getTeacherPlan(req: Request, res: Response) {
  try {
    const context = getAccessContext(req, res);
    if (!context) return;
    const { db, viewer } = context;
    const name = String(req.query.teacher || '').trim();
    const key = normalizePersonName(name);
    const today = academyDay(new Date());
    const namesOf = (value: unknown) => String(value || '').split(' / ').map(normalizePersonName).filter(Boolean);

    type Row = { course: number; subject: string; lectures: Set<string>; lectureGroups: Set<string>; platoons: Set<number>; scheduled: Hours; held: Hours };
    const rows = new Map<string, Row>();
    const replacements: Array<{ date: string; course: number; team: number; subject: string; role: 'gave' | 'took'; other: string }> = [];
    for (const lesson of db.schedule || []) {
      const course = Number(lesson.course);
      const team = Number(lesson.team);
      if (!viewer.coversTeam(course, team)) continue;
      const teaches = namesOf(lesson.teacher).includes(key);
      const replaced = namesOf(lesson.replacedTeacher).includes(key);
      const date = String(lesson.date || '').slice(0, 10);
      if (replaced || (teaches && lesson.replacedTeacher)) {
        replacements.push({ date, course, team, subject: String(lesson.subject || ''), role: replaced ? 'gave' : 'took', other: String(replaced ? lesson.teacher : lesson.replacedTeacher || '') });
      }
      if (!teaches) continue;
      const subject = String(lesson.subject || '').trim();
      const rowKey = `${course}|${subjectKey(subject)}`;
      const row = rows.get(rowKey) || { course, subject, lectures: new Set(), lectureGroups: new Set(), platoons: new Set(), scheduled: emptyHours(), held: emptyHours() };
      rows.set(rowKey, row);
      const kind = normalizeLessonKind(lesson.lessonKind ?? lesson.kind) || 'seminar';
      if (kind === 'lecture') {
        // One joint lecture: the same pair of the same day, whatever its platoons.
        const pair = `${date}|${lesson.startTime || ''}`;
        if (row.lectures.has(pair)) continue;
        row.lectures.add(pair);
      } else row.platoons.add(team);
      row.scheduled[kind] += HOURS_PER_PAIR;
      row.scheduled.total += HOURS_PER_PAIR;
      if (date < today) {
        row.held[kind] += HOURS_PER_PAIR;
        row.held.total += HOURS_PER_PAIR;
      }
    }
    // The birləşmələr a teacher reads lectures to: the platoons sitting together in their lectures.
    const lectureTeams = new Map<string, Set<number>>();
    for (const lesson of db.schedule || []) {
      if (normalizeLessonKind(lesson.lessonKind ?? lesson.kind) !== 'lecture' || !namesOf(lesson.teacher).includes(key)) continue;
      const pairKey = `${lesson.course}|${subjectKey(lesson.subject)}|${String(lesson.date).slice(0, 10)}|${lesson.startTime || ''}`;
      lectureTeams.set(pairKey, (lectureTeams.get(pairKey) || new Set()).add(Number(lesson.team)));
    }
    for (const [pairKey, teams] of lectureTeams) {
      const [course, subject] = pairKey.split('|');
      rows.get(`${course}|${subject}`)?.lectureGroups.add([...teams].sort((a, b) => a - b).join(','));
    }

    const catalog = new Map((db.subjects || []).map((item: any) => [subjectKey(item.name), item]));
    const result = [...rows.values()].map((row) => {
      const plan = (catalog.get(subjectKey(row.subject)) as any)?.plan?.find((item: any) => Number(item.course) === row.course);
      const groups = row.lectureGroups.size;
      const platoons = row.platoons.size;
      const planned: Hours | null = plan ? {
        lecture: (Number(plan.lecture) || 0) * groups,
        seminar: (Number(plan.seminar) || 0) * platoons,
        practice: (Number(plan.practice) || 0) * platoons,
        kollokvium: (Number(plan.kollokvium) || 0) * platoons,
        total: 0,
      } : null;
      if (planned) planned.total = planned.lecture + planned.seminar + planned.practice + planned.kollokvium;
      return { course: row.course, subject: row.subject, lectureGroups: groups, platoons, scheduled: row.scheduled, held: row.held, planned };
    }).sort((a, b) => a.course - b.course || a.subject.localeCompare(b.subject, 'az'));
    replacements.sort((a, b) => b.date.localeCompare(a.date));
    // Replacement requests about the teacher: asked by them or naming them as the substitute.
    const requests = (db.requests || [])
      .filter((item: any) => isReplacementRequest(item) && (normalizePersonName(item.teacherName) === key || normalizePersonName(item.targetTeacherName) === key))
      .map((item: any) => ({ date: String(item.date || ''), subject: String(item.subject || ''), course: String(item.course || ''), team: String(item.team || ''), status: String(item.status || ''), asked: normalizePersonName(item.teacherName) === key, other: String(normalizePersonName(item.teacherName) === key ? item.targetTeacherName || '' : item.teacherName || '') }))
      .sort((a: any, b: any) => b.date.localeCompare(a.date));
    res.json({ teacher: name, today, rows: result, replacements: replacements.slice(0, 50), requests });
  } catch (error) {
    console.error('Teacher plan error:', error);
    res.status(500).json({ error: 'Müəllimin yükünü hesablamaq mümkün olmadı' });
  }
}
