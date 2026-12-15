// Sample academy for the demo mode, in the same shape as the real backend's database state.
// Subjects (their hours and midterms from the MTP), rooms, the academic calendar and the autumn
// timetable with every lesson's MTP topic come from the electronic schedule project (academy-data.json,
// made by scripts/import-cedvel-demo.py); the teachers' names there are invented
// (scripts/demo_teacher_names.py), and cadets, grades, attendance and exam results are generated.
import bcrypt from 'bcryptjs';
import { DEMO_ACCOUNTS } from '@/app/lib/demo-accounts';
import { bakuToday } from '@/app/lib/dates';
import { ordinal } from '../../backend/src/services/ordinals';
import { suggestedCoefficient, type ExamScheme } from '../../backend/src/services/examScoring';
import { normalizeLessonKind } from '../../backend/src/services/lessonKinds';
import { teachersOfScheduleRow } from '../../backend/src/services/scheduleTeachers';
import academyData from './academy-data.json';

type JsonRecord = Record<string, any>;
type LessonKind = 'm' | 's' | 'p' | 'k';
const SCHEDULE_LESSON_KIND: Record<LessonKind, string> = { m: 'lecture', s: 'seminar', p: 'practice', k: 'kollokvium' };
const ATTENDANCE_LESSON_TYPE: Record<LessonKind, string> = { m: 'Mühazirə', s: 'Seminar', p: 'Təcrübə', k: 'Kollokvium' };
type AcademyData = {
  firstDate: string;
  pairTimes: Array<[string, string]>;
  kafedras: string[];
  /** name, course, kafedra index, total hours, [lecture, seminar, practice, colloquium] hours, midterms */
  subjects: Array<[string, number, number, number, [number, number, number, number], number]>;
  /** full name, kafedra index, civilian (1), subject indexes */
  teachers: Array<[string, number, number, number[]]>;
  rooms: string[];
  /** id, full name, kind, seats */
  roomInfo: Array<[string, string, string, number]>;
  /** the MTP's topic names ("Mövzu 3.1", "Kollokvium 1/2") */
  topics: string[];
  /** start, end, name, courses ("all" or "1,4"), kind, lessons stop (1) */
  calendar: Array<[string, string, string, string, string, number]>;
  /** day offset from firstDate, course, platoon, pair (1–4), subject, teacher, co-teacher (-1), room, kind, topic */
  lessons: Array<[number, number, number, number, number, number, number, number, LessonKind, number]>;
};
const academy = academyData as unknown as AcademyData;

const SEED_TIME = '2026-09-01T08:00:00Z';

// The demo teacher (AZ00006) and a colleague of the same kafedra a replacement request can name.
// The same names as in scripts/demo_teacher_names.py, which puts them first in academy-data.json.
const DEMO_TEACHER = 'Elnur Bağırlı';
const DEMO_COLLEAGUE = 'Rauf Səmədzadə';
// Courses of a calendar event: "all" or a list such as "1,4".
const coursesOf = (value: string) => (value === 'all' ? [] : value.split(',').map(Number).filter(Number.isFinite));
// Midterm checks of the academic calendar (3rd pair), by course.
const MIDTERM_DAYS: Record<number, string[]> = { 1: [], 2: [], 3: [], 4: [] };
for (const [start, , , courses, kind] of academy.calendar) {
  if (kind === 'araliq_imtahani') coursesOf(courses).forEach((course) => MIDTERM_DAYS[course]?.push(start));
}

const addDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const kafedras = [
  { id: 'general-kafedra', name: 'General' },
  ...academy.kafedras.map((name, index) => ({ id: `k-${index + 1}`, name })),
].map((item) => ({ ...item, createdAt: '2024-09-01T08:00:00Z', updatedAt: '2024-09-01T08:00:00Z' }));

// One catalog entry per subject name (a few, like "Xüsusi fiziki hazırlıq", run in several courses).
const subjectNames = [...new Set(academy.subjects.map(([name]) => name))];
const subjects = subjectNames.map((name, index) => {
  const entry = academy.subjects.find(([subject]) => subject === name)!;
  return {
    id: `s-${index + 1}`,
    name,
    kafedra: academy.kafedras[entry[2]],
    code: `F${entry[1]}-${String(index + 1).padStart(2, '0')}`,
    // The MTP's hours of the subject in each course it is taught in.
    plan: academy.subjects.filter(([subject]) => subject === name).map(([, course, , total, [lecture, seminar, practice, kollokvium]]) => ({ course, total, lecture, seminar, practice, kollokvium })),
    createdAt: '2024-09-01T08:00:00Z',
    updatedAt: '2024-09-01T08:00:00Z',
  };
});
const subjectIdByName = new Map(subjects.map((subject) => [subject.name, subject.id]));
const midtermCountBySubject = new Map(academy.subjects.map(([name, , , , , midterms]) => [name, midterms]));

// Score schemes: how the 50 pre-exam points split between free work (10), midterm exams and the
// semester average × coefficient. The number of midterms is the MTP's for the subject.
function midtermsFor(subject: string): number[] {
  const count = midtermCountBySubject.get(subject) || 0;
  return count >= 2 ? [10, 15] : count === 1 ? [25] : [];
}
const schemeFor = (subject: string): ExamScheme => {
  const midterms = midtermsFor(subject);
  return { midterms, coefficient: suggestedCoefficient(midterms), freeWorkMax: 10, semesterExamMax: 50 };
};

// Every account logs in with its passport ID (AZ00001...).
const inspector = (id: string, username: string, name: string, surname: string, course: number, phone: string) => ({
  id, username, name, surname, title: 'Tədris üzrə inspektor', rank: 'polis mayoru', kafedra: 'General',
  isInspector: true,
  // team 0 = the whole course
  assignedCourses: [{ course, team: 0 }],
  phone,
});

// The timetable's teachers in the file's order: the demo teacher (AZ00006), their colleague, then everyone else.
if (academy.teachers[0]?.[0] !== DEMO_TEACHER || academy.teachers[1]?.[0] !== DEMO_COLLEAGUE) {
  throw new Error('academy-data.json must list the demo teacher and their colleague first');
}
const scheduleTeachers = academy.teachers.map(([fullName, kafedraIndex, civilian, subjectIndexes], index) => {
  const [name, ...rest] = fullName.split(' ');
  return {
    id: `teacher-${index + 1}`,
    username: `AZ${String(6 + index).padStart(5, '0')}`,
    name,
    surname: rest.join(' '),
    title: 'Müəllim',
    rank: civilian ? 'mülki işçi' : '',
    kafedra: academy.kafedras[kafedraIndex],
    assignedSubjectIds: [...new Set(subjectIndexes.map((subjectIndex) => subjectIdByName.get(academy.subjects[subjectIndex][0])!))],
    phone: '',
  };
});
const teacherByName = new Map(academy.teachers.map(([fullName], index) => [fullName, scheduleTeachers[index]]));

