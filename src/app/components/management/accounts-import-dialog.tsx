import { kafedraLabel } from '@/app/lib/format';
// Accounts from a staff list: the file is read (Excel, Word, CSV or a scan), its kafedras matched with
// the existing ones, starting passwords made where the file has none, and the server checks every row
// before anything is created. Then all the chosen rows are created at once, and the login sheet (who
// signs in with which passport ID and password) is downloaded to hand out.
import { useEffect, useMemo, useState } from 'react';
import { Download, FileUp, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { Select } from '@/app/components/ui/select';
import { workInput } from '@/app/components/workspace-ui';
import { IMPORT_ACCEPT, ScanProgress, isStopped, scanNote, useScanReading } from '@/app/components/scan-reading';
import { matchKafedra, readAccountsFile, type ParsedAccount } from '@/app/lib/import/accounts-import';
import { checkAccountsImport, importAccounts, type AccountImportCheck, type AccountImportRow } from '@/app/lib/admin-api';
import { generatePassword } from '@/app/lib/passwords';
import { saveXlsx } from '@/app/lib/download';
import { bakuToday } from '@/app/lib/academy-time';
import { ordinal } from '@backend/services/ordinals';

const ROLE_TEXT = { teacher: 'Müəllim', inspector: 'İnspektor', admin: 'Rəhbərlik' } as const;
// A scanned row read less surely than this is shown for a check.
const CHECK_BELOW = 75;

type Prepared = ParsedAccount & { kafedraUsed: string; kafedraNote: string };

async function downloadTemplate() {
  await saveXlsx([{
    name: 'Hesablar',
    rows: [
      ['№', 'Soyad', 'Ad', 'Ata adı', 'Pasport ID', 'Kafedra', 'Vəzifə', 'Rütbə', 'Rol', 'Kurs', 'E-poçt', 'Telefon', 'Şifrə'],
      [1, 'Məmmədov', 'Elvin', 'Rauf', 'AZ00101', 'Dövlət-hüquq fənləri kafedrası', 'Baş müəllim', 'Polis mayoru', 'Müəllim', '', '', '', ''],
      [2, 'Quliyeva', 'Aysel', 'Kamran', 'AZ00102', 'Ümumi', 'İnspektor', '', 'İnspektor', '1, 2', '', '', ''],
    ],
    boldRows: [0],
    freezeHeader: true,
  }], 'hesablar-numune.xlsx');
}

export function AccountsImportDialog({ open, onClose, kafedras, onImported }: {
  open: boolean;
  onClose: () => void;
  kafedras: string[];
  onImported: () => Promise<void>;
}) {
  const scan = useScanReading();
  const [reading, setReading] = useState(false);
  const [fileName, setFileName] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [parsed, setParsed] = useState<ParsedAccount[]>([]);
  // The rows whose password was made here (the file had none).
  const [generatedLines, setGeneratedLines] = useState<Set<number>>(new Set());
  const [found, setFound] = useState<string[]>([]);
  const [defaultKafedra, setDefaultKafedra] = useState('');
  const [createKafedras, setCreateKafedras] = useState(false);
  const [checks, setChecks] = useState<AccountImportCheck[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [skipped, setSkipped] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ created: number; kafedras: string[]; sheet: Prepared[] } | null>(null);

  const reset = () => {
    setFileName('');
    setNote('');
    setError('');
    setParsed([]);
    setGeneratedLines(new Set());
    setFound([]);
    setChecks(null);
    setSkipped(new Set());
    setDone(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  // The rows as they will be sent: the kafedra matched, a password where the file has none (made once
  // per file, so a re-check does not change them).
  const prepared = useMemo<Prepared[]>(() => parsed.map((row) => {
    const written = row.kafedra || (row.role === 'teacher' ? defaultKafedra : 'General');
    const matched = matchKafedra(written, kafedras);
    return {
      ...row,
      kafedraUsed: matched || written,
      kafedraNote: !written ? '' : matched && kafedraLabel(matched) !== kafedraLabel(written) ? `faylda: ${kafedraLabel(written)}` : matched ? '' : 'yeni kafedra',
    };
  }), [parsed, kafedras, defaultKafedra]);
  const toSend = (rows: Prepared[]): AccountImportRow[] => rows.map((row) => ({
    username: row.username, password: row.password, name: row.name, surname: row.surname, title: row.title || undefined, rank: row.rank || undefined,
    academicDegree: row.academicDegree || undefined, kafedra: row.kafedraUsed || undefined, email: row.email || undefined, phone: row.phone || undefined,
    role: row.role, assignedCourses: row.courses.map((course) => ({ course, team: 0 })),
  }));

  // The server's check, again whenever the options change.
  useEffect(() => {
    if (prepared.length === 0) return;
    let alive = true;
    setChecking(true);
    checkAccountsImport(toSend(prepared), createKafedras)
      .then((result) => {
        if (!alive) return;
        setChecks(result);
        setSkipped(new Set(result.filter((item) => item.errors.length > 0).map((item) => item.index)));
      })
      .catch((failure) => alive && setError(failure instanceof Error ? failure.message : 'Fayl yoxlanılmadı'))
      .finally(() => alive && setChecking(false));
    return () => {
      alive = false;
    };
  }, [prepared, createKafedras]);

  const readFile = async (file?: File) => {
    if (!file) return;
    reset();
    setFileName(file.name);
    setReading(true);
    try {
      const result = await scan.read(file);
      const accounts = readAccountsFile(result.sheets, result.ocr?.confidence);
      if ('error' in accounts) {
        setError(accounts.error);
        return;
      }
      setFound(accounts.found);
      setNote(scanNote(result));
      setGeneratedLines(new Set(accounts.rows.filter((row) => !row.password).map((row) => row.line)));
      setParsed(accounts.rows.map((row) => (row.password ? row : { ...row, password: generatePassword() })));
    } catch (failure) {
      setError(isStopped(failure) ? 'Tanıma dayandırıldı.' : failure instanceof Error ? failure.message : 'Fayl oxunmadı');
    } finally {
      setReading(false);
    }
  };

  const chosen = prepared.filter((_, index) => checks?.[index] && checks[index].errors.length === 0 && !skipped.has(index));
  const errorCount = checks?.filter((item) => item.errors.length > 0).length ?? 0;

  const downloadSheet = async (rows: Prepared[]) => {
    await saveXlsx([{
      name: 'Giriş məlumatları',
      rows: [['№', 'Soyad Ad', 'Kafedra', 'Rol', 'Pasport ID (giriş adı)', 'Şifrə'], ...rows.map((row, index) => [index + 1, `${row.surname} ${row.name}`, kafedraLabel(row.kafedraUsed), ROLE_TEXT[row.role], row.username, row.password])],
      boldRows: [0],
      freezeHeader: true,
    }], `giris-melumatlari_${bakuToday()}.xlsx`);
  };

  const submit = async () => {
    if (chosen.length === 0) return;
    setSaving(true);
    setError('');
    try {
      const result = await importAccounts(toSend(chosen), createKafedras);
      await onImported();
      setDone({ created: result.created, kafedras: result.kafedrasCreated, sheet: chosen });
      await downloadSheet(chosen);
      toast.success(`${result.created} hesab yaradıldı`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Hesablar yaradılmadı');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl sm:max-w-6xl" data-testid="accounts-import-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Users className="h-5 w-5 text-brand" />Hesabları fayldan idxal et</DialogTitle>
          <DialogDescription>
            Müəllim və işçilərin siyahısı: Excel, Word, CSV və ya skan. Sütunlar başlıqlarına görə tanınır (S.A.A və ya Soyad / Ad, Pasport ID, Kafedra, Vəzifə, Rütbə, Rol, Kurs, E-poçt, Telefon, Şifrə). Şifrəsi olmayan hər kəsə şifrə yaradılır; idxaldan sonra giriş vərəqəsi (Excel) yüklənir.
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <div className="space-y-4" data-testid="accounts-import-done">
            <div className="rounded-xl border border-success-border bg-success-soft p-4 text-sm text-success-strong">
              <p className="font-semibold">{done.created} hesab yaradıldı.{done.kafedras.length > 0 && ` Yeni kafedralar: ${done.kafedras.map(kafedraLabel).join(', ')}.`}</p>
              <p className="mt-2 text-xs">Giriş vərəqəsi (pasport ID və şifrələr) yükləndi. Onu sahiblərinə paylayın və faylı saxlamayın: şifrələr orada açıq yazılıb.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void downloadSheet(done.sheet)} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50"><Download className="h-4 w-4" />Giriş vərəqəsini yenidən yüklə</button>
              <button type="button" onClick={close} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover">Bağla</button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-stretch gap-2">
              <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-600 hover:border-slate-400" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void readFile(event.dataTransfer.files?.[0]); }}>
                <FileUp className="h-4 w-4" />{reading ? 'Fayl oxunur...' : fileName ? `${fileName} — başqa fayl seçin` : 'Fayl seçin və ya bura atın'}
                <input type="file" aria-label="Hesablar faylı" accept={IMPORT_ACCEPT} className="sr-only" disabled={reading} onChange={(event) => { void readFile(event.target.files?.[0]); event.target.value = ''; }} />
              </label>
              <button type="button" onClick={() => void downloadTemplate()} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50"><Download className="h-4 w-4" />Nümunə Excel</button>
            </div>
            {reading && <ScanProgress progress={scan.progress} onStop={scan.stop} />}
            {error && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}
            {note && <p className="rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-sm text-warning-strong">{note}</p>}

            {prepared.length > 0 && (
              <>
                <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-[1fr_auto]">
                  <div className="text-xs text-slate-700">
                    <p><b>{prepared.length}</b> sətir tanındı · sütunlar: {found.join(', ')}</p>
                    <p className="mt-1">{checking ? 'Server yoxlayır...' : checks ? `Hazır: ${chosen.length} · Xəta: ${errorCount}` : ''}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <label className="flex items-center gap-2 font-semibold text-slate-700">Kafedrası yazılmayan müəllimlər:
                      <Select aria-label="Kafedrası yazılmayanların kafedrası" value={defaultKafedra} onChange={(event) => setDefaultKafedra(event.target.value)} className={`${workInput} w-64 py-1.5`}>
                        <option value="">— seçin —</option>
                        {kafedras.map((name) => <option key={name} value={name}>{kafedraLabel(name)}</option>)}
                      </Select>
                    </label>
                    <label className="flex items-center gap-2 font-semibold text-slate-700">
                      <input type="checkbox" checked={createKafedras} onChange={(event) => setCreateKafedras(event.target.checked)} />
                      Faylda olan yeni kafedraları yarat
                    </label>
                  </div>
                </div>
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="work-table min-w-[960px] text-sm" data-testid="accounts-import-rows">
                    <thead className="bg-slate-100"><tr><th className="w-10 px-2 py-2"></th><th className="px-2 py-2 text-left">Sətir</th><th className="px-2 py-2 text-left">Soyad Ad</th><th className="px-2 py-2 text-left">Pasport ID</th><th className="px-2 py-2 text-left">Kafedra</th><th className="px-2 py-2 text-left">Rol</th><th className="px-2 py-2 text-left">Şifrə</th><th className="px-2 py-2 text-left">Yoxlama</th></tr></thead>
                    <tbody className="divide-y divide-slate-200">
                      {prepared.map((row, index) => {
                        const check = checks?.[index];
                        const bad = Boolean(check && check.errors.length);
                        const unsure = row.confidence !== undefined && row.confidence < CHECK_BELOW;
                        return (
                          <tr key={row.line} className={bad ? 'bg-danger-soft/40' : undefined}>
                            <td className="px-2 py-1.5"><input type="checkbox" aria-label={`${ordinal(row.line)} sətri idxal et`} disabled={bad || !check} checked={Boolean(check) && !bad && !skipped.has(index)} onChange={(event) => setSkipped((current) => { const next = new Set(current); if (event.target.checked) next.delete(index); else next.add(index); return next; })} /></td>
                            <td className="px-2 py-1.5 tabular-nums text-slate-600">{row.line}{row.confidence !== undefined && <span className={`ml-1 text-[10px] ${unsure ? 'font-semibold text-warning-strong' : 'text-meta'}`}>{row.confidence}%</span>}</td>
                            <td className="px-2 py-1.5 font-semibold">{row.surname} {row.name}<span className="block text-[11px] font-normal text-slate-600">{[row.title, row.rank].filter(Boolean).join(' · ')}</span></td>
                            <td className="px-2 py-1.5 font-mono text-xs">{row.username || '—'}</td>
                            <td className="px-2 py-1.5 text-xs">{row.kafedraUsed ? kafedraLabel(row.kafedraUsed) : '—'}{row.kafedraNote && <span className={`ml-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${row.kafedraNote === 'yeni kafedra' ? 'bg-warning-soft text-warning-strong' : 'bg-brand-soft text-brand'}`}>{row.kafedraNote}</span>}</td>
                            <td className="px-2 py-1.5 text-xs">{ROLE_TEXT[row.role]}{row.courses.length > 0 && <span className="block text-[11px] text-slate-600">{row.courses.map((course) => `${ordinal(course)} kurs`).join(', ')}</span>}</td>
                            <td className="px-2 py-1.5 text-xs text-slate-600">{generatedLines.has(row.line) ? 'yaradılıb' : 'faylda'}</td>
                            <td className="px-2 py-1.5 text-xs">{!check ? '...' : bad ? <span className="text-danger-strong">{check.errors.join('; ')}</span> : <span className="text-success-strong">{check.newKafedra ? `hazırdır · yeni kafedra yaradılacaq` : 'hazırdır'}</span>}{unsure && !bad && <span className="block text-warning-strong">Skan aydın oxunmayıb — adı və pasport ID-ni yoxlayın</span>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={close} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-slate-50">Ləğv et</button>
                  <button type="button" onClick={() => void submit()} disabled={saving || checking || chosen.length === 0} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50" data-testid="accounts-import-submit">{saving ? 'Yaradılır...' : `${chosen.length} hesabı yarat`}</button>
                </div>
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
