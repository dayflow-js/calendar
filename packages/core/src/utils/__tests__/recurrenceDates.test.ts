import { Temporal } from 'temporal-polyfill';

import { iterateRecurrenceDates } from '@/utils/recurrenceDates';

type Start = Parameters<typeof iterateRecurrenceDates>[1];

const take = (
  rule: string,
  start: Start | string,
  limit = 6,
  options?: Parameters<typeof iterateRecurrenceDates>[2]
) => {
  const dates: string[] = [];
  for (const date of iterateRecurrenceDates(
    rule,
    typeof start === 'string' ? Temporal.PlainDate.from(start) : start,
    options
  )) {
    dates.push(date.toString());
    if (dates.length >= limit) break;
  }
  return dates;
};

describe('iterateRecurrenceDates', () => {
  it.each([
    [
      'the third Thursday of each month',
      'FREQ=MONTHLY;BYDAY=3TH',
      '2026-01-15',
      ['2026-01-15', '2026-02-19', '2026-03-19', '2026-04-16'],
    ],
    [
      'the last Friday of each month',
      'FREQ=MONTHLY;BYDAY=-1FR',
      '2026-01-30',
      ['2026-01-30', '2026-02-27', '2026-03-27', '2026-04-24'],
    ],
    [
      'the last day of each month',
      'FREQ=MONTHLY;BYMONTHDAY=-1',
      '2026-01-31',
      ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'],
    ],
    [
      'the last weekday of each month',
      'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1',
      '2026-01-30',
      ['2026-01-30', '2026-02-27', '2026-03-31', '2026-04-30'],
    ],
    [
      'the 1st and 15th of each month',
      'FREQ=MONTHLY;BYMONTHDAY=1,15',
      '2026-01-01',
      ['2026-01-01', '2026-01-15', '2026-02-01', '2026-02-15'],
    ],
    [
      'Friday the 13th',
      'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13',
      '2026-02-13',
      ['2026-02-13', '2026-03-13', '2026-11-13', '2027-08-13'],
    ],
    [
      'the fourth Thursday of November',
      'FREQ=YEARLY;BYMONTH=11;BYDAY=4TH',
      '2026-11-26',
      ['2026-11-26', '2027-11-25', '2028-11-23', '2029-11-22'],
    ],
    [
      'the first Monday of the year',
      'FREQ=YEARLY;BYDAY=1MO',
      '2026-01-05',
      ['2026-01-05', '2027-01-04', '2028-01-03', '2029-01-01'],
    ],
    [
      'February 29 only in leap years',
      'FREQ=YEARLY',
      '2028-02-29',
      ['2028-02-29', '2032-02-29', '2036-02-29', '2040-02-29'],
    ],
    [
      'the 31st, skipping shorter months',
      'FREQ=MONTHLY',
      '2026-01-31',
      ['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31'],
    ],
    [
      'weekdays',
      'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR',
      '2026-01-09',
      ['2026-01-09', '2026-01-12', '2026-01-13', '2026-01-14'],
    ],
    [
      'every other week on Monday and Wednesday',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE',
      '2026-01-07',
      ['2026-01-07', '2026-01-19', '2026-01-21', '2026-02-02'],
    ],
    [
      'every other week from Sunday with WKST=SU',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,TU;WKST=SU',
      '2026-01-04',
      ['2026-01-04', '2026-01-06', '2026-01-18', '2026-01-20'],
    ],
  ])('repeats on %s', (_, rule, start, expected) => {
    expect(take(rule, start, expected.length)).toEqual(expected);
  });

  it('stops after COUNT occurrences, counting DTSTART', () => {
    expect(take('FREQ=WEEKLY;BYDAY=TU;COUNT=3', '2026-01-05', 10)).toEqual([
      '2026-01-05',
      '2026-01-06',
      '2026-01-13',
    ]);
  });

  it('leaves out DTSTART when it does not match and includeStart is false', () => {
    expect(
      take('FREQ=WEEKLY;BYDAY=TU;COUNT=3', '2026-01-05', 10, {
        includeStart: false,
      })
    ).toEqual(['2026-01-06', '2026-01-13', '2026-01-20']);
  });

  it('stops after UNTIL, read in the zone of the series', () => {
    const start = Temporal.ZonedDateTime.from(
      '2026-10-30T10:00[America/New_York]'
    );
    expect(take('FREQ=DAILY;UNTIL=20261102T045959Z', start, 10)).toEqual([
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
    ]);
  });

  it('skips ahead to `from` and gives the same dates from there', () => {
    const rule = 'FREQ=MONTHLY;BYDAY=2TU';
    const from = Temporal.PlainDate.from('2030-06-01');
    const all = take(rule, '2001-01-09', 400).filter(date => date >= '2030-06');

    const skipped = take(rule, '2001-01-09', 10, { from });

    // DTSTART, then dates from shortly before `from`, not the 29 years between.
    expect(skipped[0]).toBe('2001-01-09');
    expect(skipped[1] < '2030-06' && skipped[1] > '2030-03').toBe(true);
    expect(skipped.filter(date => date >= '2030-06')).toEqual(
      all.slice(0, skipped.filter(date => date >= '2030-06').length)
    );
  });

  it('yields nothing for a rule it cannot read', () => {
    expect(take('FREQ=HOURLY', '2026-01-01')).toEqual([]);
    expect(take('BYDAY=MO', '2026-01-01')).toEqual([]);
  });
});
