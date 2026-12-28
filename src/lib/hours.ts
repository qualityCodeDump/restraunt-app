import type { OpeningHoursMap, RestaurantDoc, WeekdayKey } from './models';
import { RestaurantStatus } from './models';

export const IST_TIMEZONE = 'Asia/Kolkata';
export const DEVICE_OFFLINE_THRESHOLD_MS = 3 * 60 * 1000; // ~3 minutes per docs/workflows.md §2.6

const WEEKDAY_ORDER: WeekdayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const WEEKDAY_LABELS: Record<WeekdayKey, string> = {
  sun: 'Sunday',
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
};

export interface AvailabilityResult {
  canBrowse: boolean;
  canOrder: boolean;
  state:
    | 'open'
    | 'closed_hours'
    | 'paused_switch'
    | 'paused_offline'
    | 'deactivated'
    | 'unavailable';
  headline: string;
  detail: string;
  nextOpeningLabel?: string;
  todayHoursLabel: string;
}

function parseMinutes(hhmm: string): number {
  const parts = hhmm.split(':');
  const h = Number(parts[0] ?? 0);
  const m = Number(parts[1] ?? 0);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

function format12Hour(hhmm: string): string {
  const [rawH = '0', rawM = '0'] = hhmm.split(':');
  const h = Number(rawH);
  const m = Number(rawM);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const displayH = h % 12 === 0 ? 12 : h % 12;
  return `${displayH}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatIstTimestamp(date: Date): string {
  return `${new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)} IST`;
}

function getIstClock(now: Date): { dayIndex: number; minutesOfDay: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: IST_TIMEZONE,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const weekdayPart = parts.find((p) => p.type === 'weekday')?.value.toLowerCase().slice(0, 3) ?? 'mon';
  const dayIndex = Math.max(0, WEEKDAY_ORDER.indexOf(weekdayPart as WeekdayKey));
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');

  return { dayIndex, minutesOfDay: hour * 60 + minute };
}

function isWithinOpeningHours(
  hours: OpeningHoursMap,
  dayIndex: number,
  minutesOfDay: number
): boolean {
  const todayKey = WEEKDAY_ORDER[dayIndex];
  const prevKey = WEEKDAY_ORDER[(dayIndex + 6) % 7];
  const today = hours[todayKey];
  const prev = hours[prevKey];

  // Check if yesterday's past-midnight window extends into right now
  if (prev && !prev.closed) {
    const prevOpen = parseMinutes(prev.open);
    const prevClose = parseMinutes(prev.close);
    if (prevClose <= prevOpen && minutesOfDay < prevClose) {
      return true;
    }
  }

  if (!today || today.closed) {
    return false;
  }

  const openMin = parseMinutes(today.open);
  const closeMin = parseMinutes(today.close);

  if (closeMin > openMin) {
    return minutesOfDay >= openMin && minutesOfDay < closeMin;
  }

  // Past-midnight schedule (e.g. 18:00 -> 02:00)
  return minutesOfDay >= openMin;
}

function findNextOpeningLabel(
  hours: OpeningHoursMap,
  dayIndex: number,
  minutesOfDay: number
): string | undefined {
  for (let offset = 0; offset < 7; offset++) {
    const idx = (dayIndex + offset) % 7;
    const key = WEEKDAY_ORDER[idx];
    const entry = hours[key];
    if (!entry || entry.closed) continue;

    const openMin = parseMinutes(entry.open);
    if (offset === 0 && openMin > minutesOfDay) {
      return `Opens today at ${format12Hour(entry.open)} IST`;
    }
    if (offset === 1) {
      return `Opens tomorrow (${WEEKDAY_LABELS[key]}) at ${format12Hour(entry.open)} IST`;
    }
    if (offset > 1) {
      return `Opens ${WEEKDAY_LABELS[key]} at ${format12Hour(entry.open)} IST`;
    }
  }
  return undefined;
}

export function formatDayHoursLabel(hours: OpeningHoursMap | undefined, dayIndex: number): string {
  if (!hours) return 'Hours unavailable';
  const entry = hours[WEEKDAY_ORDER[dayIndex]];
  if (!entry || entry.closed) return 'Closed today';
  return `${format12Hour(entry.open)} – ${format12Hour(entry.close)} IST`;
}

export function evaluateRestaurantAvailability(
  restaurant: RestaurantDoc,
  now: Date = new Date()
): AvailabilityResult {
  const { dayIndex, minutesOfDay } = getIstClock(now);
  const todayHoursLabel = formatDayHoursLabel(restaurant.openingHours, dayIndex);

  if (restaurant.status === RestaurantStatus.DEACTIVATED) {
    return {
      canBrowse: false,
      canOrder: false,
      state: 'deactivated',
      headline: 'Not taking orders',
      detail: 'This restaurant is currently not accepting online orders.',
      todayHoursLabel,
    };
  }

  if (restaurant.status !== RestaurantStatus.ACTIVE) {
    return {
      canBrowse: false,
      canOrder: false,
      state: 'unavailable',
      headline: 'Unavailable',
      detail: 'This ordering link is not active right now.',
      todayHoursLabel,
    };
  }

  if (!restaurant.isOpen) {
    return {
      canBrowse: true,
      canOrder: false,
      state: 'paused_switch',
      headline: 'Ordering paused',
      detail: 'The restaurant has temporarily turned off new orders. You can browse the menu.',
      todayHoursLabel,
    };
  }

  const withinHours = restaurant.openingHours
    ? isWithinOpeningHours(restaurant.openingHours, dayIndex, minutesOfDay)
    : false;

  if (!withinHours) {
    const nextOpeningLabel = restaurant.openingHours
      ? findNextOpeningLabel(restaurant.openingHours, dayIndex, minutesOfDay)
      : undefined;
    return {
      canBrowse: true,
      canOrder: false,
      state: 'closed_hours',
      headline: 'Closed now',
      detail: nextOpeningLabel
        ? `Outside opening hours. ${nextOpeningLabel}.`
        : 'Currently outside opening hours. You can browse the menu.',
      nextOpeningLabel,
      todayHoursLabel,
    };
  }

  const lastSeenMs = restaurant.deviceLastSeenAt?.toDate?.()?.getTime?.() ?? 0;
  const deviceOnline = lastSeenMs > 0 && now.getTime() - lastSeenMs <= DEVICE_OFFLINE_THRESHOLD_MS;

  if (!deviceOnline) {
    return {
      canBrowse: true,
      canOrder: false,
      state: 'paused_offline',
      headline: 'Temporarily unavailable',
      detail:
        'Ordering pauses automatically when the restaurant device has been disconnected for more than 3 minutes. You can still browse the menu.',
      todayHoursLabel,
    };
  }

  return {
    canBrowse: true,
    canOrder: true,
    state: 'open',
    headline: 'Open now',
    detail: 'Accepting online orders (checkout arrives in Milestones M3–M4).',
    todayHoursLabel,
  };
}

export const DISPLAY_WEEKDAYS: { key: WeekdayKey; label: string }[] = [
  { key: 'mon', label: 'Mon' },
  { key: 'tue', label: 'Tue' },
  { key: 'wed', label: 'Wed' },
  { key: 'thu', label: 'Thu' },
  { key: 'fri', label: 'Fri' },
  { key: 'sat', label: 'Sat' },
  { key: 'sun', label: 'Sun' },
];

export function formatShortHours(entry: { closed: boolean; open: string; close: string } | undefined): string {
  if (!entry || entry.closed) return 'Closed';
  return `${format12Hour(entry.open)} – ${format12Hour(entry.close)}`;
}
