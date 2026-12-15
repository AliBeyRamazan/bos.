// The site's name, the academy's name and emblem and the words on the home pages, as the technical
// panel sets them (backend services/academySettings.ts, "branding"); the built-in emblem and portrait
// where none was uploaded. The browser's tab takes the site's name and the emblem.
import { useEffect } from 'react';
import { useAcademySettings } from '@/app/lib/academy-settings';
import { DEFAULT_ACADEMY_SETTINGS } from '@backend/services/academySettings';
import academyLogo from '@/assets/3192355d52a53679e64142e2f891839f23dc0c23.png';
import heydarAliyevPortrait from '@/assets/heydar-aliyev-portrait.jpg';

export function useBranding() {
  const { branding } = useAcademySettings().settings;
  return { ...branding, logo: branding.logo || academyLogo, portrait: branding.quote.portrait || heydarAliyevPortrait };
}

/** The tab's title and icon follow the settings. */
export function useBrowserBranding() {
  const { systemName, logo } = useAcademySettings().settings.branding;
  useEffect(() => {
    document.title = systemName;
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) return;
    link.dataset.builtIn ||= link.href;
    link.href = logo || link.dataset.builtIn;
    link.type = logo ? logo.slice(5, logo.indexOf(';')) : 'image/png';
  }, [systemName, logo]);
}

const DEFAULT_QUOTE = DEFAULT_ACADEMY_SETTINGS.branding.quote;

/** The words on a home page: dark on the leadership's banner, light on the inspector's page. */
export function AcademyQuote({ tone }: { tone: 'dark' | 'light' }) {
  const { quote, portrait } = useBranding();
  if (!quote.show) return null;
  const dark = tone === 'dark';
  // The built-in words keep their emphasis; the academy's own are shown as written.
  const words = quote.text === DEFAULT_QUOTE.text
    ? <>Mən yer üzündə müəllimdən <strong className={`font-bold ${dark ? 'text-gold-light' : 'text-brand'}`}>yüksək ad tanımıram!</strong></>
    : quote.text;
  return (
    <figure
      {...(dark ? { 'data-spotlight-dark': '' } : {})}
      className={dark
        ? 'flex shrink-0 items-center gap-4 rounded-2xl bg-white/[0.07] py-3 pl-3 pr-6 ring-1 ring-white/15 backdrop-blur-sm xl:max-w-md'
        : 'hidden items-center gap-4 rounded-2xl border border-slate-200 bg-white py-2 pl-2 pr-6 shadow-sm lg:flex'}
      aria-label={`Sitat: ${quote.author}`}
    >
      <img src={portrait} alt={quote.author} className={dark ? 'h-16 w-16 shrink-0 rounded-xl bg-white/10 object-cover object-[50%_12%] grayscale' : 'h-16 w-16 shrink-0 rounded-xl bg-slate-100 object-cover object-[50%_12%]'} />
      <div className={dark ? 'border-l-2 border-gold pl-3' : 'border-l-2 border-brand pl-3'}>
        <blockquote className={dark ? 'text-[15px] leading-snug text-white' : 'text-[15px] leading-snug text-slate-800'}>{words}</blockquote>
        <figcaption className={dark ? 'mt-1 text-xs text-slate-300' : 'mt-1 text-xs text-slate-600'}>{quote.author}</figcaption>
      </div>
    </figure>
  );
}
