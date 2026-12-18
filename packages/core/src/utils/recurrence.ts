import { Temporal } from 'temporal-polyfill';

import type { Event } from '@/types';
import {
  getRecurrenceUntilDate,
  iterateRecurrenceDates,
} from '@/utils/recurrenceDates';
import { isPlainDate, isZonedDateTime } from '@/utils/temporal';
import { temporalToVisualDate } from '@/utils/temporalTypeGuards';

export type RecurrenceFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export type RecurrenceEnd =
  | { type: 'never' }
  | { type: 'on-date'; date: string }
  | { type: 'after'; occurrences: number };

export interface EventRecurrence {
  frequency: RecurrenceFrequency;
  interval: number;
  end: RecurrenceEnd;
  /** RRULE parts not managed by the default editor, such as BYDAY. */
  extraParts: string[];
}

const FREQUENCIES: ReadonlySet<RecurrenceFrequency> = new Set([
  'DAILY',
  'WEEKLY',
  'MONTHLY',
  'YEARLY',
]);

const clampPositiveInteger = (value: number, fallback: number): number => {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(999, Math.max(1, Math.trunc(value)));
};

const toDateInputValue = (value: string): string => {
  const compactDate = value.match(/^(\d{4})(\d{2})(\d{2})/);
  if (compactDate) {
    return `${compactDate[1]}-${compactDate[2]}-${compactDate[3]}`;
  }

  const isoDate = value.match(/^(\d{4}-\d{2}-\d{2})/);
  return isoDate?.[1] ?? '';
};

const getUntilDate = (value: string, start: Event['start']): string =>
  getRecurrenceUntilDate(value, start)?.toString() ?? toDateInputValue(value);

const toRRuleDate = (value: string): string => value.replaceAll('-', '');

export const getEventRecurrenceRule = (event: Event): string | null => {
  const rule = event.meta?.recurrenceRule;
  if (typeof rule !== 'string' || rule.trim() === '') return null;
  return rule.trim().replace(/^RRULE:/i, '');
};

export const parseEventRecurrence = (event: Event): EventRecurrence | null => {
  const rule = getEventRecurrenceRule(event);
  if (!rule) return null;

  let frequency: RecurrenceFrequency | null = null;
  let interval = 1;
  let end: RecurrenceEnd = { type: 'never' };
  const extraParts: string[] = [];

  for (const rawPart of rule.split(';')) {
    const part = rawPart.trim();
    if (!part) continue;
    const separator = part.indexOf('=');
    const key = separator >= 0 ? part.slice(0, separator).toUpperCase() : '';
    const value = separator >= 0 ? part.slice(separator + 1) : '';

    if (
      key === 'FREQ' &&
      FREQUENCIES.has(value.toUpperCase() as RecurrenceFrequency)
    ) {
      frequency = value.toUpperCase() as RecurrenceFrequency;
    } else if (key === 'INTERVAL') {
      interval = clampPositiveInteger(Number(value), 1);
    } else if (key === 'UNTIL') {
      const date = getUntilDate(value, event.start);
      if (date) end = { type: 'on-date', date };
    } else if (key === 'COUNT') {
      end = {
        type: 'after',
        occurrences: clampPositiveInteger(Number(value), 10),
      };
    } else {
      extraParts.push(part);
    }
  }

  if (!frequency) return null;

  return { frequency, interval, end, extraParts };
};

export const serializeEventRecurrence = (
  recurrence: EventRecurrence
): string => {
  const parts = [`FREQ=${recurrence.frequency}`];
  const interval = clampPositiveInteger(recurrence.interval, 1);
  if (interval > 1) parts.push(`INTERVAL=${interval}`);

  if (recurrence.end.type === 'on-date' && recurrence.end.date) {
    parts.push(`UNTIL=${toRRuleDate(recurrence.end.date)}`);
  } else if (recurrence.end.type === 'after') {
    parts.push(`COUNT=${clampPositiveInteger(recurrence.end.occurrences, 10)}`);
  }

  parts.push(...recurrence.extraParts);
  return parts.join(';');
};

export const setEventRecurrence = (
  event: Event,
  recurrence: EventRecurrence | null
): Event => {
  const meta = { ...event.meta };

  if (recurrence) {
    meta.recurring = true;
    meta.recurrenceRule = serializeEventRecurrence(recurrence);
  } else {
    delete meta.recurring;
    delete meta.recurrenceRule;
  }

  return {
    ...event,
    meta: Object.keys(meta).length > 0 ? meta : undefined,
  };
};

type EventTemporal = Event['start'];

