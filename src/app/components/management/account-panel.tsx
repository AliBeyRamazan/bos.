import { kafedraLabel } from '@/app/lib/format';
// One account in a panel at the side of the list: who it is, how it signs in, what it may see, its
// sessions, what it did lately, and taking it out of use. In the view mode it only
// shows; "Redaktə et" brings the forms.
import { useEffect, useState, type ReactNode } from 'react';
import { Copy, KeyRound, LogOut, Mail, RefreshCw, ShieldCheck, Trash2, UserRound, History } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/app/components/ui/dialog';
import { Select } from '@/app/components/ui/select';
import { workInput } from '@/app/components/workspace-ui';
import { CourseAssignment, assignmentText, type Assignment } from '@/app/components/management/course-assignment';
import { roleLabel, type RequestConfirm } from '@/app/components/management/shared';
import {
  deleteAdminTeacher,
  endAdminTeacherSessions,
  setAdminTeacherActive,
  updateAdminTeacher,
  type AdminTeacher,
} from '@/app/lib/admin-api';
import { fetchAuditLog, type AuditEntry } from '@/app/lib/audit-api';
import { generatePassword } from '@/app/lib/passwords';
import { formatDate } from '@backend/services/dates';
import { signInText } from '@/app/components/management/sign-in-text';
import { bakuMinutes, bakuToday } from '@/app/lib/academy-time';
import { positionFor, usePersonnel } from '@/app/lib/personnel';
import { PositionSelect, RankSelect, RightsChooser, defaultPosition } from '@/app/components/management/personnel-fields';
import type { RightsMap } from '@backend/services/accessRights';

