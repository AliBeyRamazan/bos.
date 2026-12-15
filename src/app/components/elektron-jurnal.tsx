import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bakuToday } from '@/app/lib/academy-time';
import { ArrowRightLeft, Edit3, RefreshCw, Save, SlidersHorizontal } from 'lucide-react';
import { ScheduleEntry } from '@/app/components/schedule-upload';
import { TeacherAlerts } from '@/app/components/journal-alerts';
import type { RiskCadet, UnfilledLesson } from '@/app/lib/alerts-api';
import { TodayLessonsList, TodayLessonsMenu, lessonPlace, type TodayLesson } from '@/app/components/journal/today-lessons';
import { fetchStudents, type StudentRow } from '@/app/lib/students-api';
import {
  createTeacherRequest,
  fetchReplacementTeachers,
  fetchTeacherRequests,
  type ReplacementTeacherOption,
  type TeacherRequest,
} from '@/app/lib/request-api';
import { apiFetch, buildApiUrl, getAuthHeaders, onAuthRestored, readApiError } from '@/app/lib/api';
import { FreeWorkTable, JournalMatrixTable } from '@/app/components/journal/journal-tables';
import { JournalFilters, LESSON_TYPE_LABELS, teacherKindLabel, type LessonType } from '@/app/components/journal/journal-filters';
import {
  EditRequestDialog,
  ReplacementRequestDialog,
  SavePreviewDialog,
  StudentScoreDialog,
  correctionValueLabel,
  type StudentScore,
} from '@/app/components/journal/journal-dialogs';
import { toast } from 'sonner';
import { ConfirmDialog, type ConfirmDialogState } from '@/app/components/confirm-dialog';
import { ordinal } from '@backend/services/ordinals';
import { itPlatoonsFor, lectureGroupLabel, lectureGroupsFor } from '@/app/lib/platoon-groups';
import { academyTime, formatDate, formatDateTime } from '@backend/services/dates';
import { formatScheduleTeacherLabel } from '@/app/lib/schedule-teacher-label';
import { LESSON_KIND_LABELS, isLectureAttendance, type LessonKind } from '@backend/services/lessonKinds';

import {
  FREE_WORK_VALUE,
  FREE_WORK_QUESTION_COUNT,
  JOURNAL_DATE_PAGE_SIZE,
  GRADE_MIN,
  GRADE_MAX,
  attendanceOptions,
  formatCourseLabel,
  isInInspectorScope,
  formatDisplayDate,
  dateSortAscending,
  isGradeLocked,
  getGradeSubmittedAt,
  createEmptyFreeWorkAnswers,
  isBlankFreeWork,
  freeWorkQuickValue,
  freeWorkUnchanged,
  resolveFreeWork,
  type FreeWorkEntry,
  normalizeGradeDraftInput,
  getFreeWorkGradeForStudent,
  recordDay,
  isFreeWorkGrade,
  attendanceKind,
  gradeKind,
  lessonCells,
  cellValue,
  gradedKindOfDay,
  type CourseAssignment,
  type GradeRecord,
  type AttendanceRecord,
  type JournalCell,
} from '@/app/components/journal/model';
import { canEdit } from '@/app/leadership/sections';
import { useAcademySettings } from '@/app/lib/academy-settings';

interface ElektronJurnalProps {
  schedule: ScheduleEntry[];
  // The timetable is still loading, or failed to load: the empty journal says so instead of
  // "no lessons assigned to you".
  scheduleStatus?: 'loading' | 'ready' | 'error';
  onReloadSchedule?: () => void;
  // The lesson to open (from the warnings or Giriş balları). lessonType names its kind: a lecture
  // opens the lecture journal of the cadet's birləşmə.
  initialFocus?: { course: string; team: string; subject: string; date: string; studentId?: number; lessonType?: LessonKind } | null;
  onDirtyChange?: (dirty: boolean) => void;
  onSavingChange?: (saving: boolean) => void;
  // False while the teacher looks at another page: the journal stays mounted with its unsaved marks
  // (App.tsx) and asks nothing until it is on screen again.
  active?: boolean;
  // The schedule changed on the server (a lesson handed over): reload it.
  onScheduleChanged?: () => void;
  currentUser: {
    id?: string;
    username?: string;
    name?: string;
    surname?: string;
    kafedra?: string;
    role?: 'admin' | 'teacher' | 'inspector';
    assignedCourses?: CourseAssignment[];
  };
}

// A request's message (the part the journal writes and the teacher's words) may be this long.
const REQUEST_MESSAGE_LIMIT = 500;

// Whether a timetable lesson belongs to the journal of this kind (see lessonDateOptions).
function matchesLessonKind(item: ScheduleEntry, lessonType: LessonType) {
  if (lessonType === 'free-work' || !item.lessonKind) return true;
  return lessonType === 'lecture' ? item.lessonKind === 'lecture' : item.lessonKind !== 'lecture';
}

// Cadets, grades and attendance of a subject for every platoon of the lesson (a lecture joins several).
async function fetchLessonRecords(course: string, subject: string, teams: string[], withAttendance: boolean) {
  const perTeam = await Promise.all(teams.map(async (team) => {
    const query = `course=${encodeURIComponent(course)}&team=${encodeURIComponent(team)}&subject=${encodeURIComponent(subject)}`;
    const [students, gradesResponse, attendanceResponse] = await Promise.all([
      fetchStudents({ course: Number(course), team: Number(team) }),
      apiFetch(buildApiUrl(`/grades?${query}`), { headers: getAuthHeaders() }),
      withAttendance
        ? apiFetch(buildApiUrl(`/attendance?${query}`), { headers: getAuthHeaders() })
        : Promise.resolve(new Response(JSON.stringify([]), { status: 200 })),
    ]);
    if (!gradesResponse.ok) throw new Error(await readApiError(gradesResponse, `Qiymətlər yüklənmədi: ${gradesResponse.status}`));
    if (!attendanceResponse.ok) throw new Error(await readApiError(attendanceResponse, `Davamiyyət yüklənmədi: ${attendanceResponse.status}`));
    return {
      students: Array.isArray(students) ? students : [],
      grades: (await gradesResponse.json()) as GradeRecord[],
      attendance: (await attendanceResponse.json()) as AttendanceRecord[],
    };
  }));
  return {
    students: perTeam.flatMap((part) => part.students),
    grades: perTeam.flatMap((part) => part.grades),
    attendance: perTeam.flatMap((part) => part.attendance),
  };
}

// "Abbasov Sadiq: 8 → Qayıb. Səbəb: " — the part of a correction's message the journal writes.
function correctionMessagePrefix(student: Pick<StudentRow, 'name' | 'surname'>, currentValue: string, proposedValue: string) {
  return `${student.surname} ${student.name}: ${correctionValueLabel('cell', currentValue)} → ${correctionValueLabel('cell', proposedValue)}. Səbəb: `;
}

// "Hüquq nəzəriyyəsi dərsi Rauf Səmədzadə müəllimə təhvil verilsin. Qeyd: " — the same for a hand-over.
function handOverMessagePrefix(subject: string, teacherName: string) {
  return `${subject} dərsi ${teacherName} müəllimə təhvil verilsin. Qeyd: `;
}

function replacementTeacherName(teacher: ReplacementTeacherOption) {
  return teacher.fullName || `${teacher.name} ${teacher.surname}`.trim() || teacher.username || 'Müəllim';
}

