import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, CircleAlert, ClipboardX, UserRoundX, TriangleAlert, X } from 'lucide-react';
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import { fetchAlerts, type AlertsResponse, type RiskCadet, type UnfilledLesson } from '@/app/lib/alerts-api';
import { teacherKindLabel } from '@/app/components/journal/journal-filters';

type ImportantNotification = NonNullable<AlertsResponse['importantNotifications']>[number];

// A notice (a rejected hand-over) concerns the days around it; after a week it no longer warns.
const NOTICE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

function currentNotices(alerts: AlertsResponse, now = Date.now()) {
  return (alerts.importantNotifications || []).filter((notification) => {
    const created = Date.parse(notification.createdAt);
    return !Number.isFinite(created) || now - created < NOTICE_LIFETIME_MS;
  });
}

// Older notices keep the stored values ("Taqim 1", "2026-10-22"); they read as the journal writes them.
function noticeText(text: string) {
  return String(text || '')
    .replace(/\bTaqim\b/g, 'Taqım')
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, year, month, day) => `${day}.${month}.${year}`);
}

// The gap kept between the warnings list and the edges of the window.
const POPUP_EDGE = 12;
const POPUP_WIDTH = 480;
const POPUP_MAX_HEIGHT = 512;

// Where the list goes: right under "!", as wide as fits, never past an edge of the window (a tablet
// held upright is narrower than the list next to the button).
function popupPlacement(button: HTMLElement) {
  const rect = button.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.min(POPUP_WIDTH, viewportWidth - 2 * POPUP_EDGE);
  const left = Math.min(Math.max(POPUP_EDGE, rect.left), viewportWidth - POPUP_EDGE - width);
  const top = Math.max(POPUP_EDGE, rect.bottom);
  const maxHeight = Math.max(160, Math.min(viewportHeight * 0.7, POPUP_MAX_HEIGHT, viewportHeight - top - POPUP_EDGE));
  return { top: Math.round(top), left: Math.round(left), width: Math.round(width), maxHeight: Math.round(maxHeight) };
}

// Reloaded whenever `refreshKey` changes (after the journal is saved) and on a retry.
function useAlerts(refreshKey: unknown) {
  const [alerts, setAlerts] = useState<AlertsResponse | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetchAlerts()
      .then((data) => {
        if (cancelled) return;
        setAlerts(data);
        setError('');
      })
      .catch((loadError) => !cancelled && setError(loadError instanceof Error ? loadError.message : 'Xəbərdarlıqlar yüklənmədi'));
    return () => {
      cancelled = true;
    };
  }, [refreshKey, retry]);
  return { alerts, error, reload: () => setRetry((value) => value + 1) };
}

const lessonPlace = (lesson: UnfilledLesson) => `${ordinal(lesson.course)} kurs, ${ordinal(lesson.team)} taqım`;

