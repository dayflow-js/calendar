import { Temporal } from 'temporal-polyfill';

import {
  analyzeMultiDayEventsForWeek,
  analyzeMultiDayRegularEvent,
  sortDayEvents,
} from '@/components/monthView/util';
import type { Event } from '@/types';

const makeEvent = (id: string, start: string, end: string): Event => ({
  id,
  title: id,
  calendarId: 'work',
  start: Temporal.ZonedDateTime.from(start),
  end: Temporal.ZonedDateTime.from(end),
});

describe('month event ordering', () => {
  it('sorts timed events by their start in the app timezone', () => {
    const laterInUtc = makeEvent(
      'new-york',
      '2026-08-26T09:00:00-04:00[America/New_York]',
      '2026-08-26T10:00:00-04:00[America/New_York]'
    );
    const earlierInUtc = makeEvent(
      'london',
      '2026-08-26T10:00:00+01:00[Europe/London]',
      '2026-08-26T11:00:00+01:00[Europe/London]'
    );

    expect(
      sortDayEvents([laterInUtc, earlierInUtc], 'UTC').map(event => event.id)
    ).toEqual(['london', 'new-york']);
  });
});

describe('week segments when the clocks change', () => {
  const allDay = (start: string, end: string): Event => ({
    id: start,
    title: start,
    allDay: true,
    start: Temporal.PlainDate.from(start),
    end: Temporal.PlainDate.from(end),
  });

  const columns = (event: Event, weekStart: Date) =>
    analyzeMultiDayEventsForWeek([event], weekStart).map(segment => [
      segment.startDayIndex,
      segment.endDayIndex,
    ]);

  beforeEach(() => {
    vi.stubEnv('TZ', 'America/New_York');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('starts all-day events on their day after a 23-hour Sunday', () => {
    const weekStart = new Date(2026, 2, 8);

    expect(columns(allDay('2026-03-09', '2026-03-09'), weekStart)).toEqual([
      [1, 1],
    ]);
    expect(columns(allDay('2026-03-10', '2026-03-12'), weekStart)).toEqual([
      [2, 4],
    ]);
  });

  it('ends an all-day event on a 25-hour Sunday', () => {
    const weekStart = new Date(2026, 10, 1);

    expect(columns(allDay('2026-10-30', '2026-11-01'), weekStart)).toEqual([
      [0, 0],
    ]);
  });

  it('splits an overnight event over the right days', () => {
    const overnight = makeEvent(
      'overnight',
      '2026-03-10T22:00:00-04:00[America/New_York]',
      '2026-03-11T02:00:00-04:00[America/New_York]'
    );

    expect(
      analyzeMultiDayRegularEvent(overnight, new Date(2026, 2, 8)).map(
        segment => segment.dayIndex
      )
    ).toEqual([2, 3]);
  });
});
