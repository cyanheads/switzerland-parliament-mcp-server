/**
 * @fileoverview HTML entity reference destinations while preserving original business text.
 * @module tests/services/parliament/business-text.test
 */

import { describe, expect, it } from 'vitest';
import { businessTextReferences } from '@/services/parliament/business-text.js';
import { expectLinearScan } from '../../helpers/linear-scan.js';

describe('businessTextReferences', () => {
  it('indexes only complete reference tags within the returned text', () => {
    expect(businessTextReferences('<a href="bad" <img alt="A > B" src="/a"><a href="/b"')).toEqual([
      { kind: 'image', originalUrl: '/a', label: 'A > B' },
    ]);
  });

  it('scans original text in linear time', { timeout: 0 }, () => {
    for (const makeInput of [
      (n: number) => '<a '.repeat(n / 3),
      (n: number) => `${'<img '.repeat(n / 5)}\ny`,
      (n: number) => `<a href="${'  \r\n'.repeat(n / 4)}`,
      (n: number) => `<a href="${'1'.repeat(n)}">`,
    ]) {
      expectLinearScan(makeInput, businessTextReferences);
    }
  });

  it.each([
    ['https://example.test/&num;chapter', 'https://example.test/#chapter'],
    ['https://example.test/&#35;chapter', 'https://example.test/#chapter'],
    ['https://example.test/&#x1F600;', 'https://example.test/%F0%9F%98%80'],
    ['https://example.test/&#xD800;', 'https://example.test/%EF%BF%BD'],
    ['https://example.test/&#0;', 'https://example.test/%EF%BF%BD'],
    ['https://example.test/&#x110000;', 'https://example.test/%EF%BF%BD'],
    ['https://example.test/?a=1&amp;b=2', 'https://example.test/?a=1&b=2'],
    // Attribute mode leaves an unterminated legacy reference before `=` or an alphanumeric as text.
    ['https://example.test/?a=1&para=2', 'https://example.test/?a=1&para=2'],
    ['https://example.test/?q=&notit;', 'https://example.test/?q=&notit;'],
  ])('decodes HTML attribute %s while retaining the literal source', (originalUrl, url) => {
    expect(businessTextReferences(`<a href="${originalUrl}">link</a>`)).toEqual([
      { kind: 'link', originalUrl, url },
    ]);
  });
});
