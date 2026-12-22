import { Temporal } from 'temporal-polyfill';

import {
  escapeICSValue,
  foldLine,
  formatICSDate,
  formatProperty,
  parseICSDate,
  parseICSProperty,
  parseICSTextList,
  unescapeICSValue,
  unfoldICSLines,
} from '@/utils/ics/primitives';

const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

describe('ICS primitives', () => {
  describe('foldLine', () => {
    it('keeps every line within 75 octets of UTF-8', () => {
      const line = `SUMMARY:${'会议纪要'.repeat(20)}`;
      const lines = foldLine(line).split('\r\n');

      expect(lines.length).toBeGreaterThan(1);
      for (const folded of lines) expect(utf8Bytes(folded)).toBeLessThan(76);
      expect(unfoldICSLines(foldLine(line))).toEqual([line]);
    });

    it('never splits an emoji', () => {
      const line = `SUMMARY:${'🎉'.repeat(40)}`;
      const folded = foldLine(line);

      expect(folded).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
      expect(unfoldICSLines(folded)).toEqual([line]);
    });

    it('leaves short lines alone', () => {
      expect(foldLine('SUMMARY:Standup')).toBe('SUMMARY:Standup');
    });
  });

  describe('parseICSProperty', () => {
    it('ignores colons and semicolons inside quoted parameter values', () => {
      expect(
        parseICSProperty(
          'DESCRIPTION;ALTREP="cid:part1;x":See the agenda: item 1'
        )
      ).toEqual({
        name: 'DESCRIPTION',
        params: { ALTREP: 'cid:part1;x' },
        value: 'See the agenda: item 1',
      });
    });

    it('upper-cases names and keeps "=" inside parameter values', () => {
      expect(
        parseICSProperty('dtstart;tzid="America/New_York";X-A=b=c:20260101')
      ).toEqual({
        name: 'DTSTART',
        params: { TZID: 'America/New_York', 'X-A': 'b=c' },
        value: '20260101',
      });
    });

    it('returns null for a line without a value', () => {
      expect(parseICSProperty('NOT A PROPERTY')).toBeNull();
    });
  });

  describe('text values', () => {
    it('escapes every kind of line break as \\n', () => {
      expect(escapeICSValue('a\r\nb\rc\nd')).toBe(String.raw`a\nb\nc\nd`);
    });

    it('round-trips backslashes and separators', () => {
      const text = String.raw`C:\new; a, b` + '\nnext';
      expect(unescapeICSValue(escapeICSValue(text))).toBe(text);
    });

    it('splits a text list only at unescaped commas', () => {
      expect(parseICSTextList(String.raw`Work, Smith\, John ,,Home`)).toEqual([
        'Work',
        'Smith, John',
        'Home',
      ]);
    });
  });

  describe('formatProperty', () => {
    it('quotes parameter values that contain separators', () => {
      expect(formatProperty('X-TEST', 'v', { ALTREP: 'cid:a' })).toBe(
        'X-TEST;ALTREP="cid:a":v'
      );
    });
  });

  describe('dates', () => {
    it('keeps a UTC DATE-TIME in the default time zone', () => {
      const value = parseICSDate('20260101T100000Z', undefined, 'UTC');
      expect(value.toString()).toBe('2026-01-01T10:00:00+00:00[UTC]');
    });

    it('reads a non-IANA TZID as a floating time', () => {
      const value = parseICSDate('20260101T100000', {
        tzid: 'Eastern Standard Time',
      });
      expect(value.toString()).toBe('2026-01-01T10:00:00');
    });

    it('writes a zone as TZID only when asked to', () => {
      const start = Temporal.ZonedDateTime.from(
        '2026-01-01T10:00:00[America/New_York]'
      );

      expect(formatICSDate(start)).toEqual({ value: '20260101T150000Z' });
      expect(formatICSDate(start, false, { preserveTimeZone: true })).toEqual({
        value: '20260101T100000',
        params: { TZID: 'America/New_York' },
      });
      expect(
        formatICSDate(start.withTimeZone('UTC'), false, {
          preserveTimeZone: true,
        })
      ).toEqual({ value: '20260101T150000Z' });
    });
  });
});
