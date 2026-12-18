import {
  escapeICSValue,
  formatDateToICSTimestamp,
  formatICSDate,
  formatProperty,
} from '@dayflow/core';
import type { Temporal } from 'temporal-polyfill';

import type { ICalPropertyParams } from './types';

// ─── Temporal → iCal date string ─────────────────────────────────────────────

/**
 * Convert a Temporal date/time value to an iCal property value+params pair.
 *
 * All-day (PlainDate)       → VALUE=DATE:YYYYMMDD
 * Floating (PlainDateTime)  → YYYYMMDDTHHMMSS
 * Zoned in an IANA zone     → TZID=...:YYYYMMDDTHHMMSS
 * Other ZonedDateTime (UTC) → YYYYMMDDTHHMMSSZ
 */
export function formatICalDate(
  dt: Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime
): { value: string; params: ICalPropertyParams } {
  const { value, params = {} } = formatICSDate(dt, false, {
    preserveTimeZone: true,
  });
  return { value, params };
}

// ─── Public API ──────────────────────────────────────────────────────────────

export type VEventFields = {
  uid: string;
  summary: string;
  description?: string;
  location?: string;
  dtstart: Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime;
  dtend: Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime;
};

/**
 * Serialize a VEVENT to a complete VCALENDAR string (CRLF line endings).
 * The output is suitable for PUT to a CalDAV server.
 */
export function toICalendar(fields: VEventFields): string {
  const start = formatICalDate(fields.dtstart);
  const end = formatICalDate(fields.dtend);

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    formatProperty('VERSION', '2.0'),
    formatProperty('PRODID', '-//DayFlow//CalDAV//EN'),
    'BEGIN:VEVENT',
    formatProperty('UID', fields.uid),
    formatProperty('DTSTAMP', formatDateToICSTimestamp(new Date())),
    formatProperty('SUMMARY', escapeICSValue(fields.summary)),
    formatProperty('DTSTART', start.value, start.params),
    formatProperty('DTEND', end.value, end.params),
  ];

  if (fields.description) {
    lines.push(
      formatProperty('DESCRIPTION', escapeICSValue(fields.description))
    );
  }
  if (fields.location) {
    lines.push(formatProperty('LOCATION', escapeICSValue(fields.location)));
  }

  lines.push('END:VEVENT', 'END:VCALENDAR');

  return lines.join('\r\n') + '\r\n';
}
