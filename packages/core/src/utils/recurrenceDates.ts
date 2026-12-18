/**
 * The dates of a recurring series (RFC 5545 RRULE), one per occurrence.
 *
 * Supported: FREQ=DAILY|WEEKLY|MONTHLY|YEARLY with INTERVAL, COUNT, UNTIL,
 * BYDAY (with ordinals such as 3TH or -1FR in monthly and yearly rules),
 * BYMONTHDAY (negative values count from the end of the month), BYMONTH,
 * BYSETPOS and WKST. Rule parts that pick times within a day (BYHOUR,
 * BYMINUTE, BYSECOND) and BYWEEKNO / BYYEARDAY are ignored: every occurrence
 * starts at the time of DTSTART.
 */

import { Temporal } from 'temporal-polyfill';

import { isPlainDate, isZonedDateTime } from '@/utils/temporalTypeGuards';

type SeriesStart =
  | Temporal.PlainDate
  | Temporal.PlainDateTime
  | Temporal.ZonedDateTime;

type Frequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

interface ByDay {
  /** ISO weekday, 1 = Monday … 7 = Sunday. */
  weekday: number;
  /** 3 for the third, -1 for the last; absent for every such weekday. */
  ordinal?: number;
}

interface DateRule {
  frequency: Frequency;
  interval: number;
  count?: number;
  /** Last day an occurrence may fall on. */
  until?: Temporal.PlainDate;
  byDay: ByDay[];
  byMonthDay: number[];
  byMonth: number[];
  bySetPos: number[];
  weekStart: number;
}

export interface RecurrenceDateOptions {
  /**
   * Count DTSTART as the first occurrence even when it does not match the rule
   * (RFC 5545). Defaults to true.
   */
  includeStart?: boolean;
  /**
   * Dates before this day are not needed. Series without COUNT then skip the
   * periods before it instead of walking them; some earlier dates may still be
   * returned.
   */
  from?: Temporal.PlainDate;
}

const WEEKDAYS: Record<string, number> = {
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
  SU: 7,
};

const FREQUENCIES = new Set<Frequency>([
  'DAILY',
  'WEEKLY',
  'MONTHLY',
  'YEARLY',
]);

/** Periods (days, weeks, months or years) walked at most per call. */
const MAX_PERIODS = 20_000;

const toPlainDate = (value: SeriesStart): Temporal.PlainDate =>
  isPlainDate(value) ? value : value.toPlainDate();

const parseIntegerList = (value: string, min: number, max: number) =>
  value
    .split(',')
    .map(item => Number(item.trim()))
    .filter(
      item =>
        Number.isInteger(item) &&
        item !== 0 &&
        Math.abs(item) >= min &&
        Math.abs(item) <= max
    );

const parseByDay = (value: string): ByDay[] =>
  value.split(',').flatMap(item => {
    const match = item
      .trim()
      .toUpperCase()
      .match(/^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/);
    if (!match) return [];
    const ordinal = match[1] ? Number(match[1]) : undefined;
    if (ordinal === 0) return [];
    return [{ weekday: WEEKDAYS[match[2]], ordinal }];
  });

/**
 * Last day of a series that ends at UNTIL. Timed series with a time zone write
 * UNTIL in UTC (RFC 5545), so it is read in the zone of the series: the end of
 * Nov 1 in New York is already Nov 2 in UTC.
 */
export const getRecurrenceUntilDate = (
  value: string,
  start: SeriesStart
): Temporal.PlainDate | null => {
  const match = value
    .trim()
    .match(/^(\d{4})-?(\d{2})-?(\d{2})(?:T(\d{2}):?(\d{2}):?(\d{2})(Z)?)?/i);
  if (!match) return null;

  try {
    const date = Temporal.PlainDate.from(`${match[1]}-${match[2]}-${match[3]}`);
    if (!match[7] || !isZonedDateTime(start)) return date;

    const until = Temporal.Instant.from(
      `${date}T${match[4]}:${match[5]}:${match[6]}Z`
    ).toZonedDateTimeISO(start.timeZoneId);
    // The occurrence of that day only counts when it starts by then.
    const isBeforeStart =
      Temporal.PlainTime.compare(until.toPlainTime(), start.toPlainTime()) < 0;
    return until.toPlainDate().subtract({ days: isBeforeStart ? 1 : 0 });
  } catch {
    return null;
  }
};

