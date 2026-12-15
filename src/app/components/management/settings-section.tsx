// "Tənzimləmələr": the academy's settings that used to be fixed in the code. The school year (how many
// courses, the day they move up, the semesters' dates), the lesson times, the rules (admission to the
// semester exam, attendance warnings, a platoon's size), the subjects' full names, the texts of the
// documents, and the timetable's rooms. Read by everyone, changed in the edit mode by leadership; every change is logged.
import { useEffect, useState, type ReactNode } from 'react';
import { BookText, CalendarRange, Clock3, FileText, Plus, RotateCcw, Save, Scale, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { workInput, workPrimary, workButton } from '@/app/components/workspace-ui';
import { Select } from '@/app/components/ui/select';
import { saveAcademySettings, useAcademySettings, type CourseLifecycle } from '@/app/lib/academy-settings';
import type { AcademySettings } from '@backend/services/academySettings';
import { ordinal } from '@backend/services/ordinals';
import { RoomsEditor } from '@/app/components/management/rooms-editor';

const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr'];
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

function Card({ icon: Icon, title, hint, children, testId }: { icon: typeof Clock3; title: string; hint: string; children: ReactNode; testId: string }) {
  return (
    <section className="work-surface p-4 sm:p-5" data-testid={testId}>
      <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Icon className="h-4 w-4 text-brand" />{title}</h4>
      <p className="mb-4 mt-1 text-xs leading-relaxed text-slate-600">{hint}</p>
      {children}
    </section>
  );
}

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className={`block text-xs font-semibold text-slate-700 ${wide ? 'sm:col-span-2' : ''}`}>{label}<span className="mt-1 block">{children}</span></label>;
}

