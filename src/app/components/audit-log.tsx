import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react';
import { Activity as ActivityIcon, ArrowRight, BarChart3, CheckCircle2, ChevronDown, ChevronRight, History, RefreshCw, Search, ShieldCheck, SlidersHorizontal, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { academyDay, academyTime, formatDate } from '@backend/services/dates';
import { fetchAuditLog, type AuditEntry, type AuditResponse } from '@/app/lib/audit-api';
import { saveXlsx } from '@/app/lib/download';
import { exportTableAsPdf } from '@/app/lib/table-export';
import { ExportMenu } from '@/app/components/extract-shared';
import { DateField } from '@/app/components/ui/date-field';
import { Select } from '@/app/components/ui/select';
import { PaginationBar } from '@/app/components/pagination';
import { InitialsAvatar, WorkspaceEmpty, WorkspaceIntro, WorkspaceMetric, WorkspaceNotice, workButton, workInput, workPrimary } from '@/app/components/workspace-ui';
import { formatCount } from '@/app/lib/format';

const PAGE_SIZE = 50;
const ROLE_LABELS: Record<string, string> = { admin: 'Rəhbərlik', inspector: 'İnspektor', teacher: 'Müəllim' };
const daysAgo = (days: number) => academyDay(new Date(Date.now() - days * 86400000));
const defaults = () => ({ from: daysAgo(30), to: '', actor: '', category: '', q: '' });
type Filters = ReturnType<typeof defaults>;
function changeSummary(entry: AuditEntry) {
  if (entry.changes.length === 1) {
    const [change] = entry.changes;
    return `${change.field}: ${change.before} → ${change.after}`;
  }
  if (entry.changes.length > 1) return `${entry.changes.length} dəyişiklik`;
  return entry.details.slice(0, 2).map((detail) => `${detail.label}: ${detail.value}`).join(' · ');
}

// Every day from the first to the last of the selection, empty days included.
function fillDays(byDay: NonNullable<AuditResponse['byDay']>) {
  if (!byDay.length) return [];
  const counts = new Map(byDay.map((item) => [item.day, item]));
  const days = [];
  for (let day = byDay[0].day; day <= byDay[byDay.length - 1].day && days.length < 400; day = academyDay(new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000))) {
    days.push(counts.get(day) || { day, done: 0, failed: 0 });
  }
  return days;
}

