import { kafedraLabel } from '@/app/lib/format';
// "Yeni hesab": one form for every role (it replaces the separate forms for admins, inspectors and
// teachers). The starting password can be made here; after saving, the login and password are shown
// once more to hand over.
import { useEffect, useState } from 'react';
import { Copy, RefreshCw, ShieldCheck, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { Select } from '@/app/components/ui/select';
import { workInput } from '@/app/components/workspace-ui';
import { CourseAssignment, type Assignment } from '@/app/components/management/course-assignment';
import { createAdminTeacher } from '@/app/lib/admin-api';
import { generatePassword } from '@/app/lib/passwords';
import { usePersonnel } from '@/app/lib/personnel';
import { PositionSelect, RankSelect, RightsChooser, defaultPosition } from '@/app/components/management/personnel-fields';
import type { RightsMap } from '@backend/services/accessRights';

type Role = 'teacher' | 'inspector' | 'admin';
const ROLES: Array<[Role, string]> = [['teacher', 'Müəllim'], ['inspector', 'İnspektor'], ['admin', 'Rəhbərlik']];
const TITLES: Record<Role, string> = { teacher: 'Müəllim', inspector: 'İnspektor', admin: 'Administrator' };

const empty = (role: Role = 'teacher', title = TITLES[role]) => ({ role, surname: '', name: '', username: '', password: generatePassword(), title, rank: '', kafedra: '', email: '', phone: '', assigned: [] as Assignment[], rights: null as RightsMap | null });

export function NewAccountDialog({ open, onClose, kafedras, courses, onCreated, defaultKafedra = '' }: {
  open: boolean;
  onClose: () => void;
  kafedras: string[];
  courses: Array<{ course: number; teams: number[] }>;
  onCreated: () => Promise<void>;
  // Opened from a kafedra's page: a teacher of that kafedra.
  defaultKafedra?: string;
}) {
  const personnel = usePersonnel();
  const [form, setForm] = useState(() => empty());
  useEffect(() => {
    if (open && defaultKafedra) setForm((current) => ({ ...current, role: 'teacher', title: defaultPosition(personnel, 'teacher'), rights: null, kafedra: defaultKafedra }));
    // The position list may come after the dialog opened; the kafedra is what opens it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultKafedra]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{ name: string; username: string; password: string } | null>(null);
  const set = (patch: Partial<ReturnType<typeof empty>>) => setForm((current) => ({ ...current, ...patch }));
  const close = () => {
    setForm(empty());
    setCreated(null);
    setError('');
    onClose();
  };

  const submit = async () => {
    const kafedra = form.role === 'teacher' ? form.kafedra : 'General';
    if (!form.surname.trim() || !form.name.trim() || !form.username.trim() || !form.password) {
      setError('Soyad, ad, pasport ID və şifrə vacibdir');
      return;
    }
    if (form.role === 'teacher' && !kafedra) {
      setError('Müəllim üçün kafedra seçin');
      return;
    }
    if (form.role === 'inspector' && form.assigned.length === 0) {
      setError('İnspektor üçün ən azı bir kurs seçin');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await createAdminTeacher({
        role: form.role,
        surname: form.surname.trim(),
        name: form.name.trim(),
        username: form.username.trim(),
        password: form.password,
        title: form.title.trim() || TITLES[form.role],
        rank: form.rank.trim() || undefined,
        kafedra,
        email: form.email.trim() || undefined,
        phone: form.phone.trim() || undefined,
        assignedCourses: form.role === 'admin' ? [] : form.assigned,
        ...(form.rights ? { rights: form.rights } : {}),
      });
      await onCreated();
      setCreated({ name: `${form.surname.trim()} ${form.name.trim()}`, username: form.username.trim(), password: form.password });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Hesab yaradılmadı');
    } finally {
      setSaving(false);
    }
  };

  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(`${created.name}\nPasport ID: ${created.username}\nŞifrə: ${created.password}`);
      toast.success('Giriş məlumatları kopyalandı');
    } catch {
      toast.error('Kopyalamaq olmadı');
    }
  };
  const input = (label: string, key: 'surname' | 'name' | 'username' | 'email' | 'phone', extra: Record<string, unknown> = {}) => (
    <label className="block text-xs font-semibold text-slate-700">{label}
      <input value={form[key]} onChange={(event) => set({ [key]: key === 'username' ? event.target.value.toUpperCase() : event.target.value })} className={`${workInput} mt-1`} {...extra} />
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl sm:max-w-2xl" data-testid="new-account-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><UserPlus className="h-5 w-5 text-brand" />Yeni hesab</DialogTitle>
          <DialogDescription>Müəllim, inspektor və ya rəhbərlik üçün giriş hesabı.</DialogDescription>
        </DialogHeader>
        {created ? (
          <div className="space-y-4" data-testid="new-account-created">
            <div className="rounded-xl border border-success-border bg-success-soft p-4 text-sm text-success-strong">
              <p className="font-semibold">{created.name}: hesab yaradıldı.</p>
              <p className="mt-2">Pasport ID: <b>{created.username}</b></p>
              <p>Şifrə: <b className="font-mono">{created.password}</b></p>
              <p className="mt-2 text-xs">Şifrəni sahibinə verin; bu pəncərə bağlandıqdan sonra o bir daha göstərilmir.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50"><Copy className="h-4 w-4" />Kopyala</button>
              <button type="button" onClick={() => { setForm(empty(form.role, defaultPosition(personnel, form.role))); setCreated(null); }} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50">Daha bir hesab</button>
              <button type="button" onClick={close} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover">Bağla</button>
            </div>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <div role="radiogroup" aria-label="Yeni hesabın rolu" className="inline-flex rounded-xl border border-slate-300 bg-slate-50 p-1">
              {ROLES.map(([key, label]) => (
                <button key={key} type="button" role="radio" aria-checked={form.role === key} onClick={() => set({ role: key, title: defaultPosition(personnel, key), assigned: [], rights: null })} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${form.role === key ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-white'}`}>{label}</button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {input('Soyad', 'surname', { autoFocus: true })}
              {input('Ad', 'name')}
              {input('Pasport ID (giriş adı)', 'username', { placeholder: 'AZ00001' })}
              <label className="block text-xs font-semibold text-slate-700">Şifrə
                <span className="mt-1 flex gap-1.5">
                  <input type="text" autoComplete="new-password" aria-label="Yeni hesabın şifrəsi" value={form.password} onChange={(event) => set({ password: event.target.value })} className={`${workInput} font-mono`} />
                  <button type="button" onClick={() => set({ password: generatePassword() })} title="Yeni şifrə yarat" className="rounded-xl border border-slate-300 bg-white px-2.5 text-slate-700 hover:bg-slate-50"><RefreshCw className="h-4 w-4" /></button>
                </span>
              </label>
              <PositionSelect label="Vəzifə" value={form.title} onChange={(title) => set({ title })} personnel={personnel} role={form.role} />
              <RankSelect label="Rütbə" value={form.rank} onChange={(rank) => set({ rank })} ranks={personnel.ranks} />
              {form.role === 'teacher' && (
                <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">Kafedra
                  <Select aria-label="Yeni hesabın kafedrası" value={form.kafedra} onChange={(event) => set({ kafedra: event.target.value })} className={`${workInput} mt-1`}>
                    <option value="">Kafedra seçin</option>
                    {kafedras.map((name) => <option key={name} value={name}>{kafedraLabel(name)}</option>)}
                  </Select>
                </label>
              )}
              {input('E-poçt (istəyə bağlı)', 'email', { type: 'email', maxLength: 254 })}
              {input('Telefon (istəyə bağlı)', 'phone', { inputMode: 'tel' })}
            </div>
            {form.role !== 'admin' && (
              <div>
                <p className="mb-2 text-xs font-semibold text-slate-700">{form.role === 'inspector' ? 'Kurs təhkimi (vacibdir)' : 'Təhkim (istəyə bağlı; boş qalsa, dərs cədvəlinə görə)'}</p>
                <CourseAssignment value={form.assigned} onChange={(assigned) => set({ assigned })} courses={courses} />
              </div>
            )}
            <details className="rounded-xl border border-slate-200 px-3 py-2" data-testid="new-account-rights">
              <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-900"><ShieldCheck className="h-4 w-4 text-brand" />Səlahiyyətlər: {form.rights ? 'fərdi' : 'vəzifəyə görə'}</summary>
              <div className="mt-3">
                <RightsChooser role={form.role} title={form.title} personnel={personnel} rights={form.rights} onChange={(rights) => set({ rights })} />
              </div>
            </details>
            {error && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={close} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-slate-50">Ləğv et</button>
              <button type="submit" disabled={saving} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50" data-testid="new-account-submit">{saving ? 'Yaradılır...' : 'Hesabı yarat'}</button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
