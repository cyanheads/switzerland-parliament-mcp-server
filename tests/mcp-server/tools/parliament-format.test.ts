/**
 * @fileoverview Lossless CommonMark reconstruction of rendered Parliament results.
 * @module tests/mcp-server/tools/parliament-format.test
 */

import { describe, expect, it } from 'vitest';
import {
  formatParliamentResult,
  renderOriginalString,
} from '@/mcp-server/tools/parliament-format.js';
import { expectLinearScan } from '../../helpers/linear-scan.js';
import { decodeParliamentMarkdown } from '../../helpers/parliament.js';

describe('Parliament content rendering', () => {
  it.each([
    'Été & _emphasis_ [link](https://example.test) ![image](x) < > \\ * ~ # + - . |',
    'line 1\r\nline 2\n\t\u0000\b',
    '<pd_text>原文 <a href="https://example.test/x">été</a></pd_text>',
    '<p>before `````` after</p>\r\n',
    ' leading and trailing ',
    'before <unfinished',
    'before > and < after',
    '<>',
    ' https://example.test/avis.pdf ',
    'Bundesamt für Justiz',
    '',
  ])('reconstructs original string bytes from CommonMark (%j)', (value) => {
    const rendered = renderOriginalString(value);
    const decoded = decodeParliamentMarkdown(rendered);
    expect(decoded.strings.join('')).toBe(value);
  });

  it('keeps source whitespace in link text and navigates to the parsed web address', () => {
    const value = ' https://example.test/avis.pdf ';
    const rendered = renderOriginalString(value);
    const decoded = decodeParliamentMarkdown(rendered);
    expect(rendered).toContain('](<https://example.test/avis.pdf>)');
    expect(decoded.strings).toEqual([value]);
    expect(decoded.links).toEqual(['https://example.test/avis.pdf']);
    expect(decodeParliamentMarkdown(renderOriginalString('Avis de droit')).links).toEqual([]);
  });

  it('renders nested optional arms, empty collections, links and images together', () => {
    const output = {
      records: [
        {
          id: '9007199254740993',
          html: '<p>Original\r\ntexte</p>',
          references: [
            {
              kind: 'image',
              originalUrl: 'https://example.test/image.png',
              url: 'https://example.test/image.png',
            },
            {
              kind: 'link',
              originalUrl: 'https://example.test/page',
              url: 'https://example.test/page',
            },
          ],
        },
      ],
      empty: [],
      emptyObject: {},
      falseValue: false,
      zero: 0,
      missing: undefined,
    };
    const text = formatParliamentResult(output)[0]?.text ?? '';
    const decoded = decodeParliamentMarkdown(text);
    expect(decoded.strings).toContain('<p>Original\r\ntexte</p>');
    expect(decoded.links).toContain('https://example.test/page');
    expect(decoded.images).toEqual(['https://example.test/image.png']);
    expect(text).toContain('9007199254740993');
    expect(text).toContain('[]');
    expect(text).toContain('{}');
    expect(text).toContain('false');
    expect(text).not.toContain('missing');
  });

  it('renders partial markup in linear time', { timeout: 0 }, () => {
    expectLinearScan((n) => '<'.repeat(n), renderOriginalString);
    expectLinearScan((n) => `${'<'.repeat(n)}\ny`, renderOriginalString);
    expectLinearScan((n) => '  \r\n'.repeat(n / 4), renderOriginalString);
  });

  it('preserves a large original HTML field with many distinct backtick runs', () => {
    const original = `<p>${'a`'.repeat(150_000)}</p>`;
    expect(decodeParliamentMarkdown(renderOriginalString(original)).strings).toEqual([original]);
  });
});
