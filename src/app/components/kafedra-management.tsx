// Management screen shell: the section switcher, the state the sections share and the single
// confirmation dialog. Each section lives in ./management/ and owns its own state and handlers.
import { useEffect, useState } from 'react';
import { Users, KeyRound, Layers3, Gauge } from 'lucide-react';
import { fetchAdminTeachers, type AdminTeacher } from '@/app/lib/admin-api';
import { fetchStudentsMeta, type StudentsMetaResponse } from '@/app/lib/students-api';
import { canView } from '@/app/leadership/sections';
import { ConfirmDialog, type ConfirmDialogState } from '@/app/components/confirm-dialog';
import { AccountsSection } from '@/app/components/management/accounts-section';
import { StudentsSection } from '@/app/components/management/students-section';
import { CatalogSection } from '@/app/components/management/catalog-section';
import { OverviewSection, type OverviewTarget } from '@/app/components/management/overview-section';
import { SettingsSection } from '@/app/components/management/settings-section';
import type { Status } from '@/app/components/management/accounts-section';

export type ManagementSection = 'overview' | 'login' | 'students' | 'catalog' | 'settings';

interface KafedraManagementProps {
  // Inspectors manage only the cadets of their courses; accounts and catalogues stay with admins.
  viewerRole?: 'admin' | 'teacher' | 'inspector';
  // Chosen by the page's own sub-page row; without it the screen shows its own switcher.
  section?: ManagementSection;
  // "Redaktə et": the forms and buttons that change anything are shown (panels and dialogs open
  // outside the page, so they are told rather than hidden by the page's style).
  editing?: boolean;
  // The page's sub-page row is told when the overview leads to another section.
  onSection?: (section: ManagementSection) => void;
}

