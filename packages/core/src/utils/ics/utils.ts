import { Temporal } from 'temporal-polyfill';

import { Event } from '@/types/event';
import { extractConferenceFromDescription } from '@/utils/meetingUtils';
import {
  getEventRecurrenceRule,
  getRecurrenceInstanceKey,
} from '@/utils/recurrence';
import {
  isPlainDate,
  isPlainDateTime,
  isZonedDateTime,
} from '@/utils/temporalTypeGuards';
import { generateUniKey } from '@/utils/utilityFunctions';

import {
  escapeICSValue,
  formatDateToICSTimestamp,
  formatICSDate,
  formatProperty,
  parseICSDate,
  parseICSProperty,
  parseICSTextList,
  unescapeICSValue,
} from './primitives';
import {
  ICSDateParams,
  ICSDateValue,
  ICSImportOptions,
  ICSVEvent,
} from './types';

export * from './primitives';

// ============================================================================
// Internal Logic
// ============================================================================

/** Reads back a key made by getRecurrenceInstanceKey, in the zone of `start`. */
function fromRecurrenceInstanceKey(
  key: string,
  start: Event['start']
): Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime | null {
  try {
    if (/^\d{4}-\d{2}-\d{2}$/.test(key)) {
      const date = Temporal.PlainDate.from(key);
      if (isPlainDate(start)) return date;
      // A DATE exception of a timed series: that day's occurrence.
      return isZonedDateTime(start)
        ? date.toZonedDateTime({
            timeZone: start.timeZoneId,
            plainTime: start.toPlainTime(),
          })
        : date.toPlainDateTime(start.toPlainTime());
    }
    if (/z$/i.test(key)) {
      return Temporal.Instant.from(key).toZonedDateTimeISO(
        isZonedDateTime(start) ? start.timeZoneId : 'UTC'
      );
    }
    return Temporal.PlainDateTime.from(key);
  } catch {
    return null;
  }
}

/**
 * RFC 5545 wants UNTIL as the same value type as DTSTART, in UTC when DTSTART
 * has a time zone. The repeat editor stores a date: write the start of that
 * day's occurrence instead.
 */
function toExportRule(rule: string, event: Event): string {
  const { start } = event;
  if (event.allDay || isPlainDate(start)) return rule;
  return rule.replace(
    /(^|;)UNTIL=(\d{4})(\d{2})(\d{2})(?=;|$)/i,
    (_, separator: string, year: string, month: string, day: string) => {
      const date = Temporal.PlainDate.from(`${year}-${month}-${day}`);
      const last = isZonedDateTime(start)
        ? date.toZonedDateTime({
            timeZone: start.timeZoneId,
            plainTime: start.toPlainTime(),
          })
        : date.toPlainDateTime(start.toPlainTime());
      return `${separator}UNTIL=${formatICSDate(last).value}`;
    }
  );
}

export function generateVEvent(event: Event): string[] {
  const lines: string[] = ['BEGIN:VEVENT'];
  const uid = event.meta?.originalUid || `${event.id}@dayflow`;
  lines.push(`UID:${uid}`);
  lines.push(`DTSTAMP:${formatDateToICSTimestamp(new Date())}`);
  const rule = getEventRecurrenceRule(event);
  // A series written in UTC keeps its UTC hour, so after a DST change every
  // occurrence moves by an hour in other calendars. Write it in its own zone.
  const formatTime = (t: Event['start']) =>
    formatICSDate(t, false, { preserveTimeZone: !!rule });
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
    endICS = formatICSDate(endDate.add({ days: 1 }), true);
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
  const formatInstance = (key: string) => {
    const instance = fromRecurrenceInstanceKey(key, event.start);
    if (!instance) return null;
    return event.allDay
      ? formatICSDate(instance, true)
      : formatTime(instance as Event['start']);
  };
  if (rule) {
    lines.push(formatProperty('RRULE', toExportRule(rule, event)));
    const exceptions = event.meta?.recurrenceExceptions;
    for (const key of Array.isArray(exceptions) ? exceptions : []) {
      const exdate = typeof key === 'string' ? formatInstance(key) : null;
      if (exdate) {
        lines.push(formatProperty('EXDATE', exdate.value, exdate.params));
      }
    }
  }
  const recurrenceId =
    typeof event.meta?.recurrenceId === 'string'
      ? formatInstance(event.meta.recurrenceId)
      : null;
  if (recurrenceId) {
    lines.push(
      formatProperty('RECURRENCE-ID', recurrenceId.value, recurrenceId.params)
    );
  }
  lines.push('END:VEVENT');
  return lines;
}

const toDateParams = (params: Record<string, string>): ICSDateParams => ({
  value: params['VALUE'] as ICSDateParams['value'],
  tzid: params['TZID'],
});

