import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { RightsMap } from '@backend/services/accessRights';
import { Login } from '@/app/components/login';
import { AnnouncementBar } from '@/app/components/announcement-bar';
import { ChangePasswordDialog } from '@/app/components/change-password-dialog';
import { MySchedule } from '@/app/components/my-schedule';
import { Dashboard } from '@/app/components/dashboard';
import { ExecutiveHome } from '@/app/leadership/executive-home';
// Each screen is a separate download: a teacher never loads the management screens and the reverse.
const ElektronJurnal = lazy(() => import('@/app/components/elektron-jurnal').then((module) => ({ default: module.ElektronJurnal })));
const TeacherAdmission = lazy(() => import('@/app/components/teacher-admission').then((module) => ({ default: module.TeacherAdmission })));
import { ScheduleEntry } from '@/app/components/schedule-upload';
const AdminKursantlar = lazy(() => import('@/app/components/admin-kursantlar').then((module) => ({ default: module.AdminKursantlar })));
const AuditLog = lazy(() => import('@/app/components/audit-log').then((module) => ({ default: module.AuditLog })));
const leadershipPages = () => import('@/app/leadership/pages');
const GradesPage = lazy(() => leadershipPages().then((module) => ({ default: module.GradesPage })));
const AttendancePage = lazy(() => leadershipPages().then((module) => ({ default: module.AttendancePage })));
const FreeWorkPage = lazy(() => leadershipPages().then((module) => ({ default: module.FreeWorkPage })));
const TeachersPage = lazy(() => leadershipPages().then((module) => ({ default: module.TeachersPage })));
const AlertsPage = lazy(() => leadershipPages().then((module) => ({ default: module.AlertsPage })));
const ExamsPage = lazy(() => leadershipPages().then((module) => ({ default: module.ExamsPage })));
const SchedulePage = lazy(() => leadershipPages().then((module) => ({ default: module.SchedulePage })));
const JournalsPage = lazy(() => leadershipPages().then((module) => ({ default: module.JournalsPage })));
const ManagementPage = lazy(() => leadershipPages().then((module) => ({ default: module.ManagementPage })));
const SystemPage = lazy(() => import('@/app/leadership/system-page').then((module) => ({ default: module.SystemPage })));
const CoursesPage = lazy(() => leadershipPages().then((module) => ({ default: module.CoursesPage })));
const RequestsPage = lazy(() => import('@/app/leadership/requests-page').then((module) => ({ default: module.RequestsPage })));
const ReportsPage = lazy(() => import('@/app/leadership/reports-page').then((module) => ({ default: module.ReportsPage })));
const ClubsPage = lazy(() => import('@/app/leadership/clubs-page').then((module) => ({ default: module.ClubsPage })));
const WeeklyReportPage = lazy(() => import('@/app/leadership/weekly-report').then((module) => ({ default: module.WeeklyReportPage })));
import { AlertCircle, CalendarDays, KeyRound, LogOut, Menu, MonitorPlay, PanelLeftClose, PanelLeftOpen, Search, UserRound, UserSearch, Users, X } from 'lucide-react';
import { fetchRequestSummary } from '@/app/lib/request-api';
import { apiFetch, buildApiUrl, clearAuthToken, getAuthHeaders, getAuthToken, notifyAuthRestored, onAuthExpired } from '@/app/lib/api';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { Toaster } from '@/app/components/ui/sonner';
import { SessionExpiredDialog } from '@/app/components/session-expired-dialog';
import { SessionWarningDialog } from '@/app/components/session-warning-dialog';
import { useSessionWatch } from '@/app/lib/session-watch';
import { ConfirmDialog, type ConfirmDialogState } from '@/app/components/confirm-dialog';
import { MyRequests } from '@/app/components/my-requests';
import { toast } from 'sonner';
import { bakuToday } from '@/app/lib/academy-time';
import { normalizeLessonKind, type LessonKind } from '@backend/services/lessonKinds';
import type { NotificationKind } from '@/app/components/notifications';
import { setFullSubjectNames } from '@/app/lib/subject-names';
import { installSpotlight } from '@/app/lib/spotlight';
import { CommandPalette, type PaletteItem } from '@/app/components/command-palette';
import { HeaderClock } from '@/app/components/header-clock';
import { ScheduleProvider, type ScheduleMeta } from '@/app/components/platoon-picker';
import { normalizePersonName, normalizeReplacementText, REPLACEMENT_NOTE } from '@backend/services/teacherNames';
import { ordinal } from '@backend/services/ordinals';
import { isItSubject } from '@/app/lib/platoon-groups';
import type { ExamMode } from '@/app/leadership/pages';
import type { ScheduleFocus } from '@/app/leadership/schedule-viewer';
import type { JournalTarget } from '@/app/components/teacher-insights';
import {
  GROUP_LABELS,
  GROUP_ORDER,
  canOpen,
  defaultPage,
  hashOf,
  pageFromHash,
  sectionsFor,
  setAccountRights,
  setSystemAccess,
  type Page,
  type Role,
  type Section,
} from '@/app/leadership/sections';
import { invalidateExamOptions } from '@/app/lib/session-store';
import { SectionLoading } from '@/app/components/workspace-ui';
import { loadAcademySettings, useAcademySettings } from '@/app/lib/academy-settings';
import { useBranding, useBrowserBranding } from '@/app/components/branding';

// lessonType: the journal of that kind opens (a lecture keeps attendance only, the others grades).
type JournalFocus = { course: string; team: string; subject: string; date: string; studentId?: number; lessonType?: LessonKind; nonce: number };

// The lesson "Jurnalda aç" opens for a cadet: the latest held one of the subject, a graded one when
// the platoon has any (the grades are what admission depends on), a lecture when it has lectures
// only; before the first lesson, the first one to come.
function journalLessonForStudent(schedule: ScheduleEntry[], target: { course: string; team: string; subject: string }, today: string) {
  const lessons = schedule.filter((lesson) => lesson.course === target.course && lesson.team === target.team && lesson.subject === target.subject && lesson.date);
  const held = lessons.filter((lesson) => lesson.date <= today);
  const pool = held.length ? held : lessons;
  const graded = pool.filter((lesson) => lesson.lessonKind !== 'lecture');
  const order = (left: ScheduleEntry, right: ScheduleEntry) => left.date.localeCompare(right.date) || String(left.startTime || '').localeCompare(String(right.startTime || ''));
  const candidates = [...(graded.length ? graded : pool)].sort(order);
  const lesson = held.length ? candidates[candidates.length - 1] : candidates[0];
  if (!lesson) return { date: today };
  return { date: lesson.date, lessonType: (lesson.lessonKind || 'seminar') as LessonKind };
}

interface UserInfo {
  role: Role;
  id?: string;
  username?: string;
  name: string;
  surname: string;
  title: string;
  kafedra?: string;
  // Inspector scope: { course, team }, team 0 = the whole course.
  assignedCourses?: Array<{ course: number; team: number }>;
  // The technical panel is theirs (backend services/systemAccess.ts).
  systemAdmin?: boolean;
  // The sections they may open and change (backend services/accessRights.ts).
  rights?: RightsMap;
}

type CourseSummary = {
  label: string;
  key: string;
  count: number;
};

const adminPopupCourses: CourseSummary[] = [
  { label: '1-ci kurs', key: '1-ci kurs', count: 0 },
  { label: '2-ci kurs', key: '2-ci kurs', count: 0 },
  { label: '3-cü kurs', key: '3-cu kurs', count: 0 },
  { label: '4-cü kurs', key: '4-cu kurs', count: 0 },
];

function getRequestPopupStorageKey(user: UserInfo | null) {
  return `admin-request-popup-dismissed:${user?.id || user?.username || 'unknown'}`;
}

