import { useEffect, useState } from 'react';
import { getAuthToken } from '@/app/lib/api';
import { getOrFetchOverview } from '@/app/lib/session-store';

// One request per viewer, kind, course and period, kept for five minutes in the session store:
// going back and forth between a page's overview and its extract does not ask again, and signing
// out or switching accounts clears the cache atomically.
const CACHE_MS = 5 * 60_000;

export function useCourseOverview<T>(kind: string, fetcher: (course: number, from: string, to: string) => Promise<T>, course: number, from: string, to: string) {
  const key = course && from && to ? `${getAuthToken() || ''}|${kind}|${course}|${from}|${to}` : '';
  const [state, setState] = useState<{ key: string; data: T | null; error: string }>({ key: '', data: null, error: '' });
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    getOrFetchOverview(key, () => fetcher(course, from, to), CACHE_MS)
      .then((data) => {
        if (!cancelled) setState({ key, data, error: '' });
      })
      .catch((error) => {
        if (!cancelled) setState({ key, data: null, error: error instanceof Error ? error.message : 'İcmal yüklənmədi' });
      });
    return () => {
      cancelled = true;
    };
    // The fetcher is a module function; the key stands for the rest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = state.key === key ? state : null;
  return { data: current?.data ?? null, error: current?.error ?? '', loading: Boolean(key) && !current };
}
