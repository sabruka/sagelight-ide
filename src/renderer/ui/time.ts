const DAY_MS = 86_400_000;

export const startOfDay = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** Whole calendar days from `from` to `to` in local time (negative when `to` is earlier). */
export const calendarDaysBetween = (from: Date, to: Date): number =>
  Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / DAY_MS);

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A `YYYY-MM-DD` calendar day at local midnight; null for anything else, including 2026-02-30. */
export function parseDay(value: string): Date | null {
  const match = DATE_ONLY.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const date = new Date(year, month, day);
  return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day ? date : null;
}

/** Parses an ISO date or date-time. A bare `YYYY-MM-DD` is a local calendar date, not UTC midnight. */
export function parseDate(value: string): Date | null {
  if (DATE_ONLY.test(value)) return parseDay(value);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatRelative(iso: string, now: Date): string {
  const date = parseDate(iso);
  if (!date) return iso;
  const minutes = Math.round((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

/** "3:00 PM", "Tomorrow 9:00 AM" or "Mon, Dec 14 9:00 AM", relative to `now`. */
export function formatWhen(date: Date, now: Date): string {
  const days = calendarDaysBetween(now, date);
  const time = timeFormat.format(date);
  if (days === 0) return time;
  if (days === 1) return `Tomorrow ${time}`;
  return `${dayFormat.format(date)} ${time}`;
}

export const formatDay = (date: Date): string => dayFormat.format(date);

export function formatTimestamp(iso: string): string {
  const date = parseDate(iso);
  return date ? `${dayFormat.format(date)} ${timeFormat.format(date)}` : iso;
}
