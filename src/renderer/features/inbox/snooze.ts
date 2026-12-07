import type { IsoDate } from '@shared/domain';
import { parseDay } from '../../ui/time';

const LATER_TODAY_HOURS = 3;
const MORNING_HOUR = 9;
const MONDAY = 1;

interface SnoozePreset {
  id: 'later-today' | 'tomorrow' | 'next-monday';
  label: string;
  /** When the item comes back, in local time. */
  until: (now: Date) => Date;
}

const atMorning = (year: number, month: number, day: number): Date => new Date(year, month, day, MORNING_HOUR);

export const SNOOZE_PRESETS: readonly SnoozePreset[] = [
  {
    id: 'later-today',
    label: 'Later today',
    until: (now) =>
      new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + LATER_TODAY_HOURS, now.getMinutes()),
  },
  {
    id: 'tomorrow',
    label: 'Tomorrow',
    until: (now) => atMorning(now.getFullYear(), now.getMonth(), now.getDate() + 1),
  },
  {
    id: 'next-monday',
    label: 'Next Monday',
    // Always a future Monday: on a Monday this is the one a week later.
    until: (now) =>
      atMorning(now.getFullYear(), now.getMonth(), now.getDate() + (((MONDAY - now.getDay() + 6) % 7) + 1)),
  },
];

/** A picked `YYYY-MM-DD` resolves to 9am that day; null when it is unparseable or not in the future. */
export function snoozeUntilDate(value: string, now: Date): Date | null {
  const day = parseDay(value);
  if (!day) return null;
  const until = atMorning(day.getFullYear(), day.getMonth(), day.getDate());
  return until.getTime() > now.getTime() ? until : null;
}

export const toIsoDate = (date: Date): IsoDate => date.toISOString() as IsoDate;
