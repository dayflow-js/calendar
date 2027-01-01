import { Temporal } from 'temporal-polyfill';

import { filterWeekEvents } from '@/components/weekView/util';
import { Event } from '@/types';

describe('filterWeekEvents', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('computes day indexes from the event local/original date in Week view', () => {
    const currentWeekStart = new Date(2026, 3, 6);

    const events: Event[] = [
      {
        id: 'tuesday-event',
        title: 'Tuesday Event',
        start: Temporal.PlainDateTime.from('2026-04-07T18:00:00'),
        end: Temporal.PlainDateTime.from('2026-04-07T19:00:00'),
      },
      {
        id: 'wednesday-event',
        title: 'Wednesday Event',
        start: Temporal.PlainDateTime.from('2026-04-08T09:00:00'),
        end: Temporal.PlainDateTime.from('2026-04-08T10:00:00'),
      },
    ];

    const results = filterWeekEvents(events, currentWeekStart, 7);

    expect(results.map(event => event.day)).toEqual([1, 2]);
  });

  it('keeps events on their day after the clocks go forward', () => {
    // Sunday, March 8, 2026 has 23 hours in New York.
    vi.stubEnv('TZ', 'America/New_York');
    const currentWeekStart = new Date(2026, 2, 8);

    const events: Event[] = ['08', '09', '14'].map(day => ({
      id: day,
      title: day,
      start: Temporal.PlainDateTime.from(`2026-03-${day}T10:00:00`),
      end: Temporal.PlainDateTime.from(`2026-03-${day}T11:00:00`),
    }));

    const results = filterWeekEvents(events, currentWeekStart, 7);

    expect(results.map(event => event.day)).toEqual([0, 1, 6]);
  });
});