export function ElektronJurnal({ schedule, scheduleStatus = 'ready', onReloadSchedule, currentUser, initialFocus, onDirtyChange, onSavingChange, active = true, onScheduleChanged }: ElektronJurnalProps) {
  // Only "Baxış" in Elektron jurnal (Səlahiyyətlər): the lessons are read, nothing is written.
  const canWrite = canEdit('journal');
  // The lesson the journal opens with. A lecture opened for a cadet is the journal of their
  // birləşmə, anchored on the group's first platoon like the Birləşmə picker's values.
  const [initialSelection] = useState(() => {
    const team = initialFocus?.lessonType === 'lecture'
      ? lectureGroupsFor(schedule, initialFocus.course).find((group) => group.includes(initialFocus.team))?.[0] || initialFocus.team
      : initialFocus?.team || '';
    const lessonType: LessonType = initialFocus?.lessonType || 'seminar';
    return { course: initialFocus?.course || '', team, subject: initialFocus?.subject || '', date: initialFocus?.date || bakuToday(), lessonType };
  });
  const [selectedCourse, setSelectedCourse] = useState(initialSelection.course);
  const [selectedTeam, setSelectedTeam] = useState(initialSelection.team);
  const [selectedSubject, setSelectedSubject] = useState(initialSelection.subject);
  const [selectedDate, setSelectedDate] = useState(initialSelection.date);
  // The last lesson the grid shows (an index into the held lessons); -1 until it is placed.
  const [windowEnd, setWindowEnd] = useState(-1);
  const [lessonType, setLessonType] = useState<LessonType>(initialSelection.lessonType);
  // The academy's day (Baku time); moved on when the page is open past midnight.
  const [today, setToday] = useState(() => bakuToday());
  const [showEditRequest, setShowEditRequest] = useState(false);
  const [editLessonDate, setEditLessonDate] = useState('');
  const [editRequestMessage, setEditRequestMessage] = useState('');
  const [editStudentId, setEditStudentId] = useState('');
  const [editProposedValue, setEditProposedValue] = useState('');
  const [editError, setEditError] = useState('');
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<StudentRow | null>(null);
  const [selectedStudentScore, setSelectedStudentScore] = useState<StudentScore>(null);
  const [studentScoreLoading, setStudentScoreLoading] = useState(false);
  const [studentScoreError, setStudentScoreError] = useState('');
  const [journalMessage, setJournalMessage] = useState('');
  const [journalError, setJournalError] = useState('');
  const [savingJournal, setSavingJournal] = useState(false);
  const [saveProgress, setSaveProgress] = useState(0);
  const [showSavePreview, setShowSavePreview] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [filtersCollapsed, setFiltersCollapsed] = useState(false);
  const [jumpStudentId, setJumpStudentId] = useState(initialFocus?.studentId ? String(initialFocus.studentId) : '');
  const [showReplacementRequest, setShowReplacementRequest] = useState(false);
  const [replacementTeachers, setReplacementTeachers] = useState<ReplacementTeacherOption[]>([]);
  const [replacementTeacherId, setReplacementTeacherId] = useState('');
  const [replacementNote, setReplacementNote] = useState('');
  const [replacementTeacherLabel, setReplacementTeacherLabel] = useState('');
  const [replacementLoading, setReplacementLoading] = useState(false);
  const [replacementSubmitting, setReplacementSubmitting] = useState(false);
  const [replacementError, setReplacementError] = useState('');
  const [journalStudents, setJournalStudents] = useState<StudentRow[]>([]);
  const [journalGrades, setJournalGrades] = useState<GradeRecord[]>([]);
  const [allAttendance, setJournalAttendance] = useState<AttendanceRecord[]>([]);
  const [journalDataLoading, setJournalDataLoading] = useState(false);
  const [gradeDrafts, setGradeDrafts] = useState<Record<number, string>>({});
  const [freeWorkQuestionDrafts, setFreeWorkQuestionDrafts] = useState<Record<number, string[]>>({});
  const [freeWorkQuickDrafts, setFreeWorkQuickDrafts] = useState<Record<number, string>>({});
  // Bumped after a save, so the warnings recount the unfilled lessons.
  const [alertsVersion, setAlertsVersion] = useState(0);

  // The journal is the lesson's teacher's (inspectors and leadership read journals in "Jurnallar"):
  // the teacher's lessons, within the courses an admin may have limited the account to.
  const assignedSchedule = useMemo(() => {
    const teacherAssignments = Array.isArray(currentUser.assignedCourses) ? currentUser.assignedCourses : [];
    if (teacherAssignments.length) {
      return schedule.filter((item) => isInInspectorScope(teacherAssignments, item.course, item.team));
    }
    return schedule;
  }, [schedule, currentUser]);

  const teacherSummary = useMemo(() => {
    const assignedTeams = new Set(
      assignedSchedule
        .map((item) => `${item.course}:${item.team}`)
        .filter(Boolean)
    );
    return {
      fullName: `${currentUser.name || ''} ${currentUser.surname || ''}`.trim() || currentUser.username || 'Müəllim',
      teamCount: assignedTeams.size,
      kafedra: currentUser.kafedra || 'Kafedra təyin edilməyib',
    };
  }, [assignedSchedule, currentUser]);

  const courseOptions = useMemo(() => {
    return Array.from(new Set(assignedSchedule.map((item) => item.course).filter(Boolean))).sort();
  }, [assignedSchedule]);

  // A lecture is read to a birləşmə (a group of platoons) at once: in lecture mode the second
  // picker offers the groups, its value is the group's first platoon.
  const lectureGroups = useMemo(() => (selectedCourse ? lectureGroupsFor(assignedSchedule, selectedCourse) : []), [assignedSchedule, selectedCourse]);
  const selectedLectureGroup = useMemo(
    () => lectureGroups.find((group) => group.includes(selectedTeam)) || (selectedTeam ? [selectedTeam] : []),
    [lectureGroups, selectedTeam]
  );

  // The İT specialization's platoons are named so, as everywhere on the site.
  const itTeams = useMemo(() => (selectedCourse ? itPlatoonsFor(assignedSchedule, selectedCourse) : new Set<string>()), [assignedSchedule, selectedCourse]);
  const teamOptions = useMemo(() => {
    if (!selectedCourse) return [] as Array<{ value: string; label: string }>;
    if (lessonType === 'lecture') return lectureGroups.map((group) => ({ value: group[0], label: `${group.every((team) => itTeams.has(team)) ? 'İT: ' : ''}${lectureGroupLabel(group)}` }));
    return Array.from(
      new Set(
        assignedSchedule
          .filter((item) => item.course === selectedCourse && matchesLessonKind(item, lessonType))
          .map((item) => item.team)
          .filter(Boolean)
      )
    )
      .sort((left, right) => Number(left) - Number(right))
      .map((team) => ({ value: team, label: Number(team) ? `${ordinal(Number(team))} taqım${itTeams.has(team) ? ' · İT' : ''}` : team }));
  }, [assignedSchedule, selectedCourse, lessonType, lectureGroups, itTeams]);

  const subjectOptions = useMemo(() => {
    if (!selectedCourse || !selectedTeam) return [];
    return Array.from(
      new Set(
        assignedSchedule
          .filter((item) => item.course === selectedCourse && item.team === selectedTeam && matchesLessonKind(item, lessonType))
          .map((item) => item.subject)
          .filter(Boolean)
      )
    ).sort();
  }, [assignedSchedule, selectedCourse, selectedTeam, lessonType]);

  // Today's lessons by time (a lecture once for its birləşmə): the journal opens on the one going on
  // now, else the next one, else the day's last; the header lists them all.
  const [clock, setClock] = useState(() => academyTime(new Date()));
  useEffect(() => {
    const timer = window.setInterval(() => setClock(academyTime(new Date())), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const todayLessons = useMemo<TodayLesson[]>(() => {
    const seen = new Set<string>();
    return assignedSchedule
      .filter((item) => item.date === today)
      .sort((left, right) => String(left.startTime || '').localeCompare(String(right.startTime || '')))
      .flatMap((item) => {
        const group = item.lessonKind === 'lecture' ? lectureGroupsFor(assignedSchedule, item.course).find((teams) => teams.includes(item.team)) : undefined;
        const key = group ? `${item.course}|${group.join(',')}|${item.startTime}|${item.subject}` : `${item.course}|${item.team}|${item.startTime}|${item.subject}`;
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ ...item, place: lessonPlace(item, group ? lectureGroupLabel(group) : undefined) }];
      });
  }, [assignedSchedule, today]);

  // A list with one choice is chosen at once: a teacher with one course or one subject does not
  // pick it every time.
  useEffect(() => {
    if (!selectedCourse && courseOptions.length === 1 && !pendingLessonRef.current) setSelectedCourse(courseOptions[0]);
  }, [courseOptions, selectedCourse]);
  useEffect(() => {
    if (selectedCourse && !selectedTeam && teamOptions.length === 1 && !pendingLessonRef.current) setSelectedTeam(teamOptions[0].value);
  }, [selectedCourse, selectedTeam, teamOptions]);
  useEffect(() => {
    if (selectedTeam && !selectedSubject && subjectOptions.length === 1 && !pendingLessonRef.current) setSelectedSubject(subjectOptions[0]);
  }, [selectedTeam, selectedSubject, subjectOptions]);

  // A lecture's journal and the graded journal (seminar, practice, kollokvium) are kept apart: each
  // shows its own lesson days. A lesson whose kind the timetable does not name belongs to both.
  const isLectureMode = lessonType === 'lecture';
  const isFreeWorkMode = lessonType === 'free-work';
  // The kind of lesson whose cells the journal shows and saves; free work has no lesson cells.
  const journalKind: LessonKind | null = lessonType === 'free-work' ? null : lessonType;
  // Past columns: a lecture's journal shows lecture attendance, a graded journal the graded kinds'.
  const journalAttendance = useMemo(
    () => allAttendance.filter((record) => isLectureAttendance(record.lessonType) === isLectureMode),
    [allAttendance, isLectureMode]
  );
  const lessonDateOptions = useMemo(() => {
    if (!selectedCourse || !selectedTeam || !selectedSubject) return [];
    return Array.from(
      new Set(
        assignedSchedule
          .filter(
            (item) =>
              item.course === selectedCourse &&
              item.team === selectedTeam &&
              item.subject === selectedSubject &&
              matchesLessonKind(item, lessonType)
          )
          .map((item) => item.date)
          .filter(Boolean)
      )
    ).sort(dateSortAscending);
  }, [assignedSchedule, selectedCourse, selectedTeam, selectedSubject, lessonType]);
  // The journal shows the lessons held so far and today's; the coming ones have nothing to show yet.
  const heldLessonDates = useMemo(() => lessonDateOptions.filter((date) => date <= today), [lessonDateOptions, today]);
  // The next lesson of the subject, named when today has none.
  const nextLessonDate = useMemo(() => lessonDateOptions.find((date) => date > today) || '', [lessonDateOptions, today]);

  // The kind of the chosen day's lesson in the timetable; a graded lesson wins over a lecture on
  // the same day, since its journal holds the grades.
  const scheduledKindOnDate = useMemo<LessonType>(() => {
    const kinds = new Set(
      assignedSchedule
        .filter((item) => item.course === selectedCourse && item.team === selectedTeam && item.subject === selectedSubject && item.date === selectedDate)
        .map((item) => item.lessonKind)
    );
    if (kinds.has('kollokvium')) return 'kollokvium';
    if (kinds.has('practice') && !kinds.has('seminar')) return 'practice';
    if (kinds.has('lecture') && !kinds.has('seminar') && !kinds.has('practice')) return 'lecture';
    return 'seminar';
  }, [assignedSchedule, selectedCourse, selectedTeam, selectedSubject, selectedDate]);

  // Every lesson of the subject held so far: a teacher gets an editable column only on a day with a lesson.
  const journalMatrixDateOptions = heldLessonDates;

  const selectedLesson = useMemo(() => {
    if (!selectedCourse || !selectedTeam || !selectedSubject) return null;
    const matches = assignedSchedule.filter(
      (item) =>
        item.course === selectedCourse &&
        item.team === selectedTeam &&
        item.subject === selectedSubject &&
        matchesLessonKind(item, lessonType)
    );
    if (selectedDate && selectedDate !== FREE_WORK_VALUE) {
      return matches.find((item) => item.date === selectedDate) || null;
    }
    return matches[0] || null;
  }, [assignedSchedule, selectedCourse, selectedTeam, selectedSubject, selectedDate, lessonType]);

  // The MTP topic number of each lesson day of this journal ("Mövzu 3.1"), shown under its date.
  const lessonTopics = useMemo(() => {
    const topics: Record<string, string> = {};
    for (const item of assignedSchedule) {
      if (item.course !== selectedCourse || item.team !== selectedTeam || item.subject !== selectedSubject || !matchesLessonKind(item, lessonType)) continue;
      const topic = String(item.topic || '').trim();
      if (/^(Mövzu|Kollokvium)\s/u.test(topic) && !topics[item.date]) topics[item.date] = topic;
    }
    return topics;
  }, [assignedSchedule, selectedCourse, selectedTeam, selectedSubject, lessonType]);

  // A lecture's journal holds every cadet of the birləşmə; the other kinds one platoon.
  const lessonTeams = useMemo(() => {
    if (!selectedTeam) return [] as string[];
    return isLectureMode ? selectedLectureGroup : [selectedTeam];
  }, [isLectureMode, selectedLectureGroup, selectedTeam]);
  // "1-ci taqım", or a lecture's birləşmə: the group every dialog and heading names.
  const groupLabel = isLectureMode ? `Birləşmə: ${lectureGroupLabel(lessonTeams)}` : selectedTeam ? `${ordinal(selectedTeam)} taqım` : '';
  // In a graded journal on a day that has only this subject's lecture: the notice points to Mühazirə.
  const lectureOnDate = !isLectureMode && assignedSchedule.some(
    (item) => item.course === selectedCourse && item.team === selectedTeam && item.subject === selectedSubject && item.date === selectedDate && item.lessonKind === 'lecture'
  );
  // The teacher opened a subject on a day without its lesson: past grades are visible, nothing to enter.
  const noLessonOnDate = selectedDate !== FREE_WORK_VALUE && Boolean(selectedCourse && selectedTeam && selectedSubject) && !selectedLesson;
  const selectedTeacherLabel = selectedLesson
    ? replacementTeacherLabel || formatScheduleTeacherLabel(selectedLesson.teacher, selectedLesson.replacedTeacher)
    : teacherSummary.fullName;

  const isFilterSelectionComplete = Boolean(selectedCourse && selectedTeam && selectedSubject && selectedDate);
  useEffect(() => {
    setFiltersCollapsed(isFilterSelectionComplete);
  }, [isFilterSelectionComplete]);
  // Free work is dated today (Baku time).
  const currentFreeWorkDate = today;

  const selectedLessonStudents = useMemo(() => {
    if (!selectedCourse || !lessonTeams.length) return [];
    const teams = new Set(lessonTeams.map(Number));
    return journalStudents
      .filter((student) => Number(student.course) === Number(selectedCourse) && teams.has(Number(student.team)))
      .sort((left, right) => Number(left.team) - Number(right.team) || `${left.surname} ${left.name}`.localeCompare(`${right.surname} ${right.name}`, 'az'));
  }, [journalStudents, selectedCourse, lessonTeams]);

  // The chosen lesson's cells: each cadet's grade and attendance of this day AND this kind of lesson.
  // A seminar's records are not the lecture's of the same day, and a kollokvium's not a seminar's.
  const selectedDateCells = useMemo(
    () => (journalKind && selectedDate && selectedDate !== FREE_WORK_VALUE
      ? lessonCells(journalGrades, allAttendance, selectedDate, journalKind)
      : new Map<number, JournalCell>()),
    [journalKind, selectedDate, journalGrades, allAttendance]
  );
  // A saved journal is closed for the teacher: a change takes a correction request.
  const journalLocked =
    !isFreeWorkMode &&
    selectedLessonStudents.length > 0 &&
    selectedLessonStudents.every((student) => {
      const cell = selectedDateCells.get(student.id);
      return Boolean(cell && (cell.attendance?.lockedAt || isGradeLocked(cell.grade)));
    });
  const latestSubmittedAt = useMemo(() => {
    const values = selectedLessonStudents
      .flatMap((student) => {
        const cell = selectedDateCells.get(student.id);
        return cell ? [getGradeSubmittedAt(cell.grade), cell.attendance?.submittedAt || cell.attendance?.lockedAt || ''] : [];
      })
      .filter(Boolean)
      .sort((a, b) => String(b).localeCompare(String(a)));
    return values[0] || '';
  }, [selectedLessonStudents, selectedDateCells]);
  // What the grid gets: the other days' records as loaded, the chosen day's only those of this kind
  // of lesson, so the grid's own value and lock checks agree with the journal's.
  const tableRecords = useMemo(() => {
    if (isFreeWorkMode) return { grades: journalGrades, attendance: journalAttendance };
    const cells = [...selectedDateCells.values()];
    return {
      grades: [...journalGrades.filter((record) => recordDay(record.date) !== selectedDate), ...cells.flatMap((cell) => (cell.grade ? [cell.grade] : []))],
      attendance: [...journalAttendance.filter((record) => recordDay(record.date) !== selectedDate), ...cells.flatMap((cell) => (cell.attendance ? [cell.attendance] : []))],
    };
  }, [isFreeWorkMode, journalGrades, journalAttendance, selectedDateCells, selectedDate]);

  // Free work: a cadet's row as it would be saved, with a total typed in "Ümumi bal" counted even
  // without Enter; 'invalid' when that total is not a whole number 0–10.
  const resolvedFreeWork = (studentId: number) =>
    resolveFreeWork(freeWorkQuestionDrafts[studentId] || createEmptyFreeWorkAnswers(), freeWorkQuickDrafts[studentId]);
  const existingFreeWorkGrade = (grades: GradeRecord[], studentId: number) =>
    getFreeWorkGradeForStudent(grades, studentId, { subject: selectedSubject, courseId: selectedCourse, teamId: selectedTeam, date: currentFreeWorkDate });

  const saveSummary = useMemo(() => {
    const values = selectedLessonStudents.map((student) => (gradeDrafts[student.id] || '').trim());
    let freeWorkCount = 0;
    let freeWorkClearedCount = 0;
    const invalidNames: string[] = [];
    if (isFreeWorkMode) {
      for (const student of selectedLessonStudents) {
        const entry = resolvedFreeWork(student.id);
        const existing = existingFreeWorkGrade(journalGrades, student.id);
        if (entry === 'invalid') invalidNames.push(`${student.surname} ${student.name}`);
        // A row that reads as its saved result is not sent again, so it is not announced either.
        else if (entry && !freeWorkUnchanged(existing, entry)) freeWorkCount += 1;
        // An emptied row of a cadet with a saved result removes that result.
        else if (!entry && existing) freeWorkClearedCount += 1;
      }
    }
    const exceptions = isFreeWorkMode ? [] : selectedLessonStudents.flatMap((student) => {
      const value = (gradeDrafts[student.id] || '').trim();
      const status = attendanceOptions.find((option) => option.value === value);
      if (status && status.value !== 'iştirak edir') return [{ name: `${student.surname} ${student.name}`, value: status.label, tone: status.value === 'qayıb' ? 'danger' as const : 'muted' as const }];
      if (/^\d+$/.test(value) && Number(value) < 5) return [{ name: `${student.surname} ${student.name}`, value, tone: 'danger' as const }];
      return [];
    });
    return {
      gradeCount: values.filter((value) => value !== '' && !attendanceOptions.some((option) => option.value === value)).length,
      statusCount: values.filter((value) => attendanceOptions.some((option) => option.value === value)).length,
      blankCount: values.filter((value) => value === '').length,
      freeWorkCount,
      freeWorkClearedCount,
      invalidNames,
      exceptions,
    };
    // The free-work helpers read the drafts and the records listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLessonStudents, gradeDrafts, freeWorkQuestionDrafts, freeWorkQuickDrafts, journalGrades, isFreeWorkMode, selectedSubject, selectedCourse, selectedTeam, currentFreeWorkDate]);

  useEffect(() => { onDirtyChange?.(hasUnsavedChanges); }, [hasUnsavedChanges, onDirtyChange]);
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsavedChanges]);
  useEffect(() => {
    if (!jumpStudentId || !selectedLessonStudents.some((student) => String(student.id) === jumpStudentId)) return;
    const timer = window.setTimeout(() => document.getElementById(`journal-student-${jumpStudentId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 100);
    return () => window.clearTimeout(timer);
  }, [jumpStudentId, selectedLessonStudents, windowEnd]);

  // The grid shows fifteen lessons: the chosen lesson's column with the fourteen before it, so a
  // teacher marking today sees who was absent or failing lately (the first fifteen while there are
  // fewer before it; the newest fifteen on a day without a lesson). ‹ and › move fifteen lessons
  // through the history; another lesson places the window again.
  const defaultWindowEnd = useMemo(() => {
    const index = journalMatrixDateOptions.indexOf(selectedDate);
    const last = journalMatrixDateOptions.length - 1;
    return Math.min(last, Math.max(index >= 0 ? index : last, JOURNAL_DATE_PAGE_SIZE - 1));
  }, [journalMatrixDateOptions, selectedDate]);
  useEffect(() => setWindowEnd(defaultWindowEnd), [defaultWindowEnd]);
  const shownEnd = windowEnd < 0 || windowEnd >= journalMatrixDateOptions.length ? defaultWindowEnd : windowEnd;
  const shownStart = Math.max(0, shownEnd - JOURNAL_DATE_PAGE_SIZE + 1);
  const matrixDateColumns = useMemo(
    () => (isFreeWorkMode ? [] : journalMatrixDateOptions.slice(shownStart, shownEnd + 1)),
    [journalMatrixDateOptions, isFreeWorkMode, shownStart, shownEnd]
  );

  // The lesson days that have saved marks of this journal's kind: a lecture counts its attendance
  // only, a graded journal its grades and graded attendance; free work fills no lesson.
  const filledLessonDates = useMemo(() => {
    const dates = new Set<string>();
    if (!isLectureMode) {
      journalGrades.forEach((record) => {
        if (!isFreeWorkGrade(record)) dates.add(recordDay(record.date));
      });
    }
    journalAttendance.forEach((record) => dates.add(recordDay(record.date)));
    return dates;
  }, [journalGrades, journalAttendance, isLectureMode]);
  // "Jurnalı aç" on an unfilled lesson sets the filters one after another: each level resets the
  // next one, so the wanted lesson is kept here until every level is chosen.
  const pendingLessonRef = useRef<{ course: string; team: string; subject: string; date: string } | null>(
    initialFocus ? { course: initialSelection.course, team: initialSelection.team, subject: initialSelection.subject, date: initialSelection.date } : null
  );
  const lessonTypeChoiceVersionRef = useRef(0);
  // The course for which the teacher picked the kind of lesson by hand: the timetable does not
  // change it until another course is chosen, so "Sərbəst işlər" chosen before the platoon stays.
  const manualTypeCourseRef = useRef<string | null>(null);
  // One save at a time: a second click while a save runs does nothing.
  const savingRef = useRef(false);
  // A save refused because the session had ended: it is sent again once the teacher signs in.
  const retryAfterSignInRef = useRef(false);
  const saveJournalRef = useRef<() => void>(() => undefined);
  // The cadets whose cells the teacher typed in since the lesson opened: what they typed stays
  // through a reload of the records (after an interrupted save) until it is saved.
  const touchedGradeDraftsRef = useRef(new Set<number>());
  const touchedFreeWorkRef = useRef(new Set<number>());
  // The latest values for handlers that outlive a render (the day change watcher).
  const liveRef = useRef({ selectedDate, hasUnsavedChanges, today, active });
  liveRef.current = { selectedDate, hasUnsavedChanges, today, active };

  // The lesson day the filters open with: today, or free work's own marker while the teacher works
  // on free work by their own choice (a platoon change must not turn it into a seminar).
  const defaultLessonDate = () => (manualTypeCourseRef.current === selectedCourse && lessonType === 'free-work' ? FREE_WORK_VALUE : bakuToday());

  useEffect(() => {
    const pending = pendingLessonRef.current;
    setSelectedTeam(pending && pending.course === selectedCourse ? pending.team : '');
    setSelectedSubject('');
    // Another course ends a hand-picked kind of lesson: the day follows the timetable again.
    setSelectedDate(pending?.date || bakuToday());
  }, [selectedCourse]);

  useEffect(() => {
    const pending = pendingLessonRef.current;
    setSelectedSubject(pending && pending.team === selectedTeam ? pending.subject : '');
    setSelectedDate(pending?.date || defaultLessonDate());
    // Runs on a change of platoon only; the kind of lesson is read as it is at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTeam]);

  useEffect(() => {
    const pending = pendingLessonRef.current;
    const reachedTarget = Boolean(
      pending && pending.course === selectedCourse && pending.team === selectedTeam && pending.subject === selectedSubject
    );
    setSelectedDate(reachedTarget && pending ? pending.date : defaultLessonDate());
    // Reached, or the teacher picked another subject on the way: the pending lesson is done either way.
    if (!pending || reachedTarget || selectedSubject) pendingLessonRef.current = null;
    // Runs on a change of subject only; course and team are read as they are at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSubject]);

  const clearNotices = useCallback(() => {
    setJournalMessage('');
    setJournalError('');
  }, []);

  // Marks typed and not saved: `then` runs once the teacher agrees to drop them (the site's dialog),
  // at once when there are none, never while a save runs.
  const [discardRequest, setDiscardRequest] = useState<ConfirmDialogState | null>(null);
  const discardThen = useCallback((then: () => void) => {
    if (savingRef.current) return;
    if (!liveRef.current.hasUnsavedChanges) {
      then();
      return;
    }
    setDiscardRequest({
      title: 'Qeydlər yadda saxlanmayıb',
      description: 'Bu dərsə yazdığınız qeydlər hələ yadda saxlanmayıb. Davam etsəniz, onlar itəcək.',
      confirmLabel: 'Qeydləri at',
      cancelLabel: 'Geri qayıt',
      destructive: true,
      onConfirm: () => {
        setDiscardRequest(null);
        setHasUnsavedChanges(false);
        then();
      },
    });
  }, []);

  // A journal left open past midnight (Baku) moves on to the new day when the teacher comes back
  // to the tab, so today's marks do not land in yesterday's lesson.
  useEffect(() => {
    const check = () => {
      const now = bakuToday();
      const { today: known, selectedDate: current, hasUnsavedChanges: dirty, active: onScreen } = liveRef.current;
      if (now === known) return;
      // Unsaved marks of yesterday are asked about when the teacher is back in the journal, not
      // over another page; the check runs again within a minute.
      if (dirty && !onScreen) return;
      setToday(now);
      // Only a journal that stood on the old today moves; a past lesson or free work stays.
      if (current !== known || savingRef.current) return;
      const moveOn = () => {
        setHasUnsavedChanges(false);
        setJournalMessage('');
        setJournalError('');
        setSelectedDate(now);
      };
      if (!dirty) {
        moveOn();
        return;
      }
      setDiscardRequest({
        title: 'Yeni gün başladı',
        description: `${formatDisplayDate(now)}: jurnal bu günün dərsinə keçsin? Dünənki dərsə yazılmış, amma yadda saxlanmamış qeydlər itəcək.`,
        confirmLabel: 'Bu günə keç',
        cancelLabel: 'Bu dərsdə qal',
        destructive: true,
        onConfirm: () => {
          setDiscardRequest(null);
          moveOn();
        },
      });
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    const timer = window.setInterval(check, 60_000);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      window.clearInterval(timer);
    };
  }, []);

  // The teacher signed in again in the session dialog: the open lesson's records are read again, so
  // the cadets saved before the session died show as saved before the rest is sent again.
  const lessonKey = `${selectedCourse}|${lessonTeams.join(',')}|${selectedSubject}|${selectedDate}|${lessonType}`;
  const lessonKeyRef = useRef(lessonKey);
  lessonKeyRef.current = lessonKey;
  const reloadRecordsRef = useRef<() => void>(() => undefined);
  reloadRecordsRef.current = () => {
    if (!selectedCourse || !lessonTeams.length || !selectedSubject || savingRef.current) return;
    const key = lessonKey;
    fetchLessonRecords(selectedCourse, selectedSubject, lessonTeams, !isFreeWorkMode && Boolean(selectedDate))
      .then((fresh) => {
        // Another lesson was opened meanwhile: its own load shows its records.
        if (lessonKeyRef.current !== key) return;
        setJournalStudents(Array.isArray(fresh.students) ? fresh.students : []);
        setJournalGrades(fresh.grades);
        if (!isFreeWorkMode) setJournalAttendance(fresh.attendance);
      })
      .catch(() => {
        // Said by the save that failed; a retry reads the records again before it sends anything.
      });
  };
  // Signed in again: the session's error goes, and a save it interrupted is sent again.
  useEffect(() => onAuthRestored(() => {
    setJournalError('');
    if (retryAfterSignInRef.current) {
      retryAfterSignInRef.current = false;
      setJournalMessage('Sessiya bərpa olundu: jurnal yenidən yadda saxlanılır...');
      saveJournalRef.current();
      return;
    }
    reloadRecordsRef.current();
  }), []);

  const openScheduledLesson = (item: ScheduleEntry, studentId?: number) => {
    discardThen(() => {
      clearNotices();
      setJumpStudentId(studentId ? String(studentId) : '');
      // A lecture opens its birləşmə's journal (anchored on the group's first platoon).
      const isLecture = item.lessonKind === 'lecture';
      const team = isLecture ? lectureGroupsFor(assignedSchedule, item.course).find((group) => group.includes(item.team))?.[0] || item.team : item.team;
      const nextType: LessonType = isLecture ? 'lecture' : item.lessonKind === 'practice' ? 'practice' : item.lessonKind === 'kollokvium' ? 'kollokvium' : 'seminar';
      // The opened lesson's kind is the timetable's: the kind follows the timetable from here on.
      manualTypeCourseRef.current = null;
      lessonTypeChoiceVersionRef.current += 1;
      setLessonType(nextType);
      pendingLessonRef.current = { course: item.course, team, subject: item.subject, date: item.date };
      if (selectedCourse === item.course) {
        setSelectedTeam('');
        window.setTimeout(() => setSelectedTeam(team), 0);
      } else {
        // Clearing the platoon first makes the course effect's platoon an actual change, so the
        // subject follows even when both courses have a platoon with the same number.
        setSelectedTeam('');
        setSelectedCourse(item.course);
      }
    });
  };

  const openUnfilledLesson = (lesson: UnfilledLesson) => {
    const sameText = (left: unknown, right: unknown) =>
      String(left ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('az') === String(right ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('az');
    // The warning names its lesson: that one, even when the subject has two pairs that day.
    const item = assignedSchedule.find((entry) => entry.id && String(entry.id) === String(lesson.id))
      || assignedSchedule.find(
        (entry) =>
          String(entry.date || '').slice(0, 10) === lesson.date &&
          Number(String(entry.course).replace(/\D/g, '')) === lesson.course &&
          Number(String(entry.team).replace(/\D/g, '')) === lesson.team &&
          sameText(entry.subject, lesson.subject)
      );
    if (!item) {
      toast.error('Bu dərs cədvəldə tapılmadı. Səhifəni yeniləyin.');
      return;
    }
    openScheduledLesson(item);
  };

  // A cadet of the risk list: the platoon's latest lesson of the teacher (a graded one when there is),
  // with the cadet's row in view.
  const openCadet = (cadet: RiskCadet) => {
    const course = String(cadet.course);
    const team = String(cadet.team);
    const order = (left: ScheduleEntry, right: ScheduleEntry) => left.date.localeCompare(right.date) || String(left.startTime || '').localeCompare(String(right.startTime || ''));
    const held = assignedSchedule.filter((item) => item.course === course && item.team === team && item.date <= today).sort(order);
    const graded = held.filter((item) => item.lessonKind !== 'lecture');
    const item = graded[graded.length - 1] || held[held.length - 1];
    if (!item) {
      toast.error('Bu kursantın taqımında keçirilmiş dərsiniz tapılmadı');
      return;
    }
    openScheduledLesson(item, cadet.studentId);
  };

  // The journal opens on today's lesson: the one going on now, else the next one, else the day's
  // last. Once, when the timetable has loaded, and not when another section opened a lesson.
  const autoOpenedRef = useRef(Boolean(initialFocus));
  useEffect(() => {
    if (autoOpenedRef.current || scheduleStatus !== 'ready' || selectedSubject) return;
    autoOpenedRef.current = true;
    if (!todayLessons.length) return;
    const now = academyTime(new Date());
    const lesson = todayLessons.find((item) => item.startTime && item.endTime && item.startTime <= now && now < item.endTime)
      || todayLessons.find((item) => String(item.startTime || '') > now)
      || todayLessons[todayLessons.length - 1];
    openScheduledLesson(lesson);
    // Runs when the timetable arrives; the opener reads the selection as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleStatus, todayLessons]);

  // Back to today's lesson of the chosen filters: after a lesson opened from the warnings was dealt
  // with, re-choosing the same course, platoon or subject means "today's lesson again".
  const returnToToday = () => {
    const collapse = () => {
      if (isFilterSelectionComplete) setFiltersCollapsed(true);
    };
    if (isFreeWorkMode || selectedDate === today) {
      collapse();
      return;
    }
    discardThen(() => {
      clearNotices();
      setJumpStudentId('');
      setSelectedDate(today);
      collapse();
    });
  };

  const openStudentProfile = useCallback(async (student: StudentRow) => {
    setSelectedStudent(student);
    setSelectedStudentScore(null);
    setStudentScoreError('');
    setStudentScoreLoading(true);
    try {
      const query = new URLSearchParams({ course: String(student.course), team: String(student.team), subject: selectedSubject, student: String(student.id) });
      const response = await apiFetch(buildApiUrl(`/exams/teacher-scoreboard?${query}`), { headers: getAuthHeaders() });
      if (!response.ok) throw new Error(await readApiError(response, 'İmtahan balı yüklənmədi'));
      const data = await response.json();
      setSelectedStudentScore(data.rows?.[0] || null);
    } catch (error) {
      setStudentScoreError(error instanceof Error ? error.message : 'İmtahan balı yüklənmədi');
    } finally {
      setStudentScoreLoading(false);
    }
  }, [selectedSubject]);

  const handleOpenStudent = useCallback((student: StudentRow) => {
    void openStudentProfile(student);
  }, [openStudentProfile]);

  // The kind of lesson follows the timetable of the chosen day, unless the teacher picked another
  // kind for this course.
  useEffect(() => {
    if (selectedDate === FREE_WORK_VALUE) {
      setLessonType('free-work');
      return;
    }
    if (manualTypeCourseRef.current === selectedCourse) return;
    // The teacher picks a lecture journal on purpose (it is a birləşmə, not a platoon); among the
    // graded kinds (seminar, practice, kollokvium) the journal follows the day's timetable.
    setLessonType((current) => {
      if (current === 'lecture') return current;
      if (scheduledKindOnDate === 'lecture') return current === 'free-work' ? 'seminar' : current;
      return scheduledKindOnDate;
    });
  }, [selectedCourse, selectedTeam, selectedSubject, selectedDate, scheduledKindOnDate]);

  useEffect(() => {
    setReplacementTeacherLabel('');
  }, [selectedCourse, selectedTeam, selectedSubject, selectedDate]);

  // The graded kinds (seminar, practice, kollokvium) a day's saved records carry: the teacher's own
  // records (a colleague's kollokvium that day is not their lesson).
  const savedGradedKinds = (grades: GradeRecord[], attendance: AttendanceRecord[], date: string) => {
    const own = (record: { createdById?: string }) => !currentUser.id || !record.createdById || record.createdById === currentUser.id;
    const kinds = new Set<LessonKind>();
    for (const record of grades) {
      if (recordDay(record.date) !== date || isFreeWorkGrade(record) || !own(record)) continue;
      const kind = gradeKind(record);
      if (kind) kinds.add(kind);
    }
    for (const record of attendance) {
      if (recordDay(record.date) !== date || !own(record)) continue;
      const kind = attendanceKind(record);
      if (kind !== 'lecture') kinds.add(kind);
    }
    return [...kinds];
  };
  // The kind of the graded lesson of a day: its saved records' kind (a kollokvium held in a seminar's
  // slot opens as a kollokvium again), else the timetable's; null on a day with only a lecture.
  const gradedKindOn = (grades: GradeRecord[], attendance: AttendanceRecord[], date: string) =>
    gradedKindOfDay(
      assignedSchedule
        .filter((item) => item.course === selectedCourse && item.team === selectedTeam && item.subject === selectedSubject && item.date === date)
        .map((item) => item.lessonKind),
      savedGradedKinds(grades, attendance, date)
    );
  // The kind of lesson a journal day stands for: the lecture in the lecture journal, otherwise the
  // graded lesson of that day (the chosen day: the journal's own kind).
  const kindOfDay = (date: string): LessonKind => {
    if (isLectureMode) return 'lecture';
    if (date === selectedDate && journalKind) return journalKind;
    return gradedKindOn(journalGrades, allAttendance, date) || 'seminar';
  };

  useEffect(() => {
    let cancelled = false;
    const choiceVersion = lessonTypeChoiceVersionRef.current;
    const loadJournalData = async () => {
      if (!selectedCourse || !lessonTeams.length || !selectedSubject) {
        if (cancelled) return;
        setJournalDataLoading(false);
        setJournalStudents([]);
        setJournalGrades([]);
        setJournalAttendance([]);
        setGradeDrafts({});
        setFreeWorkQuestionDrafts({});
        return;
      }

      try {
        setJournalDataLoading(true);
        setJournalError('');
        // The previous lesson's records must not be read as this lesson's while it loads.
        setJournalGrades([]);
        setJournalAttendance([]);

        const { students, grades: loadedGrades, attendance: loadedAttendance } = await fetchLessonRecords(
          selectedCourse,
          selectedSubject,
          lessonTeams,
          !isFreeWorkMode && Boolean(selectedDate)
        );
        if (cancelled) return;
        setJournalStudents(Array.isArray(students) ? students : []);
        setJournalGrades(loadedGrades);
        setJournalAttendance(loadedAttendance);
        // A graded day opens as the kind its saved records carry, unless the teacher picked the
        // kind by hand or changed it while the records loaded.
        if (!isFreeWorkMode && choiceVersion === lessonTypeChoiceVersionRef.current && manualTypeCourseRef.current !== selectedCourse) {
          const kind = gradedKindOn(loadedGrades, loadedAttendance, selectedDate);
          if (kind) setLessonType((current) => (current === 'lecture' || current === 'free-work' ? current : kind));
        }
      } catch (error) {
        if (cancelled) return;
        setJournalStudents([]);
        setJournalGrades([]);
        setJournalAttendance([]);
        setJournalError(error instanceof Error ? error.message : 'Jurnal məlumatları yüklənmədi');
      } finally {
        if (!cancelled) setJournalDataLoading(false);
      }
    };

    void loadJournalData();
    return () => { cancelled = true; };
    // Loads when the lesson changes; the kind helpers read the same selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCourse, selectedTeam, selectedSubject, selectedDate, isFreeWorkMode, lessonTeams]);

  // Today's column: each cadet's saved cell, except that a cell the teacher typed in keeps what was
  // typed until it is saved (a reload after an interrupted save must not throw the rest away); a
  // locked cell always shows what was saved. Another lesson starts from its saved cells.
  const draftsContext = `${selectedCourse}|${lessonTeams.join(',')}|${selectedSubject}|${selectedDate}|${journalKind || ''}`;
  const draftsContextRef = useRef('');
  useEffect(() => {
    if (draftsContextRef.current !== draftsContext) touchedGradeDraftsRef.current.clear();
    draftsContextRef.current = draftsContext;
    const touched = touchedGradeDraftsRef.current;
    setGradeDrafts((current) => {
      const next: Record<number, string> = {};
      selectedLessonStudents.forEach((student) => {
        const cell = selectedDateCells.get(student.id);
        const locked = Boolean(cell && (cell.attendance?.lockedAt || isGradeLocked(cell.grade)));
        next[student.id] = !locked && touched.has(student.id) ? current[student.id] || '' : cellValue(cell);
      });
      return next;
    });
  }, [selectedLessonStudents, selectedDateCells, draftsContext]);

  // Free work: the saved answers of today, except that a row the teacher typed in (or emptied) keeps
  // that until it is saved; another platoon or subject starts from its saved answers.
  const freeWorkQuestionDraftsRef = useRef(freeWorkQuestionDrafts);
  freeWorkQuestionDraftsRef.current = freeWorkQuestionDrafts;
  const freeWorkQuickDraftsRef = useRef(freeWorkQuickDrafts);
  freeWorkQuickDraftsRef.current = freeWorkQuickDrafts;
  const freeWorkContext = `${selectedCourse}|${selectedTeam}|${selectedSubject}|${currentFreeWorkDate}`;
  const freeWorkContextRef = useRef('');
  useEffect(() => {
    if (!isFreeWorkMode) return;
    if (freeWorkContextRef.current !== freeWorkContext) touchedFreeWorkRef.current.clear();
    freeWorkContextRef.current = freeWorkContext;
    const touched = touchedFreeWorkRef.current;
    const nextFreeWorkQuestions: Record<number, string[]> = {};
    const nextFreeWorkQuickDrafts: Record<number, string> = {};
    selectedLessonStudents.forEach((student) => {
      const existing = existingFreeWorkGrade(journalGrades, student.id);
      const savedAnswers = Array.isArray(existing?.note?.answers) ? existing!.note!.answers!.map((answer) => String(answer ?? '')) : null;
      const saved = savedAnswers && savedAnswers.length === FREE_WORK_QUESTION_COUNT ? savedAnswers : null;
      const typed = freeWorkQuestionDraftsRef.current[student.id];
      const typedQuick = freeWorkQuickDraftsRef.current[student.id];
      const keepTyped = touched.has(student.id) && (Boolean(typed) || typedQuick !== undefined);
      const answers = keepTyped ? typed || createEmptyFreeWorkAnswers() : saved || createEmptyFreeWorkAnswers();
      nextFreeWorkQuestions[student.id] = answers;
      // A result saved as a total alone shows that total over empty answer boxes.
      const savedTotal = !saved && existing ? String(existing.note?.totalScore ?? existing.grade ?? '') : '';
      nextFreeWorkQuickDrafts[student.id] = keepTyped && typedQuick !== undefined ? typedQuick : saved ? freeWorkQuickValue(answers) : savedTotal;
    });
    setFreeWorkQuestionDrafts(nextFreeWorkQuestions);
    setFreeWorkQuickDrafts(nextFreeWorkQuickDrafts);
    // existingFreeWorkGrade reads the selection named in freeWorkContext.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFreeWorkMode, selectedLessonStudents, journalGrades, freeWorkContext]);

  // "Ümumi bal" (Enter or leaving the field): a total of its own, the answer boxes emptied (no answers
  // are made up for it); an emptied total clears the row (the saved result goes when the journal is
  // saved); a wrong value changes nothing and stays marked until corrected.
  const applyQuickTotal = (studentId: number) => {
    const typed = String(freeWorkQuickDrafts[studentId] ?? '').trim();
    const current = freeWorkQuestionDrafts[studentId] || createEmptyFreeWorkAnswers();
    if (typed !== '' && (typed === freeWorkQuickValue(current) || resolveFreeWork(createEmptyFreeWorkAnswers(), typed) === 'invalid')) return;
    if (typed === '' && isBlankFreeWork(current)) return;
    touchedFreeWorkRef.current.add(studentId);
    setFreeWorkQuestionDrafts((drafts) => ({ ...drafts, [studentId]: createEmptyFreeWorkAnswers() }));
  };

  const openReplacementModal = async () => {
    if (!selectedLesson) {
      setJournalMessage('');
      setJournalError('Əvvəlcə dərs seçin');
      return;
    }

    try {
      setReplacementLoading(true);
      clearNotices();
      // Only colleagues who may hold this lesson (an account can be limited to other courses).
      const teachers = await fetchReplacementTeachers(selectedLesson.id);
      setReplacementTeachers(teachers);
      setReplacementTeacherId('');
      setReplacementNote('');
      setReplacementError('');
      setShowReplacementRequest(true);
    } catch (error) {
      setJournalMessage('');
      setJournalError(error instanceof Error ? error.message : 'Əvəzedici müəllimlərin siyahısı yüklənmədi');
    } finally {
      setReplacementLoading(false);
    }
  };

  // The teacher's corrections of this journal waiting for approval: their cells carry a dot. Read
  // again after a save or a new request (alertsVersion).
  const [pendingCells, setPendingCells] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!selectedCourse || !selectedSubject || !lessonTeams.length) {
      setPendingCells(new Set());
      return;
    }
    let cancelled = false;
    const number = (value: unknown) => Number(String(value ?? '').match(/\d+/)?.[0]);
    const teams = new Set(lessonTeams.map(Number));
    const subject = selectedSubject.trim().toLocaleLowerCase('az');
    fetchTeacherRequests()
      .then((requests) => {
        if (cancelled) return;
        setPendingCells(new Set(requests
          .filter((request) => request.requestType === 'grade-edit' && request.status === 'Gozlemede' && request.studentId
            && number(request.course) === Number(selectedCourse) && teams.has(number(request.team))
            && String(request.subject || '').trim().toLocaleLowerCase('az') === subject)
          .map((request) => `${String(request.date).slice(0, 10)}|${request.studentId}`)));
      })
      .catch(() => {
        // The dots are a hint; the requests themselves are in «Sorğularım».
      });
    return () => { cancelled = true; };
  }, [selectedCourse, selectedSubject, lessonTeams, alertsVersion]);

  // Held lessons of this journal before today with nothing saved: their columns are marked and open
  // the lesson to be filled in. Those before the journal's first day were written on paper.
  const journalStart = useAcademySettings().settings.rules.journalStart || '';
  const unfilledDates = useMemo(
    () => new Set(isFreeWorkMode || journalDataLoading ? [] : heldLessonDates.filter((date) => date < today && date >= journalStart && date !== selectedDate && !filledLessonDates.has(date))),
    [isFreeWorkMode, journalDataLoading, heldLessonDates, today, journalStart, selectedDate, filledLessonDates]
  );
  const openLessonDate = useCallback((date: string) => discardThen(() => {
    clearNotices();
    setJumpStudentId('');
    setSelectedDate(date);
  }), [discardThen, clearNotices]);

  // The correction dialog: one of the lessons whose journal is saved (the chosen day first), the
  // cadet, and the cell of that lesson as it is now. A lesson never saved is entered through the
  // journal itself, not corrected: an approved correction there would count the lesson as filled.
  const correctableLessonDates = useMemo(() => heldLessonDates.filter((date) => filledLessonDates.has(date)), [heldLessonDates, filledLessonDates]);
  const openEditRequest = () => {
    const latestSaved = correctableLessonDates[correctableLessonDates.length - 1] || '';
    setEditLessonDate(correctableLessonDates.includes(selectedDate) ? selectedDate : latestSaved);
    setEditStudentId('');
    setEditProposedValue('');
    setEditRequestMessage('');
    setEditError('');
    setShowEditRequest(true);
  };
  const editLessons = showEditRequest
    ? [...correctableLessonDates].reverse().map((date) => ({
        date,
        label: `${formatDisplayDate(date)}${date === today ? ' (bu gün)' : ''} · ${teacherKindLabel(kindOfDay(date))}`,
      }))
    : [];
  const editStudent = selectedLessonStudents.find((student) => String(student.id) === editStudentId) || null;
  const editKind = showEditRequest && editLessonDate ? kindOfDay(editLessonDate) : null;
  const editCurrentValue = editStudent && editKind
    ? cellValue(lessonCells(journalGrades, allAttendance, editLessonDate, editKind).get(editStudent.id))
    : null;
  const editMessageMaxLength = Math.max(
    20,
    REQUEST_MESSAGE_LIMIT - (editStudent ? correctionMessagePrefix(editStudent, editCurrentValue || '', editProposedValue).length : 60)
  );
  const canRequestCorrection = isFilterSelectionComplete && !journalDataLoading && selectedLessonStudents.length > 0 && correctableLessonDates.length > 0;
  const correctionHint = isFilterSelectionComplete && !journalDataLoading && selectedLessonStudents.length > 0 && !correctableLessonDates.length
    ? 'Düzəliş sorğusu yalnız yadda saxlanılmış dərs üçün göndərilir'
    : undefined;

  const handleEditRequest = async () => {
    if (editSubmitting) return;
    if (!editLessonDate || !editKind) {
      setEditError('Bu fəndən jurnalı yadda saxlanılmış dərs yoxdur');
      return;
    }
    if (!editStudent || !editProposedValue) {
      setEditError(isLectureMode ? 'Kursantı və yeni statusu seçin' : 'Kursantı və yeni qiyməti/statusu seçin');
      return;
    }
    const reason = editRequestMessage.trim();
    if (!reason) {
      setEditError('Düzəlişin səbəbini qeyd edin');
      return;
    }
    const currentValue = editCurrentValue || '';
    if (currentValue === editProposedValue) {
      setEditError('Yeni dəyər hazırkı ilə eynidir');
      return;
    }
    const message = `${correctionMessagePrefix(editStudent, currentValue, editProposedValue)}${reason}`;
    if (message.length > REQUEST_MESSAGE_LIMIT) {
      setEditError(`Səbəb ${message.length - REQUEST_MESSAGE_LIMIT} simvol qısaldılmalıdır`);
      return;
    }
    // 'cell': the whole cell changes — a grade means the cadet was present, a status removes the grade.
    const requestPayload: TeacherRequest = {
      id: Date.now(),
      teacherName: teacherSummary.fullName,
      course: formatCourseLabel(selectedCourse),
      team: `Taqım ${editStudent.team || selectedTeam}`,
      subject: selectedSubject,
      date: editLessonDate,
      message,
      createdAt: new Date().toISOString(),
      status: 'Gozlemede',
      requestType: 'grade-edit',
      studentId: editStudent.id,
      changeField: 'cell',
      currentValue,
      proposedValue: editProposedValue,
      lessonType: LESSON_KIND_LABELS[editKind],
    };

    try {
      setEditSubmitting(true);
      setEditError('');
      await createTeacherRequest(requestPayload);
      setShowEditRequest(false);
      setJournalError('');
      setJournalMessage('Düzəliş sorğusu göndərildi. Cavabı «Sorğularım» bölməsində görəcəksiniz.');
      toast.success('Düzəliş sorğusu göndərildi.');
      setAlertsVersion((value) => value + 1);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : 'Sorğu göndərilmədi');
    } finally {
      setEditSubmitting(false);
    }
  };

  const removeGradeRecord = (id: string) => {
    setJournalGrades((current) => current.filter((item) => item.id !== id));
  };

  // An emptied grade input removes the stored grade (the backend allows deleting your own unlocked grade).
  const deleteGradeRecord = async (record: GradeRecord) => {
    const response = await apiFetch(buildApiUrl(`/grades/${record.id}`), {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    if (!response.ok) {
      throw new Error(await readApiError(response, `Qiymət silinmədi: ${response.status}`));
    }
    removeGradeRecord(record.id);
  };

  const handleSaveJournal = async () => {
    if (savingRef.current) return;
    if (!isFilterSelectionComplete) {
      setJournalMessage('');
      setJournalError('Əvvəlcə kurs, taqım, fənn və tarix seçin');
      return;
    }
    if (!isFreeWorkMode && !selectedDate) return;
    if (!isFreeWorkMode && journalLocked) {
      setJournalMessage('');
      setJournalError('Bu jurnal artıq təsdiqlənib. Düzəliş etmək mümkün deyil.');
      return;
    }

    savingRef.current = true;
    let completed = 0;
    // Free work: the cadets whose result was written, whose emptied row removed one, and whose row
    // already read as its saved result (nothing sent).
    let saved = 0;
    let cleared = 0;
    let unchanged = 0;
    // Every cadet went through: a failure after this point is the reload's, not the save's.
    let allSaved = false;
    setSavingJournal(true);
    onSavingChange?.(true);
    setSaveProgress(0);
    clearNotices();

    // The saved records take the drafts' place on the screen, and the warnings recount.
    const showSaved = (reloaded: Awaited<ReturnType<typeof fetchLessonRecords>>) => {
      setHasUnsavedChanges(false);
      setAlertsVersion((value) => value + 1);
      setJournalError('');
      if (isFreeWorkMode) {
        touchedFreeWorkRef.current.clear();
        setJournalGrades(reloaded.grades);
        setJournalMessage(
          saved || cleared
            ? `${saved ? `${saved} kursantın sərbəst iş balı yadda saxlanıldı.` : ''}${cleared ? ` ${cleared} kursantın əvvəl yazılmış balı silindi.` : ''}`.trim()
            : unchanged
              ? 'Dəyişiklik yoxdur: sərbəst iş balları artıq yadda saxlanılıb.'
              : 'Sərbəst iş balı daxil edilməyib: yadda saxlanacaq qeyd yoxdur.'
        );
        return;
      }
      touchedGradeDraftsRef.current.clear();
      setJournalGrades(reloaded.grades);
      setJournalAttendance(reloaded.attendance);
      const count = selectedLessonStudents.length;
      // A lesson opened from the warnings is done: back to today's lesson of the same filters.
      const pastLesson = selectedDate !== today;
      if (pastLesson) setSelectedDate(today);
      const savedLesson = pastLesson ? `${formatDisplayDate(selectedDate)} dərsi üzrə ` : '';
      const back = !pastLesson ? '' : heldLessonDates.includes(today) ? ' Bu günün dərsi açıldı.' : ' Jurnal bu günə qayıtdı.';
      setJournalMessage(
        `${savedLesson}${count} kursantın qeydi yadda saxlanıldı və jurnal bağlandı.${back}`
      );
    };

    try {
      if (isFreeWorkMode) {
        // The records as they are now: a cadet saved by an interrupted attempt is skipped, not sent
        // again. Read here only; the screen keeps showing the drafts until the save is through.
        const fresh = await fetchLessonRecords(selectedCourse, selectedSubject, lessonTeams, false);
        // A total typed in "Ümumi bal" counts even without Enter; a wrong one stops the save.
        const resolved = new Map<number, FreeWorkEntry | null>();
        for (const student of selectedLessonStudents) {
          const entry = resolvedFreeWork(student.id);
          if (entry === 'invalid') {
            throw new Error(`${student.surname} ${student.name}: ümumi bal 0-dan ${FREE_WORK_QUESTION_COUNT}-a qədər tam ədəd olmalıdır`);
          }
          resolved.set(student.id, entry);
        }

        for (const student of selectedLessonStudents) {
          const entry = resolved.get(student.id) || null;
          const existing = existingFreeWorkGrade(fresh.grades, student.id);
          if (!entry) {
            // Nothing entered: the cadet has not handed the work in, so no 0 that would pull averages
            // down; an emptied row of a saved result removes that result.
            if (existing) {
              await deleteGradeRecord(existing);
              cleared += 1;
            }
            completed += 1;
            setSaveProgress((count) => count + 1);
            continue;
          }
          // A row that still reads as its saved result is not written again.
          if (freeWorkUnchanged(existing, entry)) {
            unchanged += 1;
            completed += 1;
            setSaveProgress((count) => count + 1);
            continue;
          }
          const totalScore = entry.total;
          // Only a total when the teacher typed only a total: no answers are made up for it.
          const note = entry.answers ? { entryType: 'free-work', answers: entry.answers, totalScore } : { entryType: 'free-work', totalScore };

          const gradeResponse = await apiFetch(buildApiUrl(existing ? `/grades/${existing.id}` : '/grades'), {
            method: existing ? 'PUT' : 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify(
              existing
                ? { grade: totalScore, note }
                : {
                    studentId: student.id,
                    grade: totalScore,
                    subject: selectedSubject,
                    courseId: selectedCourse,
                    teamId: selectedTeam,
                    date: currentFreeWorkDate,
                    note,
                  }
            ),
          });

          if (!gradeResponse.ok) {
            if (gradeResponse.status === 401) retryAfterSignInRef.current = true;
            throw new Error(await readApiError(gradeResponse, `Sərbəst iş qiyməti yadda saxlanmadı: ${gradeResponse.status}`));
          }
          saved += 1;
          completed += 1;
          setSaveProgress((count) => count + 1);
        }
      } else {
        // The whole lesson in one request: the server checks every cadet, then saves and locks the
        // lesson at once, or saves nothing and says why.
        const entries = selectedLessonStudents.map((student) => {
          const draft = (gradeDrafts[student.id] || '').trim();
          const status = attendanceOptions.find((option) => option.value === draft)?.value;
          const grade = draft === '' || status ? null : Number(draft);
          if (grade !== null && (!Number.isInteger(grade) || grade < GRADE_MIN || grade > GRADE_MAX)) {
            throw new Error(`${student.surname} ${student.name}: qiymət ${GRADE_MIN}-${GRADE_MAX} arasında tam ədəd olmalıdır`);
          }
          return { studentId: student.id, status: status || 'iştirak edir', grade };
        });
        const response = await apiFetch(buildApiUrl('/journal/lesson'), {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ subject: selectedSubject, date: selectedDate, lessonKind: journalKind || 'seminar', entries }),
        });
        if (!response.ok) {
          if (response.status === 401) retryAfterSignInRef.current = true;
          throw new Error(await readApiError(response, `Jurnal yadda saxlanmadı: ${response.status}`));
        }
        completed = entries.length;
        setSaveProgress(entries.length);
      }

      allSaved = true;
      showSaved(await fetchLessonRecords(selectedCourse, selectedSubject, lessonTeams, !isFreeWorkMode));
    } catch (error) {
      const reason = error instanceof Error ? error.message : isFreeWorkMode ? 'Sərbəst işlər yadda saxlanmadı' : 'Jurnal yadda saxlanmadı';
      // The grid shows what did get saved; the next "Yadda saxla" sends only the rest.
      let reloaded: Awaited<ReturnType<typeof fetchLessonRecords>> | null = null;
      try {
        reloaded = await fetchLessonRecords(selectedCourse, selectedSubject, lessonTeams, !isFreeWorkMode);
      } catch {
        // Said below; a retry reads the records again before it sends anything.
      }
      if (allSaved && reloaded) {
        // Only the reload after a complete save was lost: this one shows the saved lesson.
        showSaved(reloaded);
        return;
      }
      if (reloaded) {
        setJournalGrades(reloaded.grades);
        if (!isFreeWorkMode) setJournalAttendance(reloaded.attendance);
      }
      setJournalMessage('');
      if (allSaved) {
        setHasUnsavedChanges(false);
        setJournalError(`Qeydlər yadda saxlanıldı, lakin jurnal yenilənmədi: ${reason} Səhifəni yeniləyin.`);
        return;
      }
      setHasUnsavedChanges(true);
      const partial = completed ? `${completed} kursantın ${isFreeWorkMode ? 'balı' : 'qeydi'} saxlanıldı; qalanları saxlanmadı. ` : '';
      const retry = completed ? ' Qalanlarını «Yadda saxla» ilə yenidən göndərin.' : '';
      setJournalError(`${partial}${reason}${retry}`);
    } finally {
      savingRef.current = false;
      setSavingJournal(false);
      onSavingChange?.(false);
    }
  };

  saveJournalRef.current = () => void handleSaveJournal();

  // The substitute's name as it reads in the hand-over message; the longest candidate's when none
  // is chosen yet, so the note's limit never shrinks after typing.
  const chosenReplacementTeacher = replacementTeachers.find((teacher) => String(teacher.id) === String(replacementTeacherId)) || null;
  const replacementNoteMaxLength = Math.max(
    20,
    REQUEST_MESSAGE_LIMIT - handOverMessagePrefix(
      selectedLesson?.subject || selectedSubject,
      chosenReplacementTeacher ? replacementTeacherName(chosenReplacementTeacher) : replacementTeachers.map(replacementTeacherName).sort((a, b) => b.length - a.length)[0] || 'Müəllim'
    ).length
  );

  const handleReplacementRequest = async () => {
    if (!selectedLesson) {
      setReplacementError('Təhvil veriləcək dərs seçilməyib');
      return;
    }
    if (!chosenReplacementTeacher) {
      setReplacementError('Əvəzedici müəllimi seçin');
      return;
    }

    const teacherDisplayName = replacementTeacherName(chosenReplacementTeacher);
    const note = replacementNote.trim();
    const message = note
      ? `${handOverMessagePrefix(selectedLesson.subject, teacherDisplayName)}${note}`
      : `${selectedLesson.subject} dərsi ${teacherDisplayName} müəllimə təhvil verilsin.`;
    if (message.length > REQUEST_MESSAGE_LIMIT) {
      setReplacementError(`Qeyd ${message.length - REQUEST_MESSAGE_LIMIT} simvol qısaldılmalıdır`);
      return;
    }

    const payload: TeacherRequest = {
      id: Date.now(),
      teacherName: teacherSummary.fullName,
      course: formatCourseLabel(selectedLesson.course),
      team: `Taqım ${selectedLesson.team}`,
      subject: selectedLesson.subject,
      date: selectedLesson.date,
      message,
      createdAt: new Date().toISOString(),
      status: 'Gozlemede',
      requestType: 'replacement-teacher',
      // The substitute by id; the username only when the server still names it (older servers).
      targetTeacherId: String(chosenReplacementTeacher.id),
      ...(chosenReplacementTeacher.username ? { targetTeacherUsername: chosenReplacementTeacher.username } : {}),
      targetTeacherName: teacherDisplayName,
      // This lesson: the server hands over every platoon of a joint lecture with it.
      lessonId: selectedLesson.id,
    };

    try {
      setReplacementSubmitting(true);
      setReplacementError('');
      await createTeacherRequest(payload);
      const ownName = `${currentUser.name || ''} ${currentUser.surname || ''}`.trim();
      setReplacementTeacherLabel(`${teacherDisplayName} (${ownName || selectedLesson.teacher} əvəzinə)`);
      setShowReplacementRequest(false);
      setReplacementNote('');
      // The marks typed for a lesson that is no longer the teacher's are not unsaved work.
      setHasUnsavedChanges(false);
      setJournalError('');
      setJournalMessage(`Dərs ${teacherDisplayName} müəllimə təhvil verildi və onun jurnalına keçdi. İnspektor sorğuya sonra baxacaq; cavabı «Sorğularım» bölməsində görəcəksiniz.`);
      toast.success('Dərs təhvil verildi.');
      // The lesson is the substitute's now: the schedule and the warnings follow.
      setAlertsVersion((value) => value + 1);
      onScheduleChanged?.();
    } catch (error) {
      setReplacementError(error instanceof Error ? error.message : 'Əvəzedici müəllim sorğusu göndərilmədi');
    } finally {
      setReplacementSubmitting(false);
    }
  };

  const handleFreeWorkAnswerChange = (studentId: number, answerIndex: number, rawValue: string) => {
    // A box takes 0 or 1 only: anything else is not typed in, rather than quietly becoming 1.
    const value = rawValue.trim();
    if (value !== '' && value !== '0' && value !== '1') return;
    setHasUnsavedChanges(true);
    touchedFreeWorkRef.current.add(studentId);
    const normalizedValue = value;
    const nextAnswers = [...(freeWorkQuestionDrafts[studentId] || createEmptyFreeWorkAnswers())];
    nextAnswers[answerIndex] = normalizedValue;
    setFreeWorkQuestionDrafts((current) => ({ ...current, [studentId]: nextAnswers }));
    // An all-blank row shows no total: nothing was handed in, not 0 points.
    setFreeWorkQuickDrafts((current) => ({ ...current, [studentId]: freeWorkQuickValue(nextAnswers) }));
  };

  const gradeDraftsRef = useRef(gradeDrafts);
  gradeDraftsRef.current = gradeDrafts;

  // Only empty cells: marks and statuses already chosen stay as they are.
  const handleMarkBlankPresent = useCallback(() => {
    const currentDrafts = gradeDraftsRef.current;
    const blanks = selectedLessonStudents.filter((student) => !String(currentDrafts[student.id] || '').trim());
    if (!blanks.length) return;
    setHasUnsavedChanges(true);
    blanks.forEach((student) => touchedGradeDraftsRef.current.add(student.id));
    setGradeDrafts((current) => ({ ...current, ...Object.fromEntries(blanks.map((student) => [student.id, 'iştirak edir'])) }));
  }, [selectedLessonStudents]);

  const handleGradeDraftChange = useCallback((studentId: number, raw: string) => {
    setHasUnsavedChanges(true);
    touchedGradeDraftsRef.current.add(studentId);
    const nextValue = attendanceOptions.some((item) => item.value === raw) ? raw : normalizeGradeDraftInput(raw);
    setGradeDrafts((current) => ({ ...current, [studentId]: nextValue }));
  }, []);

  const handleLessonTypeChange = (nextType: LessonType) => {
    // "Seminar" is also the timetable's practice and kollokvium: picking it on one changes nothing.
    if (nextType === lessonType || (nextType === 'seminar' && (lessonType === 'practice' || lessonType === 'kollokvium'))) return;
    discardThen(() => {
      clearNotices();
      const nextDate = nextType === 'free-work'
        ? FREE_WORK_VALUE
        : selectedDate === FREE_WORK_VALUE ? bakuToday() : selectedDate;
      lessonTypeChoiceVersionRef.current += 1;
      // The teacher's own choice for this course: platoon and subject changes keep it.
      manualTypeCourseRef.current = selectedCourse;
      // Into or out of a lecture the second picker changes between birləşmə and platoon: the platoon
      // becomes its birləşmə (and back), the subject stays when that kind of lesson has it.
      const crossesLecture = (nextType === 'lecture') !== (lessonType === 'lecture');
      let nextTeam = selectedTeam;
      if (crossesLecture && selectedTeam) {
        if (nextType === 'lecture') nextTeam = lectureGroups.find((group) => group.includes(selectedTeam))?.[0] || '';
        else if (!assignedSchedule.some((item) => item.course === selectedCourse && item.team === selectedTeam && matchesLessonKind(item, nextType))) nextTeam = '';
      }
      const subjectFits = assignedSchedule.some(
        (item) => item.course === selectedCourse && item.team === nextTeam && item.subject === selectedSubject && matchesLessonKind(item, nextType)
      );
      const nextSubject = nextTeam && subjectFits ? selectedSubject : '';
      // Free work left behind takes its typed answers with it (the teacher agreed to drop them).
      if (lessonType === 'free-work') {
        touchedFreeWorkRef.current.clear();
        setFreeWorkQuestionDrafts({});
        setFreeWorkQuickDrafts({});
      }
      setLessonType(nextType);
      if (nextTeam !== selectedTeam) {
        pendingLessonRef.current = nextTeam ? { course: selectedCourse, team: nextTeam, subject: nextSubject, date: nextDate } : null;
        setSelectedTeam(nextTeam);
      } else if (nextSubject !== selectedSubject) {
        setSelectedSubject(nextSubject);
      }
      if (selectedCourse && nextTeam && nextSubject) setFiltersCollapsed(true);
      if (nextDate !== selectedDate) setSelectedDate(nextDate);
    });
  };

  // One save button: in the header while the filters are folded away, bottom-right otherwise.
  // Every button of the header: one height, one padding, one text size.
  const headerButton = 'inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed';
  const headerSecondary = `${headerButton} border border-slate-300 bg-white text-slate-900 shadow-sm hover:border-slate-400 hover:bg-slate-50 disabled:opacity-50`;
  const renderSaveButton = (_paddingClass?: string) => (
    <button
      type="button"
      onClick={() => setShowSavePreview(true)}
      disabled={!canWrite || savingJournal || journalLocked || journalDataLoading || !isFilterSelectionComplete || !selectedLessonStudents.length || noLessonOnDate}
      title={hasUnsavedChanges && !savingJournal ? 'Yadda saxlanmamış dəyişikliklər var' : undefined}
      data-testid="journal-save"
      className={`${headerButton} relative bg-brand text-white shadow-sm hover:bg-brand-hover active:bg-brand-deep disabled:bg-slate-100 disabled:text-meta`}
    >
      <Save className="h-4 w-4" />
      {!canWrite
        ? 'Yalnız baxış'
        : journalLocked
        ? 'Jurnal bağlıdır'
        : savingJournal
          ? isFreeWorkMode ? `Yadda saxlanılır ${saveProgress}/${selectedLessonStudents.length}` : 'Yadda saxlanılır...'
          : 'Yadda saxla'}
      {/* Marks typed and not yet saved: a dot on the button; the words are its description (title). */}
      {hasUnsavedChanges && !savingJournal && !journalLocked && (
        <span aria-hidden="true" className="absolute -right-1 -top-1 h-3 w-3 rounded-full bg-warning ring-2 ring-white" data-testid="journal-unsaved" />
      )}
    </button>
  );
  const isToday = selectedDate === today;
  return (
    <div className="flex flex-col pb-1 md:h-full md:min-h-0">
      <div className="mb-px flex shrink-0 flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div className={filtersCollapsed ? 'md:self-center' : 'translate-y-1 md:self-start'}>
          <h2 className="text-xl font-bold leading-none tracking-tight text-slate-900">
            Elektron jurnal{selectedTeacherLabel ? <span className="text-base font-semibold text-slate-600"> — {selectedTeacherLabel}</span> : null}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(
            <>
              {isFilterSelectionComplete && filtersCollapsed && (
                <button
                  type="button"
                  aria-label="Seçimləri dəyiş: kurs, taqım, fənn və dərs növü"
                  title={`${ordinal(selectedCourse)} kurs · ${isLectureMode ? `birləşmə: ${lectureGroupLabel(lessonTeams)}` : `${ordinal(selectedTeam)} taqım`} · ${selectedSubject} · ${LESSON_TYPE_LABELS[lessonType]}`}
                  onClick={() => setFiltersCollapsed(false)}
                  className={headerSecondary}
                >
                  <SlidersHorizontal className="h-4 w-4" /> Seçimləri dəyiş
                </button>
              )}
              <TodayLessonsMenu lessons={todayLessons} now={clock} openKey={`${selectedCourse}|${selectedTeam}|${selectedSubject}|${selectedDate}`} onOpen={(lesson) => openScheduledLesson(lesson)} />
              <TeacherAlerts onOpenLesson={openUnfilledLesson} onOpenCadet={openCadet} refreshKey={alertsVersion} />
              <button
                type="button"
                onClick={() => void openReplacementModal()}
                disabled={!canWrite || replacementLoading || !selectedLesson || isFreeWorkMode || journalLocked}
                title={journalLocked ? 'Yadda saxlanılmış dərs təhvil verilmir' : undefined}
                className={headerSecondary}
              >
                <ArrowRightLeft className="h-4 w-4" />
                {replacementLoading ? 'Yüklənir...' : 'Əvəzedici müəllim'}
              </button>
              {/* Free work is not locked: the teacher changes it in the journal, no request needed. */}
              {!isFreeWorkMode && (
                <button
                  type="button"
                  aria-label="Düzəliş sorğusu"
                  onClick={openEditRequest}
                  disabled={!canRequestCorrection}
                  title={correctionHint}
                  className={headerSecondary}
                >
                  <Edit3 className="h-4 w-4" />
                  Düzəliş sorğusu
                </button>
              )}
              {renderSaveButton('px-4')}
            </>
          )}
        </div>
      </div>

      {journalMessage && (
        <div className="mb-2 shrink-0 rounded-xl border border-success-border bg-success-soft px-4 py-2 text-sm text-success-strong">{journalMessage}</div>
      )}
      {journalError && (
        <div className="mb-2 shrink-0 rounded-xl border border-danger-border bg-danger-soft px-4 py-2 text-sm text-danger-strong">{journalError}</div>
      )}

      <ConfirmDialog request={discardRequest} onOpenChange={(open) => !open && setDiscardRequest(null)} />

      <SavePreviewDialog
        open={showSavePreview}
        onOpenChange={setShowSavePreview}
        course={selectedCourse}
        groupLabel={groupLabel}
        subject={selectedSubject}
        lessonLabel={LESSON_TYPE_LABELS[lessonType]}
        date={isFreeWorkMode ? currentFreeWorkDate : selectedDate}
        studentCount={selectedLessonStudents.length}
        isFreeWorkMode={isFreeWorkMode}
        attendanceOnly={isLectureMode}
        summary={saveSummary}
        onConfirm={() => void handleSaveJournal()}
      />

      <EditRequestDialog
        open={showEditRequest}
        onOpenChange={setShowEditRequest}
        lessons={editLessons}
        lessonDate={editLessonDate}
        onLessonDateChange={(value) => { setEditLessonDate(value); setEditProposedValue(''); setEditError(''); }}
        students={selectedLessonStudents}
        studentId={editStudentId}
        onStudentChange={(value) => { setEditStudentId(value); setEditError(''); }}
        attendanceOnly={isLectureMode}
        proposedValue={editProposedValue}
        onProposedValueChange={(value) => { setEditProposedValue(value); setEditError(''); }}
        currentValue={editCurrentValue}
        message={editRequestMessage}
        onMessageChange={setEditRequestMessage}
        messageMaxLength={editMessageMaxLength}
        error={editError}
        submitting={editSubmitting}
        onSubmit={() => void handleEditRequest()}
      />

      <ReplacementRequestDialog
        open={showReplacementRequest}
        onOpenChange={setShowReplacementRequest}
        lesson={selectedLesson}
        groupLabel={isLectureMode ? groupLabel : `${ordinal(selectedLesson?.team || selectedTeam)} taqım`}
        teachers={replacementTeachers}
        teacherId={replacementTeacherId}
        onTeacherChange={(value) => { setReplacementTeacherId(value); setReplacementError(''); }}
        note={replacementNote}
        onNoteChange={setReplacementNote}
        noteMaxLength={replacementNoteMaxLength}
        error={replacementError}
        submitting={replacementSubmitting}
        onSubmit={() => void handleReplacementRequest()}
      />

      <StudentScoreDialog
        student={selectedStudent}
        subject={selectedSubject}
        loading={studentScoreLoading}
        score={selectedStudentScore}
        error={studentScoreError}
        onClose={() => setSelectedStudent(null)}
      />


      {!filtersCollapsed && (
        <JournalFilters
          course={selectedCourse}
          team={selectedTeam}
          subject={selectedSubject}
          lessonType={lessonType}
          courseOptions={courseOptions}
          teamOptions={teamOptions}
          subjectOptions={subjectOptions}
          saving={savingJournal}
          canCollapse={isFilterSelectionComplete}
          onCollapse={() => setFiltersCollapsed(true)}
          onCourseChange={(value) => {
            if (value === selectedCourse) return;
            discardThen(() => {
              clearNotices();
              setJumpStudentId('');
              // Another course: the kind of lesson follows the timetable again.
              manualTypeCourseRef.current = null;
              setSelectedCourse(value);
            });
          }}
          onTeamChange={(value) => {
            if (value === selectedTeam) return;
            discardThen(() => {
              clearNotices();
              setJumpStudentId('');
              setSelectedTeam(value);
            });
          }}
          onSubjectChange={(value) => {
            if (value === selectedSubject) return;
            discardThen(() => {
              clearNotices();
              setJumpStudentId('');
              setSelectedSubject(value);
              if (value && selectedCourse && selectedTeam) setFiltersCollapsed(true);
            });
          }}
          onLessonTypeChange={handleLessonTypeChange}
          onReselect={returnToToday}
        />
      )}

      {isFilterSelectionComplete ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          {isFreeWorkMode && saveSummary.invalidNames.length > 0 && (
            <div role="alert" className="shrink-0 rounded-xl border border-danger-border bg-danger-soft px-4 py-2 text-sm text-danger-strong">
              Ümumi bal 0-dan {FREE_WORK_QUESTION_COUNT}-a qədər tam ədəd olmalıdır: <b>{saveSummary.invalidNames.join(', ')}</b>
            </div>
          )}
          {noLessonOnDate && !isFreeWorkMode && (
            <div role="status" className="shrink-0 rounded-xl border border-warning-border bg-warning-soft px-4 py-2 text-sm text-warning-strong">
              {isToday ? <>Bu gün ({formatDate(selectedDate)})</> : <>{formatDate(selectedDate)} tarixində</>}
              {lectureOnDate
                ? <> bu fəndən mühazirəniz var: «Dərs növü» sahəsində <b>Mühazirə</b> seçin.</>
                : <> bu fəndən dərsiniz yoxdur.{nextLessonDate ? <> Növbəti dərs: <b>{formatDate(nextLessonDate)}</b>.</> : null} Keçmiş dərslərin qiymətləri aşağıdadır.</>}
              {unfilledDates.size > 0 && (() => {
                const latest = [...unfilledDates].sort().pop()!;
                return <> <button type="button" onClick={() => openLessonDate(latest)} className="font-semibold underline underline-offset-2 hover:text-slate-900">{formatDate(latest)} dərsi doldurulmayıb — jurnalı aç</button></>;
              })()}
            </div>
          )}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex shrink-0 flex-col gap-2 border-b border-slate-200 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <p className="truncate text-sm font-semibold text-slate-800">{ordinal(selectedCourse)} kurs <span className="px-1 text-meta">/</span> {isLectureMode ? groupLabel : `${ordinal(selectedTeam)} taqım`} <span className="px-1 text-meta">/</span> {selectedSubject}</p>
                {/* The kind of lesson: a lecture or a seminar (see LESSON_TYPE_LABELS). */}
                <span data-testid="journal-kind" className="shrink-0 rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                  {LESSON_TYPE_LABELS[lessonType]}
                </span>
                {/* Today's lesson needs no date (the column has it); a past one opened to be filled says so. */}
                {selectedDate !== today && !isFreeWorkMode && (
                  <span className="shrink-0 rounded-lg border border-warning-border bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning-strong" data-testid="journal-past-lesson">
                    Keçmiş dərs · {formatDisplayDate(selectedDate)}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                {latestSubmittedAt && <span className="rounded-lg border border-success-border bg-success-soft px-2.5 py-1.5 text-xs font-medium text-success-strong">Yadda saxlanıb: {formatDateTime(latestSubmittedAt)}</span>}
                {!isFreeWorkMode && journalMatrixDateOptions.length > JOURNAL_DATE_PAGE_SIZE && (
                  <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label="Jurnalın dərsləri">
                    <button
                      type="button"
                      onClick={() => setWindowEnd(Math.max(JOURNAL_DATE_PAGE_SIZE - 1, shownEnd - JOURNAL_DATE_PAGE_SIZE))}
                      disabled={shownStart === 0}
                      aria-label="Əvvəlki dərslər"
                      className="h-9 w-8 rounded-md text-lg leading-none text-slate-700 hover:bg-slate-100 disabled:opacity-30"
                    >‹</button>
                    <span className="flex min-w-[148px] flex-col items-center px-1 text-center" data-testid="journal-window">
                      <span className="text-xs font-semibold text-slate-900">Dərs {shownStart + 1}–{shownEnd + 1} / {journalMatrixDateOptions.length}</span>
                      <span className="text-xs font-medium text-meta">{formatDisplayDate(journalMatrixDateOptions[shownStart])} – {formatDisplayDate(journalMatrixDateOptions[shownEnd])}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setWindowEnd(Math.min(journalMatrixDateOptions.length - 1, shownEnd + JOURNAL_DATE_PAGE_SIZE))}
                      disabled={shownEnd >= journalMatrixDateOptions.length - 1}
                      aria-label="Sonrakı dərslər"
                      className="h-9 w-8 rounded-md text-lg leading-none text-slate-700 hover:bg-slate-100 disabled:opacity-30"
                    >›</button>
                  </div>
                )}
              </div>
            </div>

          {journalDataLoading ? (
            <div className="px-6 py-8 text-sm text-slate-600">Jurnal məlumatları yüklənir...</div>
          ) : selectedLessonStudents.length === 0 ? (
            <div className="px-6 py-8 text-sm text-slate-600">Bu seçim üzrə kursant siyahısı tapılmadı.</div>
          ) : isFreeWorkMode ? (
            <FreeWorkTable
              students={selectedLessonStudents}
              jumpStudentId={jumpStudentId}
              answersById={freeWorkQuestionDrafts}
              quickById={freeWorkQuickDrafts}
              disabled={savingJournal || !canWrite}
              onAnswerChange={handleFreeWorkAnswerChange}
              onQuickChange={(studentId, value) => { setHasUnsavedChanges(true); touchedFreeWorkRef.current.add(studentId); setFreeWorkQuickDrafts((current) => ({ ...current, [studentId]: value })); }}
              onQuickApply={applyQuickTotal}
            />
          ) : (
            <JournalMatrixTable
              students={selectedLessonStudents}
              jumpStudentId={jumpStudentId}
              dateColumns={matrixDateColumns}
              topics={lessonTopics}
              slotCount={JOURNAL_DATE_PAGE_SIZE}
              selectedDate={selectedDate}
              grades={tableRecords.grades}
              attendance={tableRecords.attendance}
              drafts={gradeDrafts}
              saving={savingJournal}
              journalLocked={journalLocked}
              readOnly={!canWrite}
              unfilledDates={unfilledDates}
              onOpenDate={openLessonDate}
              pendingCells={pendingCells}
              onOpenStudent={handleOpenStudent}
              onDraftChange={handleGradeDraftChange}
              attendanceOnly={isLectureMode}
              onMarkBlankPresent={noLessonOnDate ? undefined : handleMarkBlankPresent}
              showTeam={lessonTeams.length > 1}
            />
          )}
          </div>

        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-600 shadow-sm">
          {courseOptions.length === 0 ? (
            scheduleStatus === 'loading' ? (
              'Dərs cədvəli yüklənir...'
            ) : scheduleStatus === 'error' ? (
              <div className="flex flex-col items-center gap-3">
                <p>Dərs cədvəli yüklənmədi.</p>
                {onReloadSchedule && (
                  <button
                    type="button"
                    onClick={onReloadSchedule}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 shadow-sm hover:border-slate-400 hover:bg-slate-50"
                  >
                    <RefreshCw className="h-4 w-4" /> Yenilə
                  </button>
                )}
              </div>
            ) : (
              'Cədvəldə sizə təyin olunmuş dərs tapılmadı.'
            )
          ) : todayLessons.length ? (
            <div className="mx-auto max-w-lg text-left">
              <p className="mb-2 text-center font-semibold text-slate-900">Bu günün dərsləri</p>
              <TodayLessonsList lessons={todayLessons} now={clock} onOpen={(lesson) => openScheduledLesson(lesson)} />
              <p className="mt-3 text-center text-xs text-meta">və ya yuxarıda kurs, dərs növü, taqım və fənn seçin</p>
            </div>
          ) : (
            'Bu gün dərsiniz yoxdur. Jurnalı görmək üçün kurs, dərs növü, taqım və fənn seçin.'
          )}
        </div>
      )}
    </div>
  );
}
