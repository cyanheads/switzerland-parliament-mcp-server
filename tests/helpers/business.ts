/**
 * @fileoverview Synthetic business records and independent public-surface assertions.
 * @module tests/helpers/business
 */

import { z } from '@cyanheads/mcp-ts-core';
import { expect } from 'vitest';
import { decodeParliamentMarkdown, textContent } from './parliament.js';

/** Complete synthetic summary, with an unknown status and explicit timezone offset. */
export const businessRow = {
  ID: 20991234,
  Language: 'DE',
  BusinessShortNumber: '99.1234',
  Title: 'Étude [A] *B* \\ C | D',
  BusinessType: 3,
  BusinessTypeName: 'Synthetic motion',
  BusinessTypeAbbreviation: 'Mo.',
  BusinessStatus: 9999,
  BusinessStatusText: '',
  BusinessStatusDate: '/Date(0+0060)/',
  SubmissionDate: '/Date(0)/',
  SubmittedBy: "Synthetic O'Brien",
  SubmissionCouncil: 2,
  SubmissionCouncilName: 'Synthetic council',
  SubmissionSession: 50,
  Modified: '/Date(1000)/',
};

/** Expected summary is literal and independent of the production normalizer. */
export const businessSummary = {
  businessId: '20991234',
  metadataLanguage: 'de',
  sourceUrl: "https://ws.parlament.ch/odata.svc/Business(ID=20991234,Language='DE')?$format=json",
  shortNumber: '99.1234',
  title: 'Étude [A] *B* \\ C | D',
  typeId: '3',
  typeName: 'Synthetic motion',
  typeAbbreviation: 'Mo.',
  statusId: '9999',
  statusText: '',
  statusDate: '1970-01-01T01:00:00.000+01:00',
  submissionDate: '1970-01-01T00:00:00.000',
  submittedBy: "Synthetic O'Brien",
  submissionCouncilId: '2',
  submissionCouncilName: 'Synthetic council',
  submissionSessionId: '50',
  modifiedAt: '1970-01-01T00:00:01.000',
};

/** Parse continuation enrichment without casting the public structured response. */
export function businessNextCursor(result: { structuredContent?: unknown }): string {
  return z.object({ nextCursor: z.string() }).parse(result.structuredContent).nextCursor;
}

/** Reconstruct every public string, including JSON-fenced original HTML and real link targets. */
export function expectBusinessParity(result: {
  structuredContent?: unknown;
  content: readonly { type: string; text?: string }[];
}) {
  const decoded = decodeParliamentMarkdown(textContent(result));
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      expect(
        decoded.strings.some((line) => line.includes(value)) ||
          decoded.links.includes(value) ||
          decoded.images.includes(value),
        value,
      ).toBe(true);
    } else if (Array.isArray(value)) {
      for (const item of value) visit(item);
    } else if (value !== null && typeof value === 'object') {
      for (const item of Object.values(value)) visit(item);
    }
  };
  visit(result.structuredContent);
  return decoded;
}

/** One business of a synthetic author-scan corpus: whether the author matches it, and its scan cost. */
export interface ScanBusiness {
  readonly costMs?: number;
  readonly id: number;
  readonly match?: boolean;
}

/** One author-scan request the fake source received, with its ID bounds and fake-clock times. */
export interface ScanRequest {
  readonly hi: number | undefined;
  readonly lo: number | undefined;
  outcome?: 'answered' | 'aborted';
  settledAt?: number;
  readonly startedAt: number;
  readonly top: number;
}

/** `perYear` businesses numbered `Y0001` upward in every year block from `from` to `to`. */
export function yearBlocks(
  from: number,
  to: number,
  perYear: number,
  business: (id: number) => Omit<ScanBusiness, 'id'> = () => ({}),
): ScanBusiness[] {
  const corpus: ScanBusiness[] = [];
  for (let year = from; year <= to; year++)
    for (let index = 1; index <= perYear; index++) {
      const id = year * 10_000 + index;
      corpus.push({ id, ...business(id) });
    }
  return corpus;
}

/** One summary hydration the fake author source received: the business IDs it asked for. */
export interface HydrationRequest {
  readonly ids: readonly number[];
  readonly startedAt: number;
}

/**
 * A fake Business source for author scans, answering as the source does: the `ID`/`Language` rows
 * of the matches inside a request's `ID ge` and `ID lt` bounds, newest first, stopping at `$top`,
 * after the fake-clock time its scan costs (`baseMs` plus every visited business's `costMs`). An
 * `ID eq` hydration request gets the full synthetic summary of each requested business still in
 * the corpus after `baseMs`, and is recorded in `hydrations`, apart from the scans in `requests`.
 * An abort rejects either response. The corpus is read per request, so a test can delete from it
 * between calls.
 */
export function authorScanSource(corpus: readonly ScanBusiness[], baseMs = 0) {
  const requests: ScanRequest[] = [];
  const hydrations: HydrationRequest[] = [];
  const answer = (request: Request, body: unknown, costMs: number, entry?: ScanRequest) =>
    new Promise<Response>((resolve, reject) => {
      const settle = (outcome: 'answered' | 'aborted') => {
        if (!entry) return;
        entry.settledAt = performance.now();
        entry.outcome = outcome;
      };
      const timer = setTimeout(() => {
        settle('answered');
        resolve(Response.json(body));
      }, costMs);
      request.signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          settle('aborted');
          reject(request.signal.reason);
        },
        { once: true },
      );
    });
  const respond = (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const filter = url.searchParams.get('$filter') ?? '';
    const requested = [...filter.matchAll(/\bID eq (\d+)/g)].map((match) => Number(match[1]));
    if (requested.length > 0) {
      hydrations.push({ ids: requested, startedAt: performance.now() });
      const present = new Set(corpus.map((business) => business.id));
      const rows = requested.filter((id) => present.has(id)).map((ID) => ({ ...businessRow, ID }));
      return answer(request, { d: rows }, baseMs);
    }
    const bound = (pattern: RegExp) => {
      const value = pattern.exec(filter)?.[1];
      return value === undefined ? undefined : Number(value);
    };
    const entry: ScanRequest = {
      lo: bound(/\bID ge (\d+)/),
      hi: bound(/\bID lt (\d+)/),
      top: Number(url.searchParams.get('$top')),
      startedAt: performance.now(),
    };
    requests.push(entry);
    let costMs = baseMs;
    const rows: { ID: number; Language: string }[] = [];
    for (const business of [...corpus].sort((a, b) => b.id - a.id)) {
      if (entry.hi !== undefined && business.id >= entry.hi) continue;
      if (entry.lo !== undefined && business.id < entry.lo) break;
      costMs += business.costMs ?? 0;
      if (business.match) rows.push({ ID: business.id, Language: 'DE' });
      if (rows.length === entry.top) break;
    }
    return answer(request, { d: rows }, costMs, entry);
  };
  return { hydrations, requests, respond };
}
