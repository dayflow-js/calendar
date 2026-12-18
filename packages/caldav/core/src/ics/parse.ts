import {
  extractVEvents,
  parseICSDate,
  parseICSProperty,
  parseICSTextList,
  unescapeICSValue,
  unfoldICSLines,
} from '@dayflow/core';
import type { Temporal } from 'temporal-polyfill';

import type { ICalProperty, ParsedVEvent } from './types';

function parseInteger(value: string): number | undefined {
  if (!/^-?\d+$/.test(value.trim())) return undefined;
  return Number.parseInt(value.trim(), 10);
}

// ─── VEVENT block parsing ────────────────────────────────────────────────────

function parseVEventBlock(lines: string[]): ParsedVEvent {
  const vevent: ParsedVEvent = {};

  for (const line of lines) {
    const prop = parseICSProperty(line);
    if (!prop) continue;

    const { name, params, value } = prop;

    switch (name) {
      case 'UID':
        vevent.uid = value.trim();
        break;
      case 'SUMMARY':
        vevent.summary = unescapeICSValue(value);
        break;
      case 'DESCRIPTION':
        vevent.description = unescapeICSValue(value);
        break;
      case 'LOCATION':
        vevent.location = unescapeICSValue(value);
        break;
      case 'STATUS':
        vevent.status = value.trim().toUpperCase();
        break;
      case 'TRANSP':
        vevent.transp = value.trim().toUpperCase();
        break;
      case 'URL':
        vevent.url = value.trim();
        break;
      case 'CATEGORIES':
        vevent.categories = [
          ...(vevent.categories ?? []),
          ...parseICSTextList(value),
        ];
        break;
      case 'ORGANIZER':
        vevent.organizer = { value: value.trim(), params };
        break;
      case 'ATTENDEE':
        vevent.attendees = [
          ...(vevent.attendees ?? []),
          { value: value.trim(), params },
        ];
        break;
      case 'DTSTART':
        vevent.dtstart = { value: value.trim(), params };
        break;
      case 'DTEND':
        vevent.dtend = { value: value.trim(), params };
        break;
      case 'RECURRENCE-ID':
        vevent.recurrenceId = { value: value.trim(), params };
        break;
      case 'DURATION':
        vevent.duration = value.trim();
        break;
      case 'RRULE':
        vevent.rrule = value.trim();
        break;
      case 'EXDATE':
        vevent.exdate = [
          ...(vevent.exdate ?? []),
          ...value
            .split(',')
            .map(item => item.trim())
            .filter(Boolean)
            .map(item => ({ value: item, params })),
        ];
        break;
      case 'RDATE':
        vevent.rdate = [
          ...(vevent.rdate ?? []),
          ...value
            .split(',')
            .map(item => item.trim())
            .filter(Boolean)
            .map(item => ({ value: item, params })),
        ];
        break;
      case 'SEQUENCE':
        vevent.sequence = parseInteger(value);
        break;
      case 'CREATED':
        vevent.created = value.trim();
        break;
      case 'LAST-MODIFIED':
        vevent.lastModified = value.trim();
        break;
      default:
        break;
    }
  }

  return vevent;
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Parse a VCALENDAR text and return all VEVENT blocks found within it.
 * Components nested in an event (VALARM) are not read as part of it.
 */
export function parseICalendar(text: string): ParsedVEvent[] {
  return extractVEvents(unfoldICSLines(text)).map(parseVEventBlock);
}

// ─── Date/time parsing ───────────────────────────────────────────────────────

/**
 * Convert an iCalendar DTSTART/DTEND property to a Temporal type.
 *
 * Handles:
 *  - DATE          → PlainDate
 *  - DATE-TIME (Z) → ZonedDateTime in UTC
 *  - DATE-TIME + TZID → ZonedDateTime in named zone
 *  - DATE-TIME (floating), or a TZID that is not an IANA zone → PlainDateTime
 */
export function parseICalDate(
  prop: ICalProperty
): Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime {
  return parseICSDate(
    prop.value,
    {
      value: prop.params.VALUE as 'DATE' | 'DATE-TIME' | undefined,
      tzid: prop.params.TZID,
    },
    'UTC'
  );
}
