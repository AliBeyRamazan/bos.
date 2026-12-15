import { kafedraLabel } from '@/app/lib/format';
// "Giriş hesabları": every account in one list (search, filters, sorting, the last sign-in), a card
// at the side for everything about one account, a single "Yeni hesab" form for every role, accounts
// from a staff list, and the list to Excel. Changing anything needs "Redaktə et".
import { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronRight, Download, FileUp, GraduationCap, RefreshCw, Search, ShieldCheck, UserPlus, UserRoundX, Users, Clock3 } from 'lucide-react';
import { toast } from 'sonner';
import { WorkspaceMetric, workInput } from '@/app/components/workspace-ui';
import { PaginationBar, usePagination } from '@/app/components/pagination';
import { Select } from '@/app/components/ui/select';
import { fetchAdminKafedras, type AdminTeacher } from '@/app/lib/admin-api';
import type { StudentsMetaResponse } from '@/app/lib/students-api';
import { saveXlsx } from '@/app/lib/download';
import { bakuToday } from '@/app/lib/academy-time';
import { AccountPanel } from '@/app/components/management/account-panel';
import { NewAccountDialog } from '@/app/components/management/new-account-dialog';
import { AccountsImportDialog } from '@/app/components/management/accounts-import-dialog';
import { assignmentText } from '@/app/components/management/course-assignment';
import { daysSinceSignIn, signInText } from '@/app/components/management/sign-in-text';
import { getCourseOptions, roleLabel, type AdminTeachersState, type RequestConfirm } from '@/app/components/management/shared';

type AccountsSectionProps = AdminTeachersState & {
  // Rendered only while the section is open; the component stays mounted so its filters stay.
  active: boolean;
  // Changing anything needs "Redaktə et" (the page's edit mode).
  editing: boolean;
  // Course / team list owned by the shell (loaded by the students section), for course assignment.
  studentsMeta: StudentsMetaResponse | null;
  requestConfirm: RequestConfirm;
  // A status to filter by (the overview's signals lead here).
  focus?: { status?: Status; nonce: number } | null;
};

export type Status = '' | 'active' | 'inactive' | 'never' | 'idle30';
const STATUS_LABELS: Record<Status, string> = {
  '': 'Bütün vəziyyətlər', active: 'Aktiv', inactive: 'Deaktiv', never: 'Heç daxil olmayıb', idle30: '30 gündən çox girişsiz',
};
type Sort = 'name' | 'login' | 'kafedra';
const roleOf = (teacher: AdminTeacher) => teacher.role || (teacher.isAdmin ? 'admin' : teacher.isInspector ? 'inspector' : 'teacher');
// Azerbaijani lower case turns the passport ID's "I" into "ı": the search treats ı and i alike.
const fold = (value: string) => value.toLocaleLowerCase('az').replace(/ı/g, 'i');

export function matchesStatus(teacher: AdminTeacher, status: Status, today = bakuToday()) {
  const days = daysSinceSignIn(teacher.lastLoginAt, today);
  switch (status) {
    case 'active': return teacher.isActive !== false;
    case 'inactive': return teacher.isActive === false;
    case 'never': return teacher.isActive !== false && days === null;
    // "30 gündən çox girişsiz" takes in the accounts never used as well.
    case 'idle30': return teacher.isActive !== false && (days === null || days > 30);
    default: return true;
  }
}

const roleTone: Record<string, string> = { admin: 'bg-brand text-white', inspector: 'bg-brand-soft text-brand', teacher: 'bg-slate-100 text-slate-700' };

