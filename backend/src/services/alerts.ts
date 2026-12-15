// Early warnings: lessons whose journal was not filled in, and cadets whose semester-exam admission
// is at risk or out of reach — before the semester ends, scoped to what the viewer covers.
import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { academyDay } from './dates.js';
import { getDatabase, updateDatabase, type Database } from '../database/init.js';
import { resolvePrincipal, scheduleRowBelongsToTeacher, type ViewerAccess } from '../security/accessControl.js';
import { teachersOfScheduleRow } from './scheduleTeachers.js';
import { ordinal } from './ordinals.js';
import { normalizeLessonKind } from './lessonKinds.js';
import { attendanceOf, lessonRecordsIndex } from './journal.js';
import { admissionRisks, currentSemesterRange, scheduleSemesterRange } from './exams.js';
import { ADMISSION_MIN_GRADES, ADMISSION_MIN_SCORE } from './examScoring.js';
import { rememberReport } from '../middleware/responseCache.js';
import { journalDueFrom } from './academySettings.js';

type AnyRecord = Record<string, any>;

// The risk group is about the semester exam: a cadet is in it while, in some subject, the
// admission (17 pre-exam points, 3 grades) is out of reach (high) or not met at their own pace
// (services/examScoring.ts, admissionOutlook). Unexcused absences are shown beside it.
const ABSENT = 'qayıb';
const MAX_LESSONS = 500;

const isoDay = (value: unknown) => String(value || '').slice(0, 10);
// The academy's day (Baku time), whatever timezone the server runs in.
const localToday = () => academyDay(new Date());

// A teacher is warned about the lessons they can open: those that name them, within the courses an
// admin limited their account to.
function lessonVisible(viewer: ViewerAccess, lesson: AnyRecord) {
  if (viewer.isAdmin) return true;
  if (viewer.isInspector) return viewer.managesTeam(lesson.course, lesson.team);
  // The teacher's lesson index answers at once for most rows; the names are compared only for the
  // rows it lets through (a colleague's lesson of the same subject that day).
  return viewer.hasLesson(lesson.course, lesson.team, lesson.subject, lesson.date) && scheduleRowBelongsToTeacher(viewer.teacher, lesson);
}

// Who a notice reaches: everyone (older notices), or the users it names and the managers of its course.
export function notificationVisible(viewer: ViewerAccess, item: AnyRecord) {
  if (!item) return false;
  if (item.audience === 'all') return true;
  if (Array.isArray(item.recipients) && item.recipients.map(String).includes(viewer.id)) return true;
  return viewer.isManager && item.course !== undefined && item.course !== null && viewer.managesTeam(item.course, item.team);
}

// The home page, the warnings and the cadet search read the same lists: each is worked out once per
// viewer and day while the data stays the same (rememberReport), and cut to the asked length after.
export function unfilledLessons(db: Database, viewer: ViewerAccess, today = localToday(), limit = MAX_LESSONS) {
  const all = rememberReport(`unfilled-lessons|${viewer.id}|${today}`, () => findUnfilledLessons(db, viewer, today));
  return { ...all, lessons: all.lessons.slice(0, limit) };
}

