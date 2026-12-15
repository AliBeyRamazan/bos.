// Azerbaijani date formatting, shared with the web client. Chromium ships trimmed ICU data and
// prints toLocaleDateString('az-AZ') as "2026 M07 30", so dates are formatted by hand.
import { ordinal } from './ordinals.js';

const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr'];

const pad = (value: number) => String(value).padStart(2, '0');

function toDate(value: unknown): Date | null {
  let date: Date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === 'number') {
    date = new Date(value);
  } else if (typeof value === 'string' && value.trim()) {
    // "2026-07-30" is a calendar day; parsing it as UTC midnight would move it a day back west of Greenwich.
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    date = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(value.trim());
  } else {
    return null;
  }
  return Number.isNaN(date.getTime()) ? null : date;
}

// 30.07.2026
export function formatDate(value: unknown, fallback = '-') {
  const date = toDate(value);
  return date ? `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}` : fallback;
}

// 30.07.2026 14:24
export function formatDateTime(value: unknown, fallback = '-') {
  const date = toDate(value);
  return date ? `${formatDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}` : fallback;
}

// 30 iyul 2026
export function formatLongDate(value: unknown, fallback = '-') {
  const date = toDate(value);
  return date ? `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}` : fallback;
}

const academyDayFormatter = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Baku', year: 'numeric', month: '2-digit', day: '2-digit' });
const academyTimeFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Baku', hour: '2-digit', minute: '2-digit', hour12: false });

// Audit events are instants; their filters and display use the academy timezone on every device.
export function academyDay(value: string | Date) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = academyDayFormatter.formatToParts(date);
  const part = (kind: string) => parts.find((item) => item.type === kind)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function academyTime(value: string | Date) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : academyTimeFormatter.format(date);
}

const isoParts = (iso: string) => iso.split('-').map(Number);

/** "2 oktyabr 2026-cı il", as the academy's documents write a date. */
export function dayTitle(iso: string) {
  const [year, month, day] = isoParts(iso);
  return `${day} ${MONTHS[month - 1]} ${ordinal(year)} il`;
}

/** "26 sentyabr – 2 oktyabr 2026-cı il", "5 – 9 oktyabr 2026-cı il". */
export function weekTitle(from: string, to: string) {
  const [fromYear, fromMonth, fromDay] = isoParts(from);
  const [toYear, toMonth, toDay] = isoParts(to);
  const start = fromYear !== toYear ? `${fromDay} ${MONTHS[fromMonth - 1]} ${ordinal(fromYear)} il` : fromMonth !== toMonth ? `${fromDay} ${MONTHS[fromMonth - 1]}` : String(fromDay);
  return `${start} – ${toDay} ${MONTHS[toMonth - 1]} ${ordinal(toYear)} il`;
}