const parseDateRule = (rule: string, start: SeriesStart): DateRule | null => {
  const parts = new Map<string, string>();
  for (const part of rule
    .trim()
    .replace(/^RRULE:/i, '')
    .split(';')) {
    const separator = part.indexOf('=');
    if (separator > 0) {
      parts.set(
        part.slice(0, separator).trim().toUpperCase(),
        part.slice(separator + 1).trim()
      );
    }
  }

  const frequency = parts.get('FREQ')?.toUpperCase() as Frequency | undefined;
  if (!frequency || !FREQUENCIES.has(frequency)) return null;

  const interval = Number(parts.get('INTERVAL') ?? '1');
  const count = parts.has('COUNT') ? Number(parts.get('COUNT')) : undefined;
  const untilValue = parts.get('UNTIL');

  return {
    frequency,
    interval: Number.isInteger(interval) && interval > 0 ? interval : 1,
    count:
      count !== undefined && Number.isInteger(count) && count > 0
        ? count
        : undefined,
    until: untilValue
      ? (getRecurrenceUntilDate(untilValue, start) ?? undefined)
      : undefined,
    byDay: parseByDay(parts.get('BYDAY') ?? ''),
    byMonthDay: parseIntegerList(parts.get('BYMONTHDAY') ?? '', 1, 31),
    byMonth: parseIntegerList(parts.get('BYMONTH') ?? '', 1, 12).filter(
      month => month > 0
    ),
    bySetPos: parseIntegerList(parts.get('BYSETPOS') ?? '', 1, 366),
    weekStart: WEEKDAYS[parts.get('WKST')?.toUpperCase() ?? ''] ?? 1,
  };
};

const getWeekStart = (date: Temporal.PlainDate, weekStart: number) =>
  date.subtract({ days: (date.dayOfWeek - weekStart + 7) % 7 });

/** Every day of `month` that falls on `weekday`, in order. */
const getWeekdaysInMonth = (
  month: Temporal.PlainYearMonth,
  weekday: number
) => {
  const first = month.toPlainDate({ day: 1 });
  const dates: Temporal.PlainDate[] = [];
  for (
    let date = first.add({ days: (weekday - first.dayOfWeek + 7) % 7 });
    date.month === first.month;
    date = date.add({ weeks: 1 })
  ) {
    dates.push(date);
  }
  return dates;
};

/** Every day of `year` that falls on `weekday`, in order. */
const getWeekdaysInYear = (year: number, weekday: number) => {
  const first = Temporal.PlainDate.from({ year, month: 1, day: 1 });
  const dates: Temporal.PlainDate[] = [];
  for (
    let date = first.add({ days: (weekday - first.dayOfWeek + 7) % 7 });
    date.year === year;
    date = date.add({ weeks: 1 })
  ) {
    dates.push(date);
  }
  return dates;
};

/** Picks the nth item (1-based, negative from the end). */
const pickOrdinal = <T>(items: T[], ordinal: number): T[] => {
  const item = items[ordinal > 0 ? ordinal - 1 : items.length + ordinal];
  return item === undefined ? [] : [item];
};

const matchesWeekday = (date: Temporal.PlainDate, byDay: ByDay[]) =>
  byDay.length === 0 || byDay.some(day => day.weekday === date.dayOfWeek);

const matchesMonthDay = (date: Temporal.PlainDate, byMonthDay: number[]) =>
  byMonthDay.length === 0 ||
  byMonthDay.some(
    day => (day > 0 ? day : date.daysInMonth + day + 1) === date.day
  );

/** The dates a monthly (or yearly with BYMONTH) rule picks in one month. */
const getMonthDates = (
  month: Temporal.PlainYearMonth,
  rule: DateRule,
  startDay: number
): Temporal.PlainDate[] => {
  if (rule.byMonthDay.length > 0) {
    return rule.byMonthDay
      .map(day => (day > 0 ? day : month.daysInMonth + day + 1))
      .filter(day => day >= 1 && day <= month.daysInMonth)
      .map(day => month.toPlainDate({ day }))
      .filter(date => matchesWeekday(date, rule.byDay));
  }
  if (rule.byDay.length > 0) {
    return rule.byDay.flatMap(({ weekday, ordinal }) => {
      const dates = getWeekdaysInMonth(month, weekday);
      return ordinal === undefined ? dates : pickOrdinal(dates, ordinal);
    });
  }
  // Without BYxxx the series keeps the day of DTSTART and skips months that
  // do not have it (the 31st, February 29).
  return startDay <= month.daysInMonth
    ? [month.toPlainDate({ day: startDay })]
    : [];
};

