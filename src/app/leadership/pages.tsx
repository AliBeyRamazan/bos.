// Section pages built from existing screens: each gets the shared header, and a section with
// several screens gets its row of sub-pages.
import { CalendarOverview } from '@/app/components/calendar-events';
import { bakuToday } from '@/app/lib/academy-time';
import { lazy, Suspense, useState } from 'react';
import { BookOpenCheck, CalendarDays, ClipboardList, FileCheck2, FileJson, Gauge, Grid3x3, KeyRound, Layers, ListChecks, Lock, Pencil, SlidersHorizontal, Sparkles, Upload, Users } from 'lucide-react';
import { GradeExtractPanel } from '@/app/components/grade-extract';
import { GradesOverview, type ExtractFocus } from '@/app/leadership/grades-overview';
import { AttendanceOverview } from '@/app/leadership/attendance-overview';
import { FreeWorkOverview, type FreeWorkFocus } from '@/app/leadership/free-work-overview';
import { ExamsOverview, type ExamFocus } from '@/app/leadership/exams-overview';
import { AttendanceExtractPanel } from '@/app/components/attendance-extract';
import { FreeWorkPanel } from '@/app/components/free-work';
import { TeacherActivityPanel } from '@/app/components/teacher-activity';
import type { JournalTarget } from '@/app/components/teacher-insights';
import { NotificationsPanel, type NotificationKind } from '@/app/components/notifications';
import { LessonOverviewPanel } from '@/app/components/statistics/lesson-overview-panel';
import { ScheduleUpload, type ScheduleEntry } from '@/app/components/schedule-upload';
import { SectionLoading } from '@/app/components/workspace-ui';
import { SectionIntro, SectionPage, SectionTabs, useAddressTab } from '@/app/leadership/section-ui';
import { canEdit, canView, type Role } from '@/app/leadership/sections';
import { rightOf } from '@backend/services/accessRights';
import { CalendarEditor } from '@/app/components/management/calendar-editor';
import { TimetableProjectImport } from '@/app/components/timetable-project-import';
import { useManagementEditMode } from '@/app/lib/session-store';

const ExamsScreen = lazy(() => import('@/app/components/exams/exams-screen').then((module) => ({ default: module.ExamsScreen })));
const SmartImportDialog = lazy(() => import('@/app/components/exams/smart-import-dialog').then((module) => ({ default: module.SmartImportDialog })));
const KafedraManagement = lazy(() => import('@/app/components/kafedra-management').then((module) => ({ default: module.KafedraManagement })));
// The larger new screens download only when their sub-page opens.
const CoursesPanel = lazy(() => import('@/app/leadership/courses-page').then((module) => ({ default: module.CoursesPanel })));
const ScheduleViewer = lazy(() => import('@/app/leadership/schedule-viewer').then((module) => ({ default: module.ScheduleViewer })));
const JournalViewer = lazy(() => import('@/app/leadership/journal-viewer').then((module) => ({ default: module.JournalViewer })));

// The course at a glance, and the extract of a platoon, a birləşmə or the course; a cell or a
// platoon of the overview opens the extract on it.
export function GradesPage({ role }: { role: Role }) {
  const [tab, setTab] = useAddressTab(['overview', 'extract'] as const, 'overview');
  const [focus, setFocus] = useState<(ExtractFocus & { nonce: number }) | null>(null);
  return (
    <SectionPage>
      <SectionIntro page="grades" role={role} />
      <SectionTabs
        label="Qiymət bölmələri"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'overview', label: 'Ümumi baxış', icon: Grid3x3 },
          { key: 'extract', label: 'Qiymət çıxarışı', icon: ListChecks },
        ]}
      />
      {tab === 'overview'
        ? <GradesOverview onOpenExtract={(next) => { setFocus({ ...next, nonce: Date.now() }); setTab('extract'); }} />
        : <GradeExtractPanel focus={focus} />}
    </SectionPage>
  );
}