const teacherAccounts: JsonRecord[] = [
  { id: 'teacher-admin-1', username: 'AZ00001', name: 'Canpolad', surname: 'Daanov', title: 'Akademiya rəhbərliyi', rank: 'polis polkovniki', kafedra: 'General', isAdmin: true, systemAdmin: true, phone: '+994 12 555 01 01' },
  // One inspector per course.
  inspector('teacher-inspector-1', 'AZ00002', 'Nigar', 'Əliyeva', 1, '+994 12 555 01 15'),
  inspector('teacher-inspector-2', 'AZ00003', 'Kamran', 'Vəliyev', 2, '+994 12 555 01 16'),
  inspector('teacher-inspector-3', 'AZ00004', 'Leyla', 'Həsənova', 3, '+994 12 555 01 17'),
  inspector('teacher-inspector-4', 'AZ00005', 'Fuad', 'Səfərov', 4, '+994 12 555 01 18'),
  ...scheduleTeachers,
];

const firstNames = [
  'Murad', 'Tural', 'Orxan', 'Kamran', 'Elvin', 'Anar', 'Fərid', 'Emin', 'Nicat',
  'Ramil', 'Samir', 'Vüqar', 'İlkin', 'Toğrul', 'Ayxan', 'Ülvi', 'Cavid', 'Fuad',
  'Elşən', 'Rəşad', 'Hüseyn', 'Əli', 'Emil', 'Nurlan', 'Kənan', 'Sadiq', 'Taleh',
  'Rövşən', 'Şahin', 'Asif', 'Zaur', 'Adil', 'Elmar', 'Etibar', 'İsmayıl', 'Oqtay',
];
const surnames = [
  'Abbasov', 'Qasımov', 'Rzayev', 'İsmayılov', 'Səfərov', 'Həsənli', 'Vəliyev',
  'Cəfərov', 'Kərimov', 'Məmmədov', 'Əliyev', 'Hüseynov', 'Quliyev', 'Mustafayev',
  'Babayev', 'Nəcəfov', 'Əsgərov', 'Mahmudov', 'Mirzəyev', 'Sultanov', 'Axundov',
  'Rəhimov', 'Ağayev', 'Salmanov', 'Tağıyev', 'Xəlilov', 'Şükürov', 'Osmanov',
  'Mehdiyev', 'Dadaşov', 'Kazımov', 'Mürsəlov', 'İbrahimov', 'Abdullayev', 'Sadıqov', 'Zeynalov',
];
// The academy's real numbers of cadets per course in the schedule's 22, 23, 20 and 12 platoons; the
// last platoons of a course take the remainder. A platoon holds at most 25 cadets (owner), so the
// 4th course's 301 come out as 300 in its 12 platoons.
const CADETS_PER_COURSE: Record<number, number> = { 1: 543, 2: 568, 3: 495, 4: 301 };
const TEAM_SIZE = 25;

function teamSizes(total: number) {
  const teams = Math.max(1, Math.round(total / TEAM_SIZE));
  const count = Math.min(total, teams * TEAM_SIZE);
  const base = Math.floor(count / teams);
  const larger = count - base * teams;
  return Array.from({ length: teams }, (_, index) => (index >= teams - larger ? base + 1 : base));
}

const teamsByCourse: Record<number, number[]> = Object.fromEntries(
  [1, 2, 3, 4].map((course) => [course, teamSizes(CADETS_PER_COURSE[course]).map((_, index) => index + 1)])
);

// Every cadet has a steady profile, so the grade groups of the extracts and the exam admission
// alerts all have real members. Weak cadets are about 1% (some 20 of 1906), as at the academy,
// where a couple of dozen are at risk of missing the semester exam and a few cannot make it.
type Profile = 'weak' | 'satisfactory' | 'mixed' | 'good' | 'excellent';
function profileFor(studentId: number): Profile {
  const bucket = (studentId * 37 + 11) % 100;
  if (bucket < 1) return 'weak';
  if (bucket < 25) return 'satisfactory';
  if (bucket < 60) return 'mixed';
  if (bucket < 85) return 'good';
  return 'excellent';
}
function gradeFor(profile: Profile, seed: number) {
  switch (profile) {
    case 'weak': return 2 + (seed % 5); // 2-6
    case 'satisfactory': return 5 + (seed % 2); // 5-6
    case 'mixed': return 5 + (seed % 4); // 5-8
    case 'good': return 7 + (seed % 2); // 7-8
    default: return 9 + (seed % 2); // 9-10
  }
}
// A few teachers grade a point stricter or more leniently than the rest, as in any academy, so the
// teachers' page has differences to show; the cadet's profile still decides most of a grade.
function gradingBias(teacherId: unknown) {
  const slot = ((Number(String(teacherId).replace(/\D/g, '')) || 0) * 7 + 3) % 16;
  return slot < 2 ? -1 : slot < 4 ? 1 : 0;
}
// Share of an exam's points a cadet of the profile scores, in steps of 0.5.
function examPoints(profile: Profile, max: number, seed: number) {
  const ranges: Record<Profile, [number, number]> = {
    weak: [0.15, 0.4], satisfactory: [0.45, 0.62], mixed: [0.5, 0.8], good: [0.7, 0.88], excellent: [0.86, 1],
  };
  const [low, high] = ranges[profile];
  const share = low + ((seed % 100) / 100) * (high - low);
  return Math.min(max, Math.round(share * max * 2) / 2);
}
function freeWorkAnswers(profile: Profile, seed: number) {
  const correct = { weak: 2 + (seed % 3), satisfactory: 5 + (seed % 2), mixed: 6 + (seed % 3), good: 8 + (seed % 2), excellent: 9 + (seed % 2) }[profile];
  return Array.from({ length: 10 }, (_, answer) => (answer < correct ? 1 : 0));
}
// Weak cadets miss more lessons; leave and service are rare.
function attendanceStatus(profile: Profile, seed: number) {
  if (seed % 211 === 0) return 'məzuniyyət';
  if (seed % 113 === 0) return 'xidmət';
  // About 90 lessons by mid-semester: weak cadets miss a few without excuse, the others rarely.
  if (seed % (profile === 'weak' ? 17 : 97) === 0) return 'qayıb';
  if (seed % 53 === 0) return 'xəstə';
  if (seed % 89 === 0) return 'ezamiyyət';
  return 'iştirak edir';
}

// The family situation of a sample cadet: most families are full, some incomplete, a few cadets
// have no parents; a few live in a relative's care, some of them with both parents alive.
const GUARDIAN_ORDER = ['emi', 'dayi', 'xala', 'bibi', 'nene', 'baba', 'qardas', 'baci'];
function familyFor(id: number) {
  const bucket = (id * 53 + 7) % 100;
  const status = bucket < 78 ? 'tam' : bucket < 86 ? 'ata-yoxdur' : bucket < 89 ? 'ana-yoxdur' : bucket < 96 ? 'ayri' : bucket < 97 ? 'valideynsiz' : 'tam';
  const inCare = status === 'valideynsiz' || (id * 31 + 5) % 100 < 3;
  const note = status === 'ata-yoxdur' ? (id % 2 ? 'Atası vəfat edib' : 'Atası ailədən ayrılıb')
    : status === 'ana-yoxdur' ? 'Anası vəfat edib'
      : inCare && status === 'tam' ? 'Valideynləri xaricdə işləyir' : '';
  return { status, guardian: inCare ? GUARDIAN_ORDER[id % GUARDIAN_ORDER.length] : '', note, updatedAt: SEED_TIME, updatedBy: 'AZ00001' };
}

