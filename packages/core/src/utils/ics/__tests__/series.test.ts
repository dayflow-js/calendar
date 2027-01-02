import { Temporal } from 'temporal-polyfill';

import { Event } from '@/types/event';
import { generateICS } from '@/utils/ics/icsGenerator';
import { parseICS } from '@/utils/ics/icsParser';
import { expandRecurringEvents } from '@/utils/recurrence';

const TZ = 'America/New_York';

const calendar = (...vevents: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...vevents.map(lines => `BEGIN:VEVENT\n${lines}\nEND:VEVENT`),
    'END:VCALENDAR',
  ].join('\n');

const WEEKLY = `UID:weekly@test
DTSTART;TZID=${TZ}:20260105T090000
DTEND;TZID=${TZ}:20260105T093000
RRULE:FREQ=WEEKLY;COUNT=4
SUMMARY:Standup`;

const occurrences = (events: Event[]) =>
  expandRecurringEvents(
    events,
    new Date('2026-01-01T00:00:00Z'),
    new Date('2026-03-01T00:00:00Z'),
    TZ
  )
    .toSorted((a, b) =>
      Temporal.ZonedDateTime.compare(
        a.start as Temporal.ZonedDateTime,
        b.start as Temporal.ZonedDateTime
      )
    )
    .map(event => {
      const start = event.start as Temporal.ZonedDateTime;
      return `${event.title} ${start.toPlainDate()} ${start.toPlainTime().toString().slice(0, 5)}`;
    });

const importICS = (ics: string) => {
  const result = parseICS(ics, { defaultTimeZone: TZ });
  expect(result.errors).toEqual([]);
  return result.events;
};

describe('ICS series with exceptions', () => {
  it('leaves out occurrences removed with EXDATE', () => {
    const events = importICS(
      calendar(
        `${WEEKLY}\nEXDATE;TZID=${TZ}:20260112T090000\nEXDATE;VALUE=DATE:20260126`
      )
    );

    // EXDATE occurrences still count toward COUNT=4.
    expect(occurrences(events)).toEqual([
      'Standup 2026-01-05 09:00',
      'Standup 2026-01-19 09:00',
    ]);
  });

  it('shows an occurrence moved with RECURRENCE-ID once, at its new time', () => {
    const events = importICS(
      calendar(
        WEEKLY,
        `UID:weekly@test
RECURRENCE-ID;TZID=${TZ}:20260112T090000
DTSTART;TZID=${TZ}:20260112T150000
DTEND;TZID=${TZ}:20260112T153000
SUMMARY:Standup (moved)`
      )
    );

    expect(occurrences(events)).toEqual([
      'Standup 2026-01-05 09:00',
      'Standup (moved) 2026-01-12 15:00',
      'Standup 2026-01-19 09:00',
      'Standup 2026-01-26 09:00',
    ]);
  });

  it('removes a cancelled occurrence and skips cancelled events', () => {
    const events = importICS(
      calendar(
        WEEKLY,
        `UID:weekly@test
RECURRENCE-ID:20260119T140000Z
DTSTART;TZID=${TZ}:20260119T090000
DTEND;TZID=${TZ}:20260119T093000
STATUS:CANCELLED
SUMMARY:Standup`,
        `UID:single@test
DTSTART:20260107T150000Z
DTEND:20260107T160000Z
STATUS:CANCELLED
SUMMARY:Cancelled`
      )
    );

    expect(events).toHaveLength(1);
    expect(occurrences(events)).toEqual([
      'Standup 2026-01-05 09:00',
      'Standup 2026-01-12 09:00',
      'Standup 2026-01-26 09:00',
    ]);
  });

  it('keeps exceptions and moved occurrences through export and import', () => {
    const imported = importICS(
      calendar(
        `${WEEKLY}\nEXDATE;TZID=${TZ}:20260119T090000`,
        `UID:weekly@test
RECURRENCE-ID;TZID=${TZ}:20260112T090000
DTSTART;TZID=${TZ}:20260112T150000
DTEND;TZID=${TZ}:20260112T153000
SUMMARY:Standup (moved)`
      )
    );

    const ics = generateICS(imported);
    expect(ics).toContain(`EXDATE;TZID=${TZ}:20260119T090000`);
    expect(ics).toContain('RECURRENCE-ID:20260112T140000Z');

    expect(occurrences(importICS(ics))).toEqual(occurrences(imported));
  });
});

describe('ICS DURATION', () => {
  it('ends a timed event after its DURATION', () => {
    const [event] = importICS(
      calendar(`UID:d@test
DTSTART:20260105T140000Z
DURATION:PT1H45M
SUMMARY:Review`)
    );

    expect(
      (event.end as Temporal.ZonedDateTime)
        .since(event.start as Temporal.ZonedDateTime)
        .total('minutes')
    ).toBe(105);
  });

  it('ends an all-day event after its DURATION', () => {
    const [event] = importICS(
      calendar(`UID:d2@test
DTSTART;VALUE=DATE:20260105
DURATION:P3D
SUMMARY:Trip`)
    );

    expect(event.allDay).toBe(true);
    expect(event.end.toString()).toBe('2026-01-07');
  });
});

describe('ICS all-day end', () => {
  it.each([
    ['DTEND on the start date', 'DTEND;VALUE=DATE:20260105'],
    ['DTEND before the start date', 'DTEND;VALUE=DATE:20260104'],
    ['a zero DURATION', 'DURATION:P0D'],
  ])('keeps an all-day event with %s on its start date', (_, endLine) => {
    const [event] = importICS(
      calendar(`UID:same-day@test
DTSTART;VALUE=DATE:20260105
${endLine}
SUMMARY:Holiday`)
    );

    expect(event.allDay).toBe(true);
    expect(event.start.toString()).toBe('2026-01-05');
    expect(event.end.toString()).toBe('2026-01-05');
  });

  it.each([
    ['20260106', '2026-01-05'],
    ['20260108', '2026-01-07'],
  ])('reads DTEND %s as the day after the last day', (dtend, lastDay) => {
    const [event] = importICS(
      calendar(`UID:exclusive@test
DTSTART;VALUE=DATE:20260105
DTEND;VALUE=DATE:${dtend}
SUMMARY:Trip`)
    );

    expect(event.end.toString()).toBe(lastDay);
  });
});

describe('ICS UNTIL export', () => {
  it('writes the UNTIL of a zoned series in UTC', () => {
    const start = Temporal.ZonedDateTime.from(`2026-01-05T09:00[${TZ}]`);
    const event: Event = {
      id: 'until',
      title: 'Daily',
      start,
      end: start.add({ minutes: 30 }),
      meta: { recurring: true, recurrenceRule: 'FREQ=DAILY;UNTIL=20260107' },
    };

    const ics = generateICS([event]);
    expect(ics).toContain('RRULE:FREQ=DAILY;UNTIL=20260107T140000Z');
    expect(occurrences(importICS(ics))).toEqual([
      'Daily 2026-01-05 09:00',
      'Daily 2026-01-06 09:00',
      'Daily 2026-01-07 09:00',
    ]);
  });

  it('keeps a date UNTIL for all-day series', () => {
    const event: Event = {
      id: 'until-all-day',
      title: 'Holiday',
      start: Temporal.PlainDate.from('2026-01-05'),
      end: Temporal.PlainDate.from('2026-01-05'),
      allDay: true,
      meta: { recurring: true, recurrenceRule: 'FREQ=DAILY;UNTIL=20260107' },
    };

    expect(generateICS([event])).toContain('RRULE:FREQ=DAILY;UNTIL=20260107');
  });
});