const getPlainDate = (value: EventTemporal) =>
  isPlainDate(value) ? value : value.toPlainDate();

/**
 * Identifies one occurrence of a series by its original start: the date of an
 * all-day occurrence, the UTC instant of a zoned one. Used for
 * `meta.recurrenceExceptions` on a series and `meta.recurrenceId` on an event
 * that replaces one of its occurrences.
 */
export const getRecurrenceInstanceKey = (value: EventTemporal): string =>
  isZonedDateTime(value) ? value.toInstant().toString() : value.toString();

const getStringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];

/** Series UID → occurrences replaced by another event (RECURRENCE-ID). */
const getReplacedOccurrences = (events: Event[]): Map<string, Set<string>> => {
  const replaced = new Map<string, Set<string>>();
  for (const event of events) {
    const uid = event.meta?.originalUid;
    const recurrenceId = event.meta?.recurrenceId;
    if (typeof uid !== 'string' || typeof recurrenceId !== 'string') continue;
    const keys = replaced.get(uid) ?? new Set<string>();
    keys.add(recurrenceId);
    replaced.set(uid, keys);
  }
  return replaced;
};

/** Occurrences the series does not show: EXDATE, or replaced by another event. */
const getSkippedOccurrences = (
  event: Event,
  replaced: Map<string, Set<string>>
): Set<string> => {
  const uid = event.meta?.originalUid;
  return new Set([
    ...getStringList(event.meta?.recurrenceExceptions),
    ...(typeof uid === 'string' ? (replaced.get(uid) ?? []) : []),
  ]);
};

const isSkippedOccurrence = (occurrence: Event, skipped: Set<string>) =>
  skipped.size > 0 &&
  (skipped.has(getRecurrenceInstanceKey(occurrence.start)) ||
    // An EXDATE written as a DATE removes that day's occurrence.
    skipped.has(getPlainDate(occurrence.start).toString()));

// Completion is stored on the series master and only applies to its own date.
const getOccurrenceTask = (event: Event): Event['task'] =>
  event.task?.completed
    ? { ...event.task, completed: false, completedAt: undefined }
    : event.task;

const createDayShiftedOccurrence = (event: Event, dayOffset: number): Event => {
  if (dayOffset === 0) return event;

  const start = event.start.add({ days: dayOffset }) as EventTemporal;
  const end = event.end.add({ days: dayOffset }) as EventTemporal;
  const recurrenceKey = getPlainDate(start).toString();
  return {
    ...event,
    id: `${event.id}::repeat-${recurrenceKey}`,
    start,
    end,
    task: getOccurrenceTask(event),
    _recurrenceMasterId: event.id,
    _recurrenceKey: recurrenceKey,
  };
};

// View ranges are "visual" Dates: their local fields are the wall-clock time
// in the calendar's time zone.
const toVisualPlainDate = (date: Date) =>
  Temporal.PlainDate.from({
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
  });

/**
 * Expand recurrence masters into render-only occurrences for a bounded range.
 * Non-recurring events are returned unchanged. The original event remains the
 * canonical series master; generated IDs encode the master ID before `::`.
 */
export const expandRecurringEvents = (
  events: Event[],
  rangeStart: Date,
  rangeEnd: Date,
  timeZone?: string
): Event[] => {
  const expanded: Event[] = [];
  const replaced = getReplacedOccurrences(events);

  for (const event of events) {
    const rule = getEventRecurrenceRule(event);
    if (!rule || !parseEventRecurrence(event)) {
      expanded.push(event);
      continue;
    }
    const skipped = getSkippedOccurrences(event, replaced);
    const masterDate = getPlainDate(event.start);
    // Occurrences that start before the range may still reach into it.
    const lengthInDays = masterDate.until(getPlainDate(event.end), {
      largestUnit: 'days',
    }).days;
    const from = toVisualPlainDate(rangeStart).subtract({
      days: Math.max(0, lengthInDays) + 2,
    });

    for (const date of iterateRecurrenceDates(rule, event.start, { from })) {
      const occurrence = createDayShiftedOccurrence(
        event,
        masterDate.until(date, { largestUnit: 'days' }).days
      );
      const occurrenceStart = temporalToVisualDate(
        occurrence.start,
        timeZone
      ).getTime();
      if (occurrenceStart > rangeEnd.getTime()) break;
      if (isSkippedOccurrence(occurrence, skipped)) continue;

      const occurrenceEnd = temporalToVisualDate(
        occurrence.end,
        timeZone
      ).getTime();
      if (occurrenceEnd >= rangeStart.getTime()) expanded.push(occurrence);
    }
  }

  return expanded;
};