// Deterministic UUID-shaped ids: the API validates record ids as UUIDs.
function seqId(group: string, n: number) {
  return `00000000-0000-4000-${group}-${String(n).padStart(12, '0')}`;
}

function fullName(account: JsonRecord) {
  return `${account.name} ${account.surname}`;
}

// The lessons the demo adds to the timetable (the extra seminars of the demo subject, today's seminar
// and joined lecture) carry an MTP topic number like the real ones: the topic of the platoon's last
// timetable lesson of that kind and subject before the day (a topic runs over several seminars),
// else of its next one. Also run on a demo saved before the added lessons had numbers. Returns
// whether anything changed.
const ADDED_LESSON_TOPIC = /(əlavə mövzu|bu günün mövzusu)/u;
const MTP_TOPIC = /^Mövzu\s/u;

export function numberAddedLessonTopics(schedule: JsonRecord[]) {
  const lecture = (lesson: JsonRecord) => lesson.lessonKind === 'lecture' || lesson.kind === 'm';
  let changed = false;
  for (const lesson of schedule) {
    if (!ADDED_LESSON_TOPIC.test(String(lesson.topic || ''))) continue;
    const same = schedule
      .filter((item) => item.course === lesson.course && item.team === lesson.team && item.subject === lesson.subject && lecture(item) === lecture(lesson) && MTP_TOPIC.test(String(item.topic || '')))
      .sort((left, right) => String(left.date).localeCompare(String(right.date)));
    const before = same.filter((item) => String(item.date) <= String(lesson.date)).pop();
    const topic = (before || same.find((item) => String(item.date) > String(lesson.date)))?.topic || 'Mövzu 1';
    lesson.topic = topic;
    changed = true;
  }
  return changed;
}

// Complete blank journals of every teacher through today. Existing records and partial drafts
// stay as saved. Today's generated records remain editable; future lessons stay empty.
export function completeDemoTeacherJournals(state: JsonRecord, today = bakuToday()) {
  if (!Array.isArray(state.schedule) || !Array.isArray(state.students)) return 0;
  const teacherState = { teachers: state.teachers || {} };
  const demoTeacher = Object.values(teacherState.teachers).find((value) => (value as JsonRecord).username === 'AZ00006') as JsonRecord | undefined;
  const studentsById = new Map<number, JsonRecord>(state.students.map((student: JsonRecord) => [Number(student.id), student]));
  const studentsByTeam = new Map<string, JsonRecord[]>();
  for (const student of state.students) {
    const key = `${student.course}|${student.team}`;
    studentsByTeam.set(key, [...(studentsByTeam.get(key) || []), student]);
  }
  let changed = 0;
  const subject = 'Hüquq nəzəriyyəsi';
  if (demoTeacher && studentsByTeam.has('1|1') && !state.schedule.some((lesson: JsonRecord) => teachersOfScheduleRow(teacherState, lesson).some((teacher) => teacher.id === demoTeacher.id) && lesson.date === today && Number(lesson.course) === 1 && Number(lesson.team) === 1 && lesson.subject === subject && normalizeLessonKind(lesson.lessonKind) !== 'lecture')) {
    const busy = new Set(state.schedule.filter((lesson: JsonRecord) => lesson.date === today && Number(lesson.course) === 1 && Number(lesson.team) === 1).map((lesson: JsonRecord) => lesson.startTime));
    const pair = academy.pairTimes.find(([start]) => !busy.has(start)) || academy.pairTimes[academy.pairTimes.length - 1];
    state.schedule.push({ id: seqId('8200', Number(today.replace(/-/g, ''))), date: today, course: 1, team: 1, subject, teacher: `${demoTeacher.name} ${demoTeacher.surname}`, teacherIds: [demoTeacher.id], startTime: pair[0], endTime: pair[1], room: 'K1-T01', lessonKind: 'seminar', topic: `${subject}: bu günün mövzusu (seminar)`, createdById: 'teacher-admin-1', createdByUsername: 'AZ00001', createdAt: `${today}T05:00:00Z` });
    changed++;
  }
  const keyOf = (course: unknown, team: unknown, subject: unknown, date: unknown, kind: unknown) => JSON.stringify([Number(course), Number(team), subject, String(date).slice(0, 10), normalizeLessonKind(kind) || 'seminar']);
  const days = new Map<string, JsonRecord>();
  for (const lesson of state.schedule) {
    if (!lesson.date || lesson.date > today) continue;
    days.set(keyOf(lesson.course, lesson.team, lesson.subject, lesson.date, lesson.lessonKind), lesson);
  }
  const occupied = new Set<string>();
  for (const name of ['grades', 'attendance']) {
    if (!Array.isArray(state[name])) state[name] = [];
    for (const record of state[name]) {
      if (record.note?.entryType === 'free-work') continue;
      const student = studentsById.get(Number(record.studentId));
      const key = keyOf(record.courseId ?? student?.course, record.teamId ?? student?.team, record.subject, record.date, record.lessonType ?? record.note?.lessonType);
      if (days.has(key)) occupied.add(key);
    }
  }
  const typeOf = { lecture: 'Mühazirə', seminar: 'Seminar', practice: 'Təcrübə', kollokvium: 'Kollokvium' };
  for (const [key, day] of days) {
    if (occupied.has(key)) continue;
    const teacher = teachersOfScheduleRow(teacherState, day)[0];
    if (!teacher) continue;
    const students = studentsByTeam.get(`${day.course}|${day.team}`) || [];
    if (!students.length) continue;
    const kind = normalizeLessonKind(day.lessonKind) || 'seminar';
    const lessonType = typeOf[kind];
    const locked = day.date < addDays(today, -7) ? { submittedAt: `${day.date}T15:00:00Z`, lockedAt: `${day.date}T15:00:00Z` } : {};
    const base = { subject: day.subject, date: day.date, courseId: String(day.course), teamId: String(day.team), createdById: teacher.id, createdAt: `${day.date}T14:00:00Z`, ...locked };
    for (const student of students) {
      const seed = Number(student.id) * 31 + Number(day.date.replace(/-/g, '')) % 997 + day.subject.length * 7;
      const profile = profileFor(Number(student.id));
      const status = attendanceStatus(profile, seed);
      state.attendance.push({ ...base, id: crypto.randomUUID(), studentId: student.id, status, lessonType });
      if (kind === 'lecture' || status !== 'iştirak edir' || (kind !== 'kollokvium' && seed % 100 >= 80)) continue;
      state.grades.push({ ...base, id: crypto.randomUUID(), studentId: student.id, grade: Math.min(10, Math.max(1, gradeFor(profile, seed) + gradingBias(teacher.id))), note: { ...locked, lessonType } });
    }
    changed++;
  }
  return changed;
}