export function parseVEventLines(lines: string[]): ICSVEvent {
  const event: Partial<ICSVEvent> = {};
  for (const line of lines) {
    const property = parseICSProperty(line);
    if (!property) continue;
    const { name, params: paramObj, value } = property;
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
        event.dtstartParams = toDateParams(paramObj);
        break;
      case 'DTEND':
        event.dtend = value.trim();
        event.dtendParams = toDateParams(paramObj);
        break;
      case 'RRULE':
        event.rrule = value.trim();
        break;
      case 'EXDATE':
        event.exdates = [
          ...(event.exdates ?? []),
          ...value
            .split(',')
            .map(item => item.trim())
            .filter(Boolean)
            .map(item => ({ value: item, params: toDateParams(paramObj) })),
        ];
        break;
      case 'RECURRENCE-ID':
        event.recurrenceId = {
          value: value.trim(),
          params: toDateParams(paramObj),
        };
        break;
      case 'DURATION':
        event.duration = value.trim();
        break;
      case 'STATUS':
        event.status = value.trim().toUpperCase();
        break;
      case 'CATEGORIES':
        event.categories = [
          ...(event.categories ?? []),
          ...parseICSTextList(value),
        ];
        break;
      default:
        break;
    }
  }
  if (!event.dtstart) throw new Error('Missing DTSTART in VEVENT');
  if (!event.uid) event.uid = generateUniKey();
  return event as ICSVEvent;
}

type ICSTemporal =
  | Temporal.PlainDate
  | Temporal.PlainDateTime
  | Temporal.ZonedDateTime;

/** DayFlow keeps dates as PlainDate and times as ZonedDateTime. */
function toEventTemporal(
  value: ICSTemporal,
  timeZone: string
): Temporal.PlainDate | Temporal.ZonedDateTime {
  if (!isPlainDateTime(value)) return value;
  try {
    return value.toZonedDateTime(timeZone);
  } catch {
    return Temporal.ZonedDateTime.from({ ...value, timeZone });
  }
}

/** The end of an event that has DURATION in place of DTEND. */
function addICSDuration(start: ICSTemporal, duration: string): ICSTemporal {
  try {
    return start.add(Temporal.Duration.from(duration));
  } catch {
    // An all-day event with a time duration, or a malformed value.
    return isPlainDate(start)
      ? start.add({ days: 1 })
      : start.add({ hours: 1 });
  }
}

function toRecurrenceInstanceKey(
  date: ICSDateValue,
  defaultTimeZone: string
): string | null {
  try {
    return getRecurrenceInstanceKey(
      toEventTemporal(
        parseICSDate(date.value, date.params, defaultTimeZone),
        defaultTimeZone
      )
    );
  } catch {
    return null;
  }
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
  const tz = defaultTimeZone || Temporal.Now.timeZoneId();
  const startTemporal = parseICSDate(
    icsEvent.dtstart,
    icsEvent.dtstartParams,
    defaultTimeZone
  );
  let endTemporal: ICSTemporal;
  if (icsEvent.dtend) {
    endTemporal = parseICSDate(
      icsEvent.dtend,
      icsEvent.dtendParams,
      defaultTimeZone
    );
  } else if (icsEvent.duration) {
    endTemporal = addICSDuration(startTemporal, icsEvent.duration);
  } else if (isPlainDate(startTemporal)) {
    endTemporal = startTemporal.add({ days: 1 });
  } else {
    endTemporal = startTemporal.add({ hours: 1 });
  }
  const allDay =
    icsEvent.dtstartParams?.value === 'DATE' || isPlainDate(startTemporal);
  const start = toEventTemporal(startTemporal, tz);
  // RFC 5545: DTEND for all-day events is exclusive (the day after the last
  // day). DayFlow uses inclusive end dates, so subtract 1 day.
  let end = isPlainDate(endTemporal)
    ? endTemporal.subtract({ days: 1 })
    : toEventTemporal(endTemporal, tz);
  // Some calendars write DTEND on the start date for a one-day event.
  if (
    isPlainDate(start) &&
    isPlainDate(end) &&
    Temporal.PlainDate.compare(end, start) < 0
  ) {
    end = start;
  }
  const recurrenceExceptions = icsEvent.rrule
    ? (icsEvent.exdates ?? [])
        .map(date => toRecurrenceInstanceKey(date, tz))
        .filter((key): key is string => key !== null)
    : [];
  const recurrenceId = icsEvent.recurrenceId
    ? toRecurrenceInstanceKey(icsEvent.recurrenceId, tz)
    : null;
  const conference = extractConferenceFromDescription(icsEvent.description);
  return {
    id,
    calendarId,
    title: icsEvent.summary || '(No Title)',
    description: icsEvent.description,
    ...(conference ? { conference } : {}),
    start,
    end,
    allDay,
    meta: {
      location: icsEvent.location,
      originalUid: icsEvent.uid,
      categories: icsEvent.categories,
      ...(icsEvent.rrule
        ? { recurring: true, recurrenceRule: icsEvent.rrule }
        : {}),
      ...(recurrenceExceptions.length > 0 ? { recurrenceExceptions } : {}),
      ...(recurrenceId ? { recurrenceId } : {}),
    },
  };
}