// Inspectors only see the tiles of their own courses; admins see all four.
function getPopupCourses(user: UserInfo | null) {
  if (user?.role !== 'inspector') return adminPopupCourses;
  const courses = new Set((user.assignedCourses || []).map((item) => Number(item.course)));
  const own = adminPopupCourses.filter((_, index) => courses.has(index + 1));
  return own.length ? own : adminPopupCourses;
}

type DismissedRequestCounts = { total: number; courses: Record<string, number> };

function readDismissedRequestCounts(user: UserInfo | null): DismissedRequestCounts | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(getRequestPopupStorageKey(user)) || 'null');
    return parsed && typeof parsed === 'object' && parsed.courses ? parsed : null;
  } catch {
    return null;
  }
}

// The popup comes back only when requests were added after it was closed, not when the
// manager has just approved or deleted some of them.
function hasNewRequests(total: number, courses: CourseSummary[], dismissed: DismissedRequestCounts | null) {
  if (total === 0) return false;
  if (!dismissed) return true;
  return total > (Number(dismissed.total) || 0)
    || courses.some((course) => course.count > (Number(dismissed.courses[course.key]) || 0));
}

function writeDismissedRequestCounts(user: UserInfo | null, counts: DismissedRequestCounts | null) {
  try {
    if (counts) localStorage.setItem(getRequestPopupStorageKey(user), JSON.stringify(counts));
    else localStorage.removeItem(getRequestPopupStorageKey(user));
  } catch {
    // Storage unavailable: the popup simply shows again next time.
  }
}

// The section is kept in the address ("#/qiymetler"), so a reload or the browser's back button
// returns to it.
function writePageHash(page: Page, replace = false) {
  // The same section keeps its address with the choices after "?" (course, platoon).
  if (window.location.hash.split('?')[0] === hashOf(page)) return;
  const url = `${window.location.pathname}${window.location.search}${hashOf(page)}`;
  if (replace) window.history.replaceState(null, '', url);
  else window.history.pushState(null, '', url);
}

function clearPageHash() {
  if (pageFromHash(window.location.hash)) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
}

function initialPageFor(role: Role) {
  const fromHash = pageFromHash(window.location.hash);
  return fromHash && canOpen(role, fromHash) ? fromHash : defaultPage(role);
}

// From Tailwind's md breakpoint the menu is a column on the left; below it, a bar at the bottom
// with the main sections and a button that opens the whole list.
const SIDEBAR_QUERY = '(min-width: 48rem)';
function useSidebarLayout() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(SIDEBAR_QUERY);
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    },
    () => window.matchMedia(SIDEBAR_QUERY).matches,
  );
}

// The sections a phone's bottom bar keeps at hand; the rest are in the menu.
const BOTTOM_BAR_PAGES: Record<Role, Page[]> = {
  admin: ['dashboard', 'student-search', 'courses'],
  // Inspectors answer their course's requests from the phone too.
  inspector: ['dashboard', 'journals', 'requests'],
  teacher: [],
};

// Screens that require the full 20k timetable rows on managers; others use lightweight /schedule/meta.
const NEEDS_FULL_SCHEDULE = new Set<Page>(['schedule', 'journals', 'management']);

function mapScheduleEntries(rows: any[]): ScheduleEntry[] {
  return rows.map((item: any) => ({
    id: item?.id ? String(item.id) : undefined,
    date: String(item?.date || ''),
    course: String(item?.course || ''),
    team: String(item?.team || ''),
    subject: String(item?.subject || ''),
    topic: String(item?.topic || ''),
    teacher: String(item?.teacher || ''),
    teacherIds: Array.isArray(item?.teacherIds) ? item.teacherIds : undefined,
    unresolvedTeacherNames: item?.unresolvedTeacherNames,
    replacedTeacherIds: item?.replacedTeacherIds,
    replacedTeacher: item?.replacedTeacher ? String(item.replacedTeacher) : undefined,
    kafedra: String(item?.kafedra || ''),
    time: item?.startTime && item?.endTime ? `${item.startTime}-${item.endTime}` : '',
    classroom: String(item?.room || ''),
    startTime: item?.startTime ? String(item.startTime) : '',
    endTime: item?.endTime ? String(item.endTime) : '',
    room: String(item?.room || ''),
    lessonKind: normalizeLessonKind(item?.lessonKind),
  }));
}