export function KafedraManagement({ viewerRole = 'admin', section, editing = true, onSection }: KafedraManagementProps) {
  const isAdmin = viewerRole === 'admin';
  // The tabs the account's rights open (Səlahiyyətlər): a closed one is not mounted and loads nothing.
  const shows = {
    overview: isAdmin && canView('management.overview'),
    login: isAdmin && canView('management.accounts'),
    students: canView('management.students'),
    catalog: isAdmin && canView('management.catalog'),
    settings: isAdmin && canView('management.settings'),
  };
  const needsTeachers = shows.overview || shows.login || shows.catalog;
  const [ownSection, setActiveSection] = useState<ManagementSection>(isAdmin ? 'overview' : 'students');
  const activeSection = section ?? ownSection;
  // Where the overview's signals lead: a section opened with its filter or platoon already chosen.
  const [accountsFocus, setAccountsFocus] = useState<{ status: Status; nonce: number } | null>(null);
  const [studentsFocus, setStudentsFocus] = useState<{ course: number; team?: number; nonce: number } | null>(null);
  const openTarget = (target: OverviewTarget) => {
    if (target.tab === 'login') setAccountsFocus({ status: target.status, nonce: Date.now() });
    if (target.tab === 'students') setStudentsFocus({ course: target.course, team: target.team, nonce: Date.now() });
    if (section) onSection?.(target.tab);
    else setActiveSection(target.tab);
  };
  const [confirmRequest, setConfirmRequest] = useState<ConfirmDialogState | null>(null);

  // Shared: loaded by the students section, also read by the accounts section (inspector courses).
  const [studentsMeta, setStudentsMeta] = useState<StudentsMetaResponse | null>(null);

  // Shared: listed and edited by the accounts section; the catalogue section reloads it after its
  // changes and reports into the same error / success messages.
  const [adminTeachers, setAdminTeachers] = useState<AdminTeacher[]>([]);
  const [adminTeachersLoading, setAdminTeachersLoading] = useState(false);
  const [adminTeachersError, setAdminTeachersError] = useState('');
  const [adminTeachersMessage, setAdminTeachersMessage] = useState('');

  const loadAdminTeachers = async () => {
    try {
      setAdminTeachersLoading(true);
      setAdminTeachersError('');
      setAdminTeachers(await fetchAdminTeachers());
    } catch (error) {
      setAdminTeachers([]);
      setAdminTeachersError(
        error instanceof Error
          ? error.message
          : 'Müəllimlərin giriş məlumatları yüklənmədi (rəhbərlik hesabı ilə daxil olduğunuzu yoxlayın)'
      );
    } finally {
      setAdminTeachersLoading(false);
    }
  };

  // Loaded once for admins when the screen opens (the catalogue section loads kafedras and subjects).
  useEffect(() => {
    if (!needsTeachers) return;
    void loadAdminTeachers();
  }, [needsTeachers]);
  // The courses for the accounts' assignments, when the students section (which loads them) is closed.
  useEffect(() => {
    if (shows.students || !needsTeachers) return;
    fetchStudentsMeta().then(setStudentsMeta).catch(() => undefined);
  }, [shows.students, needsTeachers]);

  const adminTeachersState = {
    adminTeachersError,
    adminTeachersMessage,
    setAdminTeachersError,
    setAdminTeachersMessage,
    loadAdminTeachers,
  };

  // The sections stay mounted and render nothing while closed, so switching sections keeps their
  // state and does not repeat their loads, exactly as when everything lived in one component.
  return (
    <div className="management-body space-y-5">
      {!section && <div className="work-surface p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-base font-semibold text-slate-900">Akademik məlumatlar</h3><p className="mt-1 text-xs text-slate-600">{isAdmin ? 'Kursantlar, hesablar və akademiyanın kataloqu' : 'Təhkim olunmuş kursun kursantları və taqımları'}</p></div><span className="rounded-full bg-brand-soft px-3 py-1.5 text-[11px] font-semibold work-accent">{isAdmin ? 'Rəhbərlik' : 'İnspektor'}</span></div>
        {isAdmin && <div className="flex flex-wrap gap-2" role="group" aria-label="Akademik məlumat bölmələri">
          {([['overview', 'Ümumi baxış', Gauge], ['students', 'Kursant idarəetməsi', Users], ['login', 'Giriş hesabları', KeyRound], ['catalog', 'Kafedra / Fənn / Müəllim', Layers3]] as const).map(([key, label, Icon]) => <button key={key} type="button" aria-pressed={activeSection === key} onClick={() => setActiveSection(key)} className="work-tab"><Icon className="h-4 w-4" />{label}</button>)}
        </div>}
      </div>}
      {shows.overview && <OverviewSection active={activeSection === 'overview'} adminTeachers={adminTeachers} studentsMeta={studentsMeta} onOpen={openTarget} />}
      {shows.login && <AccountsSection
        active={isAdmin && activeSection === 'login'}
        focus={accountsFocus}
        editing={editing}
        studentsMeta={studentsMeta}
        adminTeachers={adminTeachers}
        adminTeachersLoading={adminTeachersLoading}
        requestConfirm={setConfirmRequest}
        {...adminTeachersState}
      />}
      {shows.students && <StudentsSection
        isAdmin={isAdmin}
        active={activeSection === 'students'}
        editing={editing}
        focus={studentsFocus}
        studentsMeta={studentsMeta}
        setStudentsMeta={setStudentsMeta}
        requestConfirm={setConfirmRequest}
      />}
      {shows.catalog && <CatalogSection
        isAdmin={isAdmin}
        active={isAdmin && activeSection === 'catalog'}
        editing={editing}
        adminTeachers={adminTeachers}
        studentsMeta={studentsMeta}
        requestConfirm={setConfirmRequest}
        onTeamsChanged={async () => setStudentsMeta(await fetchStudentsMeta())}
        onOpenAccounts={shows.login ? () => (section ? onSection?.('login') : setActiveSection('login')) : undefined}
        {...adminTeachersState}
      />}
      {shows.settings && <SettingsSection active={activeSection === 'settings'} editing={editing} />}
      <ConfirmDialog request={confirmRequest} onOpenChange={(open) => !open && setConfirmRequest(null)} />
    </div>
  );
}