// The course at a glance, and the extract of a platoon, a birləşmə or the course.
export function AttendancePage({ role }: { role: Role }) {
  const [tab, setTab] = useAddressTab(['overview', 'extract'] as const, 'overview');
  const [focus, setFocus] = useState<(ExtractFocus & { nonce: number }) | null>(null);
  return (
    <SectionPage>
      <SectionIntro page="attendance" role={role} />
      <SectionTabs
        label="Davamiyyət bölmələri"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'overview', label: 'Ümumi baxış', icon: Grid3x3 },
          { key: 'extract', label: 'Davamiyyət çıxarışı', icon: ListChecks },
        ]}
      />
      {tab === 'overview'
        ? <AttendanceOverview onOpenExtract={(next) => { setFocus({ ...next, nonce: Date.now() }); setTab('extract'); }} />
        : <AttendanceExtractPanel focus={focus} />}
    </SectionPage>
  );
}

// The course at a glance, and the works of a platoon, a birləşmə or the course.
export function FreeWorkPage({ role }: { role: Role }) {
  const [tab, setTab] = useAddressTab(['overview', 'extract'] as const, 'overview');
  const [focus, setFocus] = useState<(FreeWorkFocus & { nonce: number }) | null>(null);
  return (
    <SectionPage>
      <SectionIntro page="free-work" role={role} />
      <SectionTabs
        label="Sərbəst iş bölmələri"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'overview', label: 'Ümumi baxış', icon: Grid3x3 },
          { key: 'extract', label: 'İşlərin çıxarışı', icon: ListChecks },
        ]}
      />
      {tab === 'overview'
        ? <FreeWorkOverview onOpenExtract={(next) => { setFocus({ ...next, nonce: Date.now() }); setTab('extract'); }} />
        : <FreeWorkPanel focus={focus} />}
    </SectionPage>
  );
}

// A teacher's card leads to their week in the timetable and to the journal of a lesson left unwritten.
export function TeachersPage({ role, onOpenSchedule, onOpenJournal }: { role: Role; onOpenSchedule?: (teacher: string) => void; onOpenJournal?: (lesson: JournalTarget) => void }) {
  return <SectionPage><SectionIntro page="teachers" role={role} /><TeacherActivityPanel onOpenSchedule={onOpenSchedule} onOpenJournal={onOpenJournal} /></SectionPage>;
}

export function AlertsPage({ role, initialKind, pendingRequestCount, onOpenRequests, onOpenSemesterExams }: {
  role: Role;
  initialKind: NotificationKind;
  pendingRequestCount: number;
  onOpenRequests: () => void;
  onOpenSemesterExams: () => void;
}) {
  return (
    <SectionPage>
      <SectionIntro page="alerts" role={role} />
      <NotificationsPanel initialKind={initialKind} pendingRequestCount={pendingRequestCount} onOpenRequests={onOpenRequests} onOpenSemesterExams={onOpenSemesterExams} />
    </SectionPage>
  );
}

export type ExamMode = 'overview' | 'midterm' | 'semester';