export function AccountsSection({
  active,
  editing,
  studentsMeta,
  adminTeachers,
  adminTeachersLoading,
  adminTeachersError,
  loadAdminTeachers,
  requestConfirm,
  focus,
}: AccountsSectionProps) {
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('');
  const [kafedra, setKafedra] = useState('');
  const [status, setStatus] = useState<Status>('');
  const [sort, setSort] = useState<Sort>('name');
  const [openId, setOpenId] = useState('');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [kafedras, setKafedras] = useState<string[]>([]);

  useEffect(() => {
    if (focus) setStatus(focus.status || '');
  }, [focus]);
  useEffect(() => {
    if (!active) return;
    fetchAdminKafedras().then((rows) => setKafedras(rows.map((row) => row.name))).catch(() => setKafedras([]));
  }, [active]);

  const courses = useMemo(() => getCourseOptions(studentsMeta).map((course) => ({ course, teams: studentsMeta?.teamsByCourse?.find((item) => item.course === course)?.teams || [] })), [studentsMeta]);
  const today = bakuToday();
  const filtered = useMemo(() => {
    const needle = fold(query.trim());
    const rows = adminTeachers.filter((teacher) =>
      (!role || roleOf(teacher) === role) &&
      (!kafedra || teacher.kafedra === kafedra) &&
      matchesStatus(teacher, status, today) &&
      (!needle || fold([teacher.name, teacher.surname, teacher.username, kafedraLabel(teacher.kafedra), teacher.title].join(' ')).includes(needle))
    );
    const byName = (left: AdminTeacher, right: AdminTeacher) => `${left.surname} ${left.name}`.localeCompare(`${right.surname} ${right.name}`, 'az');
    return [...rows].sort((left, right) => {
      if (sort === 'kafedra') return left.kafedra.localeCompare(right.kafedra, 'az') || byName(left, right);
      if (sort === 'login') return (daysSinceSignIn(right.lastLoginAt, today) ?? 1e9) - (daysSinceSignIn(left.lastLoginAt, today) ?? 1e9) || byName(left, right);
      return byName(left, right);
    });
  }, [adminTeachers, query, role, kafedra, status, sort, today]);
  const page = usePagination(filtered, 25, `${query}|${role}|${kafedra}|${status}|${sort}`);
  const opened = adminTeachers.find((teacher) => teacher.id === openId) || null;
  const count = (test: (teacher: AdminTeacher) => boolean) => adminTeachers.filter(test).length;

  const exportList = async () => {
    await saveXlsx([{
      name: 'Hesablar',
      rows: [
        ['№', 'Soyad Ad', 'Vəzifə', 'Rütbə', 'Kafedra', 'Pasport ID', 'Rol', 'Təhkim', 'Son giriş', 'Vəziyyət', 'E-poçt', 'Telefon'],
        ...filtered.map((teacher, index) => [index + 1, `${teacher.surname} ${teacher.name}`, teacher.title || '', teacher.rank || '', kafedraLabel(teacher.kafedra), teacher.username, roleLabel(teacher), roleOf(teacher) === 'admin' ? '' : assignmentText(teacher.assignedCourses || []), signInText(teacher.lastLoginAt, today), teacher.isActive === false ? 'Deaktiv' : 'Aktiv', teacher.email || '', teacher.phone || '']),
      ],
      boldRows: [0],
      freezeHeader: true,
    }], `hesablar_${today}.xlsx`);
    toast.success(`${filtered.length} hesab Excel-ə çıxarıldı`);
  };

  if (!active) return null;
  const metric = (label: string, value: number, icon: typeof Users, next: { role?: string; status?: Status }, tone?: 'blue' | 'amber' | 'danger') => (
    <button type="button" onClick={() => { setRole(next.role ?? ''); setStatus(next.status ?? ''); }} className="text-left" aria-label={`${label}: ${value}`}>
      <WorkspaceMetric label={label} value={value} icon={icon} tone={tone} />
    </button>
  );

  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="account-metrics">
        {metric('Bütün hesablar', adminTeachers.length, Users, {})}
        {metric('Rəhbərlik', count((teacher) => roleOf(teacher) === 'admin'), ShieldCheck, { role: 'admin' })}
        {metric('İnspektorlar', count((teacher) => roleOf(teacher) === 'inspector'), GraduationCap, { role: 'inspector' })}
        {metric('Müəllimlər', count((teacher) => roleOf(teacher) === 'teacher'), BookOpen, { role: 'teacher' })}
        {metric('30 gündən çox girişsiz', count((teacher) => matchesStatus(teacher, 'idle30', today)), Clock3, { status: 'idle30' }, 'amber')}
        {metric('Deaktiv', count((teacher) => teacher.isActive === false), UserRoundX, { status: 'inactive' }, 'danger')}
      </div>

      <div className="work-surface p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-semibold text-slate-900">Giriş hesabları</h4>
            <p className="mt-1 text-xs text-slate-600">Hesaba klikləyin: məlumatlar, giriş, səlahiyyət, sessiyalar və son əməliyyatlar bir yerdə.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {editing && <button type="button" onClick={() => setCreating(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-3 py-2 text-sm font-semibold text-white hover:bg-brand-hover" data-testid="account-new"><UserPlus className="h-4 w-4" />Yeni hesab</button>}
            {editing && <button type="button" onClick={() => setImporting(true)} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50" data-testid="accounts-import-open"><FileUp className="h-4 w-4" />Fayldan idxal et</button>}
            <button type="button" onClick={() => void exportList()} disabled={filtered.length === 0} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50"><Download className="h-4 w-4" />Excel</button>
            <button type="button" onClick={() => void loadAdminTeachers()} disabled={adminTeachersLoading} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50"><RefreshCw className={`h-4 w-4 ${adminTeachersLoading ? 'animate-spin text-live' : ''}`} />Yenilə</button>
          </div>
        </div>
        {adminTeachersError && <p role="alert" className="mb-3 rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{adminTeachersError}</p>}

        <div className="mb-4 grid gap-2 md:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))]">
          <label className="relative block"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input aria-label="Hesablarda axtarış" placeholder="Ad, pasport ID, vəzifə və ya kafedra..." value={query} onChange={(event) => setQuery(event.target.value)} className={`${workInput} pl-9`} /></label>
          <Select aria-label="Hesab rolu" value={role} onChange={(event) => setRole(event.target.value)} className={workInput}><option value="">Bütün rollar</option><option value="admin">Rəhbərlik</option><option value="inspector">İnspektor</option><option value="teacher">Müəllim</option></Select>
          <Select aria-label="Hesabın kafedrası (filtr)" value={kafedra} onChange={(event) => setKafedra(event.target.value)} className={workInput}><option value="">Bütün kafedralar</option>{kafedras.map((name) => <option key={name} value={name}>{kafedraLabel(name)}</option>)}</Select>
          <Select aria-label="Hesabın vəziyyəti" value={status} onChange={(event) => setStatus(event.target.value as Status)} className={workInput}>{(Object.keys(STATUS_LABELS) as Status[]).map((key) => <option key={key} value={key}>{STATUS_LABELS[key]}</option>)}</Select>
          <Select aria-label="Sıralama" value={sort} onChange={(event) => setSort(event.target.value as Sort)} className={workInput}><option value="name">Ada görə</option><option value="login">Son girişə görə (köhnə əvvəl)</option><option value="kafedra">Kafedraya görə</option></Select>
        </div>
        <p className="mb-2 text-xs text-meta">{filtered.length} hesab</p>

        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="work-table min-w-[960px]" data-testid="accounts-table">
            <thead className="bg-slate-100">
              <tr>
                <th className="px-3 py-2 text-left">Soyad Ad</th>
                <th className="px-3 py-2 text-left">Pasport ID</th>
                <th className="px-3 py-2 text-left">Rol</th>
                <th className="px-3 py-2 text-left">Kafedra</th>
                <th className="px-3 py-2 text-left">Təhkim</th>
                <th className="px-3 py-2 text-left">Son giriş</th>
                <th className="w-8 px-3 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.length === 0 ? (
                <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-600">{adminTeachersLoading ? 'Yüklənir...' : 'Bu filtrlərə uyğun hesab yoxdur'}</td></tr>
              ) : page.pageRows.map((teacher) => {
                const days = daysSinceSignIn(teacher.lastLoginAt, today);
                const quiet = teacher.isActive !== false && (days === null || days > 30);
                return (
                  <tr key={teacher.id} className={`cursor-pointer hover:bg-slate-50 ${teacher.isActive === false ? 'opacity-70' : ''}`} onClick={() => setOpenId(teacher.id)}>
                    <td className="px-3 py-2">
                      <button type="button" onClick={(event) => { event.stopPropagation(); setOpenId(teacher.id); }} className="text-left font-semibold text-slate-900 hover:underline" aria-label={`${teacher.surname} ${teacher.name}: hesabı aç`}>{teacher.surname} {teacher.name}</button>
                      {teacher.isActive === false && <span className="ml-2 rounded-md border border-warning-border bg-warning-soft px-1.5 py-0.5 text-[11px] font-semibold text-warning-strong" data-testid="account-inactive">Deaktivdir</span>}
                      <span className="block text-xs text-slate-600">{[teacher.title, teacher.rank].filter(Boolean).join(' · ') || '—'}</span>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">{teacher.username}</td>
                    <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${roleTone[roleOf(teacher)]}`}>{roleLabel(teacher)}</span>{teacher.rights && <span className="mt-0.5 block text-[11px] font-semibold text-warning-strong" title="Bu hesabın öz səlahiyyətləri var">fərdi səlahiyyət</span>}</td>
                    <td className="px-3 py-2 text-sm">{kafedraLabel(teacher.kafedra)}</td>
                    <td className="px-3 py-2 text-xs text-slate-700">{roleOf(teacher) === 'admin' ? '—' : (teacher.assignedCourses || []).length ? assignmentText(teacher.assignedCourses || []) : 'cədvələ görə'}</td>
                    <td className={`px-3 py-2 text-sm ${quiet ? 'font-semibold text-warning-strong' : 'text-slate-700'}`}>{signInText(teacher.lastLoginAt, today)}</td>
                    <td className="px-3 py-2"><ChevronRight className="h-4 w-4 text-slate-400" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <PaginationBar {...page} onPageChange={page.setPage} label="Hesab səhifələri" />
      </div>

      <AccountPanel teacher={opened} editing={editing} kafedras={kafedras} courses={courses} onChanged={loadAdminTeachers} onClose={() => setOpenId('')} requestConfirm={requestConfirm} />
      <NewAccountDialog open={creating} onClose={() => setCreating(false)} kafedras={kafedras.filter((name) => name !== 'General')} courses={courses} onCreated={loadAdminTeachers} />
      <AccountsImportDialog open={importing} onClose={() => setImporting(false)} kafedras={kafedras} onImported={loadAdminTeachers} />
    </>
  );
}
