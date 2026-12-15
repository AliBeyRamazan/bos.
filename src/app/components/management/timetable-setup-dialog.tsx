import { kafedraLabel } from '@/app/lib/format';
// "Elektron cədvəldən": the timetable's backup file read as the academy's catalog (its kafedras, the
// subjects in the kafedra that teaches them, the courses' platoons) and its staff list. The server
// says what is missing and only that is added; what the journal has stays as it is. The staff list
// goes out as an Excel sheet: the passport IDs are written in, and the sheet comes back through
// "Hesabları fayldan idxal et" (the timetable has no passport IDs).
import { useMemo, useState } from 'react';
import { CalendarDays, Download, FileUp, KeyRound, Layers } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { SetupFileError, readTimetableSetup, staffSheet, type TimetableSetup } from '@/app/lib/import/timetable-setup';
import { checkCatalogImport, importCatalog, type CatalogImportBody, type CatalogImportPlan } from '@/app/lib/admin-api';
import { saveXlsx } from '@/app/lib/download';
import { bakuToday } from '@/app/lib/academy-time';
import { ordinal } from '@backend/services/ordinals';

const bodyOf = (setup: TimetableSetup): CatalogImportBody => ({
  kafedras: setup.kafedras,
  subjects: setup.subjects.map(({ name, kafedra }) => ({ name, kafedra })),
  teams: setup.teams,
});

async function downloadStaff(setup: TimetableSetup) {
  await saveXlsx([{ name: 'Müəllimlər', rows: staffSheet(setup.staff), boldRows: [0], freezeHeader: true }], `muellimler-cedvelden_${bakuToday()}.xlsx`);
}

function Figure({ label, added, kept }: { label: string; added: number; kept: number }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
      <p className="text-xs font-semibold text-slate-600">{label}</p>
      <p className="text-lg font-bold tabular-nums text-slate-900">{added} <span className="text-xs font-semibold text-slate-600">yeni</span></p>
      {kept > 0 && <p className="text-[11px] text-slate-600">{kept} artıq var</p>}
    </div>
  );
}