// The selection at a glance: events day by day (failed ones in red on top), the sections they
// belong to and the busiest users; a bar, a section or a user narrows the history to it.
function Activity({ data, onDay, onCategory, onActor }: { data: AuditResponse; onDay: (day: string) => void; onCategory: (name: string) => void; onActor: (id: string) => void }) {
  const days = fillDays(data.byDay || []);
  const max = Math.max(1, ...days.map((item) => item.done + item.failed));
  const sections = data.byCategory || [];
  const sectionMax = Math.max(1, ...sections.map((item) => item.count));
  return (
    <section className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)]" data-testid="audit-activity">
      <div className="work-surface p-4 sm:p-5">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><BarChart3 className="h-4 w-4 text-brand" aria-hidden="true" />Günlər üzrə fəallıq</h3>
        <p className="mt-1 text-xs text-slate-600">Hər sütun bir gündür; qırmızı hissə uğursuz hadisələrdir. Sütunu seçin: tarixçə o günə daralır.</p>
        {days.length === 0 ? <p className="mt-6 text-sm text-meta">Seçimdə hadisə yoxdur.</p> : (
          <div className="mt-4 flex h-32 items-end gap-[3px]" role="list" aria-label="Günlər üzrə hadisələr">
            {days.map((item) => {
              const total = item.done + item.failed;
              return (
                <button key={item.day} type="button" role="listitem" onClick={() => total && onDay(item.day)} disabled={!total} title={`${formatDate(item.day)}: ${total} hadisə${item.failed ? `, ${item.failed} uğursuz` : ''}`} aria-label={`${formatDate(item.day)}: ${total} hadisə`} className="group flex h-full min-w-0 flex-1 flex-col justify-end rounded-sm hover:bg-slate-100 disabled:hover:bg-transparent">
                  {item.failed > 0 && <span className="grow-y block w-full rounded-t-sm bg-danger/80" style={{ height: `${(item.failed / max) * 100}%` }} />}
                  <span className={`grow-y block w-full bg-ramp-3 group-hover:bg-brand ${item.failed ? '' : 'rounded-t-sm'}`} style={{ height: `${(item.done / max) * 100}%`, minHeight: total ? 2 : 0 }} />
                </button>
              );
            })}
          </div>
        )}
        {days.length > 0 && <p className="mt-2 flex justify-between text-[10px] tabular-nums text-meta"><span>{formatDate(days[0].day)}</span><span>ən çox {max} hadisə</span><span>{formatDate(days[days.length - 1].day)}</span></p>}
      </div>
      <div className="work-surface p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-slate-900">Bölmələr</h3>
        <ul className="mt-3 space-y-2">
          {sections.slice(0, 7).map((item) => (
            <li key={item.name}>
              <button type="button" onClick={() => onCategory(item.name)} className="grid w-full grid-cols-[minmax(0,7rem)_minmax(0,1fr)_2.5rem] items-center gap-2 rounded-md px-1 py-0.5 text-left text-xs hover:bg-slate-50">
                <span className="truncate text-slate-700">{item.name}</span>
                <span aria-hidden="true" className="h-1.5 rounded-full bg-slate-100"><span className="grow-x block h-full rounded-full bg-ramp-3" style={{ width: `${(item.count / sectionMax) * 100}%` }} /></span>
                <b className="text-right font-semibold tabular-nums text-slate-900">{item.count}</b>
              </button>
            </li>
          ))}
          {sections.length === 0 && <li className="text-sm text-meta">—</li>}
        </ul>
      </div>
      <div className="work-surface p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-slate-900">Ən fəal istifadəçilər</h3>
        <ul className="mt-3 space-y-1.5">
          {(data.topActors || []).map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => onActor(item.id)} className="flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1 text-left hover:bg-slate-50">
                <InitialsAvatar name={item.name} />
                <span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold text-slate-800">{item.name}</span><span className="block text-[11px] text-meta">{item.role ? ROLE_LABELS[item.role] : '—'}</span></span>
                <b className="text-xs tabular-nums text-slate-900">{item.count}</b>
              </button>
            </li>
          ))}
          {!(data.topActors || []).length && <li className="text-sm text-meta">—</li>}
        </ul>
      </div>
    </section>
  );
}

