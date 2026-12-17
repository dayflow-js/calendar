import { Temporal } from 'temporal-polyfill';

import { Event } from '@/types/event';
import { extractConferenceFromDescription } from '@/utils/meetingUtils';
import { getEventRecurrenceRule } from '@/utils/recurrence';
import {
  isPlainDate,
  isPlainDateTime,
  isZonedDateTime,
} from '@/utils/temporalTypeGuards';
import { generateUniKey } from '@/utils/utilityFunctions';

import { ICSVEvent, ICSDateParams, ICSImportOptions } from './types';

// ============================================================================
// Date Utilities
// ============================================================================

/**
 * Pad number to 2 digits
 */
export function pad2(num: number | string): string {
  return String(num).padStart(2, '0');
}

/**
 * Parse ICS date string to Temporal type
 *
 * @param dateStr - ICS date string
 * @param params - Date parameters (VALUE, TZID)
 * @param defaultTimeZone - Default timezone when none specified
 * @returns Temporal.PlainDate, PlainDateTime, or ZonedDateTime
 */
export function parseICSDate(
  dateStr: string,
  params?: ICSDateParams,
  defaultTimeZone?: string
): Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime {
  const cleanStr = dateStr.trim();
  const ICS_DATE_REGEX = /^(\d{4})(\d{2})(\d{2})$/;
  const ICS_DATETIME_REGEX = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/;
  const ICS_DATETIME_UTC_REGEX =
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;

  // All-day event (DATE format)
  if (params?.value === 'DATE' || ICS_DATE_REGEX.test(cleanStr)) {
    const match = cleanStr.match(ICS_DATE_REGEX);
    if (match) {
      return Temporal.PlainDate.from({
        year: Number.parseInt(match[1], 10),
        month: Number.parseInt(match[2], 10),
        day: Number.parseInt(match[3], 10),
      });
    }
  }

  // UTC time (ends with Z)
  if (ICS_DATETIME_UTC_REGEX.test(cleanStr)) {
    const match = cleanStr.match(ICS_DATETIME_UTC_REGEX);
    if (match) {
      const instant = Temporal.Instant.from(
        `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`
      );
      // Convert to local timezone or specified default
      const tz = defaultTimeZone || Temporal.Now.timeZoneId();
      return instant.toZonedDateTimeISO(tz);
    }
  }

  // Local time (with or without timezone)
  const match = cleanStr.match(ICS_DATETIME_REGEX);
  if (match) {
    const dateTime = {
      year: Number.parseInt(match[1], 10),
      month: Number.parseInt(match[2], 10),
      day: Number.parseInt(match[3], 10),
      hour: Number.parseInt(match[4], 10),
      minute: Number.parseInt(match[5], 10),
      second: Number.parseInt(match[6], 10),
    };

    // If timezone specified, return ZonedDateTime
    if (params?.tzid) {
      try {
        return Temporal.ZonedDateTime.from({
          ...dateTime,
          timeZone: params.tzid,
        });
      } catch (e) {
        // Outlook writes Windows zone names ("Eastern Standard Time") that are not
        // IANA zones: keep the wall-clock time and let the default time zone apply
        // rather than dropping the event.
        if (!(e instanceof RangeError)) throw e;
      }
    }

    // Otherwise return PlainDateTime
    return Temporal.PlainDateTime.from(dateTime);
  }

  throw new Error(`Invalid ICS date format: ${dateStr}`);
}

/**
 * Format Temporal type to ICS date string
 *
 * @param temporal - Temporal date/time object
 * @param allDay - Force all-day format
 * @returns Object with value and optional params
 */
