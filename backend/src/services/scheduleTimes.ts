// Shared by manual edits and file imports. Both clocks are within the same lesson day.
export function validScheduleTimeRange(start: unknown, end: unknown) {
  const minutes = (value: unknown) => {
    const match = String(value ?? '').match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  };
  const first = minutes(start);
  const last = minutes(end);
  return first !== null && last !== null && last > first;
}