export function SettingsSection({ active, editing }: { active: boolean; editing: boolean }) {
  const { settings, lifecycle } = useAcademySettings();
  const [draft, setDraft] = useState<AcademySettings>(() => copy(settings));
  const [life, setLife] = useState<CourseLifecycle>(() => ({ ...lifecycle }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // What the server holds now (also after another admin's change), unless this one is being edited.
  const stored = JSON.stringify({ settings, lifecycle });
  const [base, setBase] = useState(stored);
  const changed = JSON.stringify({ settings: draft, lifecycle: life }) !== base;
  useEffect(() => {
    if (changed) return;
    setDraft(copy(settings));
    setLife({ ...lifecycle });
    setBase(stored);
    // `changed` is read only to leave an edit alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored]);

  if (!active) return null;
  const off = !editing;
  const set = (patch: Partial<AcademySettings>) => setDraft((current) => ({ ...current, ...patch }));
  const rule = (key: keyof AcademySettings['rules'], value: string) => set({ rules: { ...draft.rules, [key]: value === '' ? ('' as unknown as number) : Number(value) } });

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const saved = await saveAcademySettings(draft, life);
      setDraft(copy(saved.settings));
      setLife({ ...saved.lifecycle });
      setBase(JSON.stringify(saved));
      toast.success('Tənzimləmələr yadda saxlanıldı');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Tənzimləmələr yadda saxlanmadı');
    } finally {
      setSaving(false);
    }
  };
  const reset = () => {
    setDraft(copy(settings));
    setLife({ ...lifecycle });
    setError('');
  };

  return (
    <div className="space-y-4" data-testid="management-settings">
      <p className="px-1 text-xs leading-relaxed text-slate-600">
        Bu dəyərlər əvvəllər proqramın kodunda idi. Dəyişiklik bütün ekranlara və hesabatlara dərhal tətbiq olunur və «Əməliyyat jurnalı»na yazılır.
        {off && ' Dəyişmək üçün «Redaktə et».'}
      </p>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card icon={CalendarRange} title="Tədris ili" hint="Kursların sayı, kursların bir pillə keçirildiyi gün və semestrlərin tarixləri. Semestr yazılmayıbsa, yarımil (yanvar–iyun, iyul–dekabr) götürülür, dərs cədvəlinin ilk və son dərsi ilə daraldılır." testId="settings-year">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Kursların sayı">
              <Select aria-label="Kursların sayı" disabled={off} value={String(life.maxCourse)} onChange={(event) => setLife({ ...life, maxCourse: Number(event.target.value) })} className={workInput}>
                {[1, 2, 3, 4, 5, 6].map((value) => <option key={value} value={value}>{value}</option>)}
              </Select>
            </Field>
            <Field label="Keçid günü">
              <input aria-label="Kursların keçirilməsi günü" type="number" min={1} max={31} disabled={off} value={life.promotionDay} onChange={(event) => setLife({ ...life, promotionDay: Number(event.target.value) })} className={workInput} />
            </Field>
            <Field label="Ay">
              <Select aria-label="Kursların keçirilməsi ayı" disabled={off} value={String(life.promotionMonth)} onChange={(event) => setLife({ ...life, promotionMonth: Number(event.target.value) })} className={workInput}>
                {MONTHS.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
              </Select>
            </Field>
          </div>
          <div className="mt-4 space-y-2">
            <p className="text-xs font-semibold text-slate-700">Semestrlər</p>
            {draft.semesters.length === 0 && <p className="text-xs text-slate-600">Yazılmayıb: yarımil üzrə.</p>}
            {draft.semesters.map((semester, index) => (
              <div key={index} className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-2" data-testid="settings-semester">
                <input aria-label={`${ordinal(index + 1)} semestrin adı`} disabled={off} value={semester.name} placeholder="Payız semestri" onChange={(event) => set({ semesters: draft.semesters.map((item, at) => (at === index ? { ...item, name: event.target.value } : item)) })} className={workInput} />
                <input aria-label={`${ordinal(index + 1)} semestrin başlanğıcı`} type="date" disabled={off} value={semester.start} onChange={(event) => set({ semesters: draft.semesters.map((item, at) => (at === index ? { ...item, start: event.target.value } : item)) })} className={workInput} />
                <input aria-label={`${ordinal(index + 1)} semestrin sonu`} type="date" disabled={off} value={semester.end} onChange={(event) => set({ semesters: draft.semesters.map((item, at) => (at === index ? { ...item, end: event.target.value } : item)) })} className={workInput} />
                {editing && <button type="button" onClick={() => set({ semesters: draft.semesters.filter((_, at) => at !== index) })} className="rounded-lg p-2 text-slate-600 hover:bg-danger-soft hover:text-danger" aria-label={`${ordinal(index + 1)} semestri sil`}><Trash2 className="h-4 w-4" /></button>}
              </div>
            ))}
            {editing && <button type="button" onClick={() => set({ semesters: [...draft.semesters, { name: '', start: '', end: '' }] })} className={workButton}><Plus className="h-4 w-4" />Semestr əlavə et</button>}
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-[14rem_1fr] sm:items-end">
            <Field label="Elektron jurnalın başlanğıcı">
              <input aria-label="Elektron jurnalın başlanğıcı" type="date" disabled={off} value={draft.rules.journalStart} onChange={(event) => set({ rules: { ...draft.rules, journalStart: event.target.value } })} className={workInput} />
            </Field>
            <p className="pb-2 text-xs leading-relaxed text-slate-600">Bu gündən əvvəlki dərslər «jurnal yazılmayıb» sayılmır: onlar kağız jurnalda yazılıb. Müəllim istəsə onları yenə doldura bilər. Boş qalsa, semestrin əvvəlindən.</p>
          </div>
        </Card>

        <Card icon={Clock3} title="Dərs saatları" hint="Günün dərsləri (cütlər) və saatları: dərs cədvəlinin «İndi» işarəsi, ana səhifənin canlı sətri və Word cədvəlinin oxunması bunlara görədir." testId="settings-lessons">
          <div className="space-y-2">
            {draft.lessonTimes.map((time, index) => (
              <div key={index} className="grid grid-cols-[6rem_1fr_1fr_auto] items-center gap-2" data-testid="settings-lesson">
                <span className="text-sm font-semibold text-slate-800">{ordinal(index + 1)} dərs</span>
                <input aria-label={`${ordinal(index + 1)} dərsin başlanğıcı`} inputMode="numeric" maxLength={5} placeholder="SS:DD" disabled={off} value={time.start} onChange={(event) => set({ lessonTimes: draft.lessonTimes.map((item, at) => (at === index ? { ...item, start: event.target.value } : item)) })} className={workInput} />
                <input aria-label={`${ordinal(index + 1)} dərsin sonu`} inputMode="numeric" maxLength={5} placeholder="SS:DD" disabled={off} value={time.end} onChange={(event) => set({ lessonTimes: draft.lessonTimes.map((item, at) => (at === index ? { ...item, end: event.target.value } : item)) })} className={workInput} />
                {editing && draft.lessonTimes.length > 1 ? <button type="button" onClick={() => set({ lessonTimes: draft.lessonTimes.filter((_, at) => at !== index) })} className="rounded-lg p-2 text-slate-600 hover:bg-danger-soft hover:text-danger" aria-label={`${ordinal(index + 1)} dərsi sil`}><Trash2 className="h-4 w-4" /></button> : <span />}
              </div>
            ))}
            {editing && draft.lessonTimes.length < 8 && <button type="button" onClick={() => set({ lessonTimes: [...draft.lessonTimes, { start: '', end: '' }] })} className={workButton}><Plus className="h-4 w-4" />Dərs əlavə et</button>}
          </div>
        </Card>

        <Card icon={Scale} title="Qaydalar" hint="Semestr imtahanına buraxılma (imtahanaqədər bal və qiymət sayı, hər fəndə), davamiyyətin xəbərdarlıq və həyəcan hədləri, bir taqımda kursant sayı." testId="settings-rules">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Buraxılma üçün ən azı bal (50-dən)"><input aria-label="Buraxılma üçün bal" type="number" min={0} max={50} step={0.5} disabled={off} value={draft.rules.admissionMinScore} onChange={(event) => rule('admissionMinScore', event.target.value)} className={workInput} /></Field>
            <Field label="Buraxılma üçün ən azı qiymət sayı"><input aria-label="Buraxılma üçün qiymət sayı" type="number" min={0} max={20} disabled={off} value={draft.rules.admissionMinGrades} onChange={(event) => rule('admissionMinGrades', event.target.value)} className={workInput} /></Field>
            <Field label="Davamiyyət: xəbərdarlıq, bundan aşağı (%)"><input aria-label="Davamiyyət xəbərdarlığı" type="number" min={1} max={100} disabled={off} value={draft.rules.attendanceWarnBelow} onChange={(event) => rule('attendanceWarnBelow', event.target.value)} className={workInput} /></Field>
            <Field label="Davamiyyət: həyəcan, bundan aşağı (%)"><input aria-label="Davamiyyət həyəcanı" type="number" min={1} max={100} disabled={off} value={draft.rules.attendanceAlarmBelow} onChange={(event) => rule('attendanceAlarmBelow', event.target.value)} className={workInput} /></Field>
            <Field label="Taqımın tutumu (kursant)"><input aria-label="Taqımın tutumu" type="number" min={1} max={200} disabled={off} value={draft.rules.platoonLimit} onChange={(event) => rule('platoonLimit', event.target.value)} className={workInput} /></Field>
          </div>
        </Card>

        <Card icon={BookText} title="Fənlərin tam adları" hint="Cədvəldə qısaltma ilə yazılan fənlər rəhbərliyin ekranlarında tam adı ilə göstərilir (müəllim və inspektorlar qısaltmanı görür)." testId="settings-subject-names">
          <div className="space-y-2">
            {draft.subjectNames.map((item, index) => (
              <div key={index} className="grid grid-cols-[8rem_1fr_auto] items-center gap-2" data-testid="settings-subject-name">
                <input aria-label={`${ordinal(index + 1)} qısaltma`} disabled={off} value={item.short} placeholder="ADİAK" onChange={(event) => set({ subjectNames: draft.subjectNames.map((row, at) => (at === index ? { ...row, short: event.target.value } : row)) })} className={workInput} />
                <input aria-label={`${ordinal(index + 1)} tam ad`} disabled={off} value={item.full} onChange={(event) => set({ subjectNames: draft.subjectNames.map((row, at) => (at === index ? { ...row, full: event.target.value } : row)) })} className={workInput} />
                {editing ? <button type="button" onClick={() => set({ subjectNames: draft.subjectNames.filter((_, at) => at !== index) })} className="rounded-lg p-2 text-slate-600 hover:bg-danger-soft hover:text-danger" aria-label={`${ordinal(index + 1)} qısaltmanı sil`}><Trash2 className="h-4 w-4" /></button> : <span />}
              </div>
            ))}
            {editing && <button type="button" onClick={() => set({ subjectNames: [...draft.subjectNames, { short: '', full: '' }] })} className={workButton}><Plus className="h-4 w-4" />Qısaltma əlavə et</button>}
          </div>
        </Card>

        <Card icon={FileText} title="Sənədlər" hint="Protokolların və şəxsi işin başlığı; həftəlik məlumatın və icmalın altında imzalayan (boş qalsa, əl ilə yazmaq üçün xətt)." testId="settings-texts">
          <div className="grid gap-3">
            <Field label="Akademiyanın adı"><input aria-label="Akademiyanın adı" disabled={off} value={draft.texts.academyName} onChange={(event) => set({ texts: { ...draft.texts, academyName: event.target.value } })} className={workInput} /></Field>
            <Field label="Hesabatı imzalayan (vəzifəsi, rütbəsi, adı və soyadı)"><input aria-label="Hesabatı imzalayan" disabled={off} value={draft.texts.reportSigner} placeholder="məs. Tədris şöbəsinin rəisi, polis polkovniki A. Əliyev" onChange={(event) => set({ texts: { ...draft.texts, reportSigner: event.target.value } })} className={workInput} /></Field>
          </div>
        </Card>
      </div>

      {error && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}
      {editing && (
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-sm backdrop-blur">
          {changed && <span className="mr-auto text-xs font-semibold text-warning-strong">Yadda saxlanmamış dəyişikliklər var</span>}
          <button type="button" onClick={reset} disabled={!changed || saving} className={workButton} data-testid="settings-cancel"><RotateCcw className="h-4 w-4" />Ləğv et</button>
          <button type="button" onClick={() => void save()} disabled={!changed || saving} className={workPrimary} data-testid="settings-save"><Save className="h-4 w-4" />{saving ? 'Saxlanılır...' : 'Yadda saxla'}</button>
        </div>
      )}

      {/* The rooms are a long list of their own, saved apart from the settings above. */}
      <RoomsEditor editing={editing} />
    </div>
  );
}