export function formatICSDate(
  temporal:
    | Temporal.PlainDate
    | Temporal.PlainDateTime
    | Temporal.ZonedDateTime,
  allDay: boolean = false
): { value: string; params?: Record<string, string> } {
  // All-day event
  if (allDay || isPlainDate(temporal)) {
    const pd = isPlainDate(temporal) ? temporal : temporal.toPlainDate();
    return {
      value: `${pd.year}${pad2(pd.month)}${pad2(pd.day)}`,
      params: { VALUE: 'DATE' },
    };
  }

  // ZonedDateTime - convert to UTC
  if (isZonedDateTime(temporal)) {
    const instant = temporal.toInstant();
    const utc = instant.toZonedDateTimeISO('UTC');
    return {
      value: `${utc.year}${pad2(utc.month)}${pad2(utc.day)}T${pad2(utc.hour)}${pad2(utc.minute)}${pad2(utc.second)}Z`,
    };
  }

  // PlainDateTime - local time (no timezone marker)
  if (isPlainDateTime(temporal)) {
    return {
      value: `${temporal.year}${pad2(temporal.month)}${pad2(temporal.day)}T${pad2(temporal.hour)}${pad2(temporal.minute)}${pad2(temporal.second)}`,
    };
  }

  throw new Error('Unsupported Temporal type');
}

/**
 * Format a Date to ICS timestamp (UTC format for DTSTAMP)
 */
export function formatDateToICSTimestamp(date: Date): string {
  const year = date.getUTCFullYear();
  const month = pad2(date.getUTCMonth() + 1);
  const day = pad2(date.getUTCDate());
  const hour = pad2(date.getUTCHours());
  const minute = pad2(date.getUTCMinutes());
  const second = pad2(date.getUTCSeconds());
  return `${year}${month}${day}T${hour}${minute}${second}Z`;
}

// ============================================================================
// String Utilities
// ============================================================================

export function escapeICSValue(value: string): string {
  if (!value) return '';
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll(';', '\\;')
    .replaceAll(',', '\\,')
    .replaceAll('\n', '\\n');
}

export function unescapeICSValue(value: string): string {
  if (!value) return '';
  // One pass: in "C:\\new" the "\\" is an escaped backslash, not the start of "\n".
  return value.replaceAll(/\\([\\;,nN])/g, (_, char: string) =>
    char === 'n' || char === 'N' ? '\n' : char
  );
}

export function foldLine(line: string): string {
  if (line.length <= 75) return line;
  const chunks = [];
  let remaining = line;
  chunks.push(remaining.slice(0, 75));
  remaining = remaining.slice(75);
  while (remaining.length > 0) {
    chunks.push(' ' + remaining.slice(0, 74));
    remaining = remaining.slice(74);
  }
  return chunks.join('\r\n');
}

export function formatProperty(
  name: string,
  value: string,
  params?: Record<string, string>
): string {
  let line = name;
  if (params) {
    Object.entries(params).forEach(([key, val]) => {
      line += `;${key}=${val}`;
    });
  }
  line += `:${value}`;
  return foldLine(line);
}

/** Local wall-clock time with its IANA zone, e.g. TZID=America/New_York:20261102T100000. */
function formatICSZonedLocal(temporal: Temporal.ZonedDateTime): {
  value: string;
  params: Record<string, string>;
} {
  return {
    value: `${temporal.year}${pad2(temporal.month)}${pad2(temporal.day)}T${pad2(temporal.hour)}${pad2(temporal.minute)}${pad2(temporal.second)}`,
    params: { TZID: temporal.timeZoneId },
  };
}

// ============================================================================
// Internal Logic
// ============================================================================