/** The candidate dates of the period `index` (0 holds DTSTART). */
const getPeriodDates = (
  rule: DateRule,
  start: Temporal.PlainDate,
  index: number
): Temporal.PlainDate[] => {
  const step = index * rule.interval;
  let dates: Temporal.PlainDate[];

  switch (rule.frequency) {
    case 'DAILY': {
      const date = start.add({ days: step });
      dates =
        matchesWeekday(date, rule.byDay) &&
        matchesMonthDay(date, rule.byMonthDay)
          ? [date]
          : [];
      break;
    }
    case 'WEEKLY': {
      const weekStart = getWeekStart(start, rule.weekStart).add({
        weeks: step,
      });
      const weekdays =
        rule.byDay.length > 0
          ? rule.byDay.map(day => day.weekday)
          : [start.dayOfWeek];
      dates = weekdays.map(weekday =>
        weekStart.add({ days: (weekday - rule.weekStart + 7) % 7 })
      );
      break;
    }
    case 'MONTHLY': {
      const month = start.toPlainYearMonth().add({ months: step });
      dates =
        rule.byMonth.length === 0 || rule.byMonth.includes(month.month)
          ? getMonthDates(month, rule, start.day)
          : [];
      break;
    }
    default: {
      // YEARLY
      const year = start.year + step;
      if (rule.byMonth.length > 0 || rule.byMonthDay.length > 0) {
        const months =
          rule.byMonth.length > 0
            ? rule.byMonth
            : Array.from({ length: 12 }, (_, month) => month + 1);
        dates = months.flatMap(month =>
          getMonthDates(
            Temporal.PlainYearMonth.from({ year, month }),
            rule,
            start.day
          )
        );
      } else if (rule.byDay.length > 0) {
        // BYDAY alone in a yearly rule counts weekdays through the year.
        dates = rule.byDay.flatMap(({ weekday, ordinal }) => {
          const all = getWeekdaysInYear(year, weekday);
          return ordinal === undefined ? all : pickOrdinal(all, ordinal);
        });
      } else {
        const month = Temporal.PlainYearMonth.from({
          year,
          month: start.month,
        });
        dates =
          start.day <= month.daysInMonth
            ? [month.toPlainDate({ day: start.day })]
            : [];
      }
      break;
    }
  }

  if (rule.byMonth.length > 0 && rule.frequency !== 'MONTHLY') {
    dates = dates.filter(date => rule.byMonth.includes(date.month));
  }

  const sorted = [
    ...new Map(dates.map(date => [date.toString(), date])).values(),
  ].toSorted(Temporal.PlainDate.compare);
  if (rule.bySetPos.length === 0) return sorted;
  return rule.bySetPos
    .flatMap(position => pickOrdinal(sorted, position))
    .toSorted(Temporal.PlainDate.compare);
};

/** Index of a period that ends before `date`, for skipping ahead. */
const getPeriodIndexBefore = (
  rule: DateRule,
  start: Temporal.PlainDate,
  date: Temporal.PlainDate
): number => {
  if (Temporal.PlainDate.compare(date, start) <= 0) return 0;
  let units: number;
  switch (rule.frequency) {
    case 'DAILY':
      units = start.until(date, { largestUnit: 'days' }).days;
      break;
    case 'WEEKLY':
      units = Math.floor(
        getWeekStart(start, rule.weekStart).until(date, { largestUnit: 'days' })
          .days / 7
      );
      break;
    case 'MONTHLY':
      units = start
        .toPlainYearMonth()
        .until(date.toPlainYearMonth(), { largestUnit: 'months' }).months;
      break;
    default:
      // YEARLY
      units = date.year - start.year;
  }
  return Math.max(0, Math.floor(units / rule.interval) - 1);
};

/**
 * Yields the date of each occurrence of a series in order, as far as the
 * rule's COUNT and UNTIL allow. The caller stops reading when it has enough;
 * a series without an end runs for 20,000 periods.
 *
 * @param rule  RRULE value, e.g. "FREQ=MONTHLY;BYDAY=3TH"
 * @param start DTSTART of the series
 * @param options Whether DTSTART counts, and where the caller's range starts
 * @yields The date of each occurrence, earliest first
 */
export function* iterateRecurrenceDates(
  rule: string,
  start: SeriesStart,
  options: RecurrenceDateOptions = {}
): Generator<Temporal.PlainDate> {
  const parsed = parseDateRule(rule, start);
  if (!parsed) return;

  const startDate = toPlainDate(start);
  const includeStart = options.includeStart ?? true;
  let count = 0;
  const isPastEnd = (date: Temporal.PlainDate) =>
    (parsed.count !== undefined && count >= parsed.count) ||
    (parsed.until !== undefined &&
      Temporal.PlainDate.compare(date, parsed.until) > 0);

  if (includeStart) {
    if (isPastEnd(startDate)) return;
    count++;
    yield startDate;
  }

  // COUNT needs every earlier occurrence, so only open-ended or UNTIL series skip ahead.
  const firstPeriod =
    options.from && parsed.count === undefined
      ? getPeriodIndexBefore(parsed, startDate, options.from)
      : 0;

  for (let index = firstPeriod; index < firstPeriod + MAX_PERIODS; index++) {
    for (const date of getPeriodDates(parsed, startDate, index)) {
      const order = Temporal.PlainDate.compare(date, startDate);
      if (order < 0 || (order === 0 && includeStart)) continue;
      if (isPastEnd(date)) return;
      count++;
      yield date;
    }
  }
}
