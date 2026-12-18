import { useMemo } from 'preact/hooks';

import type { Event } from '@/types';
import { expandRecurringEvents } from '@/utils/recurrence';

/**
 * Events to display in a range: each recurring series becomes one event per
 * occurrence in the range. Editing, dragging and the detail panel keep using
 * the stored events; an occurrence links to its series through
 * `_recurrenceMasterId` and the part of its id before `::`.
 */
export const useExpandedEvents = (
  events: Event[],
  rangeStart: Date,
  rangeEnd: Date,
  timeZone?: string
): Event[] => {
  const startMs = rangeStart.getTime();
  const endMs = rangeEnd.getTime();
  return useMemo(
    () =>
      expandRecurringEvents(
        events,
        new Date(startMs),
        new Date(endMs),
        timeZone
      ),
    [events, startMs, endMs, timeZone]
  );
};
