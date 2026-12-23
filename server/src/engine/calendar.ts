import { CalcStatus, missing, ok, WorkingCalendarConfig } from './types';

export function toIsoDate(d: Date): string {
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function isWorkingDay(dateIso: string, calendar: WorkingCalendarConfig): boolean {
  const dt = parseIsoDate(dateIso);
  const dow = dt.getUTCDay();
  if (!calendar.workingDaysOfWeek.includes(dow)) return false;
  const holidaySet = new Set(calendar.holidays.map((h) => h.slice(0, 10)));
  if (holidaySet.has(dateIso.slice(0, 10))) return false;
  return true;
}

export function getWorkingDaysBetween(
  startIso: string,
  endIso: string,
  calendar: WorkingCalendarConfig,
  inclusive = true
): string[] {
  const start = parseIsoDate(startIso);
  const end = parseIsoDate(endIso);
  if (start > end) return [];
  const days: string[] = [];
  const cur = new Date(start.getTime());
  while (inclusive ? cur <= end : cur < end) {
    const iso = toIsoDate(cur);
    if (isWorkingDay(iso, calendar)) days.push(iso);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return days;
}

export function addWorkingDays(
  startIso: string,
  count: number,
  calendar: WorkingCalendarConfig
): string {
  const cur = parseIsoDate(startIso);
  if (count === 0) {
    while (!isWorkingDay(toIsoDate(cur), calendar)) {
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return toIsoDate(cur);
  }
  const step = count > 0 ? 1 : -1;
  let remaining = Math.abs(count);
  let guard = 0;
  while (remaining > 0 && guard < 1500) {
    cur.setUTCDate(cur.getUTCDate() + step);
    if (isWorkingDay(toIsoDate(cur), calendar)) {
      remaining--;
    }
    guard++;
  }
  return toIsoDate(cur);
}

export function countWorkingDayDiff(
  fromIso: string,
  toIso: string,
  calendar: WorkingCalendarConfig
): number {
  const from = parseIsoDate(fromIso);
  const to = parseIsoDate(toIso);
  if (from.getTime() === to.getTime()) return 0;
  if (to > from) {
    return getWorkingDaysBetween(fromIso, toIso, calendar, true).length - (isWorkingDay(fromIso, calendar) ? 1 : 0);
  }
  const rev = getWorkingDaysBetween(toIso, fromIso, calendar, true).length - (isWorkingDay(toIso, calendar) ? 1 : 0);
  return -rev;
}

export function calcNetAvailableMinutesPerDay(
  calendar: Partial<WorkingCalendarConfig>
): CalcStatus<number> {
  const miss: string[] = [];
  if (calendar.shiftMinutes == null || calendar.shiftMinutes <= 0) miss.push('shiftMinutes');
  if (calendar.breakMinutes == null || calendar.breakMinutes < 0) miss.push('breakMinutes');
  if (miss.length > 0) return missing(miss);

  const downtime = calendar.plannedDowntimeMinutes ?? 0;
  const net = calendar.shiftMinutes! - calendar.breakMinutes! - downtime;
  if (net <= 0) return missing(['netWorkingMinutes'], 'Net available minutes must be greater than 0');
  return ok(net);
}
