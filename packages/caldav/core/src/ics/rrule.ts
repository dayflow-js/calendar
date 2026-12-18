import { iterateRecurrenceDates } from '@dayflow/core';
import { Temporal } from 'temporal-polyfill';

// ─── RRULE parsing ────────────────────────────────────────────────────────────

const DAY_MAP: Record<string, number> = {
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
  SU: 7,
};

export type RRuleFreq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export type ParsedRRule = {
  freq: RRuleFreq;
  /** Recurrence interval (default: 1). */
  interval: number;
  /** Inclusive termination date. */
  until?: Temporal.PlainDate;
  /** Maximum number of occurrences. */
  count?: number;
  /** ISO day-of-week values for BYDAY (1=MO … 7=SU). */
  byDay?: number[];
};

export type RRuleExpansionOptions = {
  /**
   * Recurrence dates to exclude from the generated set. Values should already
   * be parsed from EXDATE properties.
   */
  excludeDates?: Array<
    Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime
  >;
  /**
   * Extra recurrence dates from RDATE properties. Dates inside the requested
   * range are added to the generated set.
   */
  includeDates?: Array<
    Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime
  >;
};

function parsePositiveInteger(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number.parseInt(value, 10);
  return parsed > 0 ? parsed : null;
}

/**
 * Parse an iCalendar RRULE string into structured components.
 *
 * Only the properties relevant to basic expansion are parsed.
 * Complex modifiers (BYHOUR, BYMINUTE, BYSETPOS, negative BYDAY offsets, etc.)
 * are silently ignored.
 *
 * Returns null for unsupported or malformed RRULE values.
 */
