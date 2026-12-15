// When each account last signed in, for leadership's account list and overview. The day is what is
// kept (the first sign-in of the day): written at most once a day per account, and the sign-ins of a
// few seconds in one write, so signing in does not rewrite the state snapshot every time.
import { getDatabase, updateDatabase } from '../database/init.js';

function bakuDay(value: unknown) {
  const date = new Date(String(value || ''));
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baku', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

// The sign-ins of a few seconds are written together: at 8:55 the whole academy signs in, and one
// write of the state per account (a hundred in a minute) kept the server busy for everyone.
const FLUSH_AFTER_MS = 10_000;
const due = new Map<string, string>();
let timer: ReturnType<typeof setTimeout> | null = null;

export async function flushSignIns() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!due.size) return;
  const batch = [...due];
  due.clear();
  // Grades and attendance stay as they are: the journal's kept indexes outlive a sign-in.
  await updateDatabase((draft) => {
    for (const [teacherId, at] of batch) {
      const target = draft.teachers?.[teacherId];
      if (target && bakuDay(target.lastLoginAt) !== bakuDay(at)) target.lastLoginAt = at;
    }
  }, { journalUntouched: true });
}

// After the answer has gone: a failed note is logged, never a failed sign-in.
const noteFailure = (work: Promise<unknown>) => void work.catch((error) => console.error('[auth] last sign-in not recorded:', error instanceof Error ? error.message : error));

export function noteSignIn(teacherId: string, now = new Date()) {
  const teacher = getDatabase().teachers?.[teacherId];
  if (!teacher || bakuDay(teacher.lastLoginAt) === bakuDay(now) || due.has(teacherId)) return;
  due.set(teacherId, now.toISOString());
  if (!timer) {
    timer = setTimeout(() => noteFailure(flushSignIns()), FLUSH_AFTER_MS);
    timer.unref?.();
  }
}

export function noteSignInLater(teacherId: string) {
  noteSignIn(teacherId);
}