// "14:05" in Baku time (the browser's own formatting is unreliable for az, see services/dates.ts).
const clock = (at: string) => {
  const minutes = bakuMinutes(new Date(at));
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

type Role = 'admin' | 'teacher' | 'inspector';
const roleOf = (teacher: AdminTeacher): Role => teacher.role || (teacher.isAdmin ? 'admin' : teacher.isInspector ? 'inspector' : 'teacher');
const ROLES: Array<[Role, string]> = [['teacher', 'Müəllim'], ['inspector', 'İnspektor'], ['admin', 'Rəhbərlik']];

function Block({ icon: Icon, title, children }: { icon: typeof UserRound; title: string; children: ReactNode }) {
  return (
    <section className="border-t border-slate-200 px-5 py-4">
      <h4 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900"><Icon className="h-4 w-4 text-brand" />{title}</h4>
      {children}
    </section>
  );
}

const saveButton = 'rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-50';
const plainButton = 'inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50 disabled:opacity-50';

export function AccountPanel({ teacher, editing, kafedras, courses, onChanged, onClose, requestConfirm }: {
  teacher: AdminTeacher | null;
  editing: boolean;
  kafedras: string[];
  courses: Array<{ course: number; teams: number[] }>;
  onChanged: () => Promise<void>;
  onClose: () => void;
  requestConfirm: RequestConfirm;
}) {
  return (
    <Dialog open={Boolean(teacher)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="top-0 right-0 left-auto h-dvh max-h-dvh w-full max-w-xl translate-x-0 translate-y-0 gap-0 overflow-y-auto rounded-none p-0 sm:max-w-xl sm:rounded-l-2xl"
        data-testid="account-panel"
        // The panel opens on its title, not in its first field.
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {teacher && <PanelBody key={teacher.id} teacher={teacher} editing={editing} kafedras={kafedras} courses={courses} onChanged={onChanged} onClose={onClose} requestConfirm={requestConfirm} />}
      </DialogContent>
    </Dialog>
  );
}

function PanelBody({ teacher, editing, kafedras, courses, onChanged, onClose, requestConfirm }: {
  teacher: AdminTeacher;
  editing: boolean;
  kafedras: string[];
  courses: Array<{ course: number; teams: number[] }>;
  onChanged: () => Promise<void>;
  onClose: () => void;
  requestConfirm: RequestConfirm;
}) {
  const active = teacher.isActive !== false;
  const [busy, setBusy] = useState('');
  const personnel = usePersonnel();
  const [person, setPerson] = useState({ name: teacher.name, surname: teacher.surname, rank: teacher.rank || '', academicDegree: teacher.academicDegree || '', kafedra: teacher.kafedra, phone: teacher.phone || '' });
  const [title, setTitle] = useState(teacher.title || '');
  const [rights, setRights] = useState<RightsMap | null>(teacher.rights || null);
  const [login, setLogin] = useState({ username: teacher.username, password: '', email: teacher.email || '' });
  const [shownPassword, setShownPassword] = useState(false);
  const [role, setRole] = useState<Role>(roleOf(teacher));
  const [assigned, setAssigned] = useState<Assignment[]>(teacher.assignedCourses || []);
  const [actions, setActions] = useState<AuditEntry[] | null>(null);

  useEffect(() => {
    let alive = true;
    fetchAuditLog({ actor: teacher.id, limit: 8 }).then((response) => alive && setActions(response.entries)).catch(() => alive && setActions([]));
    return () => {
      alive = false;
    };
  }, [teacher.id]);

  const run = async (key: string, work: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await work();
      await onChanged();
      toast.success(done);
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Dəyişiklik saxlanılmadı');
      return false;
    } finally {
      setBusy('');
    }
  };
  const fullName = `${teacher.surname} ${teacher.name}`;

  const savePerson = () => run('person', () => updateAdminTeacher(teacher.id, { ...person, phone: person.phone || undefined }), 'Şəxsi məlumatlar yeniləndi');
  const saveLogin = async () => {
    const payload: { username?: string; password?: string } = {};
    if (login.username.trim() && login.username.trim() !== teacher.username) payload.username = login.username.trim();
    if (login.password) payload.password = login.password;
    if (!payload.username && !payload.password) return;
    if (await run('login', () => updateAdminTeacher(teacher.id, payload), payload.password ? 'Giriş məlumatları yeniləndi; açıq sessiyalar bağlandı' : 'Pasport ID yeniləndi')) setLogin((current) => ({ ...current, password: '' }));
  };
  const saveEmail = () => run('email', () => updateAdminTeacher(teacher.id, { email: login.email.trim() || null }), 'E-poçt yeniləndi');
  const saveRole = () => {
    if (role === 'inspector' && assigned.length === 0) {
      toast.error('İnspektor üçün ən azı bir kurs seçin');
      return;
    }
    if (!title.trim()) {
      toast.error('Vəzifə seçin');
      return;
    }
    void run('role', () => updateAdminTeacher(teacher.id, { role, title: title.trim(), assignedCourses: role === 'admin' ? [] : assigned, rights }), 'Səlahiyyət yeniləndi');
  };
  const toggleActive = () => requestConfirm({
    title: active ? 'Hesab deaktiv edilsin?' : 'Hesab bərpa edilsin?',
    description: active
      ? `${fullName} (${teacher.username}) sistemə daxil ola bilməyəcək, açıq sessiyaları dərhal bağlanacaq. Dərsləri, qiymətləri və tarixçəsi qalır; hesabı istənilən vaxt bərpa etmək olar.`
      : `${fullName} (${teacher.username}) yenidən daxil ola biləcək.`,
    confirmLabel: active ? 'Deaktiv et' : 'Bərpa et',
    destructive: active,
    onConfirm: async () => {
      requestConfirm(null);
      await run('active', () => setAdminTeacherActive(teacher.id, !active), `${fullName}: hesab ${active ? 'deaktiv edildi' : 'bərpa edildi'}`);
    },
  });
  const endSessions = () => requestConfirm({
    title: 'Sessiyalar bağlansın?',
    description: `${fullName} bütün kompüterlərdə sistemdən çıxarılacaq; yenidən daxil olmaq üçün şifrə lazım olacaq. Hesab olduğu kimi qalır.`,
    confirmLabel: 'Sessiyaları bağla',
    onConfirm: async () => {
      requestConfirm(null);
      await run('sessions', () => endAdminTeacherSessions(teacher.id), 'Hesabın sessiyaları bağlandı');
    },
  });
  const remove = () => requestConfirm({
    title: 'Hesab silinsin?',
    description: `${fullName} (${teacher.username}) sistemə daha daxil ola bilməyəcək. Hesab arxivə düşmür və bərpa olunmur; adətən deaktiv etmək kifayətdir.`,
    confirmLabel: 'Hesabı sil',
    destructive: true,
    onConfirm: async () => {
      requestConfirm(null);
      if (await run('delete', () => deleteAdminTeacher(teacher.id), `${fullName} silindi`)) onClose();
    },
  });
  const copyPassword = async () => {
    try {
      await navigator.clipboard.writeText(login.password);
      toast.success('Şifrə kopyalandı');
    } catch {
      toast.error('Kopyalamaq olmadı; şifrəni əl ilə yazın');
    }
  };
  const field = (label: string, value: string, onChange: (value: string) => void, extra: Record<string, unknown> = {}) => (
    <label className="block text-xs font-semibold text-slate-700">{label}
      <input value={value} onChange={(event) => onChange(event.target.value)} disabled={!editing} className={`${workInput} mt-1`} {...extra} />
    </label>
  );

  return (
    <>
      <div className="sticky top-0 z-10 border-b border-slate-200 bg-white px-5 py-4 pr-12">
        <DialogTitle className="text-lg font-bold text-slate-900">{fullName}</DialogTitle>
        <DialogDescription className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="rounded-full bg-brand-soft px-2 py-0.5 font-semibold text-brand">{roleLabel(teacher)}</span>
          <span className={`rounded-full px-2 py-0.5 font-semibold ${active ? 'bg-success-soft text-success-strong' : 'bg-warning-soft text-warning-strong'}`}>{active ? 'Aktiv' : 'Deaktiv'}</span>
          <span>{teacher.username}</span>
          <span>· Son giriş: {signInText(teacher.lastLoginAt)}</span>
        </DialogDescription>
      </div>

      <Block icon={UserRound} title="Şəxsi məlumatlar">
        <div className="grid gap-3 sm:grid-cols-2">
          {field('Soyad', person.surname, (surname) => setPerson({ ...person, surname }))}
          {field('Ad', person.name, (name) => setPerson({ ...person, name }))}
          <RankSelect label="Rütbə" value={person.rank} onChange={(rank) => setPerson({ ...person, rank })} ranks={personnel.ranks} disabled={!editing} />
          {field('Elmi dərəcə', person.academicDegree, (academicDegree) => setPerson({ ...person, academicDegree }))}
          {field('Telefon', person.phone, (phone) => setPerson({ ...person, phone }), { inputMode: 'tel' })}
          <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">Kafedra
            <Select aria-label="Hesabın kafedrası" value={person.kafedra} onChange={(event) => setPerson({ ...person, kafedra: event.target.value })} disabled={!editing} className={`${workInput} mt-1`}>
              {[...new Set([person.kafedra, ...kafedras])].filter(Boolean).map((name) => <option key={name} value={name}>{kafedraLabel(name)}</option>)}
            </Select>
          </label>
        </div>
        {editing && <button type="button" onClick={() => void savePerson()} disabled={busy === 'person'} className={`${saveButton} mt-3`}>Yadda saxla</button>}
      </Block>

      <Block icon={KeyRound} title="Giriş">
        <div className="grid gap-3 sm:grid-cols-2">
          {field('Pasport ID (giriş adı)', login.username, (username) => setLogin({ ...login, username: username.toUpperCase() }), { 'aria-label': 'Hesabın pasport ID-si' })}
          {editing && (
            <label className="block text-xs font-semibold text-slate-700">Yeni şifrə
              <span className="mt-1 flex gap-1.5">
                <input type={shownPassword ? 'text' : 'password'} autoComplete="new-password" aria-label="Hesabın yeni şifrəsi" value={login.password} onChange={(event) => setLogin({ ...login, password: event.target.value })} className={workInput} placeholder="Dəyişmirsə boş saxlayın" />
                {login.password && <button type="button" onClick={() => void copyPassword()} title="Kopyala" className="rounded-xl border border-slate-300 bg-white px-2.5 text-slate-700 hover:bg-slate-50"><Copy className="h-4 w-4" /></button>}
              </span>
            </label>
          )}
        </div>
        {editing && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => void saveLogin()} disabled={busy === 'login' || (!login.password && login.username.trim() === teacher.username)} className={saveButton}>Giriş məlumatlarını saxla</button>
            <button type="button" onClick={() => { setLogin({ ...login, password: generatePassword() }); setShownPassword(true); }} className={plainButton}><RefreshCw className="h-4 w-4" />Şifrə yarat</button>
          </div>
        )}
        <div className="mt-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-700"><Mail className="h-3.5 w-3.5" />E-poçt</p>
          <div className="mt-1 flex gap-2">
            <input type="email" maxLength={254} aria-label="Hesabın e-poçtu" value={login.email} onChange={(event) => setLogin({ ...login, email: event.target.value })} disabled={!editing} className={workInput} placeholder="ad@akademiya.az" />
            {editing && <button type="button" onClick={() => void saveEmail()} disabled={busy === 'email' || login.email.trim() === (teacher.email || '')} className={saveButton}>Saxla</button>}
          </div>
        </div>
      </Block>

      <Block icon={ShieldCheck} title="Vəzifə və səlahiyyətlər">
        {editing ? (
          <>
            <div role="radiogroup" aria-label="Hesabın rolu" className="mb-3 inline-flex rounded-xl border border-slate-300 bg-slate-50 p-1">
              {ROLES.map(([key, label]) => (
                <button key={key} type="button" role="radio" aria-checked={role === key} onClick={() => {
                  if (key === role) return;
                  setRole(key);
                  setRights(null);
                  // The vəzifə follows the role: the role's usual one when the current is another role's.
                  if (!positionFor(personnel, title, key)) setTitle(defaultPosition(personnel, key));
                }} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${role === key ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-white'}`}>{label}</button>
              ))}
            </div>
            <div className="mb-3 max-w-sm"><PositionSelect label="Vəzifə" value={title} onChange={setTitle} personnel={personnel} role={role} /></div>
            {role !== 'admin' && (
              <>
                <p className="mb-2 text-xs text-slate-600">{role === 'inspector' ? 'İnspektor yalnız seçilən kursları görür (sonradan əlavə olunan taqımlar daxil).' : 'Müəllimdə təhkim boş qalsa, dərs cədvəlinə görə bütün qruplarını görür; təhkim yazılarsa, yalnız seçilənləri.'}</p>
                <CourseAssignment value={assigned} onChange={setAssigned} courses={courses} />
              </>
            )}
            <div className="mt-4 border-t border-slate-200 pt-3">
              <RightsChooser role={role} title={title} personnel={personnel} rights={rights} onChange={setRights} />
            </div>
            <button type="button" onClick={saveRole} disabled={busy === 'role'} className={`${saveButton} mt-3`}>Səlahiyyəti saxla</button>
          </>
        ) : (
          <>
            <p className="text-sm text-slate-700">{roleLabel(teacher)} · {teacher.title || 'vəzifəsiz'}{roleOf(teacher) !== 'admin' && <> · {assignmentText(teacher.assignedCourses || [])}</>}</p>
            <details className="mt-2" data-testid="account-rights">
              <summary className="cursor-pointer text-xs font-semibold text-brand">Səlahiyyətlər: {teacher.rights ? 'fərdi' : 'vəzifəyə görə'}</summary>
              <div className="mt-2"><RightsChooser role={roleOf(teacher)} title={teacher.title || ''} personnel={personnel} rights={teacher.rights || null} onChange={() => undefined} disabled /></div>
            </details>
          </>
        )}
      </Block>

      <Block icon={History} title="Son əməliyyatlar">
        {actions === null ? <p className="text-sm text-slate-600">Yüklənir...</p> : actions.length === 0 ? <p className="text-sm text-slate-600">Əməliyyat jurnalında yazı yoxdur.</p> : (
          <ul className="space-y-1.5" data-testid="account-actions">
            {actions.map((entry) => (
              <li key={entry.id} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs">
                <span className="font-semibold text-slate-800">{entry.action}</span>{entry.target && <span className="text-slate-600"> · {entry.target}</span>}
                <span className="block text-[11px] text-meta">{formatDate(bakuToday(new Date(entry.at)))} {clock(entry.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Block>

      {editing && (
        <Block icon={LogOut} title="Hesabın vəziyyəti">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={endSessions} disabled={busy === 'sessions'} className={plainButton} data-testid="account-end-sessions"><LogOut className="h-4 w-4" />Sessiyaları bağla</button>
            <button type="button" onClick={toggleActive} disabled={busy === 'active'} className={plainButton} data-testid={active ? 'account-deactivate' : 'account-reactivate'}>{active ? 'Deaktiv et' : 'Bərpa et'}</button>
            <button type="button" onClick={remove} disabled={busy === 'delete'} className="inline-flex items-center gap-1.5 rounded-xl border border-danger-border bg-white px-3 py-2 text-sm font-semibold text-danger hover:bg-danger-soft"><Trash2 className="h-4 w-4" />Sil</button>
          </div>
        </Block>
      )}
    </>
  );
}