export function TimetableSetupDialog({ open, onClose, onImported, onOpenAccounts }: {
  open: boolean;
  onClose: () => void;
  onImported: () => Promise<void>;
  onOpenAccounts?: () => void;
}) {
  const [fileName, setFileName] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [setup, setSetup] = useState<TimetableSetup | null>(null);
  const [plan, setPlan] = useState<CatalogImportPlan | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ kafedras: string[]; subjects: number; teams: number } | null>(null);

  const reset = () => {
    setFileName('');
    setError('');
    setSetup(null);
    setPlan(null);
    setDone(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const readFile = async (file?: File) => {
    if (!file) return;
    reset();
    setFileName(file.name);
    setReading(true);
    try {
      let raw: unknown;
      try {
        raw = JSON.parse(await file.text());
      } catch {
        throw new SetupFileError('Fayl oxunmadı: elektron cədvəlin ehtiyat nüsxəsi (JSON) gözlənilir');
      }
      const next = readTimetableSetup(raw);
      setSetup(next);
      setPlan(await checkCatalogImport(bodyOf(next)));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Fayl oxunmadı');
    } finally {
      setReading(false);
    }
  };

  const view = useMemo(() => {
    if (!plan || !setup) return null;
    const notes = new Map(setup.subjects.map((subject) => [subject.name, subject.note]));
    const newSubjects = plan.subjects.filter((subject) => subject.exists === undefined);
    const wanted = new Map(setup.subjects.map((subject) => [subject.name.toLocaleLowerCase('az'), subject.kafedra]));
    // A subject the journal keeps in another kafedra than the timetable's: it stays where it is.
    const elsewhere = plan.subjects.filter((subject) => subject.exists !== undefined && wanted.get(subject.name.toLocaleLowerCase('az')) !== subject.exists);
    const courses = [...new Set(plan.teams.map((item) => item.course))].map((course) => {
      const teams = plan.teams.filter((item) => item.course === course);
      return { course, all: teams.length, added: teams.filter((item) => !item.exists && !item.removed).length, removed: teams.filter((item) => item.removed).map((item) => item.team) };
    });
    const staffNotes = setup.staff.filter((person) => person.note).length;
    return {
      newKafedras: plan.kafedras.filter((item) => !item.exists).map((item) => item.name),
      keptKafedras: plan.kafedras.filter((item) => item.exists).length,
      newSubjects: newSubjects.map((subject) => ({ ...subject, note: notes.get(subject.name) || '' })),
      keptSubjects: plan.subjects.length - newSubjects.length,
      elsewhere,
      courses,
      newTeams: courses.reduce((sum, item) => sum + item.added, 0),
      keptTeams: plan.teams.filter((item) => item.exists).length,
      staffNotes,
    };
  }, [plan, setup]);
  const nothingNew = Boolean(view && !view.newKafedras.length && !view.newSubjects.length && !view.newTeams);

  const submit = async () => {
    if (!setup) return;
    setSaving(true);
    setError('');
    try {
      const result = await importCatalog(bodyOf(setup));
      await onImported();
      setDone(result);
      toast.success('Kafedra, fənn və taqımlar əlavə edildi');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Əlavə edilmədi');
    } finally {
      setSaving(false);
    }
  };

  const staffButton = setup && (
    <button type="button" onClick={() => void downloadStaff(setup)} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50" data-testid="timetable-setup-staff">
      <Download className="h-4 w-4" />Müəllim siyahısı (Excel, {setup.staff.length} nəfər)
    </button>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl sm:max-w-4xl" data-testid="timetable-setup-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Layers className="h-5 w-5 text-brand" />Elektron cədvəldən kafedra, fənn və taqımlar</DialogTitle>
          <DialogDescription>
            Elektron cədvəlin ehtiyat nüsxəsi (cedvel-ehtiyat-nusxesi.json, cədvəl saytında «Ehtiyat nüsxə»). Jurnalda olmayan kafedra, fənn və taqımlar əlavə edilir; olanlar dəyişmir. Müəllimlərin siyahısı Excel kimi verilir: pasport ID-lərini yazıb «Giriş hesabları»nda idxal edin.
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <div className="space-y-4" data-testid="timetable-setup-done">
            <div className="rounded-xl border border-success-border bg-success-soft p-4 text-sm text-success-strong">
              <p className="font-semibold">Əlavə edildi: {done.kafedras.length} kafedra, {done.subjects} fənn, {done.teams} taqım.</p>
            </div>
            <ol className="space-y-3 text-sm text-slate-800">
              <li className="rounded-xl border border-slate-200 p-3">
                <p className="font-semibold">1. Müəllim hesabları</p>
                <p className="mt-1 text-slate-600">Siyahını endirin, «Pasport ID» sütununu doldurun və «Giriş hesabları» → «Fayldan idxal et» ilə yükləyin. Şifrəsi boş qalanlara sayt özü şifrə yaradır və giriş vərəqəsini verir. «Qeyd» sütununda yoxlanmalı olanlar yazılıb.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {staffButton}
                  {onOpenAccounts && <button type="button" onClick={() => { close(); onOpenAccounts(); }} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50"><KeyRound className="h-4 w-4" />Giriş hesablarına keç</button>}
                </div>
              </li>
              <li className="rounded-xl border border-slate-200 p-3">
                <p className="flex items-center gap-1.5 font-semibold"><CalendarDays className="h-4 w-4 text-brand" />2. Dərs cədvəli</p>
                <p className="mt-1 text-slate-600">Hesablar yaradılandan sonra «Dərs cədvəli» → «Elektron cədvəldən idxal» ilə eyni faylı yükləyin: dərslər, otaqlar, akademik təqvim və MTP saatları.</p>
              </li>
              <li className="rounded-xl border border-slate-200 p-3">
                <p className="font-semibold">3. Kursantlar</p>
                <p className="mt-1 text-slate-600">Elektron cədvəldə kursant yoxdur: «Kursantlar və taqımlar»da hər taqımın siyahısını fayldan idxal edin.</p>
              </li>
              <li className="rounded-xl border border-slate-200 p-3">
                <p className="font-semibold">4. Elektron jurnalın başlanğıcı</p>
                <p className="mt-1 text-slate-600">Semestrin ortasında başlayırsınızsa, «Tənzimləmələr» → «Tədris ili»ndə jurnalın ilk gününü yazın: ondan əvvəlki dərslər kağız jurnaldadır və «jurnal yazılmayıb» sayılmır.</p>
              </li>
            </ol>
            <div className="flex justify-end"><button type="button" onClick={close} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover">Bağla</button></div>
          </div>
        ) : (
          <div className="space-y-4">
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-600 hover:border-slate-400" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void readFile(event.dataTransfer.files?.[0]); }}>
              <FileUp className="h-4 w-4" />{reading ? 'Fayl oxunur...' : fileName ? `${fileName} — başqa fayl seçin` : 'Ehtiyat nüsxəni seçin və ya bura atın'}
              <input type="file" aria-label="Elektron cədvəlin ehtiyat nüsxəsi" accept=".json,application/json" className="sr-only" disabled={reading} onChange={(event) => { void readFile(event.target.files?.[0]); event.target.value = ''; }} />
            </label>
            {error && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}

            {view && plan && setup && (
              <div className="space-y-4" data-testid="timetable-setup-preview">
                <div className="grid gap-2 sm:grid-cols-4">
                  <Figure label="Kafedralar" added={view.newKafedras.length} kept={view.keptKafedras} />
                  <Figure label="Fənlər" added={view.newSubjects.length} kept={view.keptSubjects} />
                  <Figure label="Taqımlar" added={view.newTeams} kept={view.keptTeams} />
                  <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
                    <p className="text-xs font-semibold text-slate-600">Müəllimlər</p>
                    <p className="text-lg font-bold tabular-nums text-slate-900">{setup.staff.length} <span className="text-xs font-semibold text-slate-600">nəfər</span></p>
                    <p className="text-[11px] text-slate-600">Excel siyahısı ilə</p>
                  </div>
                </div>

                {plan.problems.length > 0 && (
                  <ul role="alert" className="space-y-1 rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">
                    {plan.problems.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                )}

                {view.newKafedras.length > 0 && (
                  <section>
                    <h4 className="mb-1.5 text-sm font-semibold text-slate-900">Yeni kafedralar</h4>
                    <div className="flex flex-wrap gap-1.5">{view.newKafedras.map((name) => <span key={name} className="rounded-full bg-brand-soft px-2.5 py-1 text-xs font-semibold work-accent">{kafedraLabel(name)}</span>)}</div>
                  </section>
                )}

                {view.newSubjects.length > 0 && (
                  <section>
                    <h4 className="mb-1.5 text-sm font-semibold text-slate-900">Yeni fənlər</h4>
                    <div className="max-h-72 overflow-auto rounded-xl border border-slate-200">
                      <table className="work-table w-full text-sm" data-testid="timetable-setup-subjects">
                        <thead><tr><th className="px-3 py-2 text-left">Fənn</th><th className="px-3 py-2 text-left">Kafedra</th><th className="px-3 py-2 text-left">Qeyd</th></tr></thead>
                        <tbody>
                          {view.newSubjects.map((subject) => (
                            <tr key={subject.name}><td className="px-3 py-1.5">{subject.name}</td><td className="px-3 py-1.5">{kafedraLabel(subject.kafedra)}</td><td className="px-3 py-1.5 text-xs text-slate-600">{subject.note}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">Fənni sonra başqa kafedraya keçirmək olar (kafedranın fənləri → kafedra seçimi).</p>
                  </section>
                )}

                {view.elsewhere.length > 0 && (
                  <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    Jurnalda başqa kafedrada olan fənlər orada qalır: {view.elsewhere.map((subject) => `${subject.name} (${kafedraLabel(subject.exists)})`).join(', ')}.
                  </p>
                )}

                {view.courses.length > 0 && (
                  <section>
                    <h4 className="mb-1.5 text-sm font-semibold text-slate-900">Kurslar və taqımlar</h4>
                    <ul className="grid gap-1.5 text-sm sm:grid-cols-2" data-testid="timetable-setup-teams">
                      {view.courses.map((item) => (
                        <li key={item.course} className="rounded-xl border border-slate-200 px-3 py-2">
                          <span className="font-semibold">{ordinal(item.course)} kurs:</span> {item.all} taqım{item.added === item.all ? '' : item.added ? `, yeni ${item.added}` : ' (hamısı var)'}
                          {item.removed.length > 0 && <span className="block text-xs text-slate-600">Silinmiş taqımlar qaytarılmır: {item.removed.join(', ')}</span>}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <section className="rounded-xl border border-slate-200 p-3 text-sm">
                  <h4 className="font-semibold text-slate-900">Müəllimlər</h4>
                  <p className="mt-1 text-slate-600">
                    Elektron cədvəldə pasport ID yoxdur, ona görə hesablar burada yaradılmır. Siyahıda soyad, ad, ata adı, kafedra, vəzifə, rütbə və elmi dərəcə var; «Pasport ID» sütununu doldurub «Giriş hesabları» → «Fayldan idxal et» ilə yükləyin.
                    {view.staffNotes > 0 && ` ${view.staffNotes} nəfərin sətrində «Qeyd» var (məsələn, kafedrası fənlərinə görə təxmin edilib): onları yoxlayın.`}
                  </p>
                  <div className="mt-2">{staffButton}</div>
                </section>

                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={close} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-slate-50">Ləğv et</button>
                  <button type="button" onClick={() => void submit()} disabled={saving || nothingNew || plan.problems.length > 0} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50" data-testid="timetable-setup-run">
                    {saving ? 'Əlavə edilir...' : nothingNew ? 'Əlavə ediləcək yeni şey yoxdur' : 'Əlavə et'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