export function generateVEvent(event: Event): string[] {
  const lines: string[] = ['BEGIN:VEVENT'];
  const uid = event.meta?.originalUid || `${event.id}@dayflow`;
  lines.push(`UID:${uid}`);
  lines.push(`DTSTAMP:${formatDateToICSTimestamp(new Date())}`);
  const rule = getEventRecurrenceRule(event);
  // A series written in UTC keeps its UTC hour, so after a DST change every
  // occurrence moves by an hour in other calendars. Write it in its own zone.
  const formatTime = (t: Event['start']) =>
    rule && isZonedDateTime(t) && t.timeZoneId.includes('/')
      ? formatICSZonedLocal(t)
      : formatICSDate(t, false);
  const startICS = event.allDay
    ? formatICSDate(event.start, true)
    : formatTime(event.start);
  // For all-day events, ICS DTEND is exclusive (day after the last inclusive
  // day). DayFlow stores inclusive end dates, so add 1 day on export.
  let endICS: { value: string; params?: Record<string, string> };
  if (event.allDay) {
    const endDate = isPlainDate(event.end)
      ? event.end
      : (event.end as Temporal.ZonedDateTime).toPlainDate();
    const exclusiveEnd = endDate.add({ days: 1 });
    endICS = {
      value: `${exclusiveEnd.year}${pad2(exclusiveEnd.month)}${pad2(exclusiveEnd.day)}`,
      params: { VALUE: 'DATE' },
    };
  } else {
    endICS = formatTime(event.end);
  }
  lines.push(formatProperty('DTSTART', startICS.value, startICS.params));
  lines.push(formatProperty('DTEND', endICS.value, endICS.params));
  lines.push(formatProperty('SUMMARY', escapeICSValue(event.title)));
  if (event.description) {
    lines.push(
      formatProperty('DESCRIPTION', escapeICSValue(event.description))
    );
  }
  if (event.meta?.location) {
    lines.push(
      formatProperty('LOCATION', escapeICSValue(event.meta.location as string))
    );
  }
  if (event.meta?.categories && Array.isArray(event.meta.categories)) {
    const cats = event.meta.categories.map(escapeICSValue).join(',');
    lines.push(formatProperty('CATEGORIES', cats));
  }
  if (rule) lines.push(formatProperty('RRULE', rule));
  lines.push('END:VEVENT');
  return lines;
}

export function extractVEvents(lines: string[]): string[][] {
  const vevents: string[][] = [];
  let currentEventLines: string[] | null = null;
  let inVEvent = false;
  // Depth of a component nested in the event (VALARM): its DESCRIPTION and
  // SUMMARY belong to the reminder, not to the event.
  let nestedDepth = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    const upperLine = trimmed.toUpperCase();
    if (upperLine.startsWith('BEGIN:VEVENT')) {
      inVEvent = true;
      currentEventLines = [];
      nestedDepth = 0;
      continue;
    }
    if (inVEvent && upperLine.startsWith('BEGIN:')) {
      nestedDepth++;
      continue;
    }
    if (inVEvent && nestedDepth > 0) {
      if (upperLine.startsWith('END:')) nestedDepth--;
      continue;
    }
    if (upperLine.startsWith('END:VEVENT')) {
      if (inVEvent && currentEventLines) {
        vevents.push(currentEventLines);
      }
      inVEvent = false;
      currentEventLines = null;
      continue;
    }
    if (inVEvent && currentEventLines) {
      currentEventLines.push(line);
    }
  }
  return vevents;
}

export function parseVEventLines(lines: string[]): ICSVEvent {
  const event: Partial<ICSVEvent> = {};
  for (const line of lines) {
    const colonIndex = line.indexOf(':');
    if (colonIndex === -1) continue;
    const propertyPart = line.slice(0, colonIndex);
    const value = line.slice(colonIndex + 1);
    const [rawName, ...params] = propertyPart.split(';');
    const name = rawName.trim().toUpperCase();
    const paramObj: Record<string, string> = {};
    params.forEach(p => {
      const [key, val] = p.split('=');
      if (key && val) {
        // RFC 5545 allows quoted values: TZID="America/New_York"
        paramObj[key.trim().toUpperCase()] = val
          .trim()
          .replace(/^"(.*)"$/, '$1');
      }
    });
    switch (name) {
      case 'UID':
        event.uid = value.trim();
        break;
      case 'SUMMARY':
        event.summary = unescapeICSValue(value);
        break;
      case 'DESCRIPTION':
        event.description = unescapeICSValue(value);
        break;
      case 'LOCATION':
        event.location = unescapeICSValue(value);
        break;
      case 'DTSTART':
        event.dtstart = value.trim();
        event.dtstartParams = {
          value: paramObj['VALUE'] as 'DATE' | 'DATE-TIME',
          tzid: paramObj['TZID'],
        };
        break;
      case 'DTEND':
        event.dtend = value.trim();
        event.dtendParams = {
          value: paramObj['VALUE'] as 'DATE' | 'DATE-TIME',
          tzid: paramObj['TZID'],
        };
        break;
      case 'RRULE':
        event.rrule = value.trim();
        break;
      case 'CATEGORIES':
        event.categories = value
          .split(',')
          .map(c => unescapeICSValue(c.trim()));
        break;
      default:
        break;
    }
  }
  if (!event.dtstart) throw new Error('Missing DTSTART in VEVENT');
  if (!event.uid) event.uid = generateUniKey();
  return event as ICSVEvent;
}

