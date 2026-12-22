/**
 * ICS (RFC 5545) building blocks shared by the .ics import/export in core and
 * by @dayflow/caldav: content lines, text values and DATE/DATE-TIME values.
 * Nothing here knows about DayFlow events.
 */

import { Temporal } from 'temporal-polyfill';

import {
  isPlainDate,
  isPlainDateTime,
  isZonedDateTime,
} from '@/utils/temporalTypeGuards';

import { ICSDateParams } from './types';

type ICSTemporal =
  | Temporal.PlainDate
  | Temporal.PlainDateTime
  | Temporal.ZonedDateTime;

// ============================================================================
// Content lines
// ============================================================================

/** A parsed content line: `NAME;PARAM=value:VALUE`. */
export interface ICSProperty {
  /** Property name, upper case. */
  name: string;
  /** Parameters by upper-case name, surrounding quotes removed. */
  params: Record<string, string>;
  /** Raw value, still escaped. */
  value: string;
}

/** Normalizes line endings, unfolds continuation lines and drops empty lines. */
export function unfoldICSLines(text: string): string[] {
  return text
    .replaceAll(/\r\n|\r/g, '\n')
    .replaceAll(/\n[ \t]/g, '')
    .split('\n')
    .filter(line => line.length > 0);
}

/**
 * Splits a content line into name, parameters and value. Colons and semicolons
 * inside quoted parameter values (ALTREP="cid:part1") do not end the name part.
 */
export function parseICSProperty(line: string): ICSProperty | null {
  const segments: string[] = [];
  let segmentStart = 0;
  let inQuotes = false;
  let colonIndex = -1;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes && char === ';') {
      segments.push(line.slice(segmentStart, i));
      segmentStart = i + 1;
    } else if (!inQuotes && char === ':') {
      colonIndex = i;
      break;
    }
  }
  if (colonIndex === -1) return null;
  segments.push(line.slice(segmentStart, colonIndex));

  const name = segments[0].trim().toUpperCase();
  if (!name) return null;

  const params: Record<string, string> = {};
  for (const segment of segments.slice(1)) {
    const equalsIndex = segment.indexOf('=');
    if (equalsIndex <= 0) continue;
    const key = segment.slice(0, equalsIndex).trim().toUpperCase();
    params[key] = segment
      .slice(equalsIndex + 1)
      .trim()
      .replace(/^"(.*)"$/, '$1');
  }

  return { name, params, value: line.slice(colonIndex + 1) };
}

/**
 * Returns the content lines of each VEVENT. Lines of components nested in an
 * event (VALARM) are left out: their DESCRIPTION and SUMMARY belong to the
 * reminder, not to the event.
 */
export function extractVEvents(lines: string[]): string[][] {
  const vevents: string[][] = [];
  let currentEventLines: string[] | null = null;
  let nestedDepth = 0;

  for (const line of lines) {
    const upperLine = line.trim().toUpperCase();
    if (upperLine.startsWith('BEGIN:VEVENT')) {
      currentEventLines = [];
      nestedDepth = 0;
      continue;
    }
    if (!currentEventLines) continue;
    if (upperLine.startsWith('BEGIN:')) {
      nestedDepth++;
      continue;
    }
    if (nestedDepth > 0) {
      if (upperLine.startsWith('END:')) nestedDepth--;
      continue;
    }
    if (upperLine.startsWith('END:VEVENT')) {
      vevents.push(currentEventLines);
      currentEventLines = null;
      continue;
    }
    currentEventLines.push(line);
  }

  return vevents;
}

const utf8Length = (char: string): number => {
  const codePoint = char.codePointAt(0) ?? 0;
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint < 0x10000) return 3;
  return 4;
};

/**
 * Folds a content line at 75 octets of UTF-8 (RFC 5545 §3.1), between
 * characters, so that CJK text and emoji are never cut in half.
 */
export function foldLine(line: string): string {
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;
  // Continuation lines start with a space, which counts toward their 75.
  let limit = 75;

  for (const char of line) {
    const size = utf8Length(char);
    if (currentBytes + size > limit) {
      chunks.push(current);
      current = '';
      currentBytes = 0;
      limit = 74;
    }
    current += char;
    currentBytes += size;
  }
  chunks.push(current);

  return chunks.join('\r\n ');
}

/** Quotes a parameter value that contains `:`, `;` or `,` (RFC 5545 §3.2). */
const formatParamValue = (value: string): string =>
  /[:;,]/.test(value) && !/^".*"$/.test(value) ? `"${value}"` : value;

/** Builds a folded content line. The value must already be escaped. */
export function formatProperty(
  name: string,
  value: string,
  params?: Record<string, string>
): string {
  let line = name;
  if (params) {
    for (const [key, paramValue] of Object.entries(params)) {
      line += `;${key}=${formatParamValue(paramValue)}`;
    }
  }
  return foldLine(`${line}:${value}`);
}

// ============================================================================
// Text values
// ============================================================================

