import type { ReactNode } from 'react';
import { ArrowUpRight, Inbox, Loader2, type LucideIcon } from 'lucide-react';
import { cn } from '@/app/components/ui/utils';

export const workInput = 'work-input w-full rounded-xl border border-input bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring disabled:border-slate-200 disabled:bg-slate-100 disabled:text-meta';
export const workButton = 'work-button inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50';
export const workPrimary = `${workButton} work-primary`;

// The page header: one compact band, so the page's own data starts high on the screen. The scope
// is shown only when it narrows the page (an inspector's course); "the whole academy" goes unsaid.
export function WorkspaceIntro({ title, description, eyebrow, icon: Icon, actions, scope }: {
  title: string; description: string; eyebrow: string; icon: LucideIcon; actions?: ReactNode; scope?: string;
}) {
  const shownScope = scope && scope !== 'Bütün akademiya' ? scope : '';
  return <header className="work-intro">
    <div className="flex min-w-0 items-center gap-3.5">
      <span className="work-intro-icon"><Icon className="h-5 w-5" strokeWidth={1.7} /></span>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[10px] font-bold uppercase tracking-[0.17em] work-accent">{eyebrow}</span>
          {shownScope && <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-muted bg-white/80 px-2 py-0.5 text-[11px] font-medium work-accent"><span className="h-1.5 w-1.5 rounded-full bg-brand" />{shownScope}</span>}
        </p>
        <h2 className="text-xl font-bold leading-tight tracking-tight text-slate-900 sm:text-[22px]">{title}</h2>
        <p className="mt-0.5 max-w-3xl text-[13px] leading-snug text-slate-600">{description}</p>
      </div>
    </div>
    {actions && <div className="flex shrink-0 flex-wrap gap-2 self-start sm:self-center">{actions}</div>}
  </header>;
}

export function WorkspaceMetric({ label, value, icon: Icon, hint, tone = 'blue', loading = false }: {
  label: string; value: ReactNode; icon: LucideIcon; hint?: string; tone?: 'blue' | 'emerald' | 'amber' | 'violet' | 'danger'; loading?: boolean;
}) {
  // Icon tiles are navy; a status metric may use its status pair (success, warning, danger).
  const tones = { blue: 'work-tint', emerald: 'bg-success-soft text-success', amber: 'bg-warning-soft text-warning', violet: 'work-tint', danger: 'bg-danger-soft text-danger' };
  return <div className="work-metric">
    <div className="flex items-center justify-between gap-2"><p className="text-xs font-medium text-slate-700">{label}</p><span className={cn('flex h-9 w-9 items-center justify-center rounded-xl', tones[tone])}><Icon className="h-4 w-4" /></span></div>
    <p className="mt-1 text-[28px] font-bold leading-tight tracking-tight text-slate-900 tabular-nums">{loading ? <span className="inline-block h-8 w-20 animate-pulse rounded-lg bg-slate-100" /> : <span className="data-in inline-block">{value}</span>}</p>
    {hint && <p className="mt-1.5 text-[11px] text-slate-600">{hint}</p>}
  </div>;
}

export function WorkspaceEmpty({ title, description, icon: Icon = Inbox, loading = false, action }: {
  title: string; description?: string; icon?: LucideIcon; loading?: boolean; action?: ReactNode;
}) {
  return <div className="flex flex-col items-center px-5 py-12 text-center" role="status">
    <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-brand-muted bg-brand-soft text-brand">{loading ? <Loader2 className="h-6 w-6 animate-spin text-live" /> : <Icon className="h-6 w-6" strokeWidth={1.5} />}</span>
    <p className="text-sm font-semibold text-slate-700">{loading ? 'Yüklənir...' : title}</p>
    {loading && <span aria-hidden="true" className="loading-line mt-3" />}
    {description && !loading && <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-slate-600">{description}</p>}
    {action && !loading && <div className="mt-4">{action}</div>}
  </div>;
}

const NOTICE_TONES = {
  error: 'border-danger-border bg-danger-soft text-danger-strong',
  success: 'border-success-border bg-success-soft text-success-strong',
  info: 'border-info-border bg-info-soft text-info-strong',
};

export function WorkspaceNotice({ children, tone = 'error', action }: { children: ReactNode; tone?: keyof typeof NOTICE_TONES; action?: ReactNode }) {
  return <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm', NOTICE_TONES[tone])}><span>{children}</span>{action}</div>;
}

export function InitialsAvatar({ name, className }: { name: string; className?: string }) {
  return <span aria-hidden="true" className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-brand-muted bg-brand-soft text-[11px] font-bold text-brand', className)}>{name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toLocaleUpperCase('az') || <ArrowUpRight className="h-4 w-4" />}</span>;
}

// Placeholder while a screen's code is being downloaded.
// While a section's code or data loads: the shape of a page (filters, four figures, a table) in
// quiet grey, so the screen does not jump when the data comes. The words stay for screen readers.
export function SectionLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-4" data-testid="section-loading">
      <span className="sr-only">Bölmə yüklənir...</span>
      <div aria-hidden="true" className="work-surface h-20 animate-pulse bg-slate-100/70" />
      <div aria-hidden="true" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[0, 1, 2, 3].map((key) => <div key={key} className="work-surface h-28 animate-pulse bg-slate-100/70" />)}
      </div>
      <div aria-hidden="true" className="work-surface space-y-3 p-5">
        {[0, 1, 2, 3, 4, 5].map((key) => <div key={key} className="h-4 animate-pulse rounded bg-slate-100" style={{ width: `${92 - key * 7}%` }} />)}
      </div>
    </div>
  );
}