export function buildDemoState(today = bakuToday()) {
  // Cost 4 keeps the first demo start fast; the real backend hashes with cost 10.
  const passwordFor = (username: string) =>
    (DEMO_ACCOUNTS.find((account) => account.username === username) || DEMO_ACCOUNTS[DEMO_ACCOUNTS.length - 1]).password;
  const hashes = new Map<string, string>();
  const hashFor = (password: string) => {
    if (!hashes.has(password)) hashes.set(password, bcrypt.hashSync(password, 4));
    return hashes.get(password) as string;
  };
  const teachers: Record<string, JsonRecord> = {};
  // The day each account last signed in, counted back from the demo's first start: most in the last
  // week, every ninth never, every thirteenth over a month ago, so the account list has all kinds.
  const signedIn = (index: number) => {
    if (index % 9 === 8) return {};
    const daysAgo = index % 13 === 12 ? 35 + (index % 20) : index % 7;
    return { lastLoginAt: new Date(Date.now() - daysAgo * 86400000 - (index % 5) * 3600000).toISOString() };
  };
  for (const [index, account] of teacherAccounts.entries()) {
    teachers[account.id] = {
      ...signedIn(index),
      assignedCourses: [],
      assignedSubjectIds: [],
      isAdmin: false,
      isInspector: false,
      academicDegree: '',
      ...account,
      password: hashFor(passwordFor(account.username)),
      authVersion: 1,
      createdAt: '2024-09-01T08:00:00Z',
      updatedAt: SEED_TIME,
    };
  }

  const students: JsonRecord[] = [];
  const studentsByTeam = new Map<string, JsonRecord[]>();
  let studentId = 1;
  for (let course = 1; course <= 4; course += 1) {
    const sizes = teamSizes(CADETS_PER_COURSE[course]);
    for (const team of teamsByCourse[course]) {
      const platoon: JsonRecord[] = [];
      for (let index = 0; index < sizes[team - 1]; index += 1) {
        const isFirstDemoStudent = course === 1 && team === 1 && index === 0;
        const id = studentId++;
        const student = {
          id,
          name: isFirstDemoStudent ? 'Tural' : firstNames[(index + course * 3 + team) % firstNames.length],
          surname: isFirstDemoStudent ? 'Rzayev' : surnames[(index * 5 + course + team * 2) % surnames.length],
          course,
          team,
          kafedra: course <= 2 ? 'Bakalavr hazırlığı' : 'İxtisas hazırlığı',
          // Card numbers are "AZ" and five digits: AZ10001, AZ10002, ...
          studentNumber: `AZ${10000 + id}`,
          phone: `+994 55 ${420 + course} ${String(team * 100 + index).padStart(3, '0')} ${String(10 + (id % 90)).padStart(2, '0')}`,
          family: familyFor(id),
          createdAt: `${2026 - course}-09-01T08:00:00Z`,
          updatedAt: SEED_TIME,
        };
        students.push(student);
        platoon.push(student);
      }
      studentsByTeam.set(`${course}-${team}`, platoon);
    }
  }

  // The timetable: one entry per platoon and pair, as the journal reads it.
  const schedule: JsonRecord[] = academy.lessons.map(([offset, course, team, pair, subjectIndex, teacherIndex, coTeacherIndex, roomIndex, kind, topicIndex], index) => {
    const subject = academy.subjects[subjectIndex][0];
    const names = [academy.teachers[teacherIndex][0], ...(coTeacherIndex >= 0 ? [academy.teachers[coTeacherIndex][0]] : [])];
    const [startTime, endTime] = academy.pairTimes[pair - 1];
    return {
      id: seqId('8000', index + 1),
      date: addDays(academy.firstDate, offset),
      course,
      team,
      subject,
      // The MTP's topic, as the schedule placed it ("Mövzu 3.1", "Kollokvium 1/2").
      topic: academy.topics[topicIndex],
      // Co-taught lessons name both teachers, as the schedule upload does.
      teacher: names.join(' / '),
      startTime,
      endTime,
      room: academy.rooms[roomIndex],
      createdById: 'teacher-admin-1',
      createdByUsername: 'AZ00001',
      createdAt: SEED_TIME,
      updatedAt: SEED_TIME,
      kind,
    };
  });

  // The presentation includes today's records too; they remain editable for demonstrating entry.
  const lockedBefore = addDays(today, -7);
  const demoTeacher = scheduleTeachers[0];
  const colleague = scheduleTeachers[1];
  // Whatever the day the demo is opened, the demo teacher has a seminar with the 1st course's 1st
  // platoon today, so there is always a journal to fill in. A lecture that day does not count: it
  // keeps attendance only, and the seminar is added beside it.
  const DEMO_SUBJECT = 'Hüquq nəzəriyyəsi';
  if (!schedule.some((lesson) => lesson.date === today && lesson.course === 1 && lesson.team === 1 && lesson.subject === DEMO_SUBJECT && lesson.teacher === fullName(demoTeacher) && lesson.kind !== 'm')) {
    const busy = new Set(schedule.filter((lesson) => lesson.date === today && lesson.course === 1 && lesson.team === 1).map((lesson) => lesson.startTime));
    const pair = academy.pairTimes.find(([start]) => !busy.has(start)) || academy.pairTimes[academy.pairTimes.length - 1];
    schedule.push({
      id: seqId('8200', 1),
      date: today,
      course: 1,
      team: 1,
      subject: DEMO_SUBJECT,
      topic: `${DEMO_SUBJECT}: bu günün mövzusu (seminar)`,
      teacher: fullName(demoTeacher),
      startTime: pair[0],
      endTime: pair[1],
      room: 'K1-T01',
      createdById: 'teacher-admin-1',
      createdByUsername: 'AZ00001',
      createdAt: SEED_TIME,
      updatedAt: SEED_TIME,
      kind: 's',
    });
  }
  // Ten more held seminars of the demo subject with the 1st platoon, so its journal looks like a
  // real one in a presentation, on weekdays without a lesson of the subject, in a free pair.
  const EXTRA_SEMINARS = 10;
  // A day with only a lecture of the subject can take a seminar too (each keeps its own journal).
  const demoSubjectDays = new Set(schedule.filter((lesson) => lesson.course === 1 && lesson.team === 1 && lesson.subject === DEMO_SUBJECT && lesson.kind !== 'm').map((lesson) => lesson.date));
  const extraDays: string[] = [];
  for (let day = addDays(today, -15); day >= academy.firstDate && extraDays.length < EXTRA_SEMINARS; day = addDays(day, -1)) {
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6 || demoSubjectDays.has(day)) continue;
    const busyPairs = new Set(schedule.filter((lesson) => lesson.date === day && lesson.course === 1 && lesson.team === 1).map((lesson) => lesson.startTime));
    if (academy.pairTimes.every(([start]) => busyPairs.has(start))) continue;
    extraDays.push(day);
    demoSubjectDays.add(day);
  }
  extraDays.forEach((day, index) => {
    const busy = new Set(schedule.filter((lesson) => lesson.date === day && lesson.course === 1 && lesson.team === 1).map((lesson) => lesson.startTime));
    const pair = academy.pairTimes.find(([start]) => !busy.has(start));
    if (!pair) return;
    schedule.push({
      id: seqId('8400', index + 1),
      date: day,
      course: 1,
      team: 1,
      subject: DEMO_SUBJECT,
      topic: `${DEMO_SUBJECT}: seminar (${ordinal(index + 1)} əlavə mövzu)`,
      teacher: fullName(demoTeacher),
      startTime: pair[0],
      endTime: pair[1],
      room: 'K1-T01',
      createdById: 'teacher-admin-1',
      createdByUsername: 'AZ00001',
      createdAt: SEED_TIME,
      updatedAt: SEED_TIME,
      kind: 's',
    });
  });

  // The colleague reads a lecture to four platoons of the 1st course today: the joined lecture
  // journal (attendance only, every platoon on one page) can always be shown.
  const LECTURE_TEAMS = [13, 14, 15, 16];
  const joinedToday = schedule.filter((lesson) => lesson.date === today && lesson.course === 1 && lesson.subject === DEMO_SUBJECT && lesson.kind === 'm' && lesson.teacher === fullName(colleague));
  if (new Set(joinedToday.map((lesson) => lesson.team)).size < 2) {
    const busy = new Set(schedule.filter((lesson) => lesson.date === today && lesson.course === 1 && LECTURE_TEAMS.includes(Number(lesson.team))).map((lesson) => lesson.startTime));
    const pair = academy.pairTimes.find(([start]) => !busy.has(start)) || academy.pairTimes[academy.pairTimes.length - 1];
    LECTURE_TEAMS.forEach((team, index) => schedule.push({
      id: seqId('8300', index + 1),
      date: today,
      course: 1,
      team,
      subject: DEMO_SUBJECT,
      topic: `${DEMO_SUBJECT}: bu günün mövzusu (mühazirə)`,
      teacher: fullName(colleague),
      startTime: pair[0],
      endTime: pair[1],
      room: 'Akt zalı',
      createdById: 'teacher-admin-1',
      createdByUsername: 'AZ00001',
      createdAt: SEED_TIME,
      updatedAt: SEED_TIME,
      kind: 'm',
    }));
  }
  const dayKey = (lesson: JsonRecord) => `${lesson.course}-${lesson.team}-${lesson.subject}-${lesson.date}`;

  // One journal day per platoon, subject, date and lesson kind: a lecture's attendance is its own
  // record, and a seminar and a kollokvium of the same day are separate cells the backend fills and
  // warns about separately, so each gets its records.
  type JournalDay = { course: number; team: number; subject: string; date: string; kind: LessonKind; teacher: JsonRecord };
  const journalDays = new Map<string, JournalDay>();
  for (const lesson of schedule) {
    if (lesson.date > today) continue;
    const key = `${dayKey(lesson)}|${lesson.kind}`;
    if (journalDays.has(key)) continue;
    const teacher = teacherByName.get(String(lesson.teacher).split(' / ')[0]) || demoTeacher;
    journalDays.set(key, { course: lesson.course, team: lesson.team, subject: lesson.subject, date: lesson.date, kind: lesson.kind, teacher });
  }

  const grades: JsonRecord[] = [];
  const attendance: JsonRecord[] = [];
  const examResults: JsonRecord[] = [];
  let gradeSeq = 0;
  let attendanceSeq = 0;
  // Per platoon and subject: the journal days so far and who teaches it (for free work and exams).
  const teamSubjectDays = new Map<string, JournalDay[]>();
  for (const day of journalDays.values()) {
    const key = `${day.course}-${day.team}-${day.subject}`;
    teamSubjectDays.set(key, [...(teamSubjectDays.get(key) || []), day]);
    // The author is resolved from createdById; the generated records leave out the name copies
    // (and updatedAt) to keep the demo state small enough to save quickly after every change.
    const author = { createdById: day.teacher.id };
    const locked = day.date < lockedBefore ? { submittedAt: `${day.date}T15:00:00Z`, lockedAt: `${day.date}T15:00:00Z` } : {};
    const kollokvium = day.kind === 'k';
    for (const student of studentsByTeam.get(`${day.course}-${day.team}`) || []) {
      const profile = profileFor(student.id);
      const seed = student.id * 31 + Number(day.date.replace(/-/g, '')) % 997 + day.subject.length * 7;
      const status = attendanceStatus(profile, seed);
      attendance.push({
        id: seqId('b000', ++attendanceSeq),
        studentId: student.id,
        status,
        subject: day.subject,
        date: day.date,
        courseId: String(day.course),
        teamId: String(day.team),
        ...author,
        lessonType: ATTENDANCE_LESSON_TYPE[day.kind],
        createdAt: `${day.date}T14:00:00Z`,
      });
      // Most present cadets get a mark at a seminar, everyone at a kollokvium; a lecture's journal
      // keeps attendance only.
      const markShare = kollokvium ? 100 : day.kind === 'm' ? 0 : 80;
      if (status !== 'iştirak edir' || seed % 100 >= markShare) continue;
      // The kind on the note keeps a seminar's grade apart from a kollokvium's of the same day.
      const note = { ...locked, lessonType: ATTENDANCE_LESSON_TYPE[day.kind] };
      grades.push({
        id: seqId('9000', ++gradeSeq),
        studentId: student.id,
        grade: Math.min(10, Math.max(1, gradeFor(profile, seed) + gradingBias(day.teacher.id))),
        subject: day.subject,
        date: day.date,
        courseId: String(day.course),
        teamId: String(day.team),
        ...author,
        ...locked,
        note,
        createdAt: `${day.date}T14:00:00Z`,
      });
    }
  }

  // Free work after the second seminar of a subject, and the first midterm check of the calendar
  // for subjects that have one.
  let freeWorkSeq = 0;
  for (const [key, days] of teamSubjectDays) {
    const workDays = days.filter((day) => day.kind !== 'm').sort((a, b) => a.date.localeCompare(b.date));
    if (workDays.length < 2) continue;
    const { course, team, subject } = workDays[0];
    const teacher = workDays[workDays.length - 1].teacher;
    const author = { createdById: teacher.id };
    const freeWorkDate = workDays[1].date;
    const midtermDay = (MIDTERM_DAYS[course] || []).find((date) => date < today && date >= workDays[0].date);
    const scheme = schemeFor(subject);
    for (const student of studentsByTeam.get(`${course}-${team}`) || []) {
      const profile = profileFor(student.id);
      const answers = freeWorkAnswers(profile, student.id + key.length);
      const totalScore = answers.reduce<number>((sum, value) => sum + value, 0);
      grades.push({
        id: seqId('a000', ++freeWorkSeq),
        studentId: student.id,
        grade: totalScore,
        subject,
        date: freeWorkDate,
        courseId: String(course),
        teamId: String(team),
        ...author,
        note: { entryType: 'free-work', answers, totalScore },
        createdAt: `${freeWorkDate}T14:00:00Z`,
      });
      if (midtermDay && scheme.midterms.length) {
        examResults.push({
          id: seqId('e000', freeWorkSeq),
          type: 'midterm',
          sequence: 1,
          semester: '2026-2',
          studentId: student.id,
          subject,
          course,
          team,
          score: examPoints(profile, scheme.midterms[0], student.id * 13 + subject.length * 7),
          maxScore: scheme.midterms[0],
          date: midtermDay,
          source: 'manual',
          createdAt: `${midtermDay}T15:00:00Z`,
          createdById: 'teacher-admin-1',
          updatedAt: `${midtermDay}T15:00:00Z`,
          updatedById: 'teacher-admin-1',
          updatedByName: 'Canpolad Daanov',
        });
      }
    }
  }

  const examConfigs = subjects.map((subject) => {
    const scheme = schemeFor(subject.name);
    return {
      subjectId: subject.id,
      subject: subject.name,
      midterms: scheme.midterms,
      coefficient: scheme.coefficient,
      freeWorkMax: scheme.freeWorkMax,
      updatedAt: SEED_TIME,
      updatedById: 'teacher-admin-1',
      updatedByName: 'Canpolad Daanov',
    };
  });

  // Graduates keep the grades of all four courses in their academic archive.
  const archivedStudents: JsonRecord[] = [];
  const archiveSubjects = ['Hüquq nəzəriyyəsi', 'Cinayət hüququ-1', 'Kriminalistika-1', 'Kriminologiya'];
  for (const graduationYear of [2025, 2024, 2023, 2022]) {
    for (let index = 0; index < 18; index += 1) {
      const id = 2000 + archivedStudents.length + 1;
      const team = (index % 7) + 1;
      const archiveGrades = archiveSubjects.flatMap((subject, subjectIndex) =>
        [1, 2, 3, 4].flatMap((course) =>
          [0, 1].map((gradeIndex) => ({
            id: seqId('c000', id * 100 + subjectIndex * 10 + course * 2 + gradeIndex),
            studentId: id,
            subject,
            grade: 6 + ((id + subjectIndex + course + gradeIndex) % 5),
            date: `${graduationYear - 5 + course}-${String(3 + gradeIndex * 2).padStart(2, '0')}-15`,
            courseId: String(course),
            teamId: String(team),
            teacherName: fullName(scheduleTeachers[(subjectIndex * 7) % scheduleTeachers.length]),
          }))
        )
      );
      const archiveAttendance = Array.from({ length: 40 }, (_, attendanceIndex) => ({
        id: seqId('d000', id * 100 + attendanceIndex),
        studentId: id,
        subject: archiveSubjects[attendanceIndex % archiveSubjects.length],
        status: attendanceStatus('good', id + attendanceIndex),
        date: `${graduationYear - 1}-${String(2 + (attendanceIndex % 10)).padStart(2, '0')}-${String(1 + (attendanceIndex % 25)).padStart(2, '0')}`,
        courseId: '4',
        teamId: String(team),
      }));
      archivedStudents.push({
        id,
        archiveId: `arc-${id}`,
        name: graduationYear === 2025 && index === 0 ? 'Anar' : firstNames[(index + graduationYear) % firstNames.length],
        surname: graduationYear === 2025 && index === 0 ? 'Kərimov' : surnames[(index * 3 + graduationYear) % surnames.length],
        course: 4,
        team,
        kafedra: 'İxtisas hazırlığı',
        studentNumber: `AZ${50001 + archivedStudents.length}`,
        phone: `+994 50 777 ${String(index + 10).padStart(2, '0')} ${String(graduationYear).slice(-2)}`,
        graduationYear,
        archivedAt: `${graduationYear}-07-10T10:00:00Z`,
        archiveReason: 'graduated',
        createdAt: `${graduationYear - 4}-09-01T08:00:00Z`,
        updatedAt: `${graduationYear}-07-10T10:00:00Z`,
        academicArchive: { grades: archiveGrades, attendance: archiveAttendance },
      });
    }
  }

  // Requests: a pending grade correction, an approved one, and a pending replacement that has
  // already handed one of the colleague's next lessons to a teacher of the same kafedra.
  const requests: JsonRecord[] = [];
  const pastDemoSeminar = [...journalDays.values()].filter((day) => day.teacher.id === demoTeacher.id && day.kind !== 'm').sort((a, b) => a.date.localeCompare(b.date))[0];
  if (pastDemoSeminar) {
    requests.push({ id: 1003, teacherName: fullName(demoTeacher), createdById: demoTeacher.id, createdByUsername: demoTeacher.username, course: `${ordinal(pastDemoSeminar.course)} kurs`, team: `Taqım ${pastDemoSeminar.team}`, subject: pastDemoSeminar.subject, date: pastDemoSeminar.date, message: 'Davamiyyət qeydinə düzəliş üçün jurnalın açılması.', createdAt: `${pastDemoSeminar.date}T16:10:00Z`, status: 'Tesdiqlendi', requestType: 'grade-edit', unlockedGradeCount: 0, resolvedAt: `${pastDemoSeminar.date}T18:00:00Z`, resolvedById: `teacher-inspector-${pastDemoSeminar.course}`, resolvedByUsername: `AZ0000${pastDemoSeminar.course + 1}` });
  }
  const otherDay = [...journalDays.values()].find((day) => day.course === 2 && day.kind === 's' && day.date >= addDays(today, -6));
  if (otherDay) {
    requests.push({ id: 1001, teacherName: fullName(otherDay.teacher), createdById: otherDay.teacher.id, createdByUsername: otherDay.teacher.username, course: `${ordinal(otherDay.course)} kurs`, team: `Taqım ${otherDay.team}`, subject: otherDay.subject, date: otherDay.date, message: '2 kursantın qiymətində texniki düzəliş tələb olunur.', createdAt: `${otherDay.date}T16:15:00Z`, status: 'Gozlemede', requestType: 'grade-edit' });
  }
  const substitute = scheduleTeachers.find((teacher) => teacher.id !== colleague.id && teacher.id !== demoTeacher.id && teacher.kafedra === colleague.kafedra);
  const handedLesson = schedule.find((lesson) => lesson.teacher === fullName(colleague) && lesson.date > today);
  if (substitute && handedLesson) {
    requests.push({ id: 1002, teacherName: fullName(colleague), createdById: colleague.id, createdByUsername: colleague.username, course: `${ordinal(handedLesson.course)} kurs`, team: `Taqım ${handedLesson.team}`, subject: handedLesson.subject, date: handedLesson.date, lessonId: handedLesson.id, message: `Ezamiyyətlə əlaqədar dərsin ${fullName(substitute)} tərəfindən keçirilməsi xahiş olunur.`, createdAt: `${today}T07:40:00Z`, status: 'Gozlemede', requestType: 'replacement-teacher', targetTeacherUsername: substitute.username, targetTeacherName: fullName(substitute) });
    // As the backend does on creation: the substitute takes this one lesson at once.
    handedLesson.replacedTeacher = handedLesson.teacher;
    handedLesson.replacementRequestId = '1002';
    handedLesson.teacher = `${fullName(substitute)} (${fullName(colleague)} əvəzinə)`;
  }
  // The journal reads the kind of each lesson: a lecture keeps attendance of the joined platoons.
  for (const lesson of schedule) {
    lesson.lessonKind = SCHEDULE_LESSON_KIND[lesson.kind as LessonKind];
    delete lesson.kind;
  }
  numberAddedLessonTopics(schedule);

  // A few recent actions, so the leadership's audit log and the home page are not empty in the demo.
  const actor = (id: string, username: string, name: string, role: 'admin' | 'inspector' | 'teacher' | null) => ({ actorId: id || null, actorUsername: username, actorName: name, actorRole: role });
  const leader = actor('teacher-admin-1', 'AZ00001', 'Daanov Canpolad', 'admin');
  const inspectorOne = actor('teacher-inspector-1', 'AZ00002', 'Əliyeva Nigar', 'inspector');
  const teacherOne = actor(demoTeacher.id, demoTeacher.username, `${demoTeacher.surname} ${demoTeacher.name}`, 'teacher');
  const entry = (n: number, at: string, who: ReturnType<typeof actor>, category: string, action: string, target: string, method: string, path: string, changes: Array<{ field: string; before: string; after: string }> = [], details: Array<{ label: string; value: string }> = []) => ({
    id: seqId('f000', n), at, ...who, category, action, target, method, path, status: 200, changes, details,
  });
  const yesterday = addDays(today, -1);
  const twoDaysAgo = addDays(today, -2);
  const demoSubject = pastDemoSeminar?.subject || 'Hüquq nəzəriyyəsi';
  const auditLog = [
    entry(1, `${twoDaysAgo}T08:52:11Z`, teacherOne, 'Giriş', 'Sistemə daxil oldu', '', 'POST', '/api/auth/login'),
    entry(2, `${twoDaysAgo}T09:58:40Z`, teacherOne, 'Qiymətlər', 'Qiymət yazıldı', `Rzayev Tural (AZ10001, 1/1) · ${demoSubject} · ${twoDaysAgo}`, 'POST', '/api/grades', [], [{ label: 'Qiymət', value: '9' }]),
    entry(3, `${twoDaysAgo}T10:05:02Z`, teacherOne, 'Davamiyyət', 'Davamiyyət qeyd edildi', `Abbasov Sadiq (AZ10022, 1/1) · ${demoSubject} · ${twoDaysAgo}`, 'POST', '/api/attendance', [], [{ label: 'Status', value: 'qayıb' }]),
    entry(4, `${twoDaysAgo}T14:31:19Z`, inspectorOne, 'İmtahanlar', 'İmtahan nəticələri saxlanıldı', `${demoSubject} · 1-ci aralıq imtahan · 1/1`, 'PUT', '/api/exams/results',
      [{ field: 'Rzayev Tural (AZ10001, 1/1)', before: '—', after: '12' }, { field: 'Abbasov Sadiq (AZ10022, 1/1)', before: '—', after: '9.5' }],
      [{ label: 'Mənbə', value: 'fayldan idxal' }, { label: 'Nəticə sayı', value: '24' }]),
    entry(5, `${yesterday}T07:12:45Z`, actor('', '', '', null), 'Giriş', 'Uğursuz giriş cəhdi', 'Pasport ID: AZ00009', 'POST', '/api/auth/login'),
    entry(6, `${yesterday}T09:20:03Z`, leader, 'Giriş', 'Sistemə daxil oldu', '', 'POST', '/api/auth/login'),
    entry(7, `${yesterday}T09:24:37Z`, inspectorOne, 'Sorğular', 'Sorğu: Təsdiqləndi', `${fullName(demoTeacher)} · ${demoSubject} · 1-ci kurs · Taqım 1`, 'PUT', '/api/requests/1003', [{ field: 'Status', before: 'Gözləmədə', after: 'Təsdiqləndi' }]),
    entry(8, `${yesterday}T11:02:58Z`, inspectorOne, 'Kursantlar', 'Kursant məlumatları dəyişdirildi', 'Babayev Elmar (AZ10197, 1/8)', 'PUT', '/api/students/197', [{ field: 'Telefon', before: '+994 55 421 801 17', after: '+994 50 312 44 87' }]),
    entry(9, `${yesterday}T12:40:16Z`, leader, 'İmtahanlar', 'Qiymətləndirmə sxemi dəyişdirildi', 'Azərbaycan tarixi', 'PUT', `/api/exams/configs/${subjectIdByName.get('Azərbaycan tarixi') || 's-1'}`, [{ field: 'Aralıq imtahanlar', before: '25', after: '10, 15' }, { field: 'Əmsal', before: '1.5', after: '1.5' }]),
    entry(10, `${yesterday}T13:15:30Z`, leader, 'Kursantlar', 'Kursantlar fayldan idxal edildi', '1-ci kurs, 22-ci taqım', 'POST', '/api/students/import', [], [{ label: 'Kursant sayı', value: '25' }]),
  ];

  return {
    auditLog,
    clubs: buildDemoClubs(students),
    rooms: academy.roomInfo.map(([name, title, kind, capacity]) => ({ name, title, kind, capacity })),
    calendarEvents: academy.calendar.map(([start, end, name, courses, kind, blocks]) => ({ start, end, name, courses: coursesOf(courses), kind, blocksLessons: blocks === 1 })),
    teachers,
    students,
    archivedStudents,
    subjects,
    kafedras,
    grades,
    attendance,
    schedule,
    requests,
    studentNotes: [
      { id: 'note-1', studentId: 1, note: 'Nizam-intizam və tədris göstəriciləri yüksəkdir.', createdById: 'teacher-admin-1', createdByUsername: 'AZ00001', createdAt: '2026-06-18T10:00:00Z', updatedAt: '2026-06-18T10:00:00Z' },
    ],
    aiReports: [],
    revokedTokens: [],
    deletedArchive: [],
    deletedSubjectKeys: [],
    examConfigs,
    examResults,
    courseLifecycle: {
      maxCourse: 4,
      promotionMonth: 8,
      promotionDay: 30,
      // This year's promotion is done, so the demo data does not move a course up on first open.
      lastPromotionYear: new Date().getFullYear(),
      teamsByCourse: Object.fromEntries([1, 2, 3, 4].map((course) => [String(course), [...teamsByCourse[course]]])),
      removedTeamsByCourse: {},
    },
  };
}

