// "Ümumi baxış": the state of the system at a glance: its size in a few figures, then signals, each
// leading to the place it is fixed:
// accounts not used for a month or taken out of use, over-full and empty platoons, subjects nobody
// teaches and timetable teachers without an account; who is signed in now, the failed sign-ins and
// security notes; the database and its backups.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowRight, BookX, Clock3, Database, DatabaseBackup, GraduationCap, KeyRound, Layers, LogIn, ShieldAlert, UserRoundX, Users, UsersRound, Wifi } from 'lucide-react';
import { fetchAdminKafedras, fetchAdminSubjects, type AdminSubject, type AdminTeacher } from '@/app/lib/admin-api';
import type { StudentsMetaResponse } from '@/app/lib/students-api';
import { fetchAdminOverview, fetchBackupStatus, fetchDatabaseHealth, type AdminOverview, type BackupStatus, type DatabaseHealth } from '@/app/lib/system-api';
import { catalogUse, subjectUse } from '@/app/lib/catalog-use';
import { useSchedule } from '@/app/components/platoon-picker';
import { bakuMinutes, bakuToday } from '@/app/lib/academy-time';
import { formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import { matchesStatus, type Status } from '@/app/components/management/accounts-section';
import { PLATOON_LIMIT } from '@/app/components/management/platoon-grid';
import { roleLabel } from '@/app/components/management/shared';
import { daysSinceSignIn } from '@/app/components/management/sign-in-text';

export type OverviewTarget =
  | { tab: 'login'; status: Status }
  | { tab: 'students'; course: number; team?: number }
  | { tab: 'catalog' };

const clock = (at: string) => {
  const minutes = bakuMinutes(new Date(at));
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};
const when = (at: string) => {
  const day = bakuToday(new Date(at));
  return `${day === bakuToday() ? 'bu gün' : formatDate(day)} ${clock(at)}`;
};
const ago = (at: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000));
  return minutes < 1 ? 'indi' : minutes < 60 ? `${minutes} dəq əvvəl` : `${Math.floor(minutes / 60)} saat əvvəl`;
};

function Figure({ icon: Icon, label, value, detail }: { icon: typeof Users; label: string; value: number | null; detail: string }) {
  return (
    <div className="work-surface flex items-center gap-3 px-4 py-3" data-testid="overview-figure">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft"><Icon className="h-4 w-4 text-brand" /></span>
      <span className="min-w-0">
        <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">{label}</span>
        <span className="block text-xl font-bold tabular-nums text-slate-900">{value ?? '—'}</span>
        <span className="block text-[11px] leading-snug text-slate-600">{detail}</span>
      </span>
    </div>
  );
}

function Signal({ icon: Icon, label, value, hint, tone, onOpen }: { icon: typeof Users; label: string; value: number | null; hint: string; tone: 'danger' | 'warning'; onOpen: () => void }) {
  const alarm = Boolean(value);
  const colors = !alarm ? 'border-slate-200 bg-white' : tone === 'danger' ? 'border-danger-border bg-danger-soft' : 'border-warning-border bg-warning-soft';
  return (
    <button type="button" onClick={onOpen} className={`group flex items-center gap-3 rounded-xl border px-3 py-3 text-left transition hover:border-slate-400 ${colors}`} data-testid="overview-signal">
      <Icon className={`h-5 w-5 shrink-0 ${!alarm ? 'text-slate-400' : tone === 'danger' ? 'text-danger' : 'text-warning-strong'}`} />
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-semibold text-slate-800">{label}</span>
        <span className="block truncate text-[11px] text-slate-600">{hint}</span>
      </span>
      <span className={`text-2xl font-bold tabular-nums ${alarm ? 'text-slate-900' : 'text-slate-400'}`} data-testid="overview-signal-value">{value ?? '—'}</span>
      <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-slate-700" />
    </button>
  );
}

function Card({ icon: Icon, title, children, testId }: { icon: typeof Users; title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="work-surface p-4" data-testid={testId}>
      <h4 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900"><Icon className="h-4 w-4 text-brand" />{title}</h4>
      {children}
    </section>
  );
}

