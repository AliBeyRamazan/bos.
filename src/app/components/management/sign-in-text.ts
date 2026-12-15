// When an account last signed in, as leadership reads it: "bu gün", "dünən", "5 gün əvvəl", a date
// beyond a month, "heç vaxt" for an account never used. Days are Baku days.
import { bakuToday } from '@/app/lib/academy-time';
import { formatDate } from '@backend/services/dates';

export function daysSinceSignIn(at: string | null | undefined, today = bakuToday()) {
  if (!at) return null;
  const day = bakuToday(new Date(at));
  return Math.max(0, Math.round((Date.parse(today) - Date.parse(day)) / 86400000));
}

export function signInText(at: string | null | undefined, today = bakuToday()) {
  const days = daysSinceSignIn(at, today);
  if (days === null) return 'heç vaxt';
  if (days === 0) return 'bu gün';
  if (days === 1) return 'dünən';
  if (days <= 30) return `${days} gün əvvəl`;
  return formatDate(bakuToday(new Date(at!)));
}
