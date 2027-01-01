import { EventLayoutCalculator } from '@/components/eventLayout';
import { analyzeMultiDayRegularEvent } from '@/components/monthView/util';
import { Event, EventLayout } from '@/types';
import { daysDifference } from '@/utils';
import { createAllDayDisplayComparator } from '@/utils/allDaySort';
import {
  createDateWithHour,
  extractHourFromDate,
  getEventEndHour,
} from '@/utils/helpers';
import {
  dateToZonedDateTime,
  temporalToDate,
  temporalToVisualDate,
} from '@/utils/temporalTypeGuards';

// Filter events for the current day
export const filterDayEvents = (
  events: Event[],
  currentDate: Date,
  currentWeekStart: Date,
  appTimeZone?: string
): Event[] => {
  const dayStart = new Date(currentDate);
  dayStart.setHours(0, 0, 0, 0);

  const dayEnd = new Date(currentDate);
  dayEnd.setHours(23, 59, 59, 999);

  const toDate = (temporal: Event['start']) =>
    appTimeZone
      ? temporalToVisualDate(temporal, appTimeZone)
      : temporalToDate(temporal);

  const filtered = events.filter(event => {
    const eventStart = toDate(event.start);
    const eventEnd = toDate(event.end ?? event.start);

    if (event.allDay) {
      const s = new Date(eventStart);
      s.setHours(0, 0, 0, 0);
      const e = new Date(eventEnd);
      e.setHours(0, 0, 0, 0);
      return s <= dayEnd && e >= dayStart;
    }

    return eventStart < dayEnd && eventEnd > dayStart;
  });

  return filtered.map(event => {
    const eventDate = toDate(event.start);
    const dayDiff = daysDifference(currentWeekStart, eventDate);
    const correctDay = Math.max(0, Math.min(6, dayDiff));

    return {
      ...event,
      day: correctDay,
    };
  });
};

// Normalize events for layout calculation (clamping to current day)
export const normalizeLayoutEvents = (
  currentDayEvents: Event[],
  currentDate: Date,
  appTimeZone?: string
): Event[] => {
  const dayStart = new Date(currentDate);
  dayStart.setHours(0, 0, 0, 0);

  const toVisual = (t: Event['start']) =>
    appTimeZone ? temporalToVisualDate(t, appTimeZone) : temporalToDate(t);

  return currentDayEvents
    .filter(e => !e.allDay)
    .map(event => {
      const multiDaySegs = analyzeMultiDayRegularEvent(
        event,
        currentDate,
        1,
        appTimeZone
      );
      const seg = multiDaySegs.find(s => s.dayIndex === 0);

      if (seg) {
        const segmentEndHour = seg.endHour >= 24 ? 23.99 : seg.endHour;
        const newStart = dateToZonedDateTime(
          createDateWithHour(dayStart, seg.startHour) as Date,
          appTimeZone
        );
        const newEnd = dateToZonedDateTime(
          createDateWithHour(dayStart, segmentEndHour) as Date,
          appTimeZone
        );

        return {
          ...event,
          start: newStart,
          end: newEnd,
          day: 0,
          _originalStartHour: seg.startHour,
          _originalEndHour: seg.endHour,
        };
      }

      const eventStart = toVisual(event.start);
      const eventEnd = toVisual(event.end ?? event.start);

      return {
        ...event,
        start: dateToZonedDateTime(eventStart, appTimeZone),
        end: dateToZonedDateTime(eventEnd, appTimeZone),
        day: 0,
        _originalStartHour: extractHourFromDate(event.start),
        _originalEndHour: getEventEndHour(event),
      };
    });
};

