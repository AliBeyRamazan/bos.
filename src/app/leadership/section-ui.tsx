// The parts every section page shares: the page header with the section's group, name and scope,
// and the row of sub-pages under it.
import { useEffect, useState, type ReactNode } from 'react';
import { Printer, type LucideIcon } from 'lucide-react';
import { WorkspaceIntro } from '@/app/components/workspace-ui';
import { useSlidingPill } from '@/app/components/ui/sliding-pill';
import { GROUP_LABELS, sectionOf, type Page, type Role } from '@/app/leadership/sections';

export function scopeLabel(role: Role) {
  return role === 'admin' ? 'Bütün akademiya' : 'Təhkim olunmuş kurslar';
}

// Every section page prints as it is shown (A4 landscape; styles/print.css).
export function SectionIntro({ page, role, actions, description }: { page: Page; role: Role; actions?: ReactNode; description?: string }) {
  const section = sectionOf(page);
  return (
    <WorkspaceIntro
      title={section.label}
      eyebrow={GROUP_LABELS[section.group] || 'Rəhbərlik'}
      icon={section.icon}
      description={description || section.description}
      scope={scopeLabel(role)}
      actions={
        <>
          {actions}
          <button type="button" onClick={() => window.print()} className="work-button inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50" title="Səhifəni A4 vərəqdə çap et" data-testid="section-print">
            <Printer className="h-4 w-4" />Çap et
          </button>
        </>
      }
    />
  );
}

export type SectionTab<T extends string> = { key: T; label: string; icon?: LucideIcon; badge?: number };

// The sub-pages of a section. Each is its own screen; the choice is kept while the section is open.
export function SectionTabs<T extends string>({ label, tabs, value, onChange }: {
  label: string;
  tabs: Array<SectionTab<T>>;
  value: T;
  onChange: (key: T) => void;
}) {
  const { ref, pill } = useSlidingPill<HTMLDivElement>(value);
  return (
    <div ref={ref} role="group" aria-label={label} className="work-tabs relative" data-sliding={pill ? '' : undefined}>
      {pill}
      {tabs.map(({ key, label: tabLabel, icon: Icon, badge }) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)} className="work-tab">
          {Icon && <Icon className="h-4 w-4" strokeWidth={1.7} />}
          {tabLabel}
          {Boolean(badge) && <span className="rounded-full bg-danger px-1.5 py-0.5 text-[10px] leading-none text-white">{Number(badge) > 99 ? '99+' : badge}</span>}
        </button>
      ))}
    </div>
  );
}

// The frame of a section page: the inputs inside get the shared focus and size styles.
export function SectionPage({ children }: { children: ReactNode }) {
  return <div className="workspace-content space-y-5">{children}</div>;
}

// The open sub-page is part of the address ("#/qiymetler?bolme=extract"): opening the extract from
// the overview is a step the browser's Back button undoes, and a reload or a shared link opens the
// same sub-page. Other choices in the address stay.
const tabInAddress = () => new URLSearchParams(window.location.hash.split('?')[1] || '').get('bolme');

export function useAddressTab<T extends string>(allowed: readonly T[], fallback: T): [T, (next: T) => void] {
  const read = () => {
    const value = tabInAddress();
    return allowed.includes(value as T) ? (value as T) : fallback;
  };
  const [tab, setTab] = useState<T>(read);
  useEffect(() => {
    const onPop = () => setTab(read());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // `read` only uses the props given at the start, which do not change for a page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const choose = (next: T) => {
    if (next === tab) return;
    setTab(next);
    const [path, query = ''] = window.location.hash.split('?');
    if (!path.startsWith('#/')) return;
    const params = new URLSearchParams(query);
    if (next === fallback) params.delete('bolme');
    else params.set('bolme', next);
    const text = params.toString();
    window.history.pushState(window.history.state, '', `${window.location.pathname}${window.location.search}${path}${text ? `?${text}` : ''}`);
  };
  return [tab, choose];
}