export function OverviewSection({ active, adminTeachers, studentsMeta, onOpen }: {
  active: boolean;
  adminTeachers: AdminTeacher[];
  studentsMeta: StudentsMetaResponse | null;
  onOpen: (target: OverviewTarget) => void;
}) {
  const schedule = useSchedule();
  const [subjects, setSubjects] = useState<AdminSubject[]>([]);
  const [kafedras, setKafedras] = useState<number | null>(null);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [database, setDatabase] = useState<DatabaseHealth | null>(null);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    fetchAdminSubjects().then((rows) => alive && setSubjects(rows)).catch(() => undefined);
    fetchAdminKafedras().then((rows) => alive && setKafedras(rows.length)).catch(() => undefined);
    fetchAdminOverview().then((value) => alive && setOverview(value)).catch(() => alive && setOverview(null));
    // The demo keeps its data in the browser: there is no server database to ask about.
    void (async () => {
      const status = await fetchBackupStatus().catch(() => null);
      if (!alive) return;
      setBackup(status);
      if (status?.demo) return;
      const health = await fetchDatabaseHealth().catch(() => ({ ok: false, database: 'postgresql' }));
      if (alive) setDatabase(health);
    })();
    // Who is signed in changes by the minute.
    const timer = window.setInterval(() => fetchAdminOverview().then((value) => alive && setOverview(value)).catch(() => undefined), 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [active]);

  const today = bakuToday();
  const use = useMemo(() => catalogUse(schedule, adminTeachers), [schedule, adminTeachers]);
  const accounts = adminTeachers.length ? adminTeachers : null;
  const idle = accounts && accounts.filter((teacher) => matchesStatus(teacher, 'idle30', today)).length;
  const inactive = accounts && accounts.filter((teacher) => teacher.isActive === false).length;
  const counts = studentsMeta?.activeCountsByTeam || [];
  const overfull = counts.filter((item) => item.count > PLATOON_LIMIT);
  const empty = counts.filter((item) => item.count === 0);
  const teacherless = subjects.filter((subject) => !subjectUse(use.bySubject, subject.name)?.teachers.size);
  const byRole = (role: string) => adminTeachers.filter((teacher) => (teacher.role || (teacher.isAdmin ? 'admin' : teacher.isInspector ? 'inspector' : 'teacher')) === role).length;
  const signedInWeek = adminTeachers.filter((teacher) => (daysSinceSignIn(teacher.lastLoginAt, today) ?? Infinity) < 7).length;
  const platoons = counts.length;
  const withoutAccount = useMemo(() => [...new Set([...use.bySubject.values()].flatMap((item) => [...item.unknownTeachers]))], [use]);

  if (!active) return null;
  const demo = Boolean(backup?.demo);

  return (
    <div className="space-y-4" data-testid="management-overview">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Figure icon={Users} label="Hesablar" value={accounts && accounts.length} detail={accounts ? `${byRole('teacher')} müəllim · ${byRole('inspector')} inspektor · ${byRole('admin')} rəhbərlik` : 'yüklənir'} />
        <Figure icon={LogIn} label="Son 7 gündə daxil olub" value={accounts && signedInWeek} detail={accounts ? `${Math.round((signedInWeek / accounts.length) * 100)}% hesab istifadədədir` : 'yüklənir'} />
        <Figure icon={GraduationCap} label="Kursantlar" value={studentsMeta?.totalActiveStudents ?? null} detail={studentsMeta ? `${platoons} taqım · ${studentsMeta.availableCourses.length} kurs` : 'yüklənir'} />
        <Figure icon={Layers} label="Kafedralar" value={kafedras} detail={subjects.length ? `${subjects.length} fənn` : 'yüklənir'} />
      </div>
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        <Signal icon={Clock3} label="30 gündən çox girişsiz hesab" value={idle} hint="heç daxil olmayanlar daxil" tone="warning" onOpen={() => onOpen({ tab: 'login', status: 'idle30' })} />
        <Signal icon={UserRoundX} label="Deaktiv hesab" value={inactive} hint="sistemə daxil ola bilmir" tone="warning" onOpen={() => onOpen({ tab: 'login', status: 'inactive' })} />
        <Signal icon={UsersRound} label={`${PLATOON_LIMIT}-dən çox kursantı olan taqım`} value={studentsMeta ? overfull.length : null} hint={overfull.slice(0, 3).map((item) => `${item.course}/${item.team}: ${item.count}`).join(', ') || 'hamısı qaydasındadır'} tone="danger" onOpen={() => onOpen({ tab: 'students', course: overfull[0]?.course ?? 1, team: overfull[0]?.team })} />
        <Signal icon={UsersRound} label="Boş taqım" value={studentsMeta ? empty.length : null} hint={empty.slice(0, 3).map((item) => `${ordinal(item.course)} kurs, ${ordinal(item.team)} taqım`).join(', ') || 'yoxdur'} tone="warning" onOpen={() => onOpen({ tab: 'students', course: empty[0]?.course ?? 1, team: empty[0]?.team })} />
        <Signal icon={BookX} label="Cədvəldə müəllimi olmayan fənn" value={subjects.length ? teacherless.length : null} hint={teacherless.slice(0, 2).map((subject) => subject.name).join(', ') || 'hər fənnin müəllimi var'} tone="warning" onOpen={() => onOpen({ tab: 'catalog' })} />
        <Signal icon={GraduationCap} label="Yeni tədris ili: kursların keçidi" value={studentsMeta ? (studentsMeta.lifecycle.promotionDue ? 1 : 0) : null} hint={studentsMeta?.lifecycle.promotionDue ? 'vaxtıdır: «Kursantlar və taqımlar» → «Yeni tədris ili»' : `keçid günü: ${formatDate(studentsMeta?.lifecycle.currentYearPromotionDate)}`} tone="warning" onOpen={() => onOpen({ tab: 'students', course: 1 })} />
        <Signal icon={KeyRound} label="Hesabı olmayan cədvəl müəllimi" value={withoutAccount.length} hint={withoutAccount.slice(0, 2).join(', ') || 'hamısının hesabı var'} tone="danger" onOpen={() => onOpen({ tab: 'login', status: '' })} />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card icon={Wifi} title={`Hazırda sistemdə${overview ? ` · ${overview.online.length}` : ''}`} testId="overview-online">
          {!overview ? <p className="text-sm text-slate-600">Yüklənir...</p> : overview.online.length === 0 ? <p className="text-sm text-slate-600">Hazırda heç kim yoxdur.</p> : (
            <ul className="max-h-72 space-y-1 overflow-y-auto">
              {overview.online.map((user) => (
                <li key={user.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                  <span className="min-w-0"><span className="block truncate font-semibold">{user.name}</span><span className="text-[11px] text-slate-600">{roleLabel({ role: user.role } as AdminTeacher)} · {user.username}</span></span>
                  <span className="shrink-0 text-[11px] text-meta">{ago(user.lastActive)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card icon={ShieldAlert} title="Giriş təhlükəsizliyi" testId="overview-security">
          {!overview ? <p className="text-sm text-slate-600">Yüklənir...</p> : (
            <>
              <p className={`mb-2 text-sm ${overview.failedLast24h ? 'font-semibold text-warning-strong' : 'text-slate-700'}`}>Son 24 saatda uğursuz giriş: {overview.failedLast24h}</p>
              {overview.security.length > 0 && (
                <ul className="mb-3 space-y-1">
                  {overview.security.map((item) => <li key={`${item.at}${item.action}`} className="rounded-lg border border-danger-border bg-danger-soft px-2 py-1.5 text-xs text-danger-strong"><AlertTriangle className="mr-1 inline h-3.5 w-3.5" />{item.action} · {item.target} <span className="block text-[11px]">{when(item.at)}</span></li>)}
                </ul>
              )}
              {overview.failedLogins.length === 0 ? <p className="text-xs text-slate-600">Son 30 gündə uğursuz giriş yoxdur.</p> : (
                <ul className="space-y-1 text-xs">
                  {overview.failedLogins.map((item) => <li key={`${item.at}${item.login}`} className="flex justify-between gap-2 rounded-lg px-2 py-1 hover:bg-slate-50"><span><span className="font-mono">{item.login}</span>{item.account && <span className="text-slate-600"> · {item.account}</span>}</span><span className="text-meta">{when(item.at)}</span></li>)}
                </ul>
              )}
            </>
          )}
        </Card>

        <Card icon={Database} title="Verilənlər bazası və ehtiyat nüsxə" testId="overview-database">
          {demo ? <p className="text-sm text-slate-600">Demo rejimi: məlumatlar bu brauzerdə saxlanılır, server bazası və ehtiyat nüsxəsi yoxdur.</p> : (
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between gap-2"><dt className="text-slate-600">Baza</dt><dd className="font-semibold">{database?.ok ? `PostgreSQL ${database.version} · ${database.size}` : database ? 'əlaqə yoxdur' : '...'}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-600">Son ehtiyat nüsxə</dt><dd className="font-semibold">{backup?.lastBackupAt ? when(backup.lastBackupAt) : '—'}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-600">Bərpa yoxlaması</dt><dd className="font-semibold">{backup?.lastRestoreCheckAt ? when(backup.lastRestoreCheckAt) : '—'}</dd></div>
              {(backup?.problems || []).map((problem) => <p key={problem.text} className={`rounded-lg px-2 py-1 text-xs ${problem.level === 'danger' ? 'bg-danger-soft text-danger-strong' : 'bg-warning-soft text-warning-strong'}`}><DatabaseBackup className="mr-1 inline h-3.5 w-3.5" />{problem.text}</p>)}
            </dl>
          )}
        </Card>
      </div>
    </div>
  );
}