export function AuditLog() {
  const [filters, setFilters] = useState<Filters>(defaults);
  const [applied, setApplied] = useState<Filters>(defaults);
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<AuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);
  const generation = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const current = ++generation.current;
    setLoading(true); setError('');
    void fetchAuditLog({ ...applied, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }, controller.signal)
      .then((response) => { if (generation.current === current) setData(response); })
      .catch((failure) => { if (!controller.signal.aborted && generation.current === current) { setData(null); setError(failure instanceof Error ? failure.message : 'Əməliyyat jurnalı yüklənmədi'); } })
      .finally(() => { if (generation.current === current) setLoading(false); });
    return () => { generation.current += 1; controller.abort(); };
  }, [applied, page, refresh]);

  const apply = (next: Filters) => {
    if (next.from && next.to && next.from > next.to) { setError('Başlanğıc tarixi son tarixdən sonra ola bilməz'); return; }
    const normalized = { ...next, q: next.q.trim() };
    setFilters(normalized); setApplied(normalized); setPage(1); setOpen(new Set());
  };
  const submit = (event: FormEvent) => { event.preventDefault(); apply(filters); };
  const toggle = (id: string) => setOpen((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  useEffect(() => { if (!loading && page > pageCount) setPage(pageCount); }, [loading, page, pageCount]);

  // The PDF export of the server takes up to 5000 rows: a longer selection gets its newest 5000.
  const PDF_ROW_LIMIT = 5000;
  const exportFile = async (format: 'pdf' | 'excel') => {
    try {
      setExporting(true);
      const before = new Date().toISOString();
      const first = await fetchAuditLog({ ...applied, before, limit: 5000 });
      const entries = [...first.entries];
      if (format === 'excel') {
        for (let offset = 5000; offset < first.total; offset += 5000) {
          entries.push(...(await fetchAuditLog({ ...applied, before, limit: 5000, offset })).entries);
        }
      }
      const columns = ['Tarix', 'Vaxt (Bakı)', 'İstifadəçi', 'Rol', 'Bölmə', 'Əməliyyat', 'Obyekt', 'Dəyişikliklər'];
      const rows = entries.slice(0, format === 'pdf' ? PDF_ROW_LIMIT : entries.length).map((entry) => [formatDate(academyDay(entry.at)), academyTime(entry.at), entry.actorName || entry.actorUsername, entry.actorRole ? ROLE_LABELS[entry.actorRole] : '', entry.category, entry.action, entry.target,
        [...entry.changes.map((change) => `${change.field}: ${change.before} → ${change.after}`), ...entry.details.map((detail) => `${detail.label}: ${detail.value}`)].join('; ')]);
      const fileBase = `emeliyyat-jurnali_${academyDay(new Date())}`;
      if (format === 'excel') {
        await saveXlsx([{ name: 'Əməliyyat jurnalı', boldRows: [0], freezeHeader: true, rows: [columns, ...rows] }], `${fileBase}.xlsx`);
        toast.success(`${entries.length} qeyd Excel faylına ixrac edildi`);
      } else {
        await exportTableAsPdf({ title: 'Əməliyyat jurnalı', subtitle: scope.join(' · ') || undefined, columns, rows, fileBase });
        toast.success(first.total > PDF_ROW_LIMIT
          ? `PDF faylına ən son ${PDF_ROW_LIMIT} qeyd daxil edildi (cəmi ${first.total}); hamısı üçün Excel seçin`
          : `${rows.length} qeyd PDF faylına ixrac edildi`);
      }
    } catch (failure) { toast.error(failure instanceof Error ? failure.message : 'Fayl hazırlanmadı'); }
    finally { setExporting(false); }
  };
  const reset = () => apply({ from: '', to: '', actor: '', category: '', q: '' });
  const scope = [applied.q && `«${applied.q}»`, applied.category, applied.actor && data?.actors.find((actor) => actor.id === applied.actor)?.name, applied.from && `${formatDate(applied.from)} — ${applied.to ? formatDate(applied.to) : 'bu gün'}`].filter(Boolean);

  return <div className="workspace-content space-y-5" data-testid="audit-workspace">
    <WorkspaceIntro title="Əməliyyat jurnalı" eyebrow="Nəzarət" icon={History} scope="Yalnız rəhbərlik üçün" description="Dəyişikliklərin tarixçəsi, istifadəçi fəaliyyəti və giriş hadisələri bir yerdə." actions={<>
      <button type="button" onClick={() => setRefresh((value) => value + 1)} disabled={loading} className={workButton} aria-label="Jurnalı yenilə"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-live' : ''}`} />Yenilə</button>
      <ExportMenu label={exporting ? 'Hazırlanır...' : 'İxrac'} disabled={exporting || loading || total === 0} onExport={(format) => void exportFile(format)} />
    </>} />
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <WorkspaceMetric label="Seçilmiş hadisələr" value={formatCount(total)} icon={ActivityIcon} loading={loading && !data} hint="Seçilmiş tarix və filtrlər üzrə" />
      <WorkspaceMetric label="Uğurlu əməliyyatlar" value={data?.summary?.successful ?? '—'} icon={CheckCircle2} tone="emerald" loading={loading && !data} />
      <WorkspaceMetric label="Aktiv istifadəçilər" value={data?.summary?.actors ?? '—'} icon={Users} tone="blue" loading={loading && !data} />
      <WorkspaceMetric label="Uğursuz hadisələr" value={data?.summary?.failed ?? '—'} icon={ShieldCheck} tone="danger" loading={loading && !data} hint="Giriş və təhlükəsizlik hadisələri" />
    </div>
    <form onSubmit={submit} className="work-surface p-4 sm:p-5" aria-label="Jurnal filtrləri">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><p className="flex items-center gap-2 text-sm font-semibold text-slate-800"><SlidersHorizontal className="h-4 w-4 text-slate-400" />Hadisələri tapın</p><div className="flex flex-wrap gap-1.5">
        {[[0, 'Bu gün'], [7, '7 gün'], [30, '30 gün'], [-1, 'Bütün tarixçə']].map(([days, label]) => {
          const from = Number(days) < 0 ? '' : daysAgo(Number(days));
          const selected = applied.from === from && !applied.to;
          return <button key={days} type="button" aria-pressed={selected} onClick={() => apply({ ...filters, from, to: '' })} className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${selected ? 'work-selected' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`}>{label}</button>;
        })}
      </div></div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <label className="block xl:col-span-2"><span className="work-section-label mb-1.5 block">Axtarış</span><span className="relative block"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input aria-label="Jurnalda axtarış" maxLength={120} value={filters.q} onChange={(event) => setFilters((prev) => ({ ...prev, q: event.target.value }))} placeholder="Kursant, fənn, istifadəçi..." className={`${workInput} pl-9`} /></span></label>
        <label><span className="work-section-label mb-1.5 block">İstifadəçi</span><Select aria-label="İstifadəçi" value={filters.actor} onChange={(event) => apply({ ...filters, actor: event.target.value })} className={workInput}><option value="">Hamısı</option>{(data?.actors || []).map((actor) => <option key={actor.id} value={actor.id}>{actor.name}</option>)}</Select></label>
        <label><span className="work-section-label mb-1.5 block">Bölmə</span><Select aria-label="Bölmə" value={filters.category} onChange={(event) => apply({ ...filters, category: event.target.value })} className={workInput}><option value="">Hamısı</option>{(data?.categories || []).map((category) => <option key={category} value={category}>{category}</option>)}</Select></label>
        <label><span className="work-section-label mb-1.5 block">Başlanğıc</span><DateField aria-label="Başlanğıc tarixi" value={filters.from} max={filters.to || undefined} onChange={(from) => apply({ ...filters, from })} className={workInput} /></label>
        <label><span className="work-section-label mb-1.5 block">Son</span><DateField aria-label="Son tarix" value={filters.to} min={filters.from || undefined} onChange={(to) => apply({ ...filters, to })} className={workInput} /></label>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2"><button type="submit" disabled={loading} className={workPrimary}><Search className="h-4 w-4" />Axtar</button><button type="button" onClick={reset} className={workButton}><X className="h-3.5 w-3.5" />Təmizlə</button><span className="ml-auto text-xs text-meta">Vaxt: Bakı (UTC+4)</span></div>
    </form>
    {error && <WorkspaceNotice action={<button className="text-xs font-semibold underline" onClick={() => setRefresh((value) => value + 1)}>Yenidən cəhd et</button>}>{error}</WorkspaceNotice>}
    {data && total > 0 && <Activity data={data} onDay={(day) => apply({ ...filters, from: day, to: day })} onCategory={(category) => apply({ ...filters, category })} onActor={(actor) => apply({ ...filters, actor })} />}
    <section className="work-surface overflow-hidden" aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4"><div><h3 className="text-sm font-semibold text-slate-900">Hadisə tarixçəsi <span className="ml-2 rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{total}</span></h3><p className="mt-1 text-xs text-slate-600">{scope.length ? scope.join(' · ') : 'Bütün istifadəçilər və bölmələr'} · Ən yeni əvvəl</p></div>{loading && <span role="status" className="text-xs text-slate-600">Yenilənir...</span>}</div>
      {(!data?.entries.length) ? <WorkspaceEmpty icon={History} loading={loading} title="Bu seçim üzrə qeyd yoxdur" description="Başqa tarix aralığı seçin və ya axtarış filtrlərini təmizləyin." action={<button className={workButton} onClick={reset}>Bütün tarixçəni göstər</button>} /> : <div className="max-h-[680px] overflow-auto">
        <table className="work-table min-w-[860px]">
          <thead className="sticky top-0 z-10 shadow-[0_1px_0_var(--color-slate-300)]"><tr><th className="w-10"><span className="sr-only">Təfərrüat</span></th><th>Tarix / vaxt</th><th>İstifadəçi</th><th>Əməliyyat</th><th>Obyekt</th><th>Dəyişiklik</th></tr></thead>
          <tbody>{data.entries.map((entry) => {
            const expandable = entry.changes.length > 0 || entry.details.length > 0;
            const expanded = open.has(entry.id); const failed = entry.status >= 400;
            return <Fragment key={entry.id}>
              <tr className={`align-top ${expanded ? 'bg-brand-soft/30' : ''}`}>
                <td>{expandable && <button type="button" onClick={() => toggle(entry.id)} aria-expanded={expanded} aria-controls={`audit-${entry.id}`} aria-label={`${entry.action} — təfərrüat`} className="rounded-lg p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900">{expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button>}</td>
                <td className="whitespace-nowrap"><p className="font-medium text-slate-700">{formatDate(academyDay(entry.at))}</p><p className="mt-1 text-xs text-meta tabular-nums">{academyTime(entry.at)}</p></td>
                <td><div className="flex items-center gap-2.5"><InitialsAvatar name={entry.actorName || entry.actorUsername} /><div><p className="font-semibold text-slate-800">{entry.actorName || entry.actorUsername || 'Naməlum istifadəçi'}</p><p className="mt-0.5 text-[11px] text-slate-600">{entry.actorRole ? ROLE_LABELS[entry.actorRole] : 'Giriş cəhdi'}</p></div></div></td>
                <td><p className={`font-semibold ${failed ? 'text-danger' : 'text-slate-800'}`}>{entry.action}</p><span className={`mt-1.5 inline-block rounded-md px-2 py-0.5 text-[10px] font-medium ${failed ? 'bg-danger-soft text-danger-strong' : 'bg-slate-100 text-slate-700'}`}>{entry.category}</span></td>
                <td className="max-w-[280px] text-slate-700">{entry.target || '—'}</td>
                <td className="max-w-[280px] text-xs leading-relaxed text-slate-600">{changeSummary(entry) || '—'}</td>
              </tr>
              {expanded && <tr id={`audit-${entry.id}`} className="bg-slate-50/70"><td colSpan={6}><div className="rounded-xl border border-slate-200 bg-white p-4 sm:ml-8"><p className="work-section-label mb-3">Əməliyyatın təfərrüatı</p>
                {entry.changes.length > 0 && <div className="space-y-2">{entry.changes.map((change, index) => <div key={index} className="grid gap-2 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-[140px_1fr_24px_1fr]"><span className="font-semibold text-slate-700">{change.field}</span><span className="text-slate-600">{change.before}</span><ArrowRight className="hidden h-3.5 w-3.5 text-slate-400 sm:block" /><span className="font-medium text-slate-900">{change.after}</span></div>)}</div>}
                {entry.details.length > 0 && <dl className="mt-3 grid gap-2 sm:grid-cols-2">{entry.details.map((detail, index) => <div key={index} className="text-xs"><dt className="text-slate-700">{detail.label}</dt><dd className="mt-1 text-slate-900">{detail.value}</dd></div>)}</dl>}
              </div></td></tr>}
            </Fragment>;
          })}</tbody>
        </table>
      </div>}
      <PaginationBar page={page} pageCount={pageCount} total={total} start={(page - 1) * PAGE_SIZE} pageSize={PAGE_SIZE} onPageChange={(next) => { setPage(next); setOpen(new Set()); }} label="Jurnal səhifələri" />
    </section>
  </div>;
}
