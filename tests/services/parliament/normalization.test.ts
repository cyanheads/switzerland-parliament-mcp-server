/**
 * @fileoverview Lossless scalar normalization and public identifier boundaries.
 * @module tests/services/parliament/normalization.test
 */

import { describe, expect, it } from 'vitest';
import { BusinessIdentifierSchema } from '@/services/parliament/business-model.js';
import { AsOfInputSchema, MemberCouncilInputSchema } from '@/services/parliament/member-model.js';
import {
  BulletinSessionIdSchema,
  Int32IdSchema,
  Int64IdSchema,
  IsoDaySchema,
  LanguageSchema,
  normalizeMeetingDate,
  normalizeODataDate,
  ODataCountSchema,
  odataDay,
  odataInt32,
  odataInt64,
  odataString,
  optionalString,
  RawDateWithOffsetSeconds,
} from '@/services/parliament/normalization.js';

describe('Parliament input and OData scalars', () => {
  it('normalizes only supported metadata languages and form-client blanks', () => {
    expect(LanguageSchema.parse(undefined)).toBe('de');
    expect(LanguageSchema.parse(' FR ')).toBe('fr');
    expect(LanguageSchema.parse(' ')).toBe('de');
    expect(LanguageSchema.safeParse('en').success).toBe(false);
    expect(optionalString(IsoDaySchema).parse(' ')).toBeUndefined();
    expect(optionalString(IsoDaySchema).parse(' 2024-02-29 ')).toBe('2024-02-29');
    expect(optionalString(IsoDaySchema).safeParse('2023-02-29').success).toBe(false);
  });

  it('retains exact signed integer ranges without Number round trips', () => {
    expect(odataInt32('2147483647')).toBe('2147483647');
    expect(odataInt64('9223372036854775807')).toBe('9223372036854775807L');
    for (const value of ['0', '-1', '01', '1.5', '2147483648', ' 1']) {
      expect(Int32IdSchema.safeParse(value).success, value).toBe(false);
    }
    expect(Int64IdSchema.safeParse('9223372036854775808').success).toBe(false);
    expect(Int64IdSchema.parse('9007199254740993')).toBe('9007199254740993');
    expect(ODataCountSchema.parse('0')).toBe(0);
    expect(ODataCountSchema.parse('9007199254740991')).toBe(Number.MAX_SAFE_INTEGER);
    for (const value of ['9007199254740992', '-1', '1.1', ' 2', 'NaN']) {
      expect(ODataCountSchema.safeParse(value).success, value).toBe(false);
    }
  });

  it('escapes query literals and uses inclusive calendar-day bounds', () => {
    expect(odataString("L'école d'été & O'Brien")).toBe("'L''école d''été & O''Brien'");
    expect(odataDay('2024-02-29')).toBe("datetime'2024-02-29T00:00:00'");
    expect(odataDay('2024-02-29', 'end')).toBe("datetime'2024-02-29T23:59:59.999'");
    expect(() => odataDay('2023-02-29')).toThrow();
  });

  it('preserves timezone absence and calendar meeting days', () => {
    expect(normalizeODataDate('/Date(0)/')).toBe('1970-01-01T00:00:00.000');
    expect(normalizeODataDate('/Date(-1)/')).toBe('1969-12-31T23:59:59.999');
    expect(normalizeMeetingDate(20240229)).toBe('2024-02-29');
  });

  it.each([
    ['/Date(0+0120)/', '1970-01-01T02:00:00.000+02:00'],
    ['/Date(0+0090)/', '1970-01-01T01:30:00.000+01:30'],
    ['/Date(0-0330)/', '1969-12-31T18:30:00.000-05:30'],
  ])('normalizes OData total-minute offset %s', (source, expected) => {
    expect(normalizeODataDate(source)).toBe(expected);
  });

  it.each([
    '/Date(0+2460)/',
    '/Date(9007199254740992)/',
    '/Date(8640000000000001)/',
    '2026-01-01',
    '/Date(no)/',
  ])('rejects malformed source date %s', (value) => {
    expect(() => normalizeODataDate(value)).toThrow();
    expect(() => RawDateWithOffsetSeconds.parse(value)).toThrow();
  });

  it.each([
    ['/Date(-1-0330)/', '1969-12-31T18:29:59.000-05:30'],
    ['/Date(937+0090)/', '1970-01-01T01:30:00.000+01:30'],
    ['/Date(937-0000)/', '1970-01-01T00:00:00.000-00:00'],
    ['/Date(937)/', '1970-01-01T00:00:00.937'],
    [null, null],
    [undefined, undefined],
  ])('stabilizes only offset-bearing source dates (%s)', (value, expected) => {
    expect(RawDateWithOffsetSeconds.parse(value)).toBe(expected);
  });

  it.each([20230229, 20241301, 123, 202401001])(
    'rejects malformed source meeting day %s',
    (value) => {
      expect(() => normalizeMeetingDate(value)).toThrow();
    },
  );
});

