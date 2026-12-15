// "Texniki panel": what a technical administrator changes that is no everyday business of
// leadership, so that nothing needs a developer: the site's name and emblem and the words on the home
// pages, the grade and letter scales, the positions and ranks with the rights the positions give,
// sessions, the maintenance mode and the announcement over every page; a backup now,
// emptying the remembered reports, the system's state, the whole configuration as a file; who else is
// a technical administrator; what the server itself has set up. Every change is in the audit log.
import { useEffect, useState, type ReactNode } from 'react';
import { BadgeCheck, Construction, DatabaseBackup, Download, Eraser, FileUp, Image as ImageIcon, KeyRound, LogOut, Megaphone, Palette, RotateCcw, Save, Scale, Server, ShieldCheck, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { SectionIntro, SectionPage, SectionTabs, useAddressTab } from '@/app/leadership/section-ui';
import type { Role } from '@/app/leadership/sections';
import { workButton, workInput, workPrimary } from '@/app/components/workspace-ui';
import { Select } from '@/app/components/ui/select';
import { importConfiguration, loadAcademySettings, saveTechnicalSettings, useAcademySettings } from '@/app/lib/academy-settings';
import { clearReportCaches, endAllSessions, fetchConfiguration, fetchSystemAdmins, fetchSystemInfo, setSystemAdmin, takeBackupNow, type SystemAdmin, type SystemInfo } from '@/app/lib/system-api';
import { pictureFromFile } from '@/app/lib/picture';
import { saveBlob } from '@/app/lib/download';
import { formatCount } from '@/app/lib/format';
import { ServerCard } from '@/app/components/management/server-card';
import { ConfirmDialog, type ConfirmDialogState } from '@/app/components/confirm-dialog';
import { PersonnelEditor } from '@/app/leadership/personnel-editor';
import type { AcademySettings, NoticeRole } from '@backend/services/academySettings';
import academyLogo from '@/assets/3192355d52a53679e64142e2f891839f23dc0c23.png';
import heydarAliyevPortrait from '@/assets/heydar-aliyev-portrait.jpg';

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
type Technical = Pick<AcademySettings, 'branding' | 'grading' | 'access' | 'notice'>;
const technicalOf = (settings: AcademySettings): Technical => copy({ branding: settings.branding, grading: settings.grading, access: settings.access, notice: settings.notice });

type Tab = 'branding' | 'grading' | 'personnel' | 'access' | 'notice' | 'service' | 'server';
const TABS: Array<{ key: Tab; label: string; icon: typeof Palette }> = [
  { key: 'branding', label: 'Görünüş', icon: Palette },
  { key: 'grading', label: 'Qiymət şkalası', icon: Scale },
  { key: 'personnel', label: 'Vəzifələr və rütbələr', icon: BadgeCheck },
  { key: 'access', label: 'Giriş və təhlükəsizlik', icon: KeyRound },
  { key: 'notice', label: 'Elan və texniki iş', icon: Megaphone },
  { key: 'service', label: 'Xidmət', icon: Wrench },
  { key: 'server', label: 'Server', icon: Server },
];
// The tabs whose fields are the technical settings saved together by the bar at the bottom.
const SETTINGS_TABS = new Set<Tab>(['branding', 'grading', 'access', 'notice']);
const ROLE_NAMES: Array<[NoticeRole, string]> = [['admin', 'Rəhbərlik'], ['inspector', 'İnspektorlar'], ['teacher', 'Müəllimlər']];

function Card({ icon: Icon, title, hint, children, testId }: { icon: typeof Palette; title: string; hint: string; children: ReactNode; testId: string }) {
  return (
    <section className="work-surface p-4 sm:p-5" data-testid={testId}>
      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Icon className="h-4 w-4 text-brand" />{title}</h3>
      <p className="mb-4 mt-1 text-xs leading-relaxed text-slate-600">{hint}</p>
      {children}
    </section>
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="block text-xs font-semibold text-slate-700">{label}<span className="mt-1 block font-normal">{children}</span></label>;

function PicturePicker({ label, value, fallback, kind, onChange }: { label: string; value: string; fallback: string; kind: 'emblem' | 'photo'; onChange: (value: string) => void }) {
  const choose = async (file: File | undefined) => {
    if (!file) return;
    try {
      onChange(await pictureFromFile(file, kind === 'emblem' ? 256 : 320, kind));
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : 'Şəkil götürülmədi');
    }
  };
  return (
    <div className="flex items-center gap-3">
      <img src={value || fallback} alt={label} className="h-16 w-16 shrink-0 rounded-xl border border-slate-200 bg-slate-50 object-contain" />
      <div className="flex flex-wrap gap-2">
        <label className={`${workButton} cursor-pointer`}><ImageIcon className="h-4 w-4" />Şəkil seç<input type="file" accept="image/png,image/jpeg,image/webp" aria-label={label} className="sr-only" onChange={(event) => void choose(event.target.files?.[0])} /></label>
        {value && <button type="button" onClick={() => onChange('')} className={workButton}><RotateCcw className="h-4 w-4" />Standarta qaytar</button>}
      </div>
    </div>
  );
}

export function SystemPage({ role }: { role: Role }) {
  const { settings } = useAcademySettings();
  const [tab, setTab] = useAddressTab<Tab>(TABS.map((item) => item.key), 'branding');
  const [draft, setDraft] = useState<Technical>(() => technicalOf(settings));
  const [base, setBase] = useState(() => JSON.stringify(technicalOf(settings)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [admins, setAdmins] = useState<SystemAdmin[]>([]);
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState<ConfirmDialogState | null>(null);
  const changed = JSON.stringify(draft) !== base;
  const stored = JSON.stringify(technicalOf(settings));
  useEffect(() => {
    if (changed) return;
    setDraft(technicalOf(settings));
    setBase(stored);
    // `changed` is read only to leave an edit alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored]);

  const loadAdmins = () => fetchSystemAdmins().then(setAdmins).catch(() => undefined);
  useEffect(() => {
    fetchSystemInfo().then(setInfo).catch(() => setInfo(null));
    void loadAdmins();
  }, []);

  const set = <K extends keyof Technical>(part: K, patch: Partial<Technical[K]>) => setDraft((current) => ({ ...current, [part]: { ...current[part], ...patch } }));
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const saved = await saveTechnicalSettings({ ...settings, ...draft });
      const next = technicalOf(saved.settings);
      setDraft(next);
      setBase(JSON.stringify(next));
      toast.success('Texniki tənzimləmələr yadda saxlanıldı');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Saxlanılmadı');
    } finally {
      setSaving(false);
    }
  };
  const act = async (label: string, action: () => Promise<unknown>, done: string) => {
    setBusy(label);
    try {
      await action();
      toast.success(done);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : 'Alınmadı');
    } finally {
      setBusy('');
    }
  };
  const download = () => act('export', async () => {
    const config = await fetchConfiguration();
    saveBlob(new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' }), `jurnal-konfiqurasiya-${new Date().toISOString().slice(0, 10)}.json`);
  }, 'Konfiqurasiya faylı endirildi');
  const upload = (file: File | undefined) => file && setConfirm({
    title: 'Konfiqurasiya fayldan yüklənsin?',
    description: `${file.name}: faylın tənzimləmələri, təqvimi, otaqları, imtahan sxemləri, komissiyaları, vəzifələri və rütbələri indikiləri əvəz edəcək.`,
    confirmLabel: 'Yüklə',
    destructive: true,
    onConfirm: async () => {
      setConfirm(null);
      await act('import', async () => importConfiguration(JSON.parse(await file.text())), 'Konfiqurasiya fayldan yükləndi');
    },
  });
  const endEverySession = () => setConfirm({
    title: 'Bütün sessiyalar bağlansın?',
    description: 'Sizdən başqa hamı bütün kompüterlərdə sistemdən çıxarılacaq və yenidən daxil olmalı olacaq. Müəllimlərin yadda saxlanmamış qiymətləri yenidən girişdən sonra saxlanılır. Adətən şifrə sızanda və ya yeniləmədən əvvəl edilir.',
    confirmLabel: 'Hamısını bağla',
    destructive: true,
    onConfirm: async () => {
      setConfirm(null);
      await act('sessions', async () => {
        const result = await endAllSessions();
        toast.message(`${formatCount(result.ended)} hesabın sessiyası bağlandı`);
      }, 'Sessiyalar bağlandı');
    },
  });
  const letters = draft.grading.letters;
  const idle = draft.access.idleMinutes;
  const notice = draft.notice;
  const announcement = notice.announcement;
  const setAnnouncement = (patch: Partial<typeof announcement>) => set('notice', { announcement: { ...announcement, ...patch } });

  return (
    <SectionPage>
      <SectionIntro page="system" role={role} />
      <p className="px-1 text-xs leading-relaxed text-slate-600">Bu panel yalnız texniki administratorlar üçündür. Buradakı dəyişikliklər bütün sayta dərhal təsir edir və «Əməliyyat jurnalı»na yazılır; adi işdə burada heç nə dəyişmək lazım deyil.</p>
      {settings.notice.maintenance && (
        <p className="flex items-center gap-2 rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-sm font-semibold text-warning-strong" data-testid="maintenance-on"><Construction className="h-4 w-4" />Texniki iş rejimi açıqdır: texniki administratorlardan başqa heç kim daxil ola bilmir.</p>
      )}
      <SectionTabs label="Texniki panelin bölmələri" value={tab} onChange={setTab} tabs={TABS} />

      {tab === 'branding' && (
        <Card icon={Palette} title="Görünüş" hint="Saytın adı, akademiyanın adı və gerbi (başlıqda, giriş səhifəsində, ana səhifələrdə, brauzer vərəqində) və ana səhifələrdəki sitat." testId="system-branding">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Saytın adı"><input aria-label="Saytın adı" value={draft.branding.systemName} onChange={(event) => set('branding', { systemName: event.target.value })} className={workInput} /></Field>
            <Field label="Akademiyanın qısa adı"><input aria-label="Akademiyanın qısa adı" value={draft.branding.academyName} onChange={(event) => set('branding', { academyName: event.target.value })} className={workInput} /></Field>
            <div className="sm:col-span-2"><Field label="Saytın adının altındakı sətir"><input aria-label="Saytın adının altındakı sətir" value={draft.branding.academyLine} onChange={(event) => set('branding', { academyLine: event.target.value })} className={workInput} /></Field></div>
            <div className="sm:col-span-2"><Field label="Giriş səhifəsində tabeçilik sətri"><input aria-label="Giriş səhifəsində tabeçilik sətri" value={draft.branding.ministryLine} onChange={(event) => set('branding', { ministryLine: event.target.value })} className={workInput} /></Field></div>
            <div className="sm:col-span-2"><Field label="Gerb"><PicturePicker label="Gerbin şəkli" value={draft.branding.logo} fallback={academyLogo} kind="emblem" onChange={(logo) => set('branding', { logo })} /></Field></div>
          </div>
          <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-800"><input type="checkbox" checked={draft.branding.quote.show} onChange={(event) => set('branding', { quote: { ...draft.branding.quote, show: event.target.checked } })} />Ana səhifələrdə sitat göstərilsin</label>
            <Field label="Sitat"><textarea aria-label="Sitat" rows={2} value={draft.branding.quote.text} onChange={(event) => set('branding', { quote: { ...draft.branding.quote, text: event.target.value } })} className={workInput} /></Field>
            <Field label="Müəllif"><input aria-label="Sitatın müəllifi" value={draft.branding.quote.author} onChange={(event) => set('branding', { quote: { ...draft.branding.quote, author: event.target.value } })} className={workInput} /></Field>
            <Field label="Portret"><PicturePicker label="Portretin şəkli" value={draft.branding.quote.portrait} fallback={heydarAliyevPortrait} kind="photo" onChange={(portrait) => set('branding', { quote: { ...draft.branding.quote, portrait } })} /></Field>
          </div>
        </Card>
      )}

      {tab === 'grading' && (
        <Card icon={Scale} title="Qiymət şkalası" hint="Milli qaydalardır: yalnız qaydalar dəyişəndə dəyişin. 10 ballıq qiymətin qrupları (qeyri-kafi, kafi, yaxşı, əla) bütün hesabatlarda və həftəlik məlumatda, hərflər 100 ballıq yekun balda işlənir." testId="system-grading">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Qeyri-kafi: ən çoxu"><input aria-label="Qeyri-kafinin ən yuxarı qiyməti" type="number" min={0} max={9} value={draft.grading.failMax} onChange={(event) => set('grading', { failMax: Number(event.target.value) })} className={workInput} /></Field>
            <Field label="Kafi: ən çoxu"><input aria-label="Kafinin ən yuxarı qiyməti" type="number" min={1} max={9} value={draft.grading.satisfactoryMax} onChange={(event) => set('grading', { satisfactoryMax: Number(event.target.value) })} className={workInput} /></Field>
            <Field label="Əla: ən azı"><input aria-label="Əlanın ən aşağı qiyməti" type="number" min={1} max={10} value={draft.grading.excellentMin} onChange={(event) => set('grading', { excellentMin: Number(event.target.value) })} className={workInput} /></Field>
          </div>
          <div className="mt-3"><Field label="Həftəlik məlumatda «əla»: ən azı bu qədər fəndən əla"><input aria-label="Həftəlik əla üçün fənn sayı" type="number" min={1} max={10} value={draft.grading.weeklyExcellentSubjects} onChange={(event) => set('grading', { weeklyExcellentSubjects: Number(event.target.value) })} className={`${workInput} max-w-[8rem]`} /></Field></div>
          <p className="mb-2 mt-4 text-xs font-semibold text-slate-700">Hərflər: 100 ballıq yekun balın ən azı</p>
          <div className="grid grid-cols-5 gap-2">
            {(['A', 'B', 'C', 'D', 'E'] as const).map((letter) => (
              <Field key={letter} label={letter}><input aria-label={`${letter} hərfi üçün bal`} type="number" min={1} max={100} value={letters[letter]} onChange={(event) => set('grading', { letters: { ...letters, [letter]: Number(event.target.value) } })} className={workInput} /></Field>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-slate-600">F: {letters.E}-dən aşağı. 100 ballıq balın quruluşu (imtahanaqədər 50 + semestr imtahanı 50) dəyişmir.</p>
        </Card>
      )}

      {tab === 'personnel' && <PersonnelEditor />}

      {tab === 'access' && (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card icon={KeyRound} title="Giriş və sessiyalar" hint="Fəaliyyətsizlikdən sonra sessiyanın bağlanması və bir girişin ən uzun müddəti. Boş qalan dəyər serverin öz tənzimləməsidir (bax «Server»)." testId="system-access">
            <label className="mb-2 flex items-center gap-2 text-sm text-slate-800"><input type="checkbox" checked={idle !== null} onChange={(event) => set('access', { idleMinutes: event.target.checked ? { admin: 30, inspector: 30, teacher: 60 } : null })} />Fəaliyyətsizlik həddini burada təyin et</label>
            {idle && (
              <div className="grid gap-3 sm:grid-cols-3">
                {([['admin', 'Rəhbərlik'], ['inspector', 'İnspektor'], ['teacher', 'Müəllim']] as const).map(([key, label]) => (
                  <Field key={key} label={`${label}, dəq`}><input aria-label={`${label}: fəaliyyətsizlik dəqiqəsi`} type="number" min={5} max={480} value={idle[key]} onChange={(event) => set('access', { idleMinutes: { ...idle, [key]: Number(event.target.value) } })} className={workInput} /></Field>
                ))}
              </div>
            )}
            <div className="mt-3"><Field label="Bir girişin ən uzun müddəti, saat (boş: serverin)"><input aria-label="Sessiyanın ən uzun müddəti" type="number" min={1} max={24} value={draft.access.sessionHours ?? ''} onChange={(event) => set('access', { sessionHours: event.target.value === '' ? null : Number(event.target.value) })} className={`${workInput} max-w-[8rem]`} /></Field></div>
            <p className="mt-2 text-[11px] text-slate-600">Yeni müddət növbəti girişdən etibarlıdır.</p>
            <div className="mt-4 border-t border-slate-200 pt-4">
              <p className="text-sm font-semibold text-slate-900">Bütün sessiyaları bağla</p>
              <p className="mb-2 mt-1 text-xs text-slate-600">Sizdən başqa hamı sistemdən çıxarılır: şifrə sızanda və ya yeniləmədən əvvəl.</p>
              <button type="button" disabled={Boolean(busy)} onClick={endEverySession} className="inline-flex items-center gap-1.5 rounded-xl border border-danger-border bg-white px-3 py-2 text-sm font-semibold text-danger hover:bg-danger-soft disabled:opacity-50" data-testid="system-end-sessions"><LogOut className="h-4 w-4" />Hamını çıxar</button>
            </div>
          </Card>

          <Card icon={ShieldCheck} title="Texniki administratorlar" hint="Bu paneli görən rəhbərlik hesabları. Onların hesabını yalnız texniki administrator dəyişə bilər; sonuncunun icazəsi götürülmür." testId="system-admins">
            <ul className="space-y-2">
              {admins.map((admin) => (
                <li key={admin.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm">
                  <span><b>{admin.surname} {admin.name}</b><span className="block text-xs text-slate-600">{admin.username}{admin.title ? ` · ${admin.title}` : ''}{admin.isActive ? '' : ' · deaktiv'}</span></span>
                  <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={admin.systemAdmin} disabled={Boolean(busy)} onChange={(event) => void act('admin', async () => { await setSystemAdmin(admin.id, event.target.checked); await loadAdmins(); }, 'İcazə dəyişdi')} aria-label={`${admin.surname} ${admin.name}: texniki administrator`} />Texniki administrator</label>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {tab === 'notice' && (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card icon={Construction} title="Texniki iş rejimi" hint="Yeniləmə və ya bərpa zamanı: texniki administratorlardan başqa hamı sistemdən çıxarılır və bu mətni giriş səhifəsində oxuyur. Müəllimlərin yadda saxlanmamış qiymətləri rejim bağlanandan sonra yenidən girişdə saxlanılır." testId="system-maintenance">
            <label className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-800"><input type="checkbox" checked={notice.maintenance} onChange={(event) => set('notice', { maintenance: event.target.checked })} />Texniki iş rejimini aç</label>
            <Field label="Giriş səhifəsində görünən mətn"><textarea aria-label="Texniki iş mətni" rows={3} value={notice.maintenanceText} onChange={(event) => set('notice', { maintenanceText: event.target.value })} className={workInput} /></Field>
          </Card>

          <Card icon={Megaphone} title="Elan" hint="Seçilən istifadəçilərin hər səhifəsinin yuxarısında bir sətir: dərslərin dəyişməsi, iclas, texniki işlər haqqında xəbər. İstifadəçi elanı bağlaya bilər; mətni dəyişəndə yenidən görünür." testId="system-announcement">
            <label className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-800"><input type="checkbox" checked={announcement.show} onChange={(event) => setAnnouncement({ show: event.target.checked })} />Elanı göstər</label>
            <div className="space-y-3">
              <Field label="Mətn"><textarea aria-label="Elanın mətni" rows={2} maxLength={300} value={announcement.text} onChange={(event) => setAnnouncement({ text: event.target.value })} className={workInput} /></Field>
              <div>
                <p className="mb-1 text-xs font-semibold text-slate-700">Kimə görünür</p>
                <div className="flex flex-wrap gap-3">
                  {ROLE_NAMES.map(([key, label]) => (
                    <label key={key} className="flex items-center gap-1.5 text-sm text-slate-800"><input type="checkbox" checked={announcement.roles.includes(key)} onChange={(event) => setAnnouncement({ roles: event.target.checked ? [...announcement.roles, key] : announcement.roles.filter((item) => item !== key) })} />{label}</label>
                  ))}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Görünüşü"><Select aria-label="Elanın görünüşü" value={announcement.tone} onChange={(event) => setAnnouncement({ tone: event.target.value === 'warning' ? 'warning' : 'info' })} className={workInput}><option value="info">Məlumat (mavi)</option><option value="warning">Vacib (sarı)</option></Select></Field>
                <Field label="Son gün (boş: özünüz bağlayana qədər)"><input aria-label="Elanın son günü" type="date" value={announcement.until} onChange={(event) => setAnnouncement({ until: event.target.value })} className={workInput} /></Field>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* The bar comes with the first change (on any of these tabs), so it covers nothing before. */}
      {SETTINGS_TABS.has(tab) && (changed || error) && (
        <>
          {error && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}
          <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-sm backdrop-blur">
            {changed && <span className="mr-auto text-xs font-semibold text-warning-strong">Yadda saxlanmamış dəyişikliklər var</span>}
            <button type="button" onClick={() => { setDraft(technicalOf(settings)); setError(''); }} disabled={!changed || saving} className={workButton} data-testid="system-cancel"><RotateCcw className="h-4 w-4" />Ləğv et</button>
            <button type="button" onClick={() => void save()} disabled={!changed || saving} className={workPrimary} data-testid="system-save"><Save className="h-4 w-4" />{saving ? 'Saxlanılır...' : 'Yadda saxla'}</button>
          </div>
        </>
      )}

      {tab === 'service' && (
        <Card icon={DatabaseBackup} title="Xidmət" hint="Ehtiyat nüsxə (serverdə qurulubsa), hesabatların yaddaşının təmizlənməsi və bütün konfiqurasiyanın faylı: tənzimləmələr, təqvim, otaqlar, imtahan sxemləri, komissiyalar, vəzifələr və rütbələr (hesablar, kursantlar və jurnal yazıları fayla düşmür)." testId="system-service">
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={Boolean(busy)} onClick={() => void act('backup', takeBackupNow, 'Ehtiyat nüsxə alındı')} className={workButton}><DatabaseBackup className="h-4 w-4" />{busy === 'backup' ? 'Alınır...' : 'Ehtiyat nüsxə indi'}</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => void act('cache', clearReportCaches, 'Hesabatların yaddaşı təmizləndi')} className={workButton}><Eraser className="h-4 w-4" />Hesabatların yaddaşını təmizlə</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => void download()} className={workButton} data-testid="system-export"><Download className="h-4 w-4" />Konfiqurasiyanı endir</button>
            <label className={`${workButton} cursor-pointer`}><FileUp className="h-4 w-4" />Konfiqurasiyanı fayldan yüklə<input type="file" accept=".json,application/json" aria-label="Konfiqurasiya faylı" className="sr-only" onChange={(event) => void upload(event.target.files?.[0])} /></label>
          </div>
          {info && (
            <dl className="mt-4 grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[12rem_1fr]" data-testid="system-info">
              {/* The demo runs in the browser: no server version or uptime to show. */}
              {(info.version || info.node) && <><dt className="text-slate-600">Versiya</dt><dd>{[info.version, info.node && `Node ${info.node}`].filter(Boolean).join(' · ')}</dd></>}
              {info.uptimeSeconds !== null && <><dt className="text-slate-600">İşləyir</dt><dd>{`${Math.floor(info.uptimeSeconds / 3600)} saat ${Math.floor((info.uptimeSeconds % 3600) / 60)} dəq`}{info.memoryMb ? ` · ${info.memoryMb} MB yaddaş` : ''}</dd></>}
              <dt className="text-slate-600">Məlumat</dt><dd>{formatCount(info.records.accounts)} hesab, {formatCount(info.records.cadets)} kursant, {formatCount(info.records.grades)} qiymət, {formatCount(info.records.attendance)} davamiyyət qeydi, {formatCount(info.records.lessons)} dərs</dd>
              <dt className="text-slate-600">Arxiv və jurnal</dt><dd>{formatCount(info.records.graduates)} məzun, {formatCount(info.records.auditEntries)} əməliyyat yazısı</dd>
            </dl>
          )}
          <button type="button" onClick={() => void loadAcademySettings().then(() => toast.success('Tənzimləmələr serverdən yenidən oxundu'))} className="mt-4 text-xs font-semibold text-brand hover:underline">Tənzimləmələri serverdən yenidən oxu</button>
        </Card>
      )}

      {tab === 'server' && <ServerCard />}

      <ConfirmDialog request={confirm} onOpenChange={(open) => !open && setConfirm(null)} />
      <p className="px-1 text-[11px] text-slate-600">Şifrələr, açarlar və verilənlər bazasının ünvanı serverin faylındadır və saytdan dəyişmir: onlar ehtiyat nüsxələrə düşməməlidir.</p>
    </SectionPage>
  );
}
