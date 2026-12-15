const goodTime = (report) => Date.parse((report?.ok ? report.at : report?.lastSuccess?.at) || '');
const clock = (time) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Baku', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).formatToParts(time).map((part) => [part.type, part.value]));
const day = (parts) => `${parts.year}-${parts.month}-${parts.day}`;

export function scheduledBackupDue(report, now = Date.now()) {
  const last = goodTime(report);
  if (!Number.isFinite(last) || now - last > 36 * 3600_000) return true;
  const current = clock(now);
  return day(clock(last)) < day(current) && Number(current.hour) * 60 + Number(current.minute) >= 150;
}

export function scheduledRestoreDue(report, now = Date.now()) {
  const last = goodTime(report);
  if (!Number.isFinite(last) || now - last > 9 * 86400_000) return true;
  const current = clock(now);
  return current.weekday === 'Sun' && day(clock(last)) < day(current)
    && Number(current.hour) * 60 + Number(current.minute) >= 210;
}