export function parseRRule(rrule: string): ParsedRRule | null {
  const parts: Record<string, string> = {};
  for (const segment of rrule.split(';')) {
    const eq = segment.indexOf('=');
    if (eq === -1) continue;
    parts[segment.slice(0, eq).toUpperCase()] = segment.slice(eq + 1);
  }

  const freq = parts['FREQ']?.toUpperCase() as RRuleFreq | undefined;
  if (!freq || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) {
    return null;
  }

  const interval = parsePositiveInteger(parts['INTERVAL'] ?? '1');
  if (!interval) return null;

  let until: Temporal.PlainDate | undefined;
  if (parts['UNTIL']) {
    const raw = parts['UNTIL'].replace(/T.*$/, ''); // strip time component
    try {
      until = Temporal.PlainDate.from(
        `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
      );
    } catch {
      // ignore malformed UNTIL
    }
  }

  const parsedCount = parts['COUNT']
    ? parsePositiveInteger(parts['COUNT'])
    : undefined;
  if (parts['COUNT'] && !parsedCount) return null;
  const count = parsedCount ?? undefined;

  let byDay: number[] | undefined;
  if (parts['BYDAY']) {
    const days = parts['BYDAY']
      .split(',')
      .map(d => DAY_MAP[d.replaceAll(/[+\-\d]/g, '').toUpperCase()])
      .filter((d): d is number => d !== undefined);
    if (days.length > 0) byDay = days;
  }

  return { freq, interval, until, count, byDay };
}

// ─── RRULE expansion ──────────────────────────────────────────────────────────

/**
 * Shift `dtstart` to a given `targetDate`, preserving the original time and timezone.
 *
 * e.g. if dtstart is 2025-01-01T10:00:00[America/New_York] and targetDate is 2025-01-08,
 *      returns  2025-01-08T10:00:00[America/New_York].
 */
function shiftDate(
  dtstart: Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime,
  targetDate: Temporal.PlainDate
): Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime {
  if (!('hour' in dtstart)) {
    return targetDate; // PlainDate — no time component to carry over
  }

  if ('timeZoneId' in dtstart) {
    const zdt = dtstart as Temporal.ZonedDateTime;
    return Temporal.ZonedDateTime.from({
      year: targetDate.year,
      month: targetDate.month,
      day: targetDate.day,
      hour: zdt.hour,
      minute: zdt.minute,
      second: zdt.second,
      timeZone: zdt.timeZoneId,
    });
  }

  // PlainDateTime
  const pdt = dtstart as Temporal.PlainDateTime;
  return Temporal.PlainDateTime.from({
    year: targetDate.year,
    month: targetDate.month,
    day: targetDate.day,
    hour: pdt.hour,
    minute: pdt.minute,
    second: pdt.second,
  });
}

function toPlainDate(
  value: Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime
): Temporal.PlainDate {
  return 'toPlainDate' in value
    ? (value as Temporal.PlainDateTime | Temporal.ZonedDateTime).toPlainDate()
    : (value as Temporal.PlainDate);
}

function recurrenceKey(
  value: Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime
): string {
  if (!('hour' in value)) {
    return value.toString();
  }
  if ('timeZoneId' in value) {
    const zdt = value as Temporal.ZonedDateTime;
    return `${zdt.toInstant().toString()}@${zdt.timeZoneId}`;
  }
  return value.toString();
}

function isWithinRange(
  value: Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime,
  rangeStart: Temporal.PlainDate,
  rangeEnd: Temporal.PlainDate
): boolean {
  const date = toPlainDate(value);
  return (
    Temporal.PlainDate.compare(date, rangeStart) >= 0 &&
    Temporal.PlainDate.compare(date, rangeEnd) < 0
  );
}

/**
 * Expand a recurring event into occurrence dates within a range.
 *
 * Uses the recurrence engine of @dayflow/core: FREQ=DAILY|WEEKLY|MONTHLY|YEARLY
 * with INTERVAL, COUNT, UNTIL, BYDAY (including ordinals such as 3TH or -1FR),
 * BYMONTHDAY, BYMONTH, BYSETPOS and WKST. Every occurrence keeps the time of
 * DTSTART; BYHOUR, BYMINUTE and BYSECOND are ignored. DTSTART is only an
 * occurrence when it matches the rule.
 *
 * @param rrule      Raw RRULE string from iCal (e.g. "FREQ=WEEKLY;BYDAY=MO,WE,FR")
 * @param dtstart    Event start date (PlainDate for all-day, PlainDateTime/ZonedDateTime for timed)
 * @param rangeStart Inclusive start of the visible range (PlainDate)
 * @param rangeEnd   Exclusive end of the visible range (PlainDate)
 * @returns Array of occurrence start dates within the range. Empty if RRULE is unsupported.
 */
export function expandRRule(
  rrule: string,
  dtstart: Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime,
  rangeStart: Temporal.PlainDate,
  rangeEnd: Temporal.PlainDate,
  options: RRuleExpansionOptions = {}
): Array<Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime> {
  const parsed = parseRRule(rrule);
  if (!parsed) return [];

  const results: Array<
    Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime
  > = [];
  const excluded = new Set((options.excludeDates ?? []).map(recurrenceKey));
  const excludedDays = new Set(
    (options.excludeDates ?? [])
      .filter(value => !('hour' in value))
      .map(value => (value as Temporal.PlainDate).toString())
  );
  const seen = new Set<string>();

  for (const date of iterateRecurrenceDates(rrule, dtstart, {
    includeStart: false,
    from: rangeStart,
  })) {
    if (Temporal.PlainDate.compare(date, rangeEnd) >= 0) break;
    if (Temporal.PlainDate.compare(date, rangeStart) < 0) continue;

    // Reconstruct occurrence with the same time/timezone as dtstart
    const shifted = shiftDate(dtstart, date);
    const key = recurrenceKey(shifted);
    if (
      !excluded.has(key) &&
      !excludedDays.has(date.toString()) &&
      !seen.has(key)
    ) {
      results.push(shifted);
      seen.add(key);
    }
  }

  for (const included of options.includeDates ?? []) {
    const key = recurrenceKey(included);
    const dayKey = toPlainDate(included).toString();
    if (
      !excluded.has(key) &&
      !excludedDays.has(dayKey) &&
      !seen.has(key) &&
      isWithinRange(included, rangeStart, rangeEnd)
    ) {
      results.push(included);
      seen.add(key);
    }
  }

  return results.toSorted((left, right) =>
    Temporal.PlainDate.compare(toPlainDate(left), toPlainDate(right))
  );
}