// The exam screen has its own header with the actions of the chosen exam; the two kinds are its sub-pages.
export function ExamsPage({ role, mode, onModeChange, onDirtyChange }: {
  role: Role;
  mode: ExamMode;
  onModeChange: (mode: ExamMode) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  // A cell of the overview opens the midterm results of its platoon and subject.
  const [focus, setFocus] = useState<(ExamFocus & { nonce: number }) | null>(null);
  const [importing, setImporting] = useState(false);
  // An import reloads the overview.
  const [overviewVersion, setOverviewVersion] = useState(0);
  const tabs = (
    <SectionTabs
      label="İmtahan bölmələri"
      value={mode}
      onChange={(next) => {
        if (next !== mode) onModeChange(next);
      }}
      tabs={[
        { key: 'overview', label: 'Ümumi baxış', icon: Grid3x3 },
        { key: 'midterm', label: 'Aralıq imtahanlar', icon: ClipboardList },
        { key: 'semester', label: 'Semestr imtahanları', icon: FileCheck2 },
      ]}
    />
  );
  if (mode === 'overview') {
    return (
      <SectionPage>
        <SectionIntro
          page="exams"
          role={role}
          actions={canEdit('exams') && <button type="button" onClick={() => setImporting(true)} className="work-button inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50" data-testid="smart-import-open"><Sparkles className="h-4 w-4 text-brand" />Ağıllı idxal</button>}
        />
        {importing && (
          <Suspense fallback={null}>
            <SmartImportDialog onClose={() => setImporting(false)} onImported={() => setOverviewVersion((value) => value + 1)} />
          </Suspense>
        )}
        {tabs}
        <ExamsOverview key={overviewVersion} onOpenResults={(next) => { setFocus({ ...next, nonce: Date.now() }); onModeChange('midterm'); }} />
      </SectionPage>
    );
  }
  return (
    <SectionPage>
      <Suspense fallback={<SectionLoading />}>
        <ExamsScreen key={`${mode}-${focus?.nonce || 0}`} mode={mode} tabs={tabs} onDirtyChange={onDirtyChange} focus={focus} />
      </Suspense>
    </SectionPage>
  );
}

type ScheduleStatus = 'loading' | 'ready' | 'error';

export function SchedulePage({ role, schedule, scheduleStatus, onScheduleUpdate, onReloadSchedule }: {
  role: Role;
  schedule: ScheduleEntry[];
  scheduleStatus: ScheduleStatus;
  onScheduleUpdate: (schedule: ScheduleEntry[]) => void;
  onReloadSchedule?: () => void;
}) {
  // Loading and changing the timetable needs "Dəyişmə" in Dərs cədvəli (Səlahiyyətlər).
  const editable = canEdit('schedule');
  const [chosen, setTab] = useAddressTab(['view', 'upload', 'project'] as const, 'view');
  const tab = editable ? chosen : 'view';
  return (
    <SectionPage>
      <SectionIntro page="schedule" role={role} />
      {editable && <SectionTabs
        label="Dərs cədvəli bölmələri"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'view', label: 'Cədvələ baxış', icon: CalendarDays },
          { key: 'upload', label: 'Yükləmə və redaktə', icon: Upload },
          // The timetable project's backup file: every course, the calendar, rooms and MTP hours (admins).
          ...(role === 'admin' ? [{ key: 'project' as const, label: 'Elektron cədvəldən idxal', icon: FileJson }] : []),
        ]}
      />}
      {tab === 'view'
        ? <Suspense fallback={<SectionLoading />}><ScheduleViewer schedule={schedule} scheduleStatus={scheduleStatus} role={role} /></Suspense>
        : tab === 'project' && role === 'admin'
          ? <TimetableProjectImport onImported={() => onReloadSchedule?.()} />
          : <ScheduleUpload onScheduleLoaded={onScheduleUpdate} existingSchedule={schedule} viewerRole={role} />}
    </SectionPage>
  );
}

export function JournalsPage({ role, schedule, scheduleStatus }: { role: Role; schedule: ScheduleEntry[]; scheduleStatus: ScheduleStatus }) {
  const [tab, setTab] = useAddressTab(['view', 'overview'] as const, 'view');
  return (
    <SectionPage>
      <SectionIntro page="journals" role={role} />
      <SectionTabs
        label="Jurnal bölmələri"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'view', label: 'Jurnala baxış', icon: BookOpenCheck },
          { key: 'overview', label: 'Dərslərin icmalı', icon: ListChecks },
        ]}
      />
      {tab === 'view'
        ? <Suspense fallback={<SectionLoading />}><JournalViewer schedule={schedule} scheduleStatus={scheduleStatus} /></Suspense>
        : (
          <LessonOverviewPanel
            viewerRole={role}
            onOpenLesson={(lesson) => {
              // The viewer's module is the one its tab loads anyway; the lesson becomes its selection.
              void import('@/app/leadership/journal-viewer').then((module) => {
                module.focusJournalLesson(lesson);
                setTab('view');
              });
            }}
          />
        )}
    </SectionPage>
  );
}

export function CoursesPage({ role, initialCourse }: { role: Role; initialCourse?: number }) {
  return (
    <SectionPage>
      <SectionIntro page="courses" role={role} />
      <Suspense fallback={<SectionLoading />}><CoursesPanel role={role} initialCourse={initialCourse} /></Suspense>
    </SectionPage>
  );
}

