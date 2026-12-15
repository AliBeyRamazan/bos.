import { kafedraLabel } from '@/app/lib/format';
// "Kafedralar və fənlər": the kafedras on the left with their teachers and subjects counted, the
// chosen kafedra on the right: its subjects (the MTP's hours, the platoons and teachers the timetable
// gives them) and its teachers (what they teach, their last sign-in). In the edit mode a kafedra is
// added, renamed or removed, a subject added, renamed, moved to another kafedra or removed, and a
// teacher account made; a teacher opens the same account card as in "Giriş hesabları". The
// electronic timetable's backup file adds the kafedras, subjects and platoons it has at once.
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, FileUp, Layers, Plus, Search, Trash2, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Select } from '@/app/components/ui/select';
import { workInput } from '@/app/components/workspace-ui';
import { useSchedule } from '@/app/components/platoon-picker';
import {
  createAdminKafedra,
  createAdminSubject,
  deleteAdminKafedra,
  deleteAdminSubject,
  fetchAdminKafedras,
  fetchAdminSubjects,
  updateAdminKafedra,
  updateAdminSubject,
  type AdminKafedra,
  type AdminSubject,
  type AdminTeacher,
} from '@/app/lib/admin-api';
import type { StudentsMetaResponse } from '@/app/lib/students-api';
import { catalogUse, subjectUse } from '@/app/lib/catalog-use';
import { ordinal } from '@backend/services/ordinals';
import { AccountPanel } from '@/app/components/management/account-panel';
import { SubjectPlanDialog } from '@/app/components/management/subject-plan-dialog';
import { NewAccountDialog } from '@/app/components/management/new-account-dialog';
import { TimetableSetupDialog } from '@/app/components/management/timetable-setup-dialog';
import { signInText } from '@/app/components/management/sign-in-text';
import { getCourseOptions, type AdminTeachersState, type RequestConfirm } from '@/app/components/management/shared';

type CatalogSectionProps = Pick<AdminTeachersState, 'loadAdminTeachers'> & {
  isAdmin: boolean;
  active: boolean;
  editing: boolean;
  adminTeachers: AdminTeacher[];
  studentsMeta: StudentsMetaResponse | null;
  requestConfirm: RequestConfirm;
  // After platoons were added from the timetable, and where its staff list goes on.
  onTeamsChanged?: () => Promise<void>;
  onOpenAccounts?: () => void;
};

const fold = (value: string) => value.toLocaleLowerCase('az').replace(/ı/g, 'i');
const isTeacher = (teacher: AdminTeacher) => (teacher.role || (teacher.isAdmin ? 'admin' : teacher.isInspector ? 'inspector' : 'teacher')) === 'teacher';
const planText = (subject: AdminSubject) => (subject.plan || []).map((item) => `${ordinal(item.course)} kurs: ${item.total} saat`).join(' · ');