// One card per cadet: fits the popup on a phone or tablet, no sideways scrolling. The popup scrolls
// as a whole, so the list has no scroll of its own. A card opens the cadet's row in the journal.
function RiskList({ alerts, onOpenCadet }: { alerts: AlertsResponse; onOpenCadet?: (cadet: RiskCadet) => void }) {
  return (
    <ul className="space-y-1">
      {alerts.risk.cadets.map((cadet) => {
        const content = (
          <>
            <p className="font-semibold text-slate-900">
              {cadet.studentName} <span className="font-normal text-meta">· {ordinal(cadet.course)} kurs, {ordinal(cadet.team)} taqım</span>
            </p>
            <p className="mt-0.5 text-slate-700">{cadet.reasons.join('; ')}</p>
          </>
        );
        return (
          <li key={cadet.studentId}>
            {onOpenCadet ? (
              <button type="button" onClick={() => onOpenCadet(cadet)} title="Kursantın sətrini jurnalda aç" className="block w-full rounded-lg bg-danger-soft px-2.5 py-2 text-left text-sm hover:ring-1 hover:ring-danger-border">
                {content}
              </button>
            ) : (
              <div className="rounded-lg bg-danger-soft px-2.5 py-2 text-sm">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// The teacher's own warnings above the journal: lessons to fill in and cadets to watch.
export function TeacherAlerts({ onOpenLesson, onOpenCadet, refreshKey }: { onOpenLesson?: (lesson: UnfilledLesson) => void; onOpenCadet?: (cadet: RiskCadet) => void; refreshKey?: unknown }) {
  const { alerts, error, reload } = useAlerts(refreshKey);
  // The lessons to fill in are what the teacher acts on: their list opens with the popup.
  const [open, setOpen] = useState<'lessons' | 'risk' | null>('lessons');
  // The list opens and closes with a click or a tap on "!" only. Opened on hover, it closed again
  // on the click meant to keep it and on the way down into it, before "Jurnalı aç" was reached.
  const [popupOpen, setPopupOpen] = useState(false);
  const [placement, setPlacement] = useState<CSSProperties | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    if (!popupOpen) return;
    let last = '';
    const place = () => {
      if (!buttonRef.current) return;
      const next = popupPlacement(buttonRef.current);
      const key = JSON.stringify(next);
      if (key === last) return;
      last = key;
      setPlacement(next);
    };
    place();
    // The button moves when the window is resized or the page under it scrolls.
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [popupOpen]);

  useEffect(() => {
    if (!popupOpen) return;
    // A press outside the warnings closes the list; a press anywhere inside it never does.
    const closeOutside = (event: PointerEvent) => {
      if (!sectionRef.current?.contains(event.target as Node | null)) setPopupOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setPopupOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [popupOpen]);

  if (!alerts && error) {
    return (
      <button
        type="button"
        onClick={reload}
        title={`Xəbərdarlıqlar yüklənmədi: ${error}. Yenidən yoxlamaq üçün basın.`}
        aria-label="Xəbərdarlıqlar yüklənmədi, yenidən yoxla"
        className="inline-flex h-10 w-10 items-center justify-center rounded-full text-warning hover:bg-warning-soft"
      >
        <AlertTriangle className="h-5 w-5" />
      </button>
    );
  }
  const notices: ImportantNotification[] = alerts ? currentNotices(alerts) : [];
  if (!alerts || (alerts.unfilled.total === 0 && alerts.risk.total === 0 && !notices.length)) return null;
  const close = () => setPopupOpen(false);
  return (
    <section
      ref={sectionRef}
      aria-label="Xəbərdarlıqlar"
      className="relative inline-flex items-center self-center"
      onBlur={(event) => {
        // Tabbing out of the list closes it; clicks outside are handled by the document listener.
        const next = event.relatedTarget as Node | null;
        if (next && !event.currentTarget.contains(next)) close();
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Xəbərdarlıqlar: ${alerts.unfilled.total + alerts.risk.total + notices.length}`}
        aria-expanded={popupOpen}
        aria-controls="teacher-alerts-popup"
        onClick={() => setPopupOpen((value) => !value)}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-full text-danger transition-colors hover:bg-danger-soft outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <CircleAlert className="h-6 w-6" strokeWidth={2.5} />
        {/* The lessons left to fill in, in sight: the number the teacher has to bring down. */}
        {alerts.unfilled.total > 0 && (
          // Inside the button's box: the journal's page scrolls right under the header, and a badge
          // above the button's edge would be cut off there.
          <span aria-hidden="true" data-testid="alerts-count" className="absolute -right-0.5 top-0 min-w-5 rounded-full bg-danger px-1 text-center text-[11px] font-bold leading-5 text-white ring-2 ring-white">
            {alerts.unfilled.total > 99 ? '99+' : alerts.unfilled.total}
          </span>
        )}
      </button>
      {popupOpen && (
        <div
          id="teacher-alerts-popup"
          role="region"
          aria-label="Xəbərdarlıqların siyahısı"
          // Focusable, so a click on its text keeps the focus in the list instead of handing it to
          // the page (which would close the list).
          tabIndex={-1}
          // Fixed to the window, so it never widens the page; starts right at the button's lower edge.
          style={placement || undefined}
          className={`fixed z-[80] overflow-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-2 shadow-xl outline-hidden ${placement ? '' : 'inset-x-3 top-16 max-h-[min(70dvh,32rem)]'}`}
        >
          <div className="flex items-center gap-2 px-2 py-1.5 text-sm font-bold text-slate-900">
            <CircleAlert className="h-4 w-4 text-danger" /> <span className="flex-1">Xəbərdarlıqlar</span>
            <button type="button" onClick={close} aria-label="Xəbərdarlıqları bağla" className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900">
              <X className="h-4 w-4" />
            </button>
          </div>
          {notices.map((notification) => {
            // An approved request is good news; a rejection and the rest are warnings.
            const approved = /approved/.test(String(notification.id));
            return (
              <div key={notification.id} role={approved ? 'status' : 'alert'} className={`flex gap-2 rounded-lg border px-3 py-2 text-sm text-slate-900 ${approved ? 'border-success-border bg-success-soft' : 'border-danger-border bg-danger-soft'}`}>
                {approved ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" />}
                <div><b className={approved ? 'text-success-strong' : 'text-danger-strong'}>{noticeText(notification.title)}</b><p className="mt-0.5">{noticeText(notification.message)}</p></div>
              </div>
            );
          })}
          {alerts.unfilled.total > 0 && (
            <div className="mt-1 rounded-lg border border-warning-border">
              <button type="button" onClick={() => setOpen(open === 'lessons' ? null : 'lessons')} className="flex w-full items-center gap-2 px-3 py-2 text-left">
                <ClipboardX className="h-4 w-4 shrink-0 text-warning" />
                <span className="flex-1 text-sm text-warning-strong">
                  <b>{alerts.unfilled.total} dərsin jurnalı doldurulmayıb</b>
                  <span className="ml-1 text-slate-700">— davamiyyət və qiymət yazılmayıb</span>
                </span>
                {open === 'lessons' ? <ChevronDown className="h-4 w-4 text-warning" /> : <ChevronRight className="h-4 w-4 text-warning" />}
              </button>
              {open === 'lessons' && (
                <ul className="space-y-1 border-t border-warning-border p-2">
                  {alerts.unfilled.lessons.map((lesson) => (
                    <li key={lesson.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-warning-soft px-2.5 py-2 text-sm">
                      <span className="font-semibold text-slate-900">{formatDate(lesson.date)}</span>
                      {lesson.startTime && <span className="text-meta">{lesson.startTime}</span>}
                      {lesson.lessonKind && <span className="rounded border border-slate-300 bg-white px-1.5 text-xs font-semibold text-slate-700">{teacherKindLabel(lesson.lessonKind)}</span>}
                      <span className="text-slate-700">{lessonPlace(lesson)}</span>
                      <span className="text-slate-700">{lesson.subject}</span>
                      {onOpenLesson && (
                        <button type="button" onClick={() => { close(); onOpenLesson(lesson); }} className="ml-auto rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50">
                          Jurnalı aç
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {alerts.risk.total > 0 && (
            <div className="mt-1 rounded-lg border border-danger-border">
              <button type="button" onClick={() => setOpen(open === 'risk' ? null : 'risk')} className="flex w-full items-center gap-2 px-3 py-2 text-left">
                <UserRoundX className="h-4 w-4 shrink-0 text-danger" />
                <span className="flex-1 text-sm text-danger-strong">
                  <b>{alerts.risk.total} kursant diqqət tələb edir</b>
                  <span className="ml-1 text-slate-700">— fənninizdən semestr imtahanına buraxılması təhlükədədir</span>
                </span>
                {open === 'risk' ? <ChevronDown className="h-4 w-4 text-danger" /> : <ChevronRight className="h-4 w-4 text-danger" />}
              </button>
              {open === 'risk' && <div className="border-t border-danger-border p-2"><RiskList alerts={alerts} onOpenCadet={onOpenCadet && ((cadet) => { close(); onOpenCadet(cadet); })} /></div>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