function deriveScheduleSummary(schedule: ScheduleEntry[]) {
  const platoonMap = new Map<string, { course: string; team: string }>();
  const itCounts = new Map<string, { course: string; team: string; it: number; all: number }>();
  const teachersByKey = new Map<string, { name: string; subjects: Set<string> }>();
  const namesOf = new Map<string, Array<[key: string, name: string]>>();
  const lessonDays = new Set<string>();
  for (const entry of schedule) {
    if (entry.date) lessonDays.add(entry.date);
    if (entry.course && entry.team) {
      const platoonKey = `${entry.course}|${entry.team}`;
      if (!platoonMap.has(platoonKey)) platoonMap.set(platoonKey, { course: entry.course, team: entry.team });
      let count = itCounts.get(platoonKey);
      if (!count) {
        count = { course: entry.course, team: entry.team, it: 0, all: 0 };
        itCounts.set(platoonKey, count);
      }
      count.all += 1;
      if (isItSubject(entry.subject)) count.it += 1;
    }
    const text = entry.teacher || '';
    let names = namesOf.get(text);
    if (!names) {
      names = normalizeReplacementText(text).split('/')
        .map((part) => part.replace(REPLACEMENT_NOTE, '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .map((name): [string, string] => [normalizePersonName(name), name]);
      namesOf.set(text, names);
    }
    for (const [key, name] of names) {
      const item = teachersByKey.get(key) || { name, subjects: new Set<string>() };
      if (entry.subject) item.subjects.add(entry.subject);
      teachersByKey.set(key, item);
    }
  }
  const platoons = [...platoonMap.values()].sort(
    (left, right) => Number(left.course) - Number(right.course) || Number(left.team) - Number(right.team),
  );
  const itPlatoons = new Set<string>();
  for (const [key, count] of itCounts.entries()) {
    if (count.it * 2 > count.all) itPlatoons.add(key);
  }
  const teachers = [...teachersByKey.values()]
    .map((item) => ({ name: item.name, subjects: [...item.subjects] }))
    .sort((left, right) => left.name.localeCompare(right.name, 'az'));
  return { platoons, itPlatoons, teachers, lessonDays };
}

function groupSections(sections: Section[]) {
  return GROUP_ORDER
    .map((group) => ({ group, label: GROUP_LABELS[group], items: sections.filter((section) => section.group === group) }))
    .filter((group) => group.items.length > 0);
}

function App() {
  const [authBootstrapping, setAuthBootstrapping] = useState(true);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [currentPage, setCurrentPage] = useState<Page>('dashboard');
  const [schedule, setSchedule] = useState<ScheduleEntry[]>([]);
  const [scheduleMeta, setScheduleMeta] = useState<ScheduleMeta | null>(null);
  const [fullScheduleLoaded, setFullScheduleLoaded] = useState(false);
  // The schedule loads after sign-in; screens say "loading" or show the error instead of "no lessons".
  const [scheduleStatus, setScheduleStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [scheduleVersion, setScheduleVersion] = useState(0);
  const loadedScheduleVersionRef = useRef(-1);
  const inFlightScheduleRef = useRef<{ generation: number; version: number } | null>(null);
  const [journalFocus, setJournalFocus] = useState<JournalFocus | null>(null);
  const [journalDirty, setJournalDirty] = useState(false);
  const [journalSaving, setJournalSaving] = useState(false);
  // Typed exam scores not saved yet: leaving the exams section asks first.
  const [examsDirty, setExamsDirty] = useState(false);
  const [examMode, setExamMode] = useState<ExamMode>('overview');
  // The kind of warning the warnings section opens on (the home page's cards choose it).
  const [alertsKind, setAlertsKind] = useState<NotificationKind>('admission');
  // The course the courses section opens on when the home page sends there.
  const [coursesFocus, setCoursesFocus] = useState<number | undefined>(undefined);
  const [user, setUser] = useState<UserInfo | null>(null);
  // Set when the token expires during work: the screen stays, a sign-in dialog asks for the password.
  const [sessionExpiredMessage, setSessionExpiredMessage] = useState<string | null>(null);
  const isLoggedInRef = useRef(false);
  // Bumped on every sign-out, so answers for the previous user are not applied to the next one.
  const sessionGenerationRef = useRef(0);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);
  // Presentation mode, for a meeting room's big screen: no left menu and larger type. The session's
  // idle limit still applies; Esc or the button leaves the mode.
  const [presentation, setPresentation] = useState(false);
  useEffect(() => {
    document.documentElement.classList.toggle('presentation-mode', presentation);
    if (!presentation) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[role="dialog"]')) setPresentation(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presentation]);
  const [pendingRequestByCourse, setPendingRequestByCourse] = useState<CourseSummary[]>(adminPopupCourses);
  // Bumped when a request is answered or deleted, so the menu's count follows at once.
  const [requestsVersion, setRequestsVersion] = useState(0);
  const [showAdminRequestPopup, setShowAdminRequestPopup] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // The quick search (Ctrl+K) and what it hands to the screens it opens.
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [scheduleNonce, setScheduleNonce] = useState(0);
  const [journalsNonce, setJournalsNonce] = useState(0);
  const [studentQuery, setStudentQuery] = useState<{ text: string; nonce: number } | null>(null);
  const sidebarLayout = useSidebarLayout();
  // The left menu can shrink to icons; the choice is remembered in this browser.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('academy-sidebar-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const toggleSidebar = () =>
    setSidebarCollapsed((collapsed) => {
      try {
        localStorage.setItem('academy-sidebar-collapsed', collapsed ? '0' : '1');
      } catch {
        // storage may be unavailable
      }
      return !collapsed;
    });
  // Admins manage the whole academy; inspectors have the same screens for the courses assigned to them.
  const role = user?.role;
  // A teacher who leaves the journal with unsaved marks (to look up Giriş balları, say) finds the
  // lesson as it was: the journal stays mounted, out of sight, until its marks are saved or dropped.
  const keepJournal = role === 'teacher' && (journalDirty || journalSaving);
  // Leadership reads ADİAK and XDİAK by their full names; set before any screen asks the server.
  setFullSubjectNames(role === 'admin');
  // The technical panel is in the menu of technical administrators only.
  setSystemAccess(user?.systemAdmin === true);
  setAccountRights(user?.rights);
  const isManager = role === 'admin' || role === 'inspector';
  const isTeacher = role === 'teacher';
  const sections = sectionsFor(role);
  const sectionGroups = groupSections(sections);
  // The pending requests are the inspectors' to answer; leadership is not called to them.
  const badgeFor = (page: Page) => (page === 'requests' && role === 'inspector' ? pendingRequestCount : 0);

  const userDisplayName = [user?.name, user?.surname].filter(Boolean).join(' ');
  const userInitials = [user?.name, user?.surname]
    .filter(Boolean)
    .map((part) => String(part).trim().charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'PA';
  const userRoleLabel = role === 'admin' ? 'Rəhbərlik' : role === 'inspector' ? 'İnspektor' : 'Müəllim';

  // Unsaved work that leaving would lose: `then` runs at once when there is none, and after the user
  // agrees in the site's own dialog when there is. The journal's unsaved marks are not lost by going
  // to another page (the journal stays open behind it, see keepJournal), only by signing out; the
  // exam screen's scores are lost by leaving it.
  const [leaveRequest, setLeaveRequest] = useState<ConfirmDialogState | null>(null);
  const unsavedWork = ({ signOut = false } = {}) =>
    signOut && journalDirty ? 'Jurnalda yadda saxlanmamış qeydlər var.'
      : currentPage === 'exams' && examsDirty ? 'İmtahan cədvəlində yadda saxlanmamış ballar var.'
        : '';
  const leavePage = (then: () => void, { signOut = false } = {}) => {
    if (currentPage === 'journal' && journalSaving) {
      toast.info('Jurnal yadda saxlanılır. Bitməsini gözləyin.');
      return;
    }
    const unsaved = unsavedWork({ signOut });
    if (!unsaved) {
      then();
      return;
    }
    setLeaveRequest({
      title: 'Dəyişikliklər yadda saxlanmayıb',
      description: `${unsaved} Davam etsəniz, onlar itəcək.`,
      confirmLabel: 'Dəyişiklikləri at',
      cancelLabel: 'Geri qayıt',
      destructive: true,
      onConfirm: () => {
        setLeaveRequest(null);
        then();
      },
    });
  };
  // A change of section shows the new page at once. (A view transition, tried before, made the
  // browser picture the whole old page first: a switch took several times longer.)
  const goToPage = (page: Page, fromHistory = false) => {
    // The journal reports its own state; it stays open with unsaved marks (keepJournal).
    setExamsDirty(false);
    // Back to a journal with unsaved marks: the lesson it shows stays, so does the lesson it was opened on.
    if (page === 'journal' && !journalDirty) setJournalFocus(null);
    // A search brought by the quick search belongs to that one visit.
    if (page !== 'student-search') setStudentQuery(null);
    setCurrentPage(page);
    setMobileMenuOpen(false);
    if (!fromHistory) writePageHash(page);
  };
  const navigatePage = (page: Page) => {
    setMobileMenuOpen(false);
    if (page === currentPage || !canOpen(role, page)) return;
    leavePage(() => goToPage(page));
  };
  // The quick search opens a platoon's or a teacher's week, or a day: the timetable mounts afresh
  // and takes the choice (focusSchedule).
  const openSchedule = (focus: ScheduleFocus) => {
    if (!canOpen(role, 'schedule')) return;
    leavePage(() => void import('@/app/leadership/schedule-viewer').then((module) => {
      module.focusSchedule(focus);
      setScheduleNonce((value) => value + 1);
      if (currentPage !== 'schedule') goToPage('schedule');
    }));
  };
  // A lesson's journal opened from another section (a teacher's unwritten lesson): the journals'
  // viewer mounts afresh on it (focusJournalLesson).
  const openJournalLesson = (target: JournalTarget) => {
    if (!canOpen(role, 'journals')) return;
    leavePage(() => void import('@/app/leadership/journal-viewer').then((module) => {
      module.focusJournalLesson(target);
      setJournalsNonce((value) => value + 1);
      if (currentPage !== 'journals') goToPage('journals');
    }));
  };
  const openStudentSearch = (text: string) => {
    if (!canOpen(role, 'student-search')) return;
    leavePage(() => {
      setStudentQuery({ text, nonce: Date.now() });
      if (currentPage !== 'student-search') goToPage('student-search');
    });
  };
  // The palette's items keep their actions across renders; the actions read the latest state here.
  const paletteActions = useRef<{
    navigatePage: (page: Page) => void;
    openSchedule: (focus: ScheduleFocus) => void;
    openStudentSearch: (text: string) => void;
    openAlerts: (kind: NotificationKind) => void;
  } | null>(null);
  paletteActions.current = {
    navigatePage,
    openSchedule,
    openStudentSearch,
    openAlerts: (kind) => {
      setAlertsKind(kind);
      navigatePage('alerts');
    },
  };
  const { platoons, itPlatoons, teachers, lessonDays } = useMemo(() => {
    if (!fullScheduleLoaded && scheduleMeta) {
      return {
        platoons: scheduleMeta.platoons,
        itPlatoons: new Set(scheduleMeta.itPlatoons),
        teachers: scheduleMeta.teachers,
        lessonDays: new Set(scheduleMeta.lessonDays),
      };
    }
    return deriveScheduleSummary(schedule);
  }, [fullScheduleLoaded, scheduleMeta, schedule]);
  const paletteItems = useMemo<PaletteItem[]>(() => {
    if (role !== 'admin' && role !== 'inspector') return [];
    const act = () => paletteActions.current;
    const items: PaletteItem[] = sectionsFor(role).map((section) => ({
      id: `section:${section.page}`,
      group: 'Bölmələr',
      label: section.label,
      hint: GROUP_LABELS[section.group] || undefined,
      icon: section.icon,
      keywords: section.description,
      run: () => act()?.navigatePage(section.page),
    }));
    if (canOpen(role, 'schedule')) {
      items.push({ id: 'action:today', group: 'Tez keçid', label: 'Bu günün dərs cədvəli', hint: 'Dərs cədvəli', icon: CalendarDays, keywords: 'bu gün indi dərslər', run: () => act()?.openSchedule({ view: 'day', date: bakuToday() }) });
    }
    if (canOpen(role, 'alerts')) {
      items.push({ id: 'action:unfilled', group: 'Tez keçid', label: 'Yazılmamış jurnallar', hint: 'Xəbərdarlıqlar', icon: AlertCircle, keywords: 'doldurulmamış jurnal yazılmayıb', run: () => act()?.openAlerts('unfilled') });
    }
    if (canOpen(role, 'schedule')) {
      for (const { course, team } of platoons) {
        const it = itPlatoons.has(`${course}|${team}`);
        items.push({ id: `team:${course}|${team}`, group: 'Taqımlar', label: `${ordinal(course)} kurs, ${ordinal(team)} taqım${it ? ' · İT' : ''}`, hint: 'Həftəlik cədvəl', icon: Users, keywords: `${course}/${team} ${course}-${team}${it ? ' it ixtisası' : ''}`, run: () => act()?.openSchedule({ view: 'team', course, team }) });
      }
      for (const teacher of teachers) {
        const subjects = [...teacher.subjects];
        items.push({ id: `teacher:${normalizePersonName(teacher.name)}`, group: 'Müəllimlər', label: teacher.name, hint: subjects.slice(0, 2).join(', ') || 'Həftəlik cədvəl', icon: UserRound, keywords: subjects.join(' '), run: () => act()?.openSchedule({ view: 'teacher', teacher: teacher.name }) });
      }
    }
    return items;
  }, [role, platoons, teachers, itPlatoons]);
  // A cadet is found by the search screen itself: the typed text is handed to it.
  const paletteExtra = useCallback((text: string): PaletteItem[] => (
    role && canOpen(role, 'student-search') && text.length >= 2
      ? [{ id: 'action:student-search', group: 'Kursantlar', label: `«${text}» üzrə kursant axtar`, hint: 'Kursant axtarışı', icon: UserSearch, run: () => paletteActions.current?.openStudentSearch(text) }]
      : []
  ), [role]);
  const openJournalForStudent = async (target: { course: string; team: string; subject: string; studentId: number }) => {
    // Inspectors read journals in the journals' viewer; only teachers have the editable journal.
    if (role !== 'teacher') {
      let source = schedule;
      if (!fullScheduleLoaded) {
        try {
          const response = await apiFetch(
            buildApiUrl('/schedule', { course: target.course, team: target.team, compact: '1' }),
            { headers: getAuthHeaders(false) },
          );
          if (response.ok) {
            const rows = await response.json();
            if (Array.isArray(rows)) source = mapScheduleEntries(rows);
          }
        } catch {
          // Fall back to empty schedule -> opens today's date
        }
      }
      const lesson = journalLessonForStudent(source, target, bakuToday());
      openJournalLesson({ course: Number(target.course), team: Number(target.team), subject: target.subject, lecture: lesson.lessonType === 'lecture', date: lesson.date });
      return;
    }
    const open = () => {
      setJournalFocus({ ...target, ...journalLessonForStudent(schedule, target, bakuToday()), nonce: Date.now() });
      setCurrentPage('journal');
      writePageHash('journal');
    };
    // The journal opens afresh on the cadet's lesson: unsaved marks of the lesson it holds would go.
    if (!journalDirty) {
      open();
      return;
    }
    setLeaveRequest({
      title: 'Dəyişikliklər yadda saxlanmayıb',
      description: 'Jurnalda yadda saxlanmamış qeydlər var. Başqa dərsi açsanız, onlar itəcək.',
      confirmLabel: 'Qeydləri at, dərsi aç',
      cancelLabel: 'Geri qayıt',
      destructive: true,
      onConfirm: () => {
        setLeaveRequest(null);
        open();
      },
    });
  };
  const reloadSchedule = () => {
    invalidateExamOptions();
    loadedScheduleVersionRef.current = -1;
    setFullScheduleLoaded(false);
    setScheduleVersion((value) => value + 1);
  };
  const handleScheduleUpdate = useCallback((nextSchedule: ScheduleEntry[]) => {
    invalidateExamOptions();
    loadedScheduleVersionRef.current = scheduleVersion;
    setSchedule(nextSchedule);
    setFullScheduleLoaded(true);
    setScheduleStatus('ready');
  }, [scheduleVersion]);
  // "Dərs cədvəlim": a lesson of the week opens in the teacher's journal (asking first about unsaved marks).
  const openOwnLesson = (target: { course: string; team: string; subject: string; date: string }) => {
    const open = () => {
      setJournalFocus({ ...target, nonce: Date.now() });
      setCurrentPage('journal');
      writePageHash('journal');
    };
    if (!journalDirty) {
      open();
      return;
    }
    setLeaveRequest({
      title: 'Dəyişikliklər yadda saxlanmayıb',
      description: 'Jurnalda yadda saxlanmamış qeydlər var. Başqa dərsi açsanız, onlar itəcək.',
      confirmLabel: 'Qeydləri at, dərsi aç',
      cancelLabel: 'Geri qayıt',
      destructive: true,
      onConfirm: () => {
        setLeaveRequest(null);
        open();
      },
    });
  };

  const resetSession = () => {
    sessionGenerationRef.current += 1;
    setIsLoggedIn(false);
    setUser(null);
    // Resets the session store so the next person at a shared computer starts clean.
    clearAuthToken();
    loadedScheduleVersionRef.current = -1;
    inFlightScheduleRef.current = null;
    setSchedule([]);
    setScheduleMeta(null);
    setFullScheduleLoaded(false);
    setScheduleStatus('loading');
    setSessionExpiredMessage(null);
    setShowAdminRequestPopup(false);
    setPendingRequestCount(0);
    setPendingRequestByCourse(adminPopupCourses);
    setCurrentPage('dashboard');
    setPresentation(false);
    setJournalDirty(false);
    setJournalSaving(false);
    setExamsDirty(false);
    setJournalFocus(null);
    setMobileMenuOpen(false);
    clearPageHash();
  };

  useEffect(() => {
    isLoggedInRef.current = isLoggedIn;
  }, [isLoggedIn]);
  // The server ends a session by role-specific inactivity or by the absolute limit; a few minutes before, the page offers to continue.
  // The rights as the server has them now: an admin may have narrowed or opened sections meanwhile.
  const followRights = useCallback((rights: RightsMap) => {
    setUser((current) => (current && JSON.stringify(current.rights) !== JSON.stringify(rights) ? { ...current, rights } : current));
  }, []);
  const sessionWatch = useSessionWatch(isLoggedIn && !sessionExpiredMessage, followRights);
  const [warningClosed, setWarningClosed] = useState(false);
  useEffect(() => { if (!sessionWatch.warning) setWarningClosed(false); }, [sessionWatch.warning]);
  useEffect(() => onAuthExpired((message) => {
    if (isLoggedInRef.current) setSessionExpiredMessage(message);
    else resetSession();
  }), []);

  // The browser's back and forward buttons move between sections, asking first about unsaved work.
  useEffect(() => {
    if (!isLoggedIn) return;
    const onPopState = () => {
      const page = pageFromHash(window.location.hash);
      if (!page || page === currentPage) return;
      if (!canOpen(role, page)) {
        writePageHash(currentPage, true);
        return;
      }
      if (!unsavedWork() && !(currentPage === 'journal' && journalSaving)) {
        goToPage(page, true);
        return;
      }
      // The address goes back until the user decides; agreeing then moves on as a new step.
      writePageHash(currentPage, true);
      leavePage(() => goToPage(page));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  });

  useEffect(() => {
    const restoreSession = async () => {
      const params = new URLSearchParams(window.location.search);
      if (params.get('freshLogin') === '1') {
        clearAuthToken();
        window.history.replaceState(null, '', window.location.pathname);
        setIsLoggedIn(false);
        setUser(null);
        setAuthBootstrapping(false);
        return;
      }

      const token = getAuthToken();
      if (!token) {
        setAuthBootstrapping(false);
        return;
      }

      try {
        const response = await apiFetch(buildApiUrl('/auth/profile'), {
          headers: getAuthHeaders(false),
        });

        if (!response.ok) {
          clearAuthToken();
          setIsLoggedIn(false);
          setUser(null);
          setAuthBootstrapping(false);
          return;
        }

        const teacher = await response.json();
        const restoredRole: Role =
          teacher?.isAdmin
            ? 'admin'
            : teacher?.isInspector || teacher?.role === 'inspector'
              ? 'inspector'
              : 'teacher';

        setUser({
          role: restoredRole,
          id: teacher?.id,
          username: teacher?.username,
          name: teacher?.name || '',
          surname: teacher?.surname || '',
          title: teacher?.title || '',
          kafedra: teacher?.kafedra || '',
          assignedCourses: Array.isArray(teacher?.assignedCourses) ? teacher.assignedCourses : [],
          systemAdmin: teacher?.systemAdmin === true,
          rights: teacher?.rights && typeof teacher.rights === 'object' ? teacher.rights : undefined,
        });
        setIsLoggedIn(true);
        // The menu's rights before the first page is chosen (the render sets them again).
        setSystemAccess(teacher?.systemAdmin === true);
        setAccountRights(teacher?.rights);
        const page = initialPageFor(restoredRole);
        setCurrentPage(page);
        writePageHash(page, true);
      } catch {
        clearAuthToken();
        setIsLoggedIn(false);
        setUser(null);
      } finally {
        setAuthBootstrapping(false);
      }
    };

    void restoreSession();
  }, []);

  useEffect(() => {
    if (!isLoggedIn || !isManager) {
      setScheduleMeta(null);
      return;
    }
    const generation = sessionGenerationRef.current;
    const loadMeta = async () => {
      const token = getAuthToken();
      if (!token) return;
      try {
        const response = await apiFetch(buildApiUrl('/schedule/meta'), {
          headers: getAuthHeaders(false),
        });
        if (generation !== sessionGenerationRef.current || !response.ok) return;
        const data = await response.json();
        if (generation !== sessionGenerationRef.current || !data || typeof data !== 'object') return;
        setScheduleMeta(data as ScheduleMeta);
      } catch {
        // Quick search & platoon groups fall back cleanly once full schedule loads.
      }
    };
    void loadMeta();
  }, [isLoggedIn, isManager, scheduleVersion]);

  useEffect(() => {
    const token = getAuthToken();
    if (!token || !isLoggedIn || !role) return;
    const needsFull = role === 'teacher' || NEEDS_FULL_SCHEDULE.has(currentPage);
    if (!needsFull) return;
    if (loadedScheduleVersionRef.current === scheduleVersion) return;
    const generation = sessionGenerationRef.current;
    const requestedVersion = scheduleVersion;
    if (inFlightScheduleRef.current?.generation === generation && inFlightScheduleRef.current?.version === requestedVersion) return;
    inFlightScheduleRef.current = { generation, version: requestedVersion };

    const loadSchedule = async () => {
      setScheduleStatus((current) => (loadedScheduleVersionRef.current === requestedVersion && current === 'ready' ? current : 'loading'));
      try {
        const response = await apiFetch(buildApiUrl('/schedule?compact=1'), {
          headers: getAuthHeaders(false),
        });
        if (generation !== sessionGenerationRef.current) return;
        if (!response.ok) {
          setScheduleStatus('error');
          return;
        }
        const rows = await response.json();
        if (generation !== sessionGenerationRef.current) return;
        // An answer that is not a list is a failed load, not "no lessons".
        if (!Array.isArray(rows)) {
          setScheduleStatus('error');
          return;
        }
        loadedScheduleVersionRef.current = requestedVersion;
        setSchedule(mapScheduleEntries(rows));
        setFullScheduleLoaded(true);
        setScheduleStatus('ready');
      } catch {
        if (generation === sessionGenerationRef.current) setScheduleStatus('error');
      } finally {
        if (inFlightScheduleRef.current?.generation === generation && inFlightScheduleRef.current?.version === requestedVersion) {
          inFlightScheduleRef.current = null;
        }
      }
    };
    void loadSchedule();
  }, [isLoggedIn, role, currentPage, scheduleVersion]);

  useEffect(() => {
    // The pending-request badge follows every page change; the popup only opens on the dashboard.
    const loadRequestCount = async () => {
      if (role !== 'inspector') {
        setShowAdminRequestPopup(false);
        return;
      }

      try {
        const summary = await fetchRequestSummary();
        const nextCourseCounts = getPopupCourses(user).map((course) => ({
          ...course,
          count: summary.courses.find((item) => item.key === course.key)?.count || 0,
        }));
        const dismissed = readDismissedRequestCounts(user);
        setPendingRequestCount(summary.total);
        setPendingRequestByCourse(nextCourseCounts);
        if (summary.total === 0) {
          writeDismissedRequestCounts(user, null);
        } else if (dismissed) {
          // Handled requests lower the remembered counts, so a request added later still opens the popup.
          writeDismissedRequestCounts(user, {
            total: Math.min(Number(dismissed.total) || 0, summary.total),
            courses: Object.fromEntries(
              nextCourseCounts.map((course) => [course.key, Math.min(Number(dismissed.courses[course.key]) || 0, course.count)])
            ),
          });
        }
        setShowAdminRequestPopup(currentPage === 'dashboard' && hasNewRequests(summary.total, nextCourseCounts, dismissed));
      } catch {
        setPendingRequestCount(0);
        setPendingRequestByCourse(adminPopupCourses);
        setShowAdminRequestPopup(false);
      }
    };

    void loadRequestCount();
  }, [user, currentPage, role, requestsVersion]);

  const dismissAdminRequestPopup = () => {
    writeDismissedRequestCounts(user, {
      total: pendingRequestCount,
      courses: Object.fromEntries(pendingRequestByCourse.map((course) => [course.key, course.count])),
    });
    setShowAdminRequestPopup(false);
  };

  useEffect(() => {
    if (role === 'teacher' && currentPage === 'dashboard') {
      setCurrentPage('journal');
    }
  }, [role, currentPage]);

  // A section closed meanwhile (the account's rights changed) gives way to the first one left.
  useEffect(() => {
    if (!user || canOpen(role, currentPage)) return;
    const next = defaultPage(role);
    if (next !== currentPage && canOpen(role, next)) {
      setCurrentPage(next);
      writePageHash(next, true);
    }
  }, [user, role, currentPage]);

  useEffect(() => installSpotlight(), []);

  // The academy's settings (lesson times, rules, names) as the site opens; the screens render again
  // with them. Until they come, the defaults stand.
  useAcademySettings();
  const brand = useBranding();
  useBrowserBranding();
  // Read again once signed in: the announcement (Elan) is only given to signed-in users.
  useEffect(() => {
    loadAcademySettings().catch(() => undefined);
  }, [isLoggedIn]);

  // Ctrl+K (⌘K) opens the quick search anywhere, "/" too when no field is being typed in.
  useEffect(() => {
    if (!isLoggedIn || !isManager) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      event.preventDefault();
      setPaletteOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isLoggedIn, isManager]);

  if (authBootstrapping) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-brand-deep px-4">
        <div className="rounded-3xl border border-white/15 bg-white/10 px-10 py-8 text-center text-white shadow-2xl backdrop-blur-xl">
          <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-2 border-white/25 border-t-live-on-dark" />
          <p className="text-lg font-semibold">Sessiya yoxlanılır...</p>
          <p className="mt-2 text-sm text-slate-300">Zəhmət olmasa gözləyin</p>
        </div>
      </div>
    );
  }

  if (!isLoggedIn) {
    return <Login onLogin={(userInfo) => {
      setUser(userInfo);
      setIsLoggedIn(true);
      setSystemAccess(userInfo.systemAdmin === true);
      setAccountRights(userInfo.rights);
      const page = initialPageFor(userInfo.role);
      setCurrentPage(page);
      writePageHash(page, true);
    }} />;
  }

  const BADGE_PLACES = {
    inline: 'min-w-5 px-1.5 text-[11px] leading-5',
    corner: 'absolute right-1 top-1 min-w-4 px-1 text-[10px] leading-4',
    // Icons only below lg, the full row from lg.
    responsive: 'absolute right-1 top-1 min-w-4 px-1 text-[10px] leading-4 lg:static lg:min-w-5 lg:px-1.5 lg:text-[11px] lg:leading-5',
  };
  const badge = (count: number, place: keyof typeof BADGE_PLACES) => (count > 0 ? (
    <span className={`inline-flex items-center justify-center rounded-full bg-danger font-bold text-white ${BADGE_PLACES[place]}`}>
      {count > 99 ? '99+' : count}
    </span>
  ) : null);

  // A section in the left menu or in the phone's menu list.
  const menuButton = (section: Section, layout: 'sidebar' | 'list') => {
    const { page, label, icon: Icon, testId } = section;
    const active = currentPage === page;
    const iconsOnly = layout === 'sidebar' && sidebarCollapsed;
    return (
      <button
        key={page}
        type="button"
        data-testid={testId}
        aria-current={active ? 'page' : undefined}
        title={label}
        onClick={() => navigatePage(page)}
        className={`relative isolate flex w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium transition-colors ${
          // The left menu is dense enough to fit all sections on a 900-pixel-high screen.
          layout === 'list' ? 'py-3' : 'py-1.5'
        } ${iconsOnly ? 'justify-center' : layout === 'sidebar' ? 'justify-center lg:justify-start' : ''} ${
          active ? (layout === 'sidebar' ? 'text-white' : 'bg-brand text-white shadow-sm') : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
        }`}
      >
        {/* In the left menu the chosen item's background is its own element, under the icon and the
            label, which slides to the next item. */}
        {active && layout === 'sidebar' && <span aria-hidden="true" className="absolute inset-0 -z-10 rounded-xl bg-brand shadow-sm" />}
        <Icon className="h-4.5 w-4.5 shrink-0" />
        <span className={layout === 'list' ? 'min-w-0 flex-1 truncate' : iconsOnly ? 'sr-only' : 'sr-only lg:not-sr-only lg:min-w-0 lg:flex-1 lg:truncate'}>{label}</span>
        {badge(badgeFor(page), layout === 'list' ? 'inline' : iconsOnly ? 'corner' : 'responsive')}
      </button>
    );
  };

  const showManagerMenu = isManager && sections.length > 1;
  const bottomBarSections = role ? BOTTOM_BAR_PAGES[role].map((page) => sections.find((section) => section.page === page)).filter((section): section is Section => Boolean(section)) : [];

  return (
    <div className="academy-app h-dvh overflow-hidden bg-page">
      <a
        href="#main-content"
        onClick={(event) => {
          // The address keeps the section, not this jump.
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
        className="fixed left-4 top-3 z-60 -translate-y-20 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-900 shadow-xl transition-transform focus:translate-y-0"
      >
        Əsas məzmuna keç
      </a>
      <header className="relative z-40 border-b-2 border-gold bg-brand text-white shadow-sm">
        <div className={`flex ${isTeacher ? 'h-13.75' : 'h-16'} w-full items-center justify-between gap-2 px-3 sm:px-4 md:px-6`}>
          <button
            type="button"
            onClick={() => navigatePage(isManager ? 'dashboard' : 'journal')}
            className="flex min-w-0 items-center gap-2.5 rounded-lg text-left sm:min-w-62.5 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring-on-dark"
            aria-label="Ana səhifəyə keç"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center">
              <img src={brand.logo} alt={brand.academyName} className="h-10 w-10 object-contain" />
            </span>
            <span className="hidden min-w-0 sm:block">
              <span className="block truncate text-[15px] font-semibold leading-tight tracking-[0.01em]">
                {brand.systemName}
              </span>
              <span className="mt-0.5 block truncate text-[11px] text-slate-300">{brand.academyLine}</span>
            </span>
          </button>

          {isTeacher && (
            <nav aria-label="Müəllim bölmələri" className="flex min-w-0 flex-1 items-center justify-center gap-1 sm:gap-2">
              {sections.map(({ page, label, icon: Icon, testId }) => (
                <button
                  key={page}
                  type="button"
                  data-testid={testId}
                  aria-current={currentPage === page ? 'page' : undefined}
                  onClick={() => navigatePage(page)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors sm:px-3 sm:text-sm focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring-on-dark ${currentPage === page ? 'bg-white text-brand shadow-sm' : 'text-slate-200 hover:bg-white/10 hover:text-white'}`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{label}</span>
                </button>
              ))}
            </nav>
          )}

          {isManager && (
            <div className="flex min-w-0 flex-1 items-center justify-end sm:justify-center">
              <button
                type="button"
                data-testid="palette-open"
                aria-haspopup="dialog"
                aria-keyshortcuts="Control+K Meta+K"
                title="Sürətli axtarış (Ctrl+K)"
                onClick={() => setPaletteOpen(true)}
                className="flex h-10 w-10 shrink-0 items-center justify-center gap-2.5 rounded-xl border border-white/15 bg-white/[0.07] text-left text-sm text-slate-300 transition-colors hover:border-white/30 hover:bg-white/[0.12] hover:text-white focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring-on-dark sm:w-full sm:max-w-md sm:justify-start sm:px-3"
              >
                <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="sr-only min-w-0 flex-1 truncate sm:not-sr-only">Axtarış: bölmə, taqım, müəllim...</span>
                <span className="hidden shrink-0 items-center gap-1 md:flex" aria-hidden="true"><kbd className="key key-on-dark">Ctrl</kbd><kbd className="key key-on-dark">K</kbd></span>
              </button>
            </div>
          )}

          <div className="flex shrink-0 items-center gap-2 border-l border-white/20 pl-2 sm:pl-3">
            {/* Baku time and the pair going on now; for a teacher, a day of their own lessons. */}
            <HeaderClock teachingDay={lessonDays.has(bakuToday())} />
            <div className="flex items-center gap-2 rounded-md bg-white/10 px-1.5 py-1 ring-1 ring-white/15 sm:px-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-xs font-bold text-white ring-1 ring-white/40">
                {userInitials}
              </span>
              <span className="hidden max-w-36 text-left xl:block">
                <span className="block truncate text-xs font-semibold text-white">{userDisplayName}</span>
                <span className="block truncate text-xs text-slate-300">{userRoleLabel}</span>
              </span>
            </div>
            {isManager && (
              <button
                type="button"
                aria-pressed={presentation}
                aria-label={presentation ? 'Təqdimat rejimindən çıx' : 'Təqdimat rejimi'}
                title={presentation ? 'Təqdimat rejimindən çıx (Esc)' : 'Təqdimat rejimi: böyük ekran üçün, menyusuz və iri yazı'}
                onClick={() => setPresentation((value) => !value)}
                data-testid="presentation-toggle"
                className={`flex items-center gap-1.5 rounded-md p-2 transition-colors sm:px-2.5 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring-on-dark ${presentation ? 'bg-white/15 text-white' : 'text-slate-200 hover:bg-white/10 hover:text-white'}`}
              >
                <MonitorPlay className="h-4.5 w-4.5" />
              </button>
            )}
            <button
              type="button"
              aria-label="Şifrəni dəyiş"
              title="Şifrəni dəyiş"
              onClick={() => setPasswordOpen(true)}
              data-testid="change-password-open"
              className="flex items-center gap-1.5 rounded-md p-2 text-slate-200 transition-colors hover:bg-white/10 hover:text-white sm:px-2.5 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring-on-dark"
            >
              <KeyRound className="h-4.5 w-4.5" />
            </button>
            <button
              type="button"
              aria-label="Çıxış"
              title="Çıxış"
              onClick={() => leavePage(() => {
                void apiFetch(buildApiUrl('/auth/logout'), {
                  method: 'POST',
                  headers: getAuthHeaders(false),
                }).finally(resetSession);
              }, { signOut: true })}
              className="flex items-center gap-1.5 rounded-md p-2 text-slate-200 transition-colors hover:bg-white/10 hover:text-white sm:px-2.5 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring-on-dark"
            >
              <LogOut className="h-4.5 w-4.5" />
              <span className="hidden text-xs font-medium 2xl:inline">Çıxış</span>
            </button>
          </div>
        </div>
      </header>
      <ChangePasswordDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} />

      <div className={`flex ${isTeacher ? 'h-[calc(100dvh-3.5625rem)]' : 'h-[calc(100dvh-4.125rem)]'}`}>
        {showManagerMenu && sidebarLayout && !presentation && (
          <aside className={`flex shrink-0 flex-col border-r border-slate-200 bg-white transition-[width] duration-200 ${sidebarCollapsed ? 'w-17' : 'w-17 lg:w-60'}`}>
            <nav aria-label="Əsas bölmələr" className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5">
              {sectionGroups.map(({ group, label, items }, index) => (
                <div key={group} role="group" aria-label={label || 'Əsas səhifə'} className={index ? 'mt-2' : ''}>
                  {label && (
                    <>
                      <p className={`px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-meta ${sidebarCollapsed ? 'hidden' : 'hidden lg:block'}`}>{label}</p>
                      <div aria-hidden="true" className={`mx-2 mb-2 border-t border-slate-200 ${sidebarCollapsed ? '' : 'lg:hidden'}`} />
                    </>
                  )}
                  <div className="space-y-0.5">{items.map((section) => menuButton(section, 'sidebar'))}</div>
                </div>
              ))}
            </nav>
            <button
              type="button"
              onClick={() => toggleSidebar()}
              aria-label={sidebarCollapsed ? 'Menyunu genişləndir' : 'Menyunu daralt'}
              title={sidebarCollapsed ? 'Menyunu genişləndir' : 'Menyunu daralt'}
              className="hidden items-center gap-2 border-t border-slate-200 px-5 py-3 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 lg:flex"
            >
              {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
              {!sidebarCollapsed && 'Menyunu daralt'}
            </button>
          </aside>
        )}

        {showManagerMenu && !sidebarLayout && (
          <nav aria-label="Əsas bölmələr" className="fixed inset-x-0 bottom-0 z-30 flex justify-around gap-1 border-t border-slate-200 bg-white px-1 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
            {bottomBarSections.map(({ page, label, icon: Icon }) => (
              <button
                key={page}
                type="button"
                data-testid={`bottom-nav-${page}`}
                aria-current={currentPage === page ? 'page' : undefined}
                onClick={() => navigatePage(page)}
                className={`relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[10px] font-medium transition-colors ${currentPage === page ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-slate-100'}`}
              >
                <Icon className="h-4.5 w-4.5 shrink-0" />
                <span className="max-w-full truncate">{label}</span>
                {badge(badgeFor(page), 'corner')}
              </button>
            ))}
            <button
              type="button"
              data-testid="bottom-nav-menu"
              aria-haspopup="dialog"
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen(true)}
              className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[10px] font-medium transition-colors ${bottomBarSections.some((section) => section.page === currentPage) ? 'text-slate-700 hover:bg-slate-100' : 'bg-brand-soft text-brand'}`}
            >
              <Menu className="h-4.5 w-4.5 shrink-0" />
              <span>Menyu</span>
            </button>
          </nav>
        )}

      <main
        id="main-content"
        tabIndex={-1}
        // While the session dialog waits for a password, the screen under it is blurred: on a shared
        // classroom computer the next person does not read it. It stays mounted, so unsaved work is kept.
        aria-hidden={sessionExpiredMessage ? true : undefined}
        className={`academy-content page-area isolate min-h-0 min-w-0 flex-1 overflow-y-auto bg-page ${sessionExpiredMessage ? 'pointer-events-none select-none blur-lg' : ''} ${isTeacher ? currentPage === 'journal' ? 'px-2 pt-0 pb-0 md:px-3 md:pt-0 md:pb-0 lg:px-4' : 'px-2 pt-0 pb-2 md:px-3 md:pt-0 md:pb-3 lg:px-4' : 'px-3 pt-4 pb-24 md:px-6 md:py-6 lg:px-8'}`}
        data-testid="main-content"
        data-page={currentPage}
      >
          {/* Every screen that names platoons reads their birləşmə and the İT platoons from the timetable. */}
          <ScheduleProvider schedule={schedule} meta={fullScheduleLoaded ? null : scheduleMeta}>
          <Suspense fallback={<SectionLoading />}>
          <AnnouncementBar role={role} />
          {user && sections.length === 0 && (
            <p className="work-surface p-6 text-sm text-slate-700" data-testid="no-sections">Hesabınıza hələ heç bir bölmə açılmayıb. Səlahiyyət üçün akademiyanın rəhbərliyinə müraciət edin.</p>
          )}
          {user && canOpen(role, currentPage) && (
            <>
              {currentPage === 'dashboard' && role === 'admin' && (
                <ExecutiveHome
                  userName={userDisplayName}
                  schedule={schedule}
                  scheduleMeta={fullScheduleLoaded ? null : scheduleMeta}
                  onOpenCourse={(course) => {
                    setCoursesFocus(course);
                    navigatePage('courses');
                  }}
                  onOpenAttendance={() => navigatePage('attendance')}
                  onOpenSection={(page) => navigatePage(page)}
                />
              )}
              {currentPage === 'dashboard' && role !== 'admin' && (
                <Dashboard
                  pendingRequestCount={pendingRequestCount}
                  onOpenRequests={() => navigatePage('requests')}
                  onOpenAlerts={(kind) => {
                    setAlertsKind(kind);
                    navigatePage('alerts');
                  }}
                  onOpenAudit={() => navigatePage('audit')}
                />
              )}
              {keepJournal && currentPage !== 'journal' && (
                <div role="status" className="mt-2 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-sm text-warning-strong" data-testid="journal-kept-notice">
                  <span>Jurnalda yadda saxlanmamış qeydlər var: dərs olduğu kimi açıq qalıb.</span>
                  <button type="button" onClick={() => navigatePage('journal')} className="rounded-lg border border-warning-border bg-white px-2.5 py-1 text-xs font-semibold hover:bg-warning-soft">Jurnala qayıt</button>
                </div>
              )}
              {(currentPage === 'journal' || keepJournal) && (
                <div className={currentPage === 'journal' ? 'contents' : 'hidden'}>
                  <ElektronJurnal key={journalFocus?.nonce || 'journal'} schedule={schedule} scheduleStatus={scheduleStatus} onReloadSchedule={reloadSchedule} currentUser={user} initialFocus={journalFocus} onDirtyChange={setJournalDirty} onSavingChange={setJournalSaving} active={currentPage === 'journal'} onScheduleChanged={reloadSchedule} />
                </div>
              )}
              {currentPage === 'my-requests' && <MyRequests />}
              {currentPage === 'my-schedule' && <MySchedule schedule={schedule} onOpenJournal={openOwnLesson} />}
              {currentPage === 'admission' && <TeacherAdmission schedule={schedule} scheduleStatus={scheduleStatus} onReloadSchedule={reloadSchedule} currentUser={user} onOpenJournal={(target) => void openJournalForStudent(target)} />}
              {currentPage === 'journals' && <JournalsPage key={journalsNonce} role={user.role} schedule={schedule} scheduleStatus={scheduleStatus} />}
              {currentPage === 'schedule' && <SchedulePage key={scheduleNonce} role={user.role} schedule={schedule} scheduleStatus={scheduleStatus} onScheduleUpdate={handleScheduleUpdate} onReloadSchedule={reloadSchedule} />}
              {currentPage === 'teachers' && <TeachersPage role={user.role} onOpenSchedule={(teacher) => openSchedule({ view: 'teacher', teacher })} onOpenJournal={openJournalLesson} />}
              {currentPage === 'grades' && <GradesPage role={user.role} />}
              {currentPage === 'attendance' && <AttendancePage role={user.role} />}
              {currentPage === 'free-work' && <FreeWorkPage role={user.role} />}
              {currentPage === 'exams' && (
                <ExamsPage
                  role={user.role}
                  mode={examMode}
                  onDirtyChange={setExamsDirty}
                  onModeChange={(mode) => leavePage(() => {
                    setExamsDirty(false);
                    setExamMode(mode);
                  })}
                />
              )}
              {currentPage === 'student-search' && <AdminKursantlar key={studentQuery?.nonce || 'search'} mode="search" viewerRole={user.role} initialQuery={studentQuery?.text} />}
              {currentPage === 'courses' && <CoursesPage role={user.role} initialCourse={coursesFocus} />}
              {currentPage === 'clubs' && <ClubsPage role={user.role} />}
              {currentPage === 'archive' && <AdminKursantlar mode="archive" viewerRole={user.role} />}
              {currentPage === 'alerts' && (
                <AlertsPage
                  role={user.role}
                  initialKind={alertsKind}
                  pendingRequestCount={pendingRequestCount}
                  onOpenRequests={() => navigatePage('requests')}
                  onOpenSemesterExams={() => {
                    setExamMode('semester');
                    navigatePage('exams');
                  }}
                />
              )}
              {currentPage === 'requests' && <RequestsPage role={user.role} onChanged={() => setRequestsVersion((value) => value + 1)} />}
              {currentPage === 'audit' && <AuditLog />}
              {currentPage === 'reports' && <ReportsPage role={user.role} />}
              {currentPage === 'weekly' && <WeeklyReportPage role={user.role} />}
              {currentPage === 'management' && <ManagementPage role={user.role} />}
              {currentPage === 'system' && <SystemPage role={user.role} />}
            </>
          )}
          </Suspense>
          </ScheduleProvider>
      </main>
      </div>

      {/* Bottom right: a notice never covers the header's buttons (Yadda saxla, Çıxış). */}
      <Toaster richColors position="bottom-right" />
      <ConfirmDialog request={leaveRequest} onOpenChange={(open) => !open && setLeaveRequest(null)} />
      {isManager && <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} items={paletteItems} extraFor={paletteExtra} />}
      <SessionWarningDialog
        warning={warningClosed ? null : sessionWatch.warning}
        onContinue={() => void sessionWatch.extend()}
        onClose={() => setWarningClosed(true)}
      />
      <SessionExpiredDialog
        open={Boolean(sessionExpiredMessage)}
        message={sessionExpiredMessage || ''}
        username={user?.username || ''}
        userId={user?.id}
        onRestored={() => {
          setSessionExpiredMessage(null);
          // A timetable that failed on the expired session loads again with the new one, and so
          // do the records of an open journal (the cadets saved before the session died show as saved).
          if (scheduleStatus === 'error') reloadSchedule();
          notifyAuthRestored();
        }}
        onLogout={resetSession}
      />

      <Dialog open={showManagerMenu && !sidebarLayout && mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <DialogContent hideClose className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden rounded-3xl border-slate-200 p-0 shadow-2xl">
          <DialogHeader className="flex-row items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <DialogTitle className="text-lg font-bold text-slate-900">Bölmələr</DialogTitle>
              <DialogDescription className="text-xs">{userDisplayName} · {userRoleLabel}</DialogDescription>
            </div>
            <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Menyunu bağla" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100">
              <X className="h-5 w-5" />
            </button>
          </DialogHeader>
          <nav aria-label="Bütün bölmələr" className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            {sectionGroups.map(({ group, label, items }, index) => (
              <div key={group} role="group" aria-label={label || 'Əsas səhifə'} className={index ? 'mt-3' : ''}>
                {label && <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-meta">{label}</p>}
                <div className="space-y-0.5">{items.map((section) => menuButton(section, 'list'))}</div>
              </div>
            ))}
          </nav>
        </DialogContent>
      </Dialog>

      <Dialog
        open={role === 'inspector' && currentPage === 'dashboard' && showAdminRequestPopup}
        onOpenChange={(open) => {
          if (!open) dismissAdminRequestPopup();
        }}
      >
        <DialogContent className="max-w-md overflow-y-auto rounded-3xl border-slate-200 p-0 shadow-2xl">
          <DialogHeader className="border-b border-slate-100 bg-slate-50 px-6 py-5">
            <DialogTitle className="text-xl font-bold text-slate-900">Sorğu bildirişi</DialogTitle>
            <DialogDescription>Müəllim sorğuları bölməsində sizi gözləyən sorğular</DialogDescription>
          </DialogHeader>
          <div className="px-6 py-5">
            <div className={`mb-4 grid gap-3 ${pendingRequestByCourse.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {pendingRequestByCourse.map((course) => (
                <div
                  key={course.key}
                  className="rounded-2xl border border-brand-muted bg-brand-soft px-4 py-4"
                >
                  <p className="mb-2 text-xs font-medium text-slate-600">{course.label}</p>
                  <p className="text-2xl font-bold text-slate-900">{course.count}</p>
                </div>
              ))}
            </div>
            <p className="mt-4 text-base text-slate-700">
              Sizin gözləyən {pendingRequestCount} sorğunuz var
            </p>
            <button
              onClick={() => {
                dismissAdminRequestPopup();
                navigatePage('requests');
              }}
              className="mt-5 w-full rounded-xl bg-brand px-4 py-3 font-semibold text-white shadow-sm transition-colors hover:bg-brand-hover hover:shadow-md active:bg-brand-deep"
            >
              Sorğu panelini aç
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default App;
