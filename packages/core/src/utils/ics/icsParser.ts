/**
 * ICS Parser
 *
 * Parses iCalendar (.ics) format into DayFlow Event objects.
 * Supports standard RFC 5545 VEVENT components.
 */

import { Event } from '@/types/event';

import { extractVEvents, unfoldICSLines } from './primitives';
import { ICSImportOptions, ICSImportResult } from './types';
import { parseVEventLines, convertToDayFlowEvent } from './utils';

const addRecurrenceExceptions = (
  event: Event,
  cancelledOccurrences: Map<string, string[]>
): Event => {
  const uid = event.meta?.originalUid;
  const cancelled =
    typeof uid === 'string' && event.meta?.recurrenceRule
      ? cancelledOccurrences.get(uid)
      : undefined;
  if (!cancelled) return event;

  const exceptions = Array.isArray(event.meta?.recurrenceExceptions)
    ? (event.meta.recurrenceExceptions as string[])
    : [];
  return {
    ...event,
    meta: {
      ...event.meta,
      recurrenceExceptions: [...new Set([...exceptions, ...cancelled])],
    },
  };
};

/**
 * Main function to parse ICS content string
 *
 * @param icsContent - Raw string content of the .ics file
 * @param options - Import options
 * @returns Result object containing success flag, events, and errors
 */
export function parseICS(
  icsContent: string,
  options: ICSImportOptions = {}
): ICSImportResult {
  const result: ICSImportResult = {
    success: false,
    events: [],
    errors: [],
    totalParsed: 0,
    totalImported: 0,
  };

  try {
    // 1. Normalize line endings and unfold continuation lines
    const lines = unfoldICSLines(icsContent);

    // 2. Extract VEVENT blocks
    const vevents = extractVEvents(lines);
    result.totalParsed = vevents.length;

    // 3. Parse each VEVENT. Cancelled events are left out; a cancelled
    // occurrence of a series is removed from the series instead.
    const cancelledOccurrences = new Map<string, string[]>();
    vevents.forEach((veventLines, index) => {
      try {
        const icsEvent = parseVEventLines(veventLines);
        const dayflowEvent = convertToDayFlowEvent(icsEvent, options);
        if (icsEvent.status === 'CANCELLED') {
          const recurrenceId = dayflowEvent.meta?.recurrenceId;
          if (typeof recurrenceId === 'string') {
            cancelledOccurrences.set(icsEvent.uid, [
              ...(cancelledOccurrences.get(icsEvent.uid) ?? []),
              recurrenceId,
            ]);
          }
          return;
        }
        result.events.push(dayflowEvent);
      } catch (e: unknown) {
        result.errors.push({
          line: 0,
          message: e instanceof Error ? e.message : 'Unknown parsing error',
          eventUid: `index-${index}`,
        });
      }
    });

    result.events = result.events.map(event =>
      addRecurrenceExceptions(event, cancelledOccurrences)
    );

    result.success = result.errors.length === 0;
    result.totalImported = result.events.length;
  } catch (e: unknown) {
    result.errors.push({
      message: `Fatal parsing error: ${e instanceof Error ? e.message : 'Unknown error'}`,
    });
  }

  return result;
}