// The academy's clubs (dərnəklər) and extracurricular courses: each takes cadets of some courses,
// has entry conditions and checks practical knowledge and skills. The last two are paused.
const DEMO_CLUBS: Array<{
  name: string; description: string; courses: number[]; capacity: number; members: number; active: boolean;
  requirements: string[]; skills: string[]; meetingTime: string;
}> = [
  {
    name: 'Analitik kurs', courses: [3, 4], capacity: 20, members: 17, active: true, meetingTime: 'Çərşənbə axşamı, 16:00–17:30',
    description: 'Cinayətkarlıq məlumatlarının təhlili, risk xəritələri və analitik arayışların hazırlanması.',
    requirements: ['Semestr üzrə orta bal 70-dən yuxarı', 'İntizam tənbehi olmamalıdır', 'Məntiqi təfəkkür testindən keçmək'],
    skills: ['Statistik məlumatların təhlili', 'Analitik arayışın tərtibi', 'Cədvəllər və qrafiklərlə iş'],
  },
  {
    name: 'Polis sahə rəisi dərnəyi', courses: [2, 3, 4], capacity: 25, members: 21, active: true, meetingTime: 'Çərşənbə, 16:00–17:30',
    description: 'Sahə rəisinin gündəlik işi: əhali ilə iş, profilaktika və hüquqpozmaların qarşısının alınması.',
    requirements: ['Semestr üzrə orta bal 60-dan yuxarı', 'Ünsiyyət bacarığı üzrə müsahibə', 'Fiziki hazırlıq normativlərinin yerinə yetirilməsi'],
    skills: ['Vətəndaş müraciətinin qəbulu və qeydiyyatı', 'Profilaktik söhbətin aparılması', 'İnzibati xəta protokolunun tərtibi'],
  },
  {
    name: 'Əməliyyat müvəkkili dərnəyi', courses: [3, 4], capacity: 20, members: 14, active: true, meetingTime: 'Cümə axşamı, 16:00–17:30',
    description: 'Əməliyyat-axtarış fəaliyyətinin əsasları və praktiki tapşırıqlar.',
    requirements: ['Semestr üzrə orta bal 70-dən yuxarı', 'Psixoloji testdən keçmək', 'Müsahibə'],
    skills: ['Müşahidə və məlumatın toplanması', 'Şifahi portretin tərtibi', 'Əməliyyat sənədlərinin hazırlanması'],
  },
  {
    name: 'İnspektor-kriminalist kursu', courses: [2, 3], capacity: 18, members: 18, active: true, meetingTime: 'Cümə, 15:30–17:00',
    description: 'Hadisə yerinə baxış, izlərin aşkarlanması, götürülməsi və qablaşdırılması.',
    requirements: ['Kriminalistika üzrə orta qiymət 7-dən yuxarı', 'Praktiki tapşırıq: hadisə yerinə baxış', 'Diqqət və dəqiqlik testi'],
    skills: ['Barmaq izlərinin aşkarlanması və götürülməsi', 'Hadisə yerinin foto-qeydiyyatı', 'Əşyayi sübutların qablaşdırılması'],
  },
  {
    name: 'Gənc müstəntiq dərnəyi', courses: [3, 4], capacity: 22, members: 16, active: true, meetingTime: 'Bazar ertəsi, 16:00–17:30',
    description: 'İstintaq hərəkətlərinin aparılması və cinayət işi materiallarının hazırlanması.',
    requirements: ['Cinayət prosesi üzrə orta qiymət 7-dən yuxarı', 'Yazılı tapşırıq: dindirmə protokolu', 'Müsahibə'],
    skills: ['Dindirmə protokolunun tərtibi', 'İstintaq hərəkətinin planlaşdırılması', 'Sübutların qiymətləndirilməsi'],
  },
  {
    name: 'Kiber klub', courses: [1, 2, 3, 4], capacity: 15, members: 12, active: true, meetingTime: 'Şənbə, 11:00–12:30',
    description: 'Kibercinayətkarlıq, rəqəmsal sübutlar və informasiya təhlükəsizliyi.',
    requirements: ['İnformatika üzrə ilkin test', 'Semestr üzrə orta bal 65-dən yuxarı', 'Praktiki tapşırıq: rəqəmsal izlərin tapılması'],
    skills: ['Rəqəmsal izlərin toplanması', 'Açıq mənbələrdə araşdırma (OSINT)', 'İnformasiya təhlükəsizliyinin əsasları'],
  },
  {
    name: 'Vətənpərvər kursant dərnəyi', courses: [1, 2], capacity: 40, members: 9, active: false, meetingTime: 'Ayda bir dəfə, şənbə',
    description: 'Hərbi-vətənpərvərlik tədbirləri, tarixi yaddaş və ictimai fəaliyyət.',
    requirements: ['İntizam tənbehi olmamalıdır'],
    skills: ['Tədbirlərin təşkili', 'Çıxış və təqdimat bacarığı'],
  },
  {
    name: 'Dil hazırlığı dərnəyi', courses: [1, 2, 3, 4], capacity: 30, members: 0, active: false, meetingTime: '',
    description: 'İngilis dili üzrə peşə terminologiyası və danışıq praktikası.',
    requirements: ['İngilis dili üzrə səviyyə testi (A2 və yuxarı)'],
    skills: ['Peşə terminologiyası', 'Danışıq və dinləmə'],
  },
];