export function convertToDayFlowEvent(
  icsEvent: ICSVEvent,
  options: ICSImportOptions
): Event {
  const {
    calendarId = 'default',
    generateNewIds = true,
    idPrefix = 'ics-',
    defaultTimeZone,
  } = options;
  const id = generateNewIds ? `${idPrefix}${generateUniKey()}` : icsEvent.uid;
  const startTemporal = parseICSDate(
    icsEvent.dtstart,
    icsEvent.dtstartParams,
    defaultTimeZone
  );
  let endTemporal:
    | Temporal.PlainDate
    | Temporal.PlainDateTime
    | Temporal.ZonedDateTime;
  if (icsEvent.dtend) {
    endTemporal = parseICSDate(
      icsEvent.dtend,
      icsEvent.dtendParams,
      defaultTimeZone
    );
  } else if (isPlainDate(startTemporal)) {
    endTemporal = startTemporal.add({ days: 1 });
  } else {
    endTemporal = (startTemporal as Temporal.PlainDateTime).add({ hours: 1 });
  }
  const allDay =
    icsEvent.dtstartParams?.value === 'DATE' || isPlainDate(startTemporal);
  const tz = defaultTimeZone || Temporal.Now.timeZoneId();
  let finalStart: Temporal.ZonedDateTime | Temporal.PlainDate;
  let finalEnd: Temporal.ZonedDateTime | Temporal.PlainDate;
  if (isPlainDate(startTemporal)) {
    // All-day event: keep as PlainDate to preserve the all-day invariant
    finalStart = startTemporal;
  } else if (isPlainDateTime(startTemporal)) {
    try {
      finalStart = (startTemporal as Temporal.PlainDateTime).toZonedDateTime(
        tz
      );
    } catch {
      finalStart = Temporal.ZonedDateTime.from({
        ...startTemporal,
        timeZone: tz,
      });
    }
  } else {
    finalStart = startTemporal;
  }
  if (isPlainDate(endTemporal)) {
    // RFC 5545: DTEND for all-day events is exclusive (the day after the last
    // day). DayFlow uses inclusive end dates, so subtract 1 day.
    // Keep as PlainDate to preserve the all-day invariant.
    finalEnd = endTemporal.subtract({ days: 1 });
  } else if (isPlainDateTime(endTemporal)) {
    try {
      finalEnd = (endTemporal as Temporal.PlainDateTime).toZonedDateTime(tz);
    } catch {
      finalEnd = Temporal.ZonedDateTime.from({ ...endTemporal, timeZone: tz });
    }
  } else {
    finalEnd = endTemporal as Temporal.ZonedDateTime;
  }
  const conference = extractConferenceFromDescription(icsEvent.description);
  return {
    id,
    calendarId,
    title: icsEvent.summary || '(No Title)',
    description: icsEvent.description,
    ...(conference ? { conference } : {}),
    start: finalStart,
    end: finalEnd,
    allDay,
    meta: {
      location: icsEvent.location,
      originalUid: icsEvent.uid,
      categories: icsEvent.categories,
      ...(icsEvent.rrule
        ? { recurring: true, recurrenceRule: icsEvent.rrule }
        : {}),
    },
  };
}