describe('Shared pattern-checked input validators', () => {
  it('characterizes accepted inputs and transformations across all six validators', () => {
    const nationalAliases = [
      'n',
      'N',
      'nr',
      'NR',
      'cn',
      'CN',
      'nationalrat',
      'Nationalrat',
      'NATIONALRAT',
      'conseil national',
      'Conseil National',
      'consiglio nazionale',
      'CONSIGLIO NAZIONALE',
      '  Nationalrat  ',
    ];
    for (const alias of nationalAliases) {
      expect(MemberCouncilInputSchema.parse(alias), alias).toBe('N');
    }
    const statesAliases = [
      's',
      'S',
      'sr',
      'SR',
      'ce',
      'CE',
      'cs',
      'CS',
      'ständerat',
      'Ständerat',
      'STÄNDERAT',
      'staenderat',
      'Staenderat',
      'STAENDERAT',
      'conseil des états',
      'Conseil des États',
      'CONSEIL DES ÉTATS',
      'conseil des etats',
      'Conseil des Etats',
      'consiglio degli stati',
      'Consiglio degli Stati',
      '  Ständerat  ',
    ];
    for (const alias of statesAliases) {
      expect(MemberCouncilInputSchema.parse(alias), alias).toBe('S');
    }
    expect(MemberCouncilInputSchema.parse(undefined)).toBeUndefined();
    expect(MemberCouncilInputSchema.parse('')).toBeUndefined();
    expect(MemberCouncilInputSchema.parse('   ')).toBeUndefined();

    expect(BusinessIdentifierSchema.parse('20230073')).toBe('20230073');
    expect(BusinessIdentifierSchema.parse(' 20230073 ')).toBe('20230073');
    expect(BusinessIdentifierSchema.parse('23.073')).toBe('23.073');
    expect(BusinessIdentifierSchema.parse(' 99.1234 ')).toBe('99.1234');
    expect(optionalString(BusinessIdentifierSchema).parse('   ')).toBeUndefined();

    expect(Int32IdSchema.parse('1')).toBe('1');
    expect(Int32IdSchema.parse('2147483647')).toBe('2147483647');
    expect(optionalString(Int32IdSchema).parse(' 42 ')).toBe('42');
    expect(optionalString(Int32IdSchema).parse('   ')).toBeUndefined();

    expect(Int64IdSchema.parse('1')).toBe('1');
    expect(Int64IdSchema.parse('9007199254740993')).toBe('9007199254740993');
    expect(Int64IdSchema.parse('9223372036854775807')).toBe('9223372036854775807');
    expect(optionalString(Int64IdSchema).parse(' 9007199254740993 ')).toBe('9007199254740993');
    expect(optionalString(Int64IdSchema).parse('')).toBeUndefined();

    expect(BulletinSessionIdSchema.parse('5202')).toBe('5202');
    expect(BulletinSessionIdSchema.parse('0061')).toBe('0061');
    expect(BulletinSessionIdSchema.parse('02147483647')).toBe('02147483647');
    expect(optionalString(BulletinSessionIdSchema).parse(' 0061 ')).toBe('0061');
    expect(optionalString(BulletinSessionIdSchema).parse('  ')).toBeUndefined();

    for (const validAsOf of [
      '2024-03-03',
      '2024-02-29',
      '2014-03-03T00:00:00',
      '2014-03-03T00:00:00.0',
      '2014-03-03T00:00:00.00',
      '2014-03-03T00:00:00.000',
      '2014-03-03T23:59:59.999+02:00',
      '2014-03-03T00:00:00-05:30',
    ]) {
      expect(AsOfInputSchema.parse(validAsOf), validAsOf).toBe(validAsOf);
    }
    expect(optionalString(AsOfInputSchema).parse(' 2024-02-29 ')).toBe('2024-02-29');
    expect(optionalString(AsOfInputSchema).parse('   ')).toBeUndefined();
  });

  it('preserves range and calendar-day messages and aborts before BigInt on non-numeric IDs', () => {
    const int32Overflow = Int32IdSchema.safeParse('2147483648');
    expect(int32Overflow.success).toBe(false);
    if (!int32Overflow.success) {
      expect(int32Overflow.error.issues.map((issue) => issue.message)).toEqual([
        'Identifier exceeds the signed Int32 range.',
      ]);
    }

    const int64Overflow = Int64IdSchema.safeParse('9223372036854775808');
    expect(int64Overflow.success).toBe(false);
    if (!int64Overflow.success) {
      expect(int64Overflow.error.issues.map((issue) => issue.message)).toEqual([
        'Identifier exceeds the signed Int64 range.',
      ]);
    }

    const sessionOverflow = BulletinSessionIdSchema.safeParse('02147483648');
    expect(sessionOverflow.success).toBe(false);
    if (!sessionOverflow.success) {
      expect(sessionOverflow.error.issues.map((issue) => issue.message)).toEqual([
        'Session exceeds the signed Int32 range.',
      ]);
    }

    const invalidCalendarDay = AsOfInputSchema.safeParse('2023-02-29');
    expect(invalidCalendarDay.success).toBe(false);
    if (!invalidCalendarDay.success) {
      expect(invalidCalendarDay.error.issues.map((issue) => issue.message)).toEqual([
        'Not a calendar day.',
      ]);
    }

    for (const nonNumeric of ['abc', 'ZH', 'Hegglin', 'S5202', '12.3']) {
      expect(() => Int32IdSchema.safeParse(nonNumeric)).not.toThrow();
      expect(() => Int64IdSchema.safeParse(nonNumeric)).not.toThrow();
      expect(() => BulletinSessionIdSchema.safeParse(nonNumeric)).not.toThrow();
    }
  });

  it.each([
    {
      name: 'MemberCouncilInputSchema',
      schema: MemberCouncilInputSchema,
      inputs: ['Bundesrat', 'National', '1', 'conseil  national'],
      expectedMessage:
        'Use N (Nationalrat) or S (Ständerat); NR, CN, SR, CE, CS and the German, French, and Italian council names are also accepted.',
    },
    {
      name: 'BusinessIdentifierSchema',
      schema: BusinessIdentifierSchema,
      inputs: ['', '   ', '23-073', '02023007', '2023007', '23.12345'],
      expectedMessage:
        'Use an eight-digit business ID (such as 20230073) or a published short number (such as 23.073); use chparl_search_business to find one.',
    },
    {
      name: 'Int32IdSchema',
      schema: Int32IdSchema,
      inputs: ['', '0', '01', '-1', ' 1', 'ZH', 'Hegglin'],
      expectedMessage: 'Use a positive numeric ID without leading zeros.',
    },
    {
      name: 'Int64IdSchema',
      schema: Int64IdSchema,
      inputs: ['', '0', '01', '-1', ' 1', 'abc', '123L'],
      expectedMessage: 'Use a positive numeric ID without leading zeros.',
    },
    {
      name: 'BulletinSessionIdSchema',
      schema: BulletinSessionIdSchema,
      inputs: ['', '0', '0000', '-5202', ' 5202', 'S5202'],
      expectedMessage: 'Use the published numeric session code, such as 5202 or 0061.',
    },
    {
      name: 'AsOfInputSchema',
      schema: AsOfInputSchema,
      inputs: [
        '',
        '03.03.2014',
        '2024-03-03T12:00:00Z',
        '2014-03-03T24:00:00.000',
        '2024-03-03T12:00:00.000+02:00extra',
        `2014-03-03${' '.repeat(40)}x`,
      ],
      expectedMessage:
        'Use YYYY-MM-DD, or a date-time as this server returns one (such as 2014-03-03T00:00:00.000), without Z.',
    },
  ] as const)(
    '$name reports a human-readable single-issue message without regex syntax',
    ({ schema, inputs, expectedMessage }) => {
      for (const value of inputs) {
        const result = schema.safeParse(value);
        expect(result.success, value).toBe(false);
        if (!result.success) {
          expect(
            result.error.issues.map((issue) => issue.message),
            value,
          ).toEqual([expectedMessage]);
          expect(expectedMessage).not.toContain('must match pattern');
          expect(expectedMessage).not.toMatch(/\/\^/);
        }
      }
    },
  );
});
