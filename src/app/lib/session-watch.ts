// Watches how long the signed-in session still lives, so the page can warn before it ends. The
// server decides (idle limit per role, absolute limit); this only mirrors its answer:
//  - a real keypress, click or touch tells the server the user is active (at most once a minute);
//    requests made by the page on its own (reloads, polling) never do;
//  - a few minutes before the end a dialog offers to continue (the same call);
//  - at the end the next request gets 401 and the usual sign-in dialog opens over the unsaved screen.
// Nothing about the work in progress is written anywhere: unsaved marks stay in the page's memory.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, buildApiUrl, getAuthHeaders } from '@/app/lib/api';
import type { RightsMap } from '@backend/services/accessRights';

export const SESSION_WARNING_SECONDS = 3 * 60;
const PING_EVERY_MS = 60 * 1000;
const CHECK_EVERY_MS = 5 * 1000;

export type SessionWarning = { secondsLeft: number; canExtend: boolean };

// `onRights`: the sections the account may open now, as the server answers each check (they may have
// been changed meanwhile).
export function useSessionWatch(active: boolean, onRights?: (rights: RightsMap) => void) {
  const [warning, setWarning] = useState<SessionWarning | null>(null);
  // The end of the session by the idle limit, and the absolute end, in this computer's clock.
  const idleEnd = useRef<number | null>(null);
  const absoluteEnd = useRef<number | null>(null);
  const lastPing = useRef(0);
  const rightsListener = useRef(onRights);
  useEffect(() => {
    rightsListener.current = onRights;
  }, [onRights]);

  const ask = useCallback(async (path: string, method: 'GET' | 'POST') => {
    try {
      const response = await apiFetch(buildApiUrl(path), { method, headers: getAuthHeaders(false) });
      if (!response.ok) return false;
      const status = await response.json();
      const now = Date.now();
      const absolute = status.expiresAt ? Date.parse(status.expiresAt) : null;
      absoluteEnd.current = absolute && Number.isFinite(absolute) ? absolute : null;
      // remainingSeconds is the smaller of the two limits; the idle end is that unless the absolute one is nearer.
      const remaining = Number(status.remainingSeconds);
      idleEnd.current = Number.isFinite(remaining) ? now + remaining * 1000 : null;
      if (status.rights && typeof status.rights === 'object') rightsListener.current?.(status.rights);
      return true;
    } catch {
      return false;
    }
  }, []);

  const extend = useCallback(async () => {
    lastPing.current = Date.now();
    await ask('/auth/session/keepalive', 'POST');
    setWarning(null);
  }, [ask]);

  useEffect(() => {
    if (!active) {
      idleEnd.current = null;
      absoluteEnd.current = null;
      setWarning(null);
      return undefined;
    }
    // After a reload the server says how long is left.
    lastPing.current = Date.now();
    void ask('/auth/session', 'GET');

    const onActivity = () => {
      const now = Date.now();
      if (now - lastPing.current < PING_EVERY_MS) return;
      lastPing.current = now;
      void ask('/auth/session/keepalive', 'POST');
    };
    const events = ['keydown', 'pointerdown', 'touchstart'] as const;
    events.forEach((name) => window.addEventListener(name, onActivity, { passive: true }));

    const timer = window.setInterval(() => {
      const end = idleEnd.current;
      if (end === null) return;
      const secondsLeft = Math.ceil((end - Date.now()) / 1000);
      if (secondsLeft <= 0) {
        // Over: any request now answers 401 and opens the sign-in dialog; ask once, then stop asking.
        idleEnd.current = null;
        setWarning(null);
        void ask('/auth/session', 'GET');
        return;
      }
      if (secondsLeft > SESSION_WARNING_SECONDS) {
        setWarning(null);
        return;
      }
      const absolute = absoluteEnd.current;
      // Continuing helps only when inactivity, not the eight-hour limit, is what ends the session.
      const canExtend = absolute === null || absolute - Date.now() > SESSION_WARNING_SECONDS * 1000;
      setWarning({ secondsLeft, canExtend });
    }, CHECK_EVERY_MS);

    return () => {
      events.forEach((name) => window.removeEventListener(name, onActivity));
      window.clearInterval(timer);
    };
  }, [active, ask]);

  return { warning, extend };
}
