// "Dərnəklər": the academy's clubs and extracurricular courses, with who may join, what the entry
// check looks at, the places taken and the cadets in each. Leadership creates and runs them.
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  TrendingUp,
  GraduationCap,
  ListChecks,
  Pencil,
  Plus,
  Power,
  Search,
  ShieldCheck,
  Trash2,
  UserMinus,
  UserPlus,
  UserRound,
  UsersRound,
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { Select } from '@/app/components/ui/select';
import { ConfirmDialog, type ConfirmDialogState } from '@/app/components/confirm-dialog';
import { InitialsAvatar, WorkspaceEmpty, WorkspaceMetric, WorkspaceNotice, workButton, workInput, workPrimary } from '@/app/components/workspace-ui';
import { addClubMember, createClub, deleteClub, fetchClubInsights, fetchClubs, removeClubMember, saveClubSession, updateClub, type Club, type ClubInsights, type ClubPayload } from '@/app/lib/clubs-api';
import { DateField } from '@/app/components/ui/date-field';
import { bakuToday } from '@/app/lib/academy-time';
import { cn } from '@/app/components/ui/utils';
import { fetchAdminTeachers, type AdminTeacher } from '@/app/lib/admin-api';
import { searchStudents, type StudentSearchRow } from '@/app/lib/students-api';
import { ordinal } from '@backend/services/ordinals';
import { academyDay, formatDate } from '@backend/services/dates';
import { SectionIntro, SectionPage } from '@/app/leadership/section-ui';
import { canEdit, type Role } from '@/app/leadership/sections';
import { allCourses } from '@/app/lib/academy-settings';

type StatusFilter = 'all' | 'active' | 'inactive';

const coursesLabel = (courses: number[]) => (courses.length ? `${courses.map((course) => ordinal(course)).join(', ')} kurs` : 'Bütün kurslar');
const fold = (value: string) => value.toLocaleLowerCase('az').replace(/ı/g, 'i');

function sortClubs(clubs: Club[]) {
  return [...clubs].sort((left, right) => Number(right.active) - Number(left.active) || left.name.localeCompare(right.name, 'az'));
}

function payloadOf(club: Club, changes: Partial<ClubPayload> = {}): ClubPayload {
  return {
    name: club.name,
    description: club.description,
    leaderId: club.leaderId || undefined,
    capacity: club.capacity,
    courses: club.courses,
    requirements: club.requirements,
    skills: club.skills,
    meetingTime: club.meetingTime,
    active: club.active,
    ...changes,
  };
}

function StatusChip({ active }: { active: boolean }) {
  return active ? (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-success-border bg-success-soft px-2.5 py-1 text-[11px] font-semibold text-success-strong">
      <CheckCircle2 className="h-3.5 w-3.5" /> Aktiv
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
      <Power className="h-3.5 w-3.5" /> Qeyri-aktiv
    </span>
  );
}

function PlacesBar({ club }: { club: Club }) {
  const fill = club.capacity ? Math.min(100, Math.round((club.memberCount / club.capacity) * 100)) : 0;
  const full = club.memberCount >= club.capacity;
  return (
    <div>
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-slate-700">Yerlər</span>
        <span className="font-semibold tabular-nums text-slate-900">{club.memberCount} / {club.capacity}</span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
        <div className={`h-full rounded-full ${!club.active ? 'bg-slate-400' : full ? 'bg-warning' : 'bg-brand'}`} style={{ width: `${fill}%` }} />
      </div>
      {club.active && full && <p className="mt-1 text-[11px] font-medium text-warning-strong">Boş yer qalmayıb</p>}
    </div>
  );
}

