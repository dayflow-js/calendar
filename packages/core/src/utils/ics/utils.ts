import { Temporal } from 'temporal-polyfill';

import { Event } from '@/types/event';
import { extractConferenceFromDescription } from '@/utils/meetingUtils';
import { getEventRecurrenceRule } from '@/utils/recurrence';
import { isPlainDate, isPlainDateTime } from '@/utils/temporalTypeGuards';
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
import { ICSVEvent, ICSImportOptions } from './types';

export * from './primitives';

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
  if (rule) lines.push(formatProperty('RRULE', rule));
  lines.push('END:VEVENT');
  return lines;
}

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