// Organize all-day events into rows
export const organizeAllDayEvents = (
  currentDayEvents: Event[],
  comparator?: (a: Event, b: Event) => number
) => {
  const allDayEvents = currentDayEvents.filter(e => e.allDay);

  if (comparator) {
    allDayEvents.sort(comparator);
  } else {
    // Default: group by calendar (first-seen order), then preserve load order
    const calendarOrder = new Map<string | undefined, number>();
    allDayEvents.forEach(e => {
      if (!calendarOrder.has(e.calendarId))
        calendarOrder.set(e.calendarId, calendarOrder.size);
    });
    allDayEvents.sort(
      createAllDayDisplayComparator(
        allDayEvents,
        (left, right) =>
          (calendarOrder.get(left.calendarId) ?? 0) -
          (calendarOrder.get(right.calendarId) ?? 0)
      )
    );
  }

  const rows: Event[][] = [];
  const eventsWithRow: Array<Event & { row: number }> = [];

  allDayEvents.forEach(event => {
    let rowIndex = 0;
    let placed = false;

    while (!placed) {
      if (rows[rowIndex]) {
        const hasCollision = rows[rowIndex].some(existing => {
          const aStart = temporalToDate(event.start);
          const aEnd = temporalToDate(event.end);
          const bStart = temporalToDate(existing.start);
          const bEnd = temporalToDate(existing.end);
          return aStart <= bEnd && bStart <= aEnd;
        });

        if (hasCollision) {
          rowIndex++;
        } else {
          rows[rowIndex].push(event);
          eventsWithRow.push({ ...event, row: rowIndex });
          placed = true;
        }
      } else {
        rows[rowIndex] = [event];
        eventsWithRow.push({ ...event, row: rowIndex });
        placed = true;
      }
    }
  });

  return eventsWithRow;
};

// Calculate layout for newly created events
export const calculateNewEventLayout = (
  targetDay: number,
  startHour: number,
  endHour: number,
  currentDate: Date,
  layoutEvents: Event[],
  appTimeZone?: string
): EventLayout | null => {
  const startDate = new Date(currentDate);
  const endDate = new Date(currentDate);
  startDate.setHours(Math.floor(startHour), (startHour % 1) * 60, 0, 0);
  endDate.setHours(Math.floor(endHour), (endHour % 1) * 60, 0, 0);

  const tempEvent: Event = {
    id: '-1',
    title: 'Temp',
    day: 0,
    start: dateToZonedDateTime(startDate, appTimeZone),
    end: dateToZonedDateTime(endDate, appTimeZone),
    calendarId: 'blue',
    allDay: false,
  };

  const dayEvents = [...layoutEvents, tempEvent];
  const tempLayouts = EventLayoutCalculator.calculateDayEventLayouts(
    dayEvents,
    { viewType: 'day' }
  );
  return tempLayouts.get('-1') || null;
};

// Calculate drag layout
export const calculateDragLayout = (
  draggedEvent: Event,
  targetDay: number,
  targetStartHour: number,
  targetEndHour: number,
  currentDate: Date,
  layoutEvents: Event[],
  appTimeZone?: string
): EventLayout | null => {
  const otherEvents = layoutEvents.filter(e => e.id !== draggedEvent.id);

  const viewDate = new Date(currentDate);
  const startD = new Date(viewDate);
  startD.setHours(
    Math.floor(targetStartHour),
    (targetStartHour % 1) * 60,
    0,
    0
  );
  const endD = new Date(viewDate);
  endD.setHours(Math.floor(targetEndHour), (targetEndHour % 1) * 60, 0, 0);

  const modifiedDraggedEvent = {
    ...draggedEvent,
    start: dateToZonedDateTime(startD, appTimeZone),
    end: dateToZonedDateTime(endD, appTimeZone),
    day: 0,
  };

  const dayEvents = [...otherEvents, modifiedDraggedEvent];

  if (dayEvents.length === 0) return null;

  const tempLayouts = EventLayoutCalculator.calculateDayEventLayouts(
    dayEvents,
    { viewType: 'day' }
  );
  return tempLayouts.get(draggedEvent.id) || null;
};
