// "Elektron cədvəldən idxal": the timetable project's backup file read on the site and brought into
// the journal after a look at it: every course's lessons (each course's lessons within the file's
// dates are replaced), the academic calendar, the rooms and the subjects' MTP hours. Teachers are
// matched to the accounts by full name; those without an account are listed to be made.
import { useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, DoorOpen, FileJson, ListChecks, Users } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch, buildApiUrl, getAuthHeaders, readApiError } from '@/app/lib/api';
import { readTimetableProject, type ProjectTimetable } from '@/app/lib/import/timetable-project';
import { academySettings } from '@backend/services/academySettings';
import { saveCalendarEvents } from '@/app/lib/calendar-api';
import { saveRooms } from '@/app/lib/rooms-api';
import { fetchAdminSubjects, fetchAdminTeachers, updateAdminSubjectPlan, type AdminSubject } from '@/app/lib/admin-api';
import { normalizePersonName, teacherNameKeys } from '@backend/services/teacherNames';
import { subjectKey } from '@backend/utils/subjectKey';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { formatCount } from '@/app/lib/format';
import { workButton, workPrimary } from '@/app/components/workspace-ui';

type Plan = { courses: number[]; calendar: boolean; rooms: boolean; plans: boolean };
type Outcome = { lessons: Array<{ course: number; count: number }>; calendar: number | null; rooms: number | null; plans: number | null; errors: string[] };