// Members are spread over the platoons of the allowed courses; a cadet is in at most two clubs.
export function buildDemoClubs(students: JsonRecord[]) {
  const used = new Map<number, number>();
  const sorted = [...students].sort((left, right) => Number(left.id) - Number(right.id));
  return DEMO_CLUBS.map((club, clubIndex) => {
    const eligible = sorted.filter((student) => club.courses.includes(Number(student.course)) && (used.get(Number(student.id)) || 0) < 2);
    const step = Math.max(1, Math.floor(eligible.length / Math.max(1, club.members)));
    const members: JsonRecord[] = [];
    for (let index = clubIndex % step; index < eligible.length && members.length < club.members; index += step) {
      const student = eligible[index];
      used.set(Number(student.id), (used.get(Number(student.id)) || 0) + 1);
      const day = 1 + ((Number(student.id) + clubIndex * 3) % 27);
      members.push({
        studentId: Number(student.id),
        joinedAt: `2026-${day > 20 ? '10' : '09'}-${String(day > 20 ? day - 20 : day + 9).padStart(2, '0')}T10:00:00Z`,
        entryScore: 60 + ((Number(student.id) * 7 + clubIndex * 11) % 39),
      });
    }
    const leader = scheduleTeachers[(clubIndex * 13 + 5) % scheduleTeachers.length];
    // Weekly meetings since late September up to last week; a member misses about one in eight.
    const today = bakuToday();
    const sessions = club.active ? Array.from({ length: 6 }, (_, week) => addDays('2026-09-22', week * 7 + (clubIndex % 5)))
      .filter((date) => date < today)
      .map((date, week) => ({
        id: seqId('c100', clubIndex * 10 + week + 1),
        date,
        present: members.filter((member) => String(member.joinedAt).slice(0, 10) <= date && (Number(member.studentId) + week * 3 + clubIndex) % 8 !== 0).map((member) => member.studentId),
      })) : [];
    return {
      id: seqId('c000', clubIndex + 1),
      name: club.name,
      description: club.description,
      leaderId: leader?.id || null,
      capacity: club.capacity,
      courses: club.courses,
      requirements: club.requirements,
      skills: club.skills,
      meetingTime: club.meetingTime,
      active: club.active,
      members,
      sessions,
      createdAt: '2026-09-01T09:00:00Z',
      updatedAt: '2026-09-01T09:00:00Z',
    };
  });
}