export function CatalogSection({ isAdmin, active, editing, adminTeachers, studentsMeta, requestConfirm, loadAdminTeachers, onTeamsChanged, onOpenAccounts }: CatalogSectionProps) {
  const schedule = useSchedule();
  const [kafedras, setKafedras] = useState<AdminKafedra[]>([]);
  const [subjects, setSubjects] = useState<AdminSubject[]>([]);
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState('');
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'subjects' | 'teachers'>('subjects');
  const [newKafedra, setNewKafedra] = useState('');
  const [rename, setRename] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [openTeacher, setOpenTeacher] = useState('');
  const [creating, setCreating] = useState(false);
  const [planFor, setPlanFor] = useState<AdminSubject | null>(null);
  const [fromTimetable, setFromTimetable] = useState(false);

  const load = async () => {
    try {
      setError('');
      const [nextKafedras, nextSubjects] = await Promise.all([fetchAdminKafedras(), fetchAdminSubjects()]);
      setKafedras(nextKafedras);
      setSubjects(nextSubjects);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Kafedra və fənlər yüklənmədi');
    }
  };
  // Loaded once for admins when the screen opens (the shell loads the account list at the same time).
  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin]);

  const use = useMemo(() => catalogUse(schedule, adminTeachers), [schedule, adminTeachers]);
  const teachersOf = (name: string) => adminTeachers.filter((teacher) => isTeacher(teacher) && teacher.kafedra === name);
  const subjectsOf = (name: string) => subjects.filter((subject) => subject.kafedra === name);
  const shownKafedras = useMemo(() => {
    const needle = fold(query.trim());
    return kafedras.filter((item) => !needle || fold(kafedraLabel(item.name)).includes(needle) || subjects.some((subject) => subject.kafedra === item.name && fold(subject.name).includes(needle)));
  }, [kafedras, subjects, query]);
  useEffect(() => {
    if (!kafedras.length) return;
    if (!kafedras.some((item) => item.name === chosen)) setChosen((kafedras.find((item) => item.name !== 'General') || kafedras[0]).name);
  }, [kafedras, chosen]);
  useEffect(() => setRename(chosen), [chosen]);

  const run = async (work: () => Promise<unknown>, done: string, after: () => Promise<void> = load) => {
    try {
      await work();
      await after();
      toast.success(done);
      return true;
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : 'Dəyişiklik saxlanılmadı');
      return false;
    }
  };
  const kafedra = kafedras.find((item) => item.name === chosen) || null;
  const kafedraSubjects = subjectsOf(chosen);
  const kafedraTeachers = teachersOf(chosen);
  const teachersWithoutLessons = kafedraTeachers.filter((teacher) => !use.subjectsOf.get(teacher.id)?.size).length;
  const subjectsWithoutTeacher = kafedraSubjects.filter((subject) => !subjectUse(use.bySubject, subject.name)?.teachers.size).length;
  const opened = adminTeachers.find((teacher) => teacher.id === openTeacher) || null;
  const courses = useMemo(() => getCourseOptions(studentsMeta).map((course) => ({ course, teams: studentsMeta?.teamsByCourse?.find((item) => item.course === course)?.teams || [] })), [studentsMeta]);
  const teacherName = (id: string) => {
    const teacher = adminTeachers.find((item) => item.id === id);
    return teacher ? `${teacher.surname} ${teacher.name}` : id;
  };

  const addKafedra = async () => {
    const name = newKafedra.trim();
    if (!name) return;
    if (await run(() => createAdminKafedra({ name }), `${name} əlavə edildi`)) {
      setNewKafedra('');
      setChosen(name);
    }
  };
  const renameKafedra = async () => {
    if (!kafedra || !rename.trim() || rename.trim() === kafedra.name) return;
    const next = rename.trim();
    if (await run(() => updateAdminKafedra(kafedra.id, { name: next }), 'Kafedranın adı dəyişdi', async () => { await load(); await loadAdminTeachers(); })) setChosen(next);
  };
  const removeKafedra = () => {
    if (!kafedra) return;
    requestConfirm({
      title: 'Kafedra silinsin?',
      description: `${kafedraLabel(kafedra.name)} silinsin? Fənləri (${kafedraSubjects.length}) və müəllimləri (${kafedraTeachers.length}) olan kafedranı silmək olmaz; əvvəl onları başqa kafedraya keçirin.`,
      confirmLabel: 'Sil',
      destructive: true,
      onConfirm: async () => {
        requestConfirm(null);
        await run(() => deleteAdminKafedra(kafedra.id), `${kafedraLabel(kafedra.name)} silindi`);
      },
    });
  };
  const addSubject = async () => {
    const name = newSubject.trim();
    if (!name || !chosen) return;
    const code = `${name.replace(/\s+/g, '-').toLowerCase().slice(0, 10)}-${Math.random().toString(36).slice(2, 6)}`;
    if (await run(() => createAdminSubject({ name, kafedra: chosen, code }), `${name} əlavə edildi`)) setNewSubject('');
  };
  const moveSubject = (subject: AdminSubject, target: string) => {
    if (!target || target === subject.kafedra) return;
    void run(() => updateAdminSubject(subject.id, { name: subject.name, kafedra: target, code: subject.code }), `${subject.name}: ${kafedraLabel(target)}`);
  };
  const renameSubject = (subject: AdminSubject, name: string) => {
    const next = name.trim();
    if (!next || next === subject.name) return;
    void run(() => updateAdminSubject(subject.id, { name: next, kafedra: subject.kafedra, code: subject.code }), 'Fənnin adı dəyişdi');
  };
  const removeSubject = (subject: AdminSubject) => requestConfirm({
    title: 'Fənn silinsin?',
    description: `${subject.name} kataloqdan silinsin? Qiymətləri və dərsləri silinmir, amma fənn seçimlərində görünməyəcək.`,
    confirmLabel: 'Sil',
    destructive: true,
    onConfirm: async () => {
      requestConfirm(null);
      await run(() => deleteAdminSubject(subject.id), `${subject.name} silindi`);
    },
  });

  if (!active) return null;

  return (
    <>
      <SubjectPlanDialog subject={planFor} onClose={() => setPlanFor(null)} onSaved={() => void load()} />
      <TimetableSetupDialog open={fromTimetable} onClose={() => setFromTimetable(false)} onImported={async () => { await load(); await onTeamsChanged?.(); }} onOpenAccounts={onOpenAccounts} />
      {error && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}
      {!error && subjects.length === 0 && (
        <div className="work-surface flex flex-wrap items-center justify-between gap-3 p-4" data-testid="catalog-empty">
          <div>
            <p className="font-semibold text-slate-900">Kataloq hələ boşdur</p>
            <p className="mt-1 text-sm text-slate-600">Kafedraları, fənləri və taqımları elektron cədvəlin ehtiyat nüsxəsindən bir dəfəyə əlavə etmək olar{editing ? '' : ' («Redaktə et» düyməsini basın)'}.</p>
          </div>
          {editing && <button type="button" onClick={() => setFromTimetable(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover"><FileUp className="h-4 w-4" />Elektron cədvəldən</button>}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <div className="work-surface p-3" data-testid="kafedra-list">
          <div className="mb-2 flex items-center justify-between px-1">
            <h4 className="flex items-center gap-2 font-semibold text-slate-900"><Layers className="h-4 w-4 text-brand" />Kafedralar</h4>
            <span className="text-xs text-meta">{kafedras.length}</span>
          </div>
          <label className="relative mb-2 block"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input aria-label="Kafedra və ya fənn axtar" placeholder="Kafedra və ya fənn..." value={query} onChange={(event) => setQuery(event.target.value)} className={`${workInput} py-2 pl-9`} /></label>
          {editing && subjects.length > 0 && (
            <button type="button" onClick={() => setFromTimetable(true)} className="mb-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50"><FileUp className="h-4 w-4" />Elektron cədvəldən</button>
          )}
          {editing && (
            <form className="mb-2 flex gap-1.5" onSubmit={(event) => { event.preventDefault(); void addKafedra(); }}>
              <input aria-label="Yeni kafedranın adı" placeholder="Yeni kafedra" value={newKafedra} onChange={(event) => setNewKafedra(event.target.value)} className={`${workInput} py-2`} />
              <button type="submit" disabled={!newKafedra.trim()} title="Kafedra əlavə et" className="rounded-xl bg-brand px-3 text-white hover:bg-brand-hover disabled:opacity-50"><Plus className="h-4 w-4" /></button>
            </form>
          )}
          <ul className="max-h-[640px] space-y-1 overflow-y-auto">
            {shownKafedras.map((item) => {
              const teachers = teachersOf(item.name).length;
              const own = subjectsOf(item.name).length;
              return (
                <li key={item.id}>
                  <button type="button" onClick={() => setChosen(item.name)} aria-pressed={chosen === item.name} className={`w-full rounded-xl px-3 py-2 text-left transition ${chosen === item.name ? 'bg-brand text-white' : 'hover:bg-slate-50'}`}>
                    <span className="block text-sm font-semibold">{kafedraLabel(item.name)}</span>
                    <span className={`text-[11px] ${chosen === item.name ? 'text-white/80' : 'text-slate-600'}`}>{teachers} müəllim · {own} fənn</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {kafedra && (
          <div className="work-surface p-4 sm:p-5" data-testid="kafedra-detail">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              {editing && kafedra.name !== 'General' ? (
                <form className="flex min-w-0 flex-1 gap-2" onSubmit={(event) => { event.preventDefault(); void renameKafedra(); }}>
                  <input aria-label="Kafedranın adı" value={rename} onChange={(event) => setRename(event.target.value)} className={`${workInput} text-base font-semibold`} />
                  <button type="submit" disabled={!rename.trim() || rename.trim() === kafedra.name} className="whitespace-nowrap rounded-xl bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50">Adı saxla</button>
                  <button type="button" onClick={removeKafedra} title="Kafedranı sil" className="rounded-xl border border-danger-border bg-white px-3 text-danger hover:bg-danger-soft"><Trash2 className="h-4 w-4" /></button>
                </form>
              ) : <h4 className="text-lg font-bold text-slate-900">{kafedraLabel(kafedra.name)}</h4>}
            </div>
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat icon={Users} label="Müəllim" value={kafedraTeachers.length} />
              <Stat icon={BookOpen} label="Fənn" value={kafedraSubjects.length} />
              <Stat icon={AlertTriangle} label="Müəllimi olmayan fənn" value={subjectsWithoutTeacher} warn />
              <Stat icon={AlertTriangle} label="Cədvəldə dərsi olmayan müəllim" value={teachersWithoutLessons} warn />
            </div>
            <div role="group" aria-label="Kafedranın bölmələri" className="work-tabs mb-3">
              <button type="button" aria-pressed={tab === 'subjects'} onClick={() => setTab('subjects')} className="work-tab"><BookOpen className="h-4 w-4" />Fənlər ({kafedraSubjects.length})</button>
              <button type="button" aria-pressed={tab === 'teachers'} onClick={() => setTab('teachers')} className="work-tab"><Users className="h-4 w-4" />Müəllimlər ({kafedraTeachers.length})</button>
            </div>

            {tab === 'subjects' ? (
              <>
                {editing && (
                  <form className="mb-3 flex gap-2" onSubmit={(event) => { event.preventDefault(); void addSubject(); }}>
                    <input aria-label="Yeni fənnin adı" placeholder={`${kafedraLabel(kafedra.name)}: yeni fənn`} value={newSubject} onChange={(event) => setNewSubject(event.target.value)} className={workInput} />
                    <button type="submit" disabled={!newSubject.trim()} className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-3 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"><Plus className="h-4 w-4" />Fənn</button>
                  </form>
                )}
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="work-table min-w-[900px] text-sm" data-testid="kafedra-subjects">
                    <thead className="bg-slate-100"><tr><th className="min-w-[240px] px-3 py-2 text-left">Fənn</th><th className="px-3 py-2 text-left">MTP</th><th className="px-3 py-2 text-left">Cədvəl</th><th className="px-3 py-2 text-left">Müəllimlər (cədvələ görə)</th>{editing && <th className="px-3 py-2 text-left">Kafedra</th>}{editing && <th className="w-10 px-2 py-2"></th>}</tr></thead>
                    <tbody className="divide-y divide-slate-200">
                      {kafedraSubjects.length === 0 ? <tr><td colSpan={editing ? 6 : 4} className="px-3 py-6 text-center text-slate-600">Bu kafedranın fənni yoxdur</td></tr> : kafedraSubjects.map((subject) => {
                        const lessons = subjectUse(use.bySubject, subject.name);
                        const teachers = [...(lessons?.teachers || [])].map(teacherName).sort((a, b) => a.localeCompare(b, 'az'));
                        const unknown = [...(lessons?.unknownTeachers || [])];
                        return (
                          <tr key={subject.id}>
                            <td className="px-3 py-2">
                              {editing ? <input aria-label={`${subject.name}: ad`} defaultValue={subject.name} onBlur={(event) => renameSubject(subject, event.target.value)} className="w-full rounded-lg border border-transparent px-1.5 py-1 text-sm font-semibold hover:border-slate-300 focus:border-ring" /> : <span className="font-semibold">{subject.name}</span>}
                              <span className="block text-[11px] text-meta">{subject.code}</span>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-700">
                              {planText(subject) ? planText(subject).split(' · ').map((part) => <span key={part} className="block">{part}</span>) : '—'}
                              {editing && <button type="button" onClick={() => setPlanFor(subject)} className="mt-1 block text-[11px] font-semibold text-brand hover:underline">MTP saatları</button>}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-700">{lessons ? <>{lessons.platoons.size} taqım<span className="block">{lessons.lessons} dərs</span></> : <span className="text-meta">cədvəldə yoxdur</span>}</td>
                            <td className="px-3 py-2 text-xs">{teachers.length || unknown.length ? <>{teachers.join(', ')}{unknown.length > 0 && <span className="block text-warning-strong" title="Cədvəldə yazılıb, amma bu adla hesab yoxdur">hesabsız: {unknown.slice(0, 3).join(', ')}{unknown.length > 3 ? '...' : ''}</span>}</> : <span className="font-semibold text-warning-strong">müəllim yoxdur</span>}</td>
                            {editing && (
                              <td className="px-3 py-2">
                                <Select aria-label={`${subject.name}: kafedra`} value={subject.kafedra} onChange={(event) => moveSubject(subject, event.target.value)} className={`${workInput} w-56 py-1.5 text-xs`}>
                                  {kafedras.map((item) => <option key={item.id} value={item.name}>{kafedraLabel(item.name)}</option>)}
                                </Select>
                              </td>
                            )}
                            {editing && <td className="px-2 py-2"><button type="button" onClick={() => removeSubject(subject)} title="Fənni sil" className="rounded-md p-1.5 text-slate-500 hover:bg-danger-soft hover:text-danger"><Trash2 className="h-4 w-4" /></button></td>}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <>
                {editing && <button type="button" onClick={() => setCreating(true)} className="mb-3 inline-flex items-center gap-1.5 rounded-xl bg-brand px-3 py-2 text-sm font-semibold text-white hover:bg-brand-hover"><UserPlus className="h-4 w-4" />Bu kafedraya müəllim</button>}
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="work-table min-w-[720px] text-sm" data-testid="kafedra-teachers">
                    <thead className="bg-slate-100"><tr><th className="px-3 py-2 text-left">Müəllim</th><th className="px-3 py-2 text-left">Pasport ID</th><th className="px-3 py-2 text-left">Dərs dediyi fənlər (cədvələ görə)</th><th className="px-3 py-2 text-left">Son giriş</th></tr></thead>
                    <tbody className="divide-y divide-slate-200">
                      {kafedraTeachers.length === 0 ? <tr><td colSpan={4} className="px-3 py-6 text-center text-slate-600">Bu kafedrada müəllim yoxdur</td></tr> : [...kafedraTeachers].sort((a, b) => `${a.surname} ${a.name}`.localeCompare(`${b.surname} ${b.name}`, 'az')).map((teacher) => {
                        const taught = [...(use.subjectsOf.get(teacher.id) || [])];
                        return (
                          <tr key={teacher.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenTeacher(teacher.id)}>
                            <td className="px-3 py-2"><button type="button" className="text-left font-semibold hover:underline" onClick={(event) => { event.stopPropagation(); setOpenTeacher(teacher.id); }}>{teacher.surname} {teacher.name}</button><span className="block text-xs text-slate-600">{[teacher.title, teacher.rank].filter(Boolean).join(' · ')}</span></td>
                            <td className="px-3 py-2 font-mono text-xs">{teacher.username}</td>
                            <td className="px-3 py-2 text-xs">{taught.length ? taught.join(', ') : <span className="font-semibold text-warning-strong">cədvəldə dərsi yoxdur</span>}</td>
                            <td className="px-3 py-2 text-xs text-slate-700">{signInText(teacher.lastLoginAt)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </div>
      <AccountPanel teacher={opened} editing={editing} kafedras={kafedras.map((item) => item.name)} courses={courses} onChanged={loadAdminTeachers} onClose={() => setOpenTeacher('')} requestConfirm={requestConfirm} />
      <NewAccountDialog open={creating} onClose={() => setCreating(false)} kafedras={kafedras.map((item) => item.name).filter((name) => name !== 'General')} courses={courses} onCreated={loadAdminTeachers} defaultKafedra={chosen} />
    </>
  );
}

function Stat({ icon: Icon, label, value, warn = false }: { icon: typeof Users; label: string; value: number; warn?: boolean }) {
  const alarm = warn && value > 0;
  return (
    <div className={`rounded-xl border px-3 py-2 ${alarm ? 'border-warning-border bg-warning-soft' : 'border-slate-200 bg-white'}`}>
      <p className={`flex items-center gap-1.5 text-[11px] font-medium ${alarm ? 'text-warning-strong' : 'text-slate-600'}`}><Icon className="h-3.5 w-3.5" />{label}</p>
      <p className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{value}</p>
    </div>
  );
}