export function TimetableProjectImport({ onImported }: { onImported: () => void }) {
  const [file, setFile] = useState('');
  const [project, setProject] = useState<ProjectTimetable | null>(null);
  const [subjects, setSubjects] = useState<AdminSubject[]>([]);
  const [accountKeys, setAccountKeys] = useState<Set<string>>(new Set());
  const [plan, setPlan] = useState<Plan>({ courses: [], calendar: true, rooms: true, plans: true });
  const [error, setError] = useState('');
  const [working, setWorking] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const read = async (chosen: File | undefined) => {
    if (!chosen) return;
    setError('');
    setOutcome(null);
    setProject(null);
    setFile(chosen.name);
    try {
      if (chosen.size > 60 * 1024 * 1024) throw new Error('Fayl çox böyükdür');
      const parsed = readTimetableProject(JSON.parse(await chosen.text()), academySettings().lessonTimes);
      const [catalog, accounts] = await Promise.all([fetchAdminSubjects(), fetchAdminTeachers()]);
      setSubjects(catalog);
      setAccountKeys(new Set(accounts.flatMap((account) => teacherNameKeys(account))));
      setProject(parsed);
      setPlan({ courses: [...parsed.lessonsByCourse.keys()], calendar: parsed.calendar.length > 0, rooms: parsed.rooms.length > 0, plans: true });
    } catch (failure) {
      setError(failure instanceof SyntaxError ? 'Fayl JSON deyil' : failure instanceof Error ? failure.message : 'Fayl oxunmadı');
    }
  };

  const withoutAccount = useMemo(() => (project ? project.teachers.filter((name) => !accountKeys.has(normalizePersonName(name))) : []), [project, accountKeys]);
  const matchedSubjects = useMemo(() => {
    if (!project) return [];
    const byKey = new Map(subjects.map((subject) => [subjectKey(subject.name), subject]));
    return project.subjects.flatMap((item) => {
      const subject = byKey.get(subjectKey(item.name));
      return subject ? [{ subject, plan: item.plan }] : [];
    });
  }, [project, subjects]);
  const missingSubjects = project ? project.subjects.filter((item) => !subjects.some((subject) => subjectKey(subject.name) === subjectKey(item.name))) : [];

  const run = async () => {
    if (!project) return;
    const result: Outcome = { lessons: [], calendar: null, rooms: null, plans: null, errors: [] };
    try {
      for (const course of plan.courses) {
        setWorking(`${ordinal(course)} kursun dərsləri...`);
        const rows = project.lessonsByCourse.get(course) || [];
        const form = new FormData();
        form.append('file', new File([JSON.stringify({ schedule: rows })], `elektron-cedvel-${course}-kurs.json`, { type: 'application/json' }));
        form.append('course', String(course));
        const response = await apiFetch(buildApiUrl('/schedule/upload'), { method: 'POST', headers: getAuthHeaders(false), body: form });
        if (!response.ok) {
          result.errors.push(`${ordinal(course)} kurs: ${await readApiError(response, 'dərslər yüklənmədi')}`);
          continue;
        }
        const body = await response.json();
        result.lessons.push({ course, count: Number(body.importedCount) || rows.length });
      }
      if (plan.calendar) {
        setWorking('Akademik təqvim...');
        result.calendar = (await saveCalendarEvents(project.calendar)).length;
      }
      if (plan.rooms) {
        setWorking('Otaqlar...');
        result.rooms = (await saveRooms(project.rooms)).length;
      }
      if (plan.plans) {
        setWorking('Fənlərin MTP saatları...');
        let done = 0;
        for (const { subject, plan: hours } of matchedSubjects) {
          await updateAdminSubjectPlan(subject.id, hours);
          done += 1;
        }
        result.plans = done;
      }
    } catch (failure) {
      result.errors.push(failure instanceof Error ? failure.message : 'İdxal yarımçıq qaldı');
    } finally {
      setWorking('');
    }
    setOutcome(result);
    if (result.lessons.length) onImported();
    if (!result.errors.length) toast.success('Elektron cədvəl idxal edildi');
  };

  const total = project ? [...project.lessonsByCourse.values()].reduce((sum, list) => sum + list.length, 0) : 0;
  const toggleCourse = (course: number) => setPlan((current) => ({ ...current, courses: current.courses.includes(course) ? current.courses.filter((item) => item !== course) : [...current.courses, course].sort() }));

  return (
    <section className="work-surface space-y-4 p-4 sm:p-5" data-testid="timetable-project-import">
      <div>
        <h3 className="flex items-center gap-2 text-base font-bold text-slate-900"><FileJson className="h-4 w-4 text-brand" />Elektron cədvəldən idxal</h3>
        <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600">
          Elektron cədvəl saytında «Ehtiyat nüsxə» düyməsi ilə endirilən <b>cedvel-ehtiyat-nusxesi.json</b> faylını seçin. Bütün kursların dərsləri (MTP mövzuları ilə), akademik təqvim, otaqlar və fənlərin MTP saatları əvvəlcə göstərilir, sonra seçilənlər jurnala köçürülür. Dərs saatları «Tənzimləmələr»dəki saatlardır.
        </p>
      </div>
      <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-slate-400 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-white">
        <FileJson className="h-4 w-4" />{file || 'Ehtiyat nüsxə faylını seçin'}
        <input type="file" accept=".json,application/json" aria-label="Elektron cədvəlin ehtiyat nüsxəsi" className="sr-only" onChange={(event) => void read(event.target.files?.[0])} />
      </label>
      {error && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}

      {project && !outcome && (
        <div className="space-y-4" data-testid="timetable-project-preview">
          <p className="text-sm text-slate-800">
            Semestr: <b>{formatDate(project.semester.start)} – {formatDate(project.semester.end)}</b> · dərslər {formatDate(project.firstDate)} – {formatDate(project.lastDate)} · cəmi <b>{formatCount(total)}</b> dərs (taqım üzrə)
            {project.generatedAt && <span className="text-slate-600"> · cədvəl {formatDate(project.generatedAt)} tarixində yaradılıb</span>}
          </p>
          {(project.truncated || project.skipped.beyondLessons > 0 || project.skipped.clashes > 0) && (
            <p className="rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-xs text-warning-strong">
              {project.truncated && 'Faylda cədvəlin hamısı yoxdur (elektron cədvəl onu kəsib). '}
              {project.skipped.beyondLessons > 0 && `${project.skipped.beyondLessons} dərs «Tənzimləmələr»dəki dərs saatlarından kənardadır, götürülmür. `}
              {project.skipped.clashes > 0 && `${project.skipped.clashes} dərs eyni taqımın eyni saatına düşür, biri götürülür.`}
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {[...project.lessonsByCourse.entries()].map(([course, list]) => (
              <label key={course} className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm">
                <input type="checkbox" checked={plan.courses.includes(course)} onChange={() => toggleCourse(course)} aria-label={`${ordinal(course)} kursun dərsləri`} />
                <span><b>{ordinal(course)} kurs</b><span className="block text-xs text-slate-600">{formatCount(list.length)} dərs, {new Set(list.map((item) => item.team)).size} taqım</span></span>
              </label>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="flex items-start gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm"><input type="checkbox" checked={plan.calendar} onChange={(event) => setPlan({ ...plan, calendar: event.target.checked })} aria-label="Akademik təqvim" /><span><CalendarDays className="mr-1 inline h-4 w-4 text-brand" /><b>Akademik təqvim</b><span className="block text-xs text-slate-600">{project.calendar.length} tədbir; jurnalın təqvimi bununla əvəz olunur</span></span></label>
            <label className="flex items-start gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm"><input type="checkbox" checked={plan.rooms} onChange={(event) => setPlan({ ...plan, rooms: event.target.checked })} aria-label="Otaqlar" /><span><DoorOpen className="mr-1 inline h-4 w-4 text-brand" /><b>Otaqlar</b><span className="block text-xs text-slate-600">{project.rooms.length} otaq, növü və yer sayı ilə</span></span></label>
            <label className="flex items-start gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm"><input type="checkbox" checked={plan.plans} onChange={(event) => setPlan({ ...plan, plans: event.target.checked })} aria-label="Fənlərin MTP saatları" /><span><ListChecks className="mr-1 inline h-4 w-4 text-brand" /><b>MTP saatları</b><span className="block text-xs text-slate-600">{matchedSubjects.length} fənn kataloqda tapıldı{missingSubjects.length ? `, ${missingSubjects.length} yoxdur` : ''}</span></span></label>
          </div>
          {(withoutAccount.length > 0 || missingSubjects.length > 0) && (
            <div className="grid gap-3 lg:grid-cols-2">
              {withoutAccount.length > 0 && (
                <div className="rounded-xl border border-warning-border bg-warning-soft p-3 text-xs text-warning-strong" data-testid="timetable-project-teachers">
                  <p className="flex items-center gap-1.5 font-semibold"><Users className="h-4 w-4" />Hesabı olmayan müəllimlər: {withoutAccount.length}</p>
                  <p className="mt-1">Dərsləri yüklənir, amma jurnalı açmaq üçün hesab lazımdır («İdarəetmə → Giriş hesabları», fayldan idxal).</p>
                  <p className="mt-1 text-slate-800">{withoutAccount.slice(0, 12).join(', ')}{withoutAccount.length > 12 ? ` və daha ${withoutAccount.length - 12}` : ''}</p>
                </div>
              )}
              {missingSubjects.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                  <p className="font-semibold">Kataloqda olmayan fənlər: {missingSubjects.length}</p>
                  <p className="mt-1">Dərsləri yüklənir; MTP saatları üçün fənni «Kafedralar və fənlər»də yaradın və idxalı təkrarlayın.</p>
                  <p className="mt-1">{missingSubjects.slice(0, 10).map((item) => item.name).join(', ')}{missingSubjects.length > 10 ? '...' : ''}</p>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {working && <span className="mr-auto text-sm text-slate-600">{working}</span>}
            <button type="button" onClick={() => { setProject(null); setFile(''); }} disabled={Boolean(working)} className={workButton}>Ləğv et</button>
            <button type="button" onClick={() => void run()} disabled={Boolean(working) || (!plan.courses.length && !plan.calendar && !plan.rooms && !plan.plans)} className={workPrimary} data-testid="timetable-project-run">İdxal et</button>
          </div>
        </div>
      )}

      {outcome && (
        <div className="space-y-2 text-sm" data-testid="timetable-project-done">
          {outcome.errors.length === 0 && <p className="flex items-center gap-2 font-semibold text-success-strong"><CheckCircle2 className="h-4 w-4" />İdxal edildi</p>}
          {outcome.lessons.map((item) => <p key={item.course}>{ordinal(item.course)} kurs: {formatCount(item.count)} dərs</p>)}
          {outcome.calendar !== null && <p>Akademik təqvim: {outcome.calendar} tədbir</p>}
          {outcome.rooms !== null && <p>Otaqlar: {outcome.rooms}</p>}
          {outcome.plans !== null && <p>MTP saatları: {outcome.plans} fənn</p>}
          {withoutAccount.length > 0 && <p className="text-warning-strong">Hesabı olmayan müəllimlər: {withoutAccount.length} — onlara hesab yaradılana qədər bu dərslərin jurnalını heç kim aça bilməz.</p>}
          {outcome.errors.map((item) => <p key={item} role="alert" className="text-danger-strong">{item}</p>)}
        </div>
      )}
    </section>
  );
}