export function escapeICSValue(value: string): string {
  if (!value) return '';
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll(';', '\\;')
    .replaceAll(',', '\\,')
    .replaceAll(/\r\n|\r|\n/g, '\\n');
}

export function unescapeICSValue(value: string): string {
  if (!value) return '';
  // One pass: in "C:\\new" the "\\" is an escaped backslash, not the start of "\n".
  return value.replaceAll(/\\([\\;,nN])/g, (_, char: string) =>
    char === 'n' || char === 'N' ? '\n' : char
  );
}

/** Splits a TEXT list (CATEGORIES) at unescaped commas and unescapes each item. */
export function parseICSTextList(value: string): string[] {
  const items: string[] = [];
  let current = '';
  let escaped = false;

  for (const char of value) {
    if (escaped) {
      current += `\\${char}`;
      escaped = false;
    } else if (char === '\\') {
      escaped = true;
    } else if (char === ',') {
      items.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  if (escaped) current += '\\';
  items.push(current);

  return items.map(item => unescapeICSValue(item).trim()).filter(Boolean);
}

// ============================================================================
// Date and time values
// ============================================================================

export function pad2(num: number | string): string {
  return String(num).padStart(2, '0');
}

const formatDatePart = (value: { year: number; month: number; day: number }) =>
  `${String(value.year).padStart(4, '0')}${pad2(value.month)}${pad2(value.day)}`;

const formatTimePart = (value: {
  hour: number;
  minute: number;
  second: number;
}) => `T${pad2(value.hour)}${pad2(value.minute)}${pad2(value.second)}`;

/**
 * Parses an ICS DATE or DATE-TIME value.
 *
 * - DATE → PlainDate
 * - DATE-TIME in UTC (`Z`) → ZonedDateTime in `defaultTimeZone` (or the
 *   system zone)
 * - DATE-TIME with an IANA TZID → ZonedDateTime in that zone
 * - floating DATE-TIME, or a TZID that is not an IANA zone (Outlook's
 *   "Eastern Standard Time") → PlainDateTime
 */
export function parseICSDate(
  dateStr: string,
  params?: ICSDateParams,
  defaultTimeZone?: string
): ICSTemporal {
  const cleanStr = dateStr.trim();
  const ICS_DATE_REGEX = /^(\d{4})(\d{2})(\d{2})$/;
  const ICS_DATETIME_REGEX =
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/i;

  if (params?.value === 'DATE' || ICS_DATE_REGEX.test(cleanStr)) {
    const match = cleanStr.match(ICS_DATE_REGEX);
    if (match) {
      return Temporal.PlainDate.from({
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
      });
    }
  }

  const match = cleanStr.match(ICS_DATETIME_REGEX);
  if (!match) throw new Error(`Invalid ICS date format: ${dateStr}`);

  if (match[7]) {
    return Temporal.Instant.from(
      `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`
    ).toZonedDateTimeISO(defaultTimeZone || Temporal.Now.timeZoneId());
  }

  const dateTime = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6]),
  };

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

  return Temporal.PlainDateTime.from(dateTime);
}

export interface ICSDateFormatOptions {
  /**
   * Write a ZonedDateTime in an IANA zone as its wall-clock time with TZID
   * instead of converting it to UTC. Recurring events need this to keep their
   * local time across DST changes.
   */
  preserveTimeZone?: boolean;
}

/**
 * Formats a Temporal value as an ICS DATE or DATE-TIME value.
 *
 * - PlainDate, or `allDay` → `VALUE=DATE:YYYYMMDD`
 * - PlainDateTime → floating `YYYYMMDDTHHMMSS`
 * - ZonedDateTime → `YYYYMMDDTHHMMSSZ` in UTC, or with `preserveTimeZone`
 *   `TZID=<zone>:YYYYMMDDTHHMMSS` when the zone is an IANA name
 */
export function formatICSDate(
  temporal: ICSTemporal,
  allDay: boolean = false,
  options: ICSDateFormatOptions = {}
): { value: string; params?: Record<string, string> } {
  if (allDay || isPlainDate(temporal)) {
    const date = isPlainDate(temporal) ? temporal : temporal.toPlainDate();
    return { value: formatDatePart(date), params: { VALUE: 'DATE' } };
  }

  if (isZonedDateTime(temporal)) {
    if (
      options.preserveTimeZone &&
      temporal.timeZoneId !== 'UTC' &&
      temporal.timeZoneId.includes('/')
    ) {
      return {
        value: `${formatDatePart(temporal)}${formatTimePart(temporal)}`,
        params: { TZID: temporal.timeZoneId },
      };
    }
    const utc = temporal.toInstant().toZonedDateTimeISO('UTC');
    return { value: `${formatDatePart(utc)}${formatTimePart(utc)}Z` };
  }

  if (isPlainDateTime(temporal)) {
    return { value: `${formatDatePart(temporal)}${formatTimePart(temporal)}` };
  }

  throw new Error('Unsupported Temporal type');
}

/** Formats a Date as a UTC DATE-TIME value, as DTSTAMP needs. */
export function formatDateToICSTimestamp(date: Date): string {
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;
}