type ManagementTab = 'overview' | 'students' | 'login' | 'catalog' | 'calendar' | 'settings';

// İdarəetmə opens for reading: the buttons that add, change or delete (marked data-edit) appear
// after "Redaktə et", which lasts for the tab's session (reset on sign-out). Nothing is deleted by a stray click.

// Each tab's right (Səlahiyyətlər): it opens with "Baxış", changes with "Dəyişmə".
const TAB_RIGHT: Record<ManagementTab, string> = {
  overview: 'management.overview',
  students: 'management.students',
  login: 'management.accounts',
  catalog: 'management.catalog',
  calendar: 'management.calendar',
  settings: 'management.settings',
};

export function ManagementPage({ role }: { role: Role }) {
  const isAdmin = role === 'admin';
  const allowed = (isAdmin ? (['overview', 'students', 'login', 'catalog', 'calendar', 'settings'] as ManagementTab[]) : (['students'] as ManagementTab[])).filter((key) => canView(TAB_RIGHT[key]));
  const [tab, setTab] = useAddressTab<ManagementTab>(allowed, allowed[0] ?? 'students');
  const [editMode, setEditing] = useManagementEditMode();
  // The switch is there while any open tab may be changed; a tab the account only reads stays in the
  // view mode with it on.
  const anyEditable = allowed.some((key) => canEdit(TAB_RIGHT[key]));
  const tabEditable = canEdit(TAB_RIGHT[tab]);
  const readOnlyTab = !tabEditable && Boolean(rightOf(TAB_RIGHT[tab])?.editable);
  const editing = editMode && tabEditable;
  const toggleEditing = () => {
    setEditing(!editMode);
  };
  return (
    <SectionPage>
      <SectionIntro
        page="management"
        role={role}
        description={isAdmin ? undefined : 'Təhkim olunmuş kursun kursantları və taqımları.'}
        actions={anyEditable &&
          <button type="button" aria-pressed={editMode} onClick={toggleEditing} data-testid="management-edit-toggle" className={`work-button inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 text-sm font-semibold ${editing ? 'border-warning-border bg-warning-soft text-warning-strong' : 'border-slate-300 bg-white text-slate-900 hover:bg-slate-50'}`}>
            {editMode ? <><Lock className="h-4 w-4" />Baxış rejiminə qayıt</> : <><Pencil className="h-4 w-4" />Redaktə et</>}
          </button>
        }
      />
      {(!editMode || readOnlyTab) && <p className="px-1 text-xs text-slate-600" data-testid="management-view-note">{readOnlyTab ? 'Bu bölməyə yalnız baxmaq səlahiyyətiniz var.' : 'Baxış rejimi: əlavə etmə, dəyişmə və silmə düymələri gizlidir. Dəyişiklik üçün «Redaktə et».'}</p>}
      {isAdmin && (
        <SectionTabs
          label="İdarəetmə bölmələri"
          value={tab}
          onChange={setTab}
          tabs={([
            { key: 'overview', label: 'Ümumi baxış', icon: Gauge },
            { key: 'students', label: 'Kursantlar və taqımlar', icon: Users },
            { key: 'login', label: 'Giriş hesabları', icon: KeyRound },
            { key: 'catalog', label: 'Kafedralar və fənlər', icon: Layers },
            { key: 'calendar', label: 'Akademik təqvim', icon: CalendarDays },
            { key: 'settings', label: 'Tənzimləmələr', icon: SlidersHorizontal },
          ] as Array<{ key: ManagementTab; label: string; icon: typeof Gauge }>).filter((item) => allowed.includes(item.key))}
        />
      )}
      {isAdmin && tab === 'calendar' ? (editing ? <CalendarEditor /> : <CalendarOverview today={bakuToday()} />) : (
        <div className={editing ? undefined : 'manage-view'}>
          <Suspense fallback={<SectionLoading />}>
            <KafedraManagement viewerRole={role} section={isAdmin && tab !== 'calendar' ? tab : 'students'} editing={editing} onSection={setTab} />
          </Suspense>
        </div>
      )}
    </SectionPage>
  );
}
