// The academy works on Baku time (UTC+4). `toISOString()` gives the UTC day, which between 00:00
// and 04:00 local time is still yesterday, so "today" is always taken from the Baku calendar.
export function bakuToday(now: Date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Baku', calendar: 'gregory', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

// Minutes since midnight on the Baku clock, for what follows the time of day (the pair on now).
export function bakuMinutes(now: Date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Baku', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value || 0);
  return part('hour') * 60 + part('minute');
}
