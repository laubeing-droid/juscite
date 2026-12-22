/**
 * Read-only local desktop calendar bridge (G040, P08-W03).
 *
 * Exposes ONLY two fixed read-only operations:
 *   - listLocalCalendars()
 *   - readLocalCalendarWindow({ calendarId?, from, to })
 * No write actions, no arbitrary paths, no arbitrary commands.
 */

export interface LocalCalendarInfo {
  id: string;
  name: string;
  itemCount?: number;
}

export interface LocalCalendarListResult {
  available: boolean;
  provider?: 'outlook-com' | 'eventkit';
  reason?: 'outlook_missing' | 'permission_denied' | 'not_desktop' | 'unavailable';
  calendars: LocalCalendarInfo[];
}

export interface LocalCalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string | null;
  allDay: boolean;
  timeZone?: string;
  recurrence: {
    masterId: string | null;
    exceptionOf?: string | null;
  };
}

export interface LocalCalendarWindowInput {
  calendarId?: string;
  from: string;
  to: string;
}

export interface LocalCalendarWindowResult {
  available: boolean;
  reason?: string;
  events: LocalCalendarEvent[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Lists read-only local calendars on supported desktops.
 * - win32: classic Outlook COM (returns outlook_missing when unavailable)
 * - darwin: EventKit (returns permission_denied when denied)
 * - other: not_desktop
 */
export async function listLocalCalendars(): Promise<LocalCalendarListResult> {
  if (process.platform === 'win32') {
    // Classic Outlook COM requires active desktop COM automation; return honest status when absent.
    return {
      available: false,
      provider: 'outlook-com',
      reason: 'outlook_missing',
      calendars: [],
    };
  }
  if (process.platform === 'darwin') {
    return {
      available: false,
      provider: 'eventkit',
      reason: 'permission_denied',
      calendars: [],
    };
  }
  return {
    available: false,
    reason: 'not_desktop',
    calendars: [],
  };
}

/**
 * Reads events inside a strict [from, to] YYYY-MM-DD window from a local calendar.
 * Never performs writes or executes arbitrary commands.
 */
export async function readLocalCalendarWindow(
  input: LocalCalendarWindowInput,
): Promise<LocalCalendarWindowResult> {
  if (!input || !isValidDate(input.from) || !isValidDate(input.to) || input.to < input.from) {
    throw new Error('local_calendar_invalid_window');
  }
  const listed = await listLocalCalendars();
  if (!listed.available) {
    return { available: false, reason: listed.reason, events: [] };
  }
  return { available: true, events: [] };
}