function ClubCard({ club, onOpen }: { club: Club; onOpen: () => void }) {
  const moreRequirements = club.requirements.length - 2;
  const moreSkills = club.skills.length - 3;
  return (
    <article data-testid="club-card" data-spotlight={club.active ? '' : undefined} className={`work-surface lift flex flex-col p-5 ${club.active ? '' : 'bg-slate-50'}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${club.active ? 'border-brand-muted bg-brand-soft text-brand' : 'border-slate-200 bg-white text-slate-500'}`}>
            <UsersRound className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h3 className="text-base font-bold leading-snug text-slate-900">{club.name}</h3>
            <p className="mt-0.5 text-xs text-meta">{coursesLabel(club.courses)}</p>
          </div>
        </div>
        <StatusChip active={club.active} />
      </div>
      {club.description && <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-slate-700">{club.description}</p>}
      <div className="mt-4"><PlacesBar club={club} /></div>
      <dl className="mt-4 space-y-1.5 text-xs">
        <div className="flex items-center gap-2 text-slate-700"><UserRound className="h-3.5 w-3.5 shrink-0 text-meta" /><dt className="sr-only">Rəhbər</dt><dd className="truncate">{club.leaderName || 'Rəhbər təyin edilməyib'}</dd></div>
        {club.meetingTime && <div className="flex items-center gap-2 text-slate-700"><CalendarClock className="h-3.5 w-3.5 shrink-0 text-meta" /><dt className="sr-only">Məşğələ vaxtı</dt><dd>{club.meetingTime}</dd></div>}
      </dl>
      {club.requirements.length > 0 && (
        <div className="mt-4">
          <p className="work-section-label">Qəbul şərtləri</p>
          <ul className="mt-1.5 space-y-1 text-xs text-slate-700">
            {club.requirements.slice(0, 2).map((item) => <li key={item} className="flex gap-1.5"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />{item}</li>)}
          </ul>
          {moreRequirements > 0 && <p className="mt-1 text-[11px] text-meta">və daha {moreRequirements} şərt</p>}
        </div>
      )}
      {club.skills.length > 0 && (
        <div className="mt-4">
          <p className="work-section-label">Yoxlanılan bilik və bacarıqlar</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {club.skills.slice(0, 3).map((skill) => <span key={skill} className="rounded-md border border-brand-muted bg-brand-soft px-2 py-1 text-[11px] text-brand">{skill}</span>)}
            {moreSkills > 0 && <span className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700">+{moreSkills}</span>}
          </div>
        </div>
      )}
      <div className="mt-auto pt-5">
        <button type="button" onClick={onOpen} className={`${workButton} w-full`} aria-label={`${club.name}: ətraflı`}>Ətraflı</button>
      </div>
    </article>
  );
}

// The form for a new club or for changing one. The lists are typed one item per line.
function ClubForm({ club, teachers, onClose, onSaved }: {
  club: Club | null;
  teachers: AdminTeacher[];
  onClose: () => void;
  onSaved: (club: Club) => void;
}) {
  const [name, setName] = useState(club?.name || '');
  const [description, setDescription] = useState(club?.description || '');
  const [leaderId, setLeaderId] = useState(club?.leaderId || '');
  const [capacity, setCapacity] = useState(String(club?.capacity || 20));
  const [courses, setCourses] = useState<number[]>(club?.courses || []);
  const [requirements, setRequirements] = useState((club?.requirements || []).join('\n'));
  const [skills, setSkills] = useState((club?.skills || []).join('\n'));
  const [meetingTime, setMeetingTime] = useState(club?.meetingTime || '');
  const [active, setActive] = useState(club?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const lines = (text: string) => text.split('\n').map((line) => line.trim()).filter(Boolean);
  const leaders = useMemo(
    () => teachers.filter((teacher) => !teacher.isAdmin).sort((left, right) => `${left.surname} ${left.name}`.localeCompare(`${right.surname} ${right.name}`, 'az')),
    [teachers],
  );

  const submit = async () => {
    const places = Number(capacity);
    if (name.trim().length < 2) return setError('Dərnəyin adını yazın.');
    if (!Number.isInteger(places) || places < 1 || places > 500) return setError('Yer sayı 1 ilə 500 arasında tam ədəd olmalıdır.');
    const payload: ClubPayload = {
      name: name.trim(),
      description: description.trim(),
      leaderId: leaderId || undefined,
      capacity: places,
      courses: [...courses].sort((left, right) => left - right),
      requirements: lines(requirements),
      skills: lines(skills),
      meetingTime: meetingTime.trim(),
      active,
    };
    try {
      setSaving(true);
      setError('');
      const saved = club ? await updateClub(club.id, payload) : await createClub(payload);
      toast.success(club ? 'Dərnək yeniləndi' : 'Dərnək yaradıldı');
      onSaved(saved);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Dərnək yadda saxlanmadı');
    } finally {
      setSaving(false);
    }
  };

  const label = 'mb-1.5 block text-xs font-semibold text-slate-800';
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-3xl border-slate-200 p-0 sm:max-w-2xl" data-testid="club-form">
        <DialogHeader className="border-b border-slate-100 px-6 py-5">
          <DialogTitle className="text-lg font-bold text-slate-900">{club ? 'Dərnəyi düzəlt' : 'Yeni dərnək'}</DialogTitle>
          <DialogDescription>Qəbul şərtlərini və yoxlanılan bacarıqları hər sətirdə bir bənd olmaqla yazın.</DialogDescription>
        </DialogHeader>
        <form className="workspace-content space-y-4 px-6 py-5" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <label className="block"><span className={label}>Adı</span>
            <input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} placeholder="Məs: Kiber klub" className={workInput} autoFocus />
          </label>
          <label className="block"><span className={label}>Təsviri</span>
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={600} rows={2} placeholder="Dərnəkdə nə öyrənilir" className={`${workInput} resize-y`} />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block"><span className={label}>Rəhbər</span>
              <Select aria-label="Dərnəyin rəhbəri" value={leaderId} onChange={(event) => setLeaderId(event.target.value)} className="w-full rounded-xl border border-input bg-white px-3 py-2.5 text-sm">
                <option value="">Təyin edilməyib</option>
                {leaders.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.surname} {teacher.name}</option>)}
              </Select>
            </label>
            <label className="block"><span className={label}>Yer sayı</span>
              <input type="number" min={1} max={500} value={capacity} onChange={(event) => setCapacity(event.target.value)} className={workInput} />
            </label>
          </div>
          <fieldset>
            <legend className={label}>Kimlər qəbul olunur</legend>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Kurslar">
              {allCourses().map((course) => {
                const on = courses.includes(course);
                return (
                  <button key={course} type="button" aria-pressed={on} onClick={() => setCourses((current) => (on ? current.filter((item) => item !== course) : [...current, course]))}
                    className={`rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${on ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}>
                    {ordinal(course)} kurs
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-meta">{courses.length ? coursesLabel([...courses].sort()) : 'Heç biri seçilməyibsə, bütün kursların kursantları qəbul olunur.'}</p>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block"><span className={label}>Qəbul şərtləri</span>
              <textarea value={requirements} onChange={(event) => setRequirements(event.target.value)} rows={4} placeholder={'Semestr üzrə orta bal 70-dən yuxarı\nMüsahibə'} className={`${workInput} resize-y`} />
            </label>
            <label className="block"><span className={label}>Yoxlanılan bilik və bacarıqlar</span>
              <textarea value={skills} onChange={(event) => setSkills(event.target.value)} rows={4} placeholder={'Hadisə yerinin foto-qeydiyyatı\nProtokolun tərtibi'} className={`${workInput} resize-y`} />
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
            <label className="block"><span className={label}>Məşğələ vaxtı</span>
              <input value={meetingTime} onChange={(event) => setMeetingTime(event.target.value)} maxLength={120} placeholder="Məs: Çərşənbə, 16:00–17:30" className={workInput} />
            </label>
            <label className="flex min-h-10 items-center gap-2.5 text-sm text-slate-800">
              <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} className="h-4 w-4 accent-brand" />
              Dərnək fəaliyyətdədir
            </label>
          </div>
          {error && <WorkspaceNotice>{error}</WorkspaceNotice>}
          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
            <button type="button" onClick={onClose} disabled={saving} className={workButton}>Ləğv et</button>
            <button type="submit" disabled={saving} className={workPrimary}>{saving ? 'Saxlanılır...' : club ? 'Yadda saxla' : 'Dərnəyi yarat'}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Choosing a cadet for the club: the search offers active cadets of the allowed courses who are
// not members yet, with this semester's average, which entry conditions usually look at.
function MemberPicker({ club, onAdded }: { club: Club; onAdded: (club: Club) => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<StudentSearchRow[]>([]);
  const [searching, setSearching] = useState(false);
  const [chosen, setChosen] = useState<StudentSearchRow | null>(null);
  const [score, setScore] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2 || chosen) { setResults([]); return; }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearching(true);
      void searchStudents({ q: text })
        .then((response) => {
          if (cancelled) return;
          const members = new Set(club.members.map((member) => member.studentId));
          setResults(response.students.filter((student) => !members.has(Number(student.id)) && (!club.courses.length || club.courses.includes(Number(student.course)))).slice(0, 8));
        })
        .catch(() => !cancelled && setResults([]))
        .finally(() => !cancelled && setSearching(false));
    }, 300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, chosen, club]);

  const add = async () => {
    if (!chosen) return;
    const entryScore = score.trim() === '' ? undefined : Number(score.replace(',', '.'));
    if (entryScore !== undefined && (!Number.isFinite(entryScore) || entryScore < 0 || entryScore > 100)) return setError('Qəbul balı 0 ilə 100 arasında olmalıdır.');
    try {
      setSaving(true);
      setError('');
      const updated = await addClubMember(club.id, Number(chosen.id), entryScore);
      toast.success(`${chosen.surname} ${chosen.name} dərnəyə qəbul edildi`);
      setChosen(null); setQuery(''); setScore('');
      onAdded(updated);
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : 'Kursant əlavə edilmədi');
    } finally {
      setSaving(false);
    }
  };

  if (!club.active) return <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">Dərnək fəaliyyətdə deyil: yeni kursant qəbul edilmir.</p>;
  if (club.memberCount >= club.capacity) return <p className="rounded-xl border border-warning-border bg-warning-soft px-4 py-3 text-sm text-warning-strong">Bütün yerlər tutulub. Yer sayını artırın və ya üzvlərdən birini çıxarın.</p>;
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <p className="text-sm font-semibold text-slate-900">Kursant qəbul et</p>
      <p className="mt-0.5 text-xs text-slate-600">Qəbul yoxlamasından keçən kursantı tapın; yoxlamanın balı istəyə görədir.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_120px_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input aria-label="Kursant axtar" value={chosen ? `${chosen.surname} ${chosen.name} · ${chosen.studentNumber}` : query}
            onChange={(event) => { setChosen(null); setQuery(event.target.value); }} placeholder="Ad, soyad və ya vəsiqə nömrəsi" className={`${workInput} pl-9`} />
          {!chosen && (results.length > 0 || searching) && (
            <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg" role="listbox" aria-label="Tapılan kursantlar">
              {searching && !results.length && <li className="px-3 py-2 text-xs text-slate-600">Axtarılır...</li>}
              {results.map((student) => (
                <li key={student.id}>
                  <button type="button" role="option" aria-selected="false" onClick={() => setChosen(student)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-slate-100">
                    <span className="min-w-0"><span className="font-medium text-slate-900">{student.surname} {student.name}</span><span className="block text-xs text-meta">{student.studentNumber} · {ordinal(student.course)} kurs, {ordinal(student.team)} taqım</span></span>
                    {typeof student.averageScore === 'number' && <span className="shrink-0 text-xs tabular-nums text-slate-700">orta bal {student.averageScore}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <input aria-label="Qəbul balı" value={score} onChange={(event) => setScore(event.target.value)} inputMode="decimal" placeholder="Bal / 100" className={workInput} />
        <button type="button" onClick={() => void add()} disabled={!chosen || saving} className={workPrimary}><UserPlus className="h-4 w-4" />{saving ? 'Qəbul edilir...' : 'Qəbul et'}</button>
      </div>
      {query.trim().length >= 2 && !chosen && !searching && !results.length && <p className="mt-2 text-xs text-slate-600">Uyğun kursant tapılmadı{club.courses.length ? `: yalnız ${coursesLabel(club.courses)} kursantları qəbul olunur` : ''}.</p>}
      {error && <div className="mt-3"><WorkspaceNotice>{error}</WorkspaceNotice></div>}
    </div>
  );
}

const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null);

// The club's meetings and who came; leadership notes a new one with its members ticked.
function ClubSessions({ club, canManage, onChanged }: { club: Club; canManage: boolean; onChanged: (club: Club) => void }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(bakuToday());
  const [present, setPresent] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const sessions = [...club.sessions].reverse();
  const start = () => {
    setDate(bakuToday());
    setPresent(new Set(club.members.map((member) => member.studentId)));
    setOpen(true);
  };
  const save = async () => {
    try {
      setSaving(true);
      onChanged(await saveClubSession(club.id, date, [...present]));
      toast.success('Məşğələ qeyd edildi');
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Yadda saxlanmadı');
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="rounded-2xl border border-slate-200 p-4" data-testid="club-sessions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><CalendarCheck className="h-4 w-4 text-brand" />Məşğələlər <span className="font-normal text-meta">{club.sessions.length}</span></h4>
        {canManage && club.active && club.members.length > 0 && !open && <button type="button" onClick={start} className={workButton}><Plus className="h-4 w-4" />Məşğələ qeyd et</button>}
      </div>
      {open && (
        <div className="mt-3 rounded-xl border border-brand-muted bg-brand-soft/40 p-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="block w-44"><span className="mb-1 block text-xs font-semibold text-slate-800">Tarix</span><DateField aria-label="Məşğələnin tarixi" value={date} max={bakuToday()} onChange={(value) => value && setDate(value)} className={workInput} /></label>
            <p className="pb-2 text-xs text-slate-600">İştirak edən: <b className="text-slate-900">{present.size}</b> / {club.members.length}</p>
          </div>
          <ul className="mt-3 grid gap-1 sm:grid-cols-2">
            {club.members.map((member) => (
              <li key={member.studentId}>
                <label className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-white">
                  <input type="checkbox" className="h-4 w-4 accent-brand" checked={present.has(member.studentId)} onChange={(event) => setPresent((current) => { const next = new Set(current); if (event.target.checked) next.add(member.studentId); else next.delete(member.studentId); return next; })} />
                  {member.surname} {member.name}
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} disabled={saving} className={workButton}>Ləğv et</button>
            <button type="button" onClick={() => void save()} disabled={saving} className={workPrimary} data-testid="club-session-save">{saving ? 'Saxlanılır...' : 'Yadda saxla'}</button>
          </div>
        </div>
      )}
      {sessions.length ? (
        <ul className="mt-3 space-y-1.5">
          {sessions.slice(0, 8).map((session) => {
            const expected = club.members.filter((member) => !member.joinedAt || academyDay(member.joinedAt) <= session.date).length;
            const share = percent(session.present.length, expected) ?? 0;
            return (
              <li key={session.id} className="grid grid-cols-[5.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-xs">
                <span className="font-medium tabular-nums text-slate-800">{formatDate(session.date)}</span>
                <span aria-hidden="true" className="h-1.5 rounded-full bg-slate-100"><span className={cn('grow-x block h-full rounded-full', share < 75 ? 'bg-warning' : 'bg-ramp-3')} style={{ width: `${share}%` }} /></span>
                <span className="text-right tabular-nums text-slate-700">{session.present.length} / {expected}</span>
              </li>
            );
          })}
        </ul>
      ) : <p className="mt-3 text-sm text-meta">Hələ məşğələ qeyd edilməyib.</p>}
    </section>
  );
}

// The members' semester results next to the other cadets of the club's courses.
function ClubResults({ insights }: { insights: ClubInsights | null }) {
  if (!insights) return <section className="rounded-2xl border border-slate-200 p-4 text-sm text-meta">Üzvlərin göstəriciləri hesablanır...</section>;
  const { members, peers } = insights.summary;
  const better = members.score !== null && peers.score !== null ? Math.round((members.score - peers.score) * 10) / 10 : null;
  return (
    <section className="rounded-2xl border border-slate-200 p-4" data-testid="club-results">
      <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><TrendingUp className="h-4 w-4 text-brand" />Üzvlərin nəticələri</h4>
      <p className="mt-1 text-xs text-slate-600">Bu semestr: dərnək üzvləri eyni kursların digər {peers.count} kursantı ilə müqayisədə.</p>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-xl bg-slate-50 px-3 py-2.5"><dt className="text-[11px] text-meta">Orta bal (100)</dt><dd className="mt-0.5"><b className="text-lg tabular-nums text-slate-900">{members.score ?? '—'}</b> <span className="text-xs text-slate-600">digərləri {peers.score ?? '—'}</span></dd></div>
        <div className="rounded-xl bg-slate-50 px-3 py-2.5"><dt className="text-[11px] text-meta">Davamiyyət</dt><dd className="mt-0.5"><b className="text-lg tabular-nums text-slate-900">{members.attendance === null ? '—' : `${members.attendance}%`}</b> <span className="text-xs text-slate-600">digərləri {peers.attendance === null ? '—' : `${peers.attendance}%`}</span></dd></div>
      </dl>
      <p className="mt-2 text-xs text-slate-700">
        {better === null ? '' : Math.abs(better) < 1 ? 'Üzvlərin balı digərlərinə yaxındır.' : `Üzvlərin orta balı digərlərindən ${Math.abs(better)} bal ${better > 0 ? 'yüksəkdir' : 'aşağıdır'}.`}
        {members.risk > 0 && <span className="font-semibold text-warning-strong"> Risk qrupunda {members.risk} üzv var.</span>}
      </p>
    </section>
  );
}

function ClubDetails({ club, canManage, onClose, onEdit, onChanged, onDeleted, requestConfirm }: {
  club: Club;
  canManage: boolean;
  onClose: () => void;
  onEdit: () => void;
  onChanged: (club: Club) => void;
  onDeleted: (id: string) => void;
  requestConfirm: (request: ConfirmDialogState | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [insights, setInsights] = useState<ClubInsights | null>(null);
  const memberKey = club.members.map((member) => member.studentId).join(',');
  useEffect(() => {
    let alive = true;
    fetchClubInsights(club.id).then((result) => alive && setInsights(result)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [club.id, memberKey]);
  const figuresOf = useMemo(() => new Map((insights?.members || []).map((item) => [item.studentId, item])), [insights]);
  const members = useMemo(() => [...club.members].sort((left, right) => `${left.surname} ${left.name}`.localeCompare(`${right.surname} ${right.name}`, 'az')), [club.members]);

  const run = async (action: () => Promise<void>) => {
    try { setBusy(true); setError(''); await action(); }
    catch (actionError) { setError(actionError instanceof Error ? actionError.message : 'Əməliyyat alınmadı'); }
    finally { setBusy(false); }
  };
  const toggleActive = () => run(async () => {
    const updated = await updateClub(club.id, payloadOf(club, { active: !club.active }));
    toast.success(updated.active ? 'Dərnək fəaliyyətə başladı' : 'Dərnəyin fəaliyyəti dayandırıldı');
    onChanged(updated);
  });
  const removeMember = (studentId: number, label: string) => requestConfirm({
    title: 'Kursant dərnəkdən çıxarılsın?',
    description: `${label} «${club.name}» üzvlərinin siyahısından çıxarılacaq.`,
    confirmLabel: 'Çıxar',
    destructive: true,
    onConfirm: async () => {
      requestConfirm(null);
      await run(async () => { onChanged(await removeClubMember(club.id, studentId)); toast.success(`${label} dərnəkdən çıxarıldı`); });
    },
  });
  const remove = () => requestConfirm({
    title: 'Dərnək silinsin?',
    description: `«${club.name}» və onun ${club.memberCount} üzvlük qeydi silinəcək. Dərnəyi saxlamaq üçün onun fəaliyyətini dayandırmaq da olar.`,
    confirmLabel: 'Dərnəyi sil',
    destructive: true,
    onConfirm: async () => {
      requestConfirm(null);
      await run(async () => { await deleteClub(club.id); toast.success('Dərnək silindi'); onDeleted(club.id); });
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-3xl border-slate-200 p-0 sm:max-w-4xl" data-testid="club-details">
        <DialogHeader className="border-b border-slate-100 px-6 py-5">
          <div className="flex flex-wrap items-center gap-3 pr-8">
            <DialogTitle className="text-xl font-bold text-slate-900">{club.name}</DialogTitle>
            <StatusChip active={club.active} />
          </div>
          <DialogDescription>{club.description || 'Təsvir yazılmayıb.'}</DialogDescription>
          {canManage && (
            <div className="flex flex-wrap gap-2 pt-2">
              <button type="button" onClick={onEdit} disabled={busy} className={workButton}><Pencil className="h-4 w-4" />Düzəlt</button>
              <button type="button" onClick={() => void toggleActive()} disabled={busy} className={workButton}><Power className="h-4 w-4" />{club.active ? 'Fəaliyyəti dayandır' : 'Fəaliyyətə başlat'}</button>
              <button type="button" onClick={remove} disabled={busy} className={`${workButton} text-danger hover:border-danger-border hover:bg-danger-soft`}><Trash2 className="h-4 w-4" />Sil</button>
            </div>
          )}
        </DialogHeader>
        <div className="space-y-6 px-6 py-5">
          {error && <WorkspaceNotice>{error}</WorkspaceNotice>}
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Rəhbər', club.leaderName || 'Təyin edilməyib'],
              ['Kimlər qəbul olunur', coursesLabel(club.courses)],
              ['Məşğələ vaxtı', club.meetingTime || '—'],
              ['Yerlər', `${club.memberCount} / ${club.capacity}`],
            ].map(([term, value]) => (
              <div key={term} className="rounded-xl border border-slate-200 bg-white px-4 py-3"><dt className="text-[11px] font-medium text-meta">{term}</dt><dd className="mt-1 text-sm font-semibold text-slate-900">{value}</dd></div>
            ))}
          </dl>
          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 p-4">
              <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><ShieldCheck className="h-4 w-4 text-brand" />Qəbul şərtləri</h4>
              {club.requirements.length ? <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-slate-700">{club.requirements.map((item) => <li key={item}>{item}</li>)}</ol> : <p className="mt-3 text-sm text-meta">Şərt yazılmayıb.</p>}
            </section>
            <section className="rounded-2xl border border-slate-200 p-4">
              <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><ListChecks className="h-4 w-4 text-brand" />Yoxlanılan bilik və bacarıqlar</h4>
              {club.skills.length ? <ul className="mt-3 space-y-1.5 text-sm text-slate-700">{club.skills.map((item) => <li key={item} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />{item}</li>)}</ul> : <p className="mt-3 text-sm text-meta">Bacarıq yazılmayıb.</p>}
            </section>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <ClubResults insights={insights} />
            <ClubSessions club={club} canManage={canManage} onChanged={onChanged} />
          </div>
          <section>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><GraduationCap className="h-4 w-4 text-brand" />Üzvlər <span className="font-normal text-meta">{club.memberCount}</span></h4>
            </div>
            {canManage && <div className="mb-4"><MemberPicker club={club} onAdded={onChanged} /></div>}
            {members.length ? (
              <div className="overflow-auto rounded-2xl border border-slate-200">
                <table className="work-table min-w-[900px]">
                  <thead><tr><th>Kursant</th><th>Vəsiqə</th><th>Kurs / taqım</th><th>Qəbul tarixi</th><th>Qəbul balı</th><th>Dərnəkdə iştirak</th><th>Orta bal</th><th>Davamiyyət</th>{canManage && <th className="w-12"><span className="sr-only">Əməliyyat</span></th>}</tr></thead>
                  <tbody>
                    {members.map((member) => {
                      const label = `${member.surname} ${member.name}`;
                      return (
                        <tr key={member.studentId}>
                          <td><div className="flex items-center gap-2.5"><InitialsAvatar name={label} className="h-8 w-8" /><span className="font-medium text-slate-900">{label}</span></div></td>
                          <td className="tabular-nums text-slate-700">{member.studentNumber}</td>
                          <td className="whitespace-nowrap text-slate-700">{ordinal(member.course)} kurs, {ordinal(member.team)} taqım</td>
                          <td className="whitespace-nowrap text-slate-700">{member.joinedAt ? formatDate(academyDay(member.joinedAt)) : '—'}</td>
                          <td className="tabular-nums font-semibold text-slate-900">{member.entryScore ?? '—'}</td>
                          <td className="whitespace-nowrap tabular-nums text-slate-700">{member.sessionsHeld ? <>{member.sessionsAttended} / {member.sessionsHeld} <span className={cn('text-xs', (percent(member.sessionsAttended, member.sessionsHeld) ?? 100) < 75 ? 'font-semibold text-warning-strong' : 'text-meta')}>{percent(member.sessionsAttended, member.sessionsHeld)}%</span></> : '—'}</td>
                          <td className="tabular-nums font-semibold text-slate-900">{figuresOf.get(member.studentId)?.averageScore ?? '—'}{(figuresOf.get(member.studentId)?.riskReasons.length || 0) > 0 && <span className="ml-1.5 rounded bg-danger-soft px-1 text-[10px] font-semibold text-danger-strong" title={figuresOf.get(member.studentId)?.riskReasons.join('\n')}>risk</span>}</td>
                          <td className="tabular-nums text-slate-700">{figuresOf.get(member.studentId)?.attendanceRate == null ? '—' : `${figuresOf.get(member.studentId)?.attendanceRate}%`}</td>
                          {canManage && <td><button type="button" onClick={() => removeMember(member.studentId, label)} disabled={busy} aria-label={`${label}: dərnəkdən çıxar`} title="Dərnəkdən çıxar" className="rounded-lg p-2 text-slate-600 hover:bg-danger-soft hover:text-danger disabled:opacity-40"><UserMinus className="h-4 w-4" /></button></td>}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : <WorkspaceEmpty icon={UsersRound} title="Hələ üzv yoxdur" description={club.active ? 'Qəbul yoxlamasından keçən kursantları yuxarıdakı axtarışla əlavə edin.' : 'Dərnək fəaliyyətə başlayanda kursant qəbul etmək olar.'} />}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ClubsPage({ role }: { role: Role }) {
  // Changing clubs needs "Dəyişmə" in Dərnəklər (Səlahiyyətlər).
  const canManage = role === 'admin' && canEdit('clubs');
  const [clubs, setClubs] = useState<Club[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  // null: closed; { club: null }: a new club; { club }: changing that club.
  const [form, setForm] = useState<{ club: Club | null } | null>(null);
  const [teachers, setTeachers] = useState<AdminTeacher[]>([]);
  const [confirm, setConfirm] = useState<ConfirmDialogState | null>(null);

  const load = async () => {
    try {
      setLoading(true);
      setError('');
      setClubs(sortClubs(await fetchClubs()));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Dərnəklər yüklənmədi');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!canManage) return;
    void fetchAdminTeachers().then(setTeachers).catch(() => setTeachers([]));
  }, [canManage]);

  const replaceClub = (club: Club) => setClubs((current) => sortClubs(current.some((item) => item.id === club.id) ? current.map((item) => (item.id === club.id ? club : item)) : [...current, club]));
  const activeClubs = clubs.filter((club) => club.active);
  const memberIds = new Set(activeClubs.flatMap((club) => club.members.map((member) => member.studentId)));
  const freePlaces = activeClubs.reduce((sum, club) => sum + Math.max(0, club.capacity - club.memberCount), 0);
  const visible = useMemo(() => {
    const needle = fold(query.trim());
    return clubs.filter((club) => (status === 'all' || (status === 'active') === club.active)
      && (!needle || fold([club.name, club.description, club.leaderName, ...club.skills, ...club.requirements].join(' ')).includes(needle)));
  }, [clubs, status, query]);
  const openClub = clubs.find((club) => club.id === openId) || null;

  return (
    <SectionPage>
      <SectionIntro
        page="clubs"
        role={role}
        actions={canManage ? <button type="button" data-testid="club-create" onClick={() => setForm({ club: null })} className={workPrimary}><Plus className="h-4 w-4" />Yeni dərnək</button> : undefined}
      />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <WorkspaceMetric label="Aktiv dərnəklər" value={activeClubs.length} icon={UsersRound} loading={loading && !clubs.length} hint="kursant qəbul edən dərnək və kurslar" />
        <WorkspaceMetric label="Üzv kursantlar" value={memberIds.size} icon={GraduationCap} tone="emerald" loading={loading && !clubs.length} hint="aktiv dərnəklərdə" />
        <WorkspaceMetric label="Boş yerlər" value={freePlaces} icon={UserPlus} tone="amber" loading={loading && !clubs.length} hint="aktiv dərnəklərdə" />
        <WorkspaceMetric label="Qeyri-aktiv" value={clubs.length - activeClubs.length} icon={Power} loading={loading && !clubs.length} hint="fəaliyyəti dayandırılıb" />
      </div>
      {error && <WorkspaceNotice action={<button type="button" onClick={() => void load()} className={workButton}>Yenidən yüklə</button>}>{error}</WorkspaceNotice>}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="work-tabs w-fit" role="group" aria-label="Dərnəyin statusu">
          {([['all', 'Hamısı', clubs.length], ['active', 'Aktiv', activeClubs.length], ['inactive', 'Qeyri-aktiv', clubs.length - activeClubs.length]] as const).map(([key, label, count]) => (
            <button key={key} type="button" aria-pressed={status === key} onClick={() => setStatus(key)} className="work-tab">{label}<span className={status === key ? 'text-slate-200' : 'text-meta'}>{count}</span></button>
          ))}
        </div>
        <label className="relative block sm:w-80">
          <span className="sr-only">Dərnəklərdə axtarış</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Ad, rəhbər, bacarıq..." className={`${workInput} pl-9`} />
        </label>
      </div>
      {loading && !clubs.length ? (
        <section className="work-surface"><WorkspaceEmpty title="Dərnəklər yüklənir" loading /></section>
      ) : !visible.length ? (
        <section className="work-surface">
          <WorkspaceEmpty
            icon={UsersRound}
            title={clubs.length ? 'Uyğun dərnək tapılmadı' : 'Hələ dərnək yoxdur'}
            description={clubs.length ? 'Başqa status seçin və ya axtarış sözünü dəyişin.' : 'Akademiyanın dərnəklərini və kurslarını burada yaradın: qəbul şərtləri, yoxlanılan bacarıqlar və üzvlər bir yerdə olacaq.'}
            action={!clubs.length && canManage ? <button type="button" onClick={() => setForm({ club: null })} className={workPrimary}><Plus className="h-4 w-4" />Yeni dərnək</button> : undefined}
          />
        </section>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {visible.map((club) => <ClubCard key={club.id} club={club} onOpen={() => setOpenId(club.id)} />)}
        </div>
      )}
      {openClub && !form && (
        <ClubDetails
          club={openClub}
          canManage={canManage}
          onClose={() => setOpenId(null)}
          onEdit={() => setForm({ club: openClub })}
          onChanged={replaceClub}
          onDeleted={(id) => { setOpenId(null); setClubs((current) => current.filter((item) => item.id !== id)); }}
          requestConfirm={setConfirm}
        />
      )}
      {form && (
        <ClubForm
          club={form.club}
          teachers={teachers}
          onClose={() => setForm(null)}
          onSaved={(club) => { replaceClub(club); setForm(null); setOpenId(club.id); }}
        />
      )}
      <ConfirmDialog request={confirm} onOpenChange={(open) => !open && setConfirm(null)} />
    </SectionPage>
  );
}