function findUnfilledLessons(db: Database, viewer: ViewerAccess, today: string) {
  const semester = currentSemesterRange(new Date(`${today}T12:00:00`));
  // The lessons before the journal's first day were written on paper.
  const range = { ...semester, startDate: journalDueFrom(semester.startDate) };
  // Today's lessons may still be going on; only the days before count.
  const lastDay = new Date(new Date(`${today}T12:00:00`).getTime() - 86400000).toISOString().slice(0, 10);
  // A lesson is filled by records of its own kind: a lecture by lecture attendance, a seminar,
  // practice or kollokvium by grades or attendance of that kind; free work fills no lesson.
  const records = lessonRecordsIndex(db, { from: range.startDate, to: lastDay });
  // A teacher's warnings come from their own rows only, not from the whole timetable.
  const lessons = (viewer.isTeacher ? viewer.ownLessons : db.schedule || [])
    .filter((lesson: AnyRecord) => {
      const day = isoDay(lesson.date);
      return day >= range.startDate && day <= lastDay && lessonVisible(viewer, lesson);
    })
    .filter((lesson: AnyRecord) => !records.hasRecords(lesson))
    .map((lesson: AnyRecord) => ({
      id: String(lesson.id),
      date: isoDay(lesson.date),
      startTime: String(lesson.startTime || ''),
      course: Number(lesson.course),
      team: Number(lesson.team),
      subject: String(lesson.subject || ''),
      teacher: String(lesson.teacher || ''),
      lessonKind: normalizeLessonKind(lesson.lessonKind) || null,
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || a.course - b.course || a.team - b.team);

  const byTeacher = new Map<string, number>();
  lessons.forEach((lesson) => byTeacher.set(lesson.teacher || '—', (byTeacher.get(lesson.teacher || '—') || 0) + 1));
  return {
    range: { startDate: range.startDate, endDate: lastDay },
    semester: scheduleSemesterRange(db),
    total: lessons.length,
    lessons,
    byTeacher: [...byTeacher.entries()].map(([teacher, count]) => ({ teacher, count })).sort((a, b) => b.count - a.count || a.teacher.localeCompare(b.teacher, 'az')),
  };
}

export function riskCadets(db: Database, viewer: ViewerAccess, today = localToday(), limit = MAX_LESSONS) {
  const all = rememberReport(`risk-cadets|${viewer.id}|${today}`, () => findRiskCadets(db, viewer, today));
  return { ...all, cadets: all.cadets.slice(0, limit) };
}

function findRiskCadets(db: Database, viewer: ViewerAccess, today: string) {
  const range = currentSemesterRange(new Date(`${today}T12:00:00`));
  const students = (db.students || []).filter((student: AnyRecord) => viewer.coversTeam(student.course, student.team));
  // Teachers look at the subjects they teach; managers at every subject.
  const subjectAllowed = (student: AnyRecord, subject: unknown) => !viewer.isTeacher || viewer.hasSubject(student.course, student.team, subject);
  const risks = admissionRisks(db, students, today, subjectAllowed);

  const absences = new Map<number, number>();
  for (const student of students) for (const item of attendanceOf(db, student.id)) {
    const day = isoDay(item.date);
    if (day < range.startDate || day > range.endDate || String(item.status || '').trim() !== ABSENT) continue;
    if (!subjectAllowed(student, item.subject)) continue;
    absences.set(Number(student.id), (absences.get(Number(student.id)) || 0) + 1);
  }

  const cadets = students
    .filter((student: AnyRecord) => risks.has(Number(student.id)))
    .map((student: AnyRecord) => {
      const subjects = risks.get(Number(student.id))!;
      const level: 'high' | 'medium' = subjects.some((item) => item.outlook === 'unreachable') ? 'high' : 'medium';
      const reasons = subjects
        .sort((left, right) => Number(right.outlook === 'unreachable') - Number(left.outlook === 'unreachable') || left.subject.localeCompare(right.subject, 'az'))
        .map((item) => {
          if (item.outlook === 'at-risk') return `${item.subject}: bu templə ${item.projected ?? item.preExamTotal} bal (${ADMISSION_MIN_SCORE} lazımdır)`;
          // Out of reach by the number of grades (too few lessons left) or by the points.
          return item.gradeCount + item.remaining < ADMISSION_MIN_GRADES
            ? `${item.subject}: imtahana buraxılmaya imkanı qalmayıb — ${item.gradeCount} qiymət, qalan dərs ${item.remaining} (${ADMISSION_MIN_GRADES} qiymət lazımdır)`
            : `${item.subject}: imtahana buraxılmaya imkanı qalmayıb — ən yaxşı halda ${item.best} bal (${ADMISSION_MIN_SCORE} lazımdır)`;
        });
      return {
        studentId: Number(student.id),
        studentName: `${student.surname || ''} ${student.name || ''}`.trim(),
        studentNumber: String(student.studentNumber || ''),
        course: Number(student.course),
        team: Number(student.team),
        absences: absences.get(Number(student.id)) || 0,
        level,
        reasons,
      };
    })
    .sort((a, b) => Number(b.level === 'high') - Number(a.level === 'high') || b.reasons.length - a.reasons.length || a.course - b.course || a.team - b.team || a.studentName.localeCompare(b.studentName, 'az'));

  return {
    range,
    semester: scheduleSemesterRange(db),
    rules: { admissionMinScore: ADMISSION_MIN_SCORE, admissionMinGrades: ADMISSION_MIN_GRADES },
    total: cadets.length,
    highTotal: cadets.filter((cadet) => cadet.level === 'high').length,
    cadets,
  };
}

// GET /api/alerts: both warnings for the signed-in user.
export function getAlerts(req: Request, res: Response) {
  const db = getDatabase();
  const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
  if (!viewer) return res.status(403).json({ error: 'İstifadəçi tapılmadı' });
  // Managers page and filter the complete lists in the notification workspace.
  const limit = viewer.isTeacher ? MAX_LESSONS : Infinity;
  res.json({
    unfilled: unfilledLessons(db, viewer, undefined, limit),
    risk: riskCadets(db, viewer, undefined, limit),
    importantNotifications: (db.notifications || []).filter((item: any) => notificationVisible(viewer, item)).slice(0, 10),
  });
}

// POST /api/alerts/remind { lessonIds }: leadership or the course's inspector reminds the teachers of
// past lessons whose journal is not written. Each teacher gets one notice listing their lessons (in
// the journal's warnings); a lesson is reminded of once a day at most.
const MAX_REMINDED = 200;
const NOTICES_KEPT = 500;

export async function remindTeachers(req: Request, res: Response) {
  try {
    const db = getDatabase();
    const viewer = req.principal ?? resolvePrincipal(db, req.teacher?.id);
    if (!viewer?.isManager) return res.status(403).json({ error: 'Xatırlatma yalnız rəhbərlik və inspektor üçündür' });
    const wanted = new Set((Array.isArray(req.body?.lessonIds) ? req.body.lessonIds : []).slice(0, MAX_REMINDED).map(String));
    const today = localToday();
    const sentToday = new Set<string>();
    for (const notice of db.notifications || []) {
      if (notice?.kind !== 'journal-reminder' || academyDay(String(notice.createdAt || '')) !== today) continue;
      for (const id of notice.lessonIds || []) sentToday.add(`${notice.recipients?.[0]}|${id}`);
    }
    const byTeacher = new Map<string, AnyRecord[]>();
    let alreadySent = 0;
    for (const lesson of db.schedule || []) {
      if (!wanted.has(String(lesson.id)) || isoDay(lesson.date) >= today || !viewer.managesTeam(lesson.course, lesson.team)) continue;
      for (const teacher of teachersOfScheduleRow(db, lesson)) {
        if (!scheduleRowBelongsToTeacher(teacher, lesson)) continue;
        if (sentToday.has(`${teacher.id}|${lesson.id}`)) {
          alreadySent += 1;
          continue;
        }
        byTeacher.set(teacher.id, [...(byTeacher.get(teacher.id) || []), lesson]);
      }
    }
    const from = `${viewer.teacher?.surname || ''} ${viewer.teacher?.name || ''}`.trim();
    const now = new Date().toISOString();
    if (byTeacher.size) {
      await updateDatabase((state) => {
        state.notifications = Array.isArray(state.notifications) ? state.notifications : [];
        for (const [teacherId, lessons] of byTeacher) {
          lessons.sort((left, right) => String(left.date).localeCompare(String(right.date)));
          const list = lessons.slice(0, 8).map((lesson) => `${isoDay(lesson.date)} ${lesson.startTime || ''} — ${lesson.subject}, ${ordinal(Number(lesson.course))} kurs ${ordinal(Number(lesson.team))} taqım`.replace(/\s+—/, ' —'));
          state.notifications.unshift({
            id: randomUUID(),
            kind: 'journal-reminder',
            audience: 'personal',
            recipients: [teacherId],
            lessonIds: lessons.map((lesson) => String(lesson.id)),
            title: 'Jurnal xatırlatması',
            message: `${from || 'Rəhbərlik'}: bu dərslərin jurnalı yazılmayıb — ${list.join('; ')}${lessons.length > list.length ? ` və daha ${lessons.length - list.length} dərs` : ''}. Zəhmət olmasa doldurun.`,
            createdAt: now,
            createdById: viewer.id,
          });
        }
        if (state.notifications.length > NOTICES_KEPT) state.notifications.length = NOTICES_KEPT;
      }, { journalUntouched: true });
    }
    res.json({ teachers: byTeacher.size, lessons: [...byTeacher.values()].reduce((sum, list) => sum + list.length, 0), alreadySent });
  } catch (error) {
    console.error('Remind teachers error:', error);
    res.status(500).json({ error: 'Xatırlatma göndərilmədi' });
  }
}
