/**
 * @fileoverview Bulletin roll-call joins across bounded OData batches and source pages.
 * @module tests/services/parliament/transcript-roll-calls.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { resolveTranscriptRollCalls } from '@/services/parliament/transcript-roll-calls.js';
import { getTranscript } from '@/services/parliament/transcript-service.js';
import { withWorkflow } from '@/services/parliament/workflow.js';
import { parliamentHttp } from '../../helpers/parliament.js';

let http: ReturnType<typeof parliamentHttp> | undefined;
afterEach(() => {
  http?.restore();
  vi.useRealTimers();
});

const announcement = {
  transcriptId: '336841',
  type: 2,
  council: 'N',
  sessionId: '5202',
  registrationNumber: 28507,
};
const rollCall = { ID: 32247, Language: 'FR', IdSession: 5202, RegistrationNumber: 28507 };

function lookup(
  passages: readonly Parameters<typeof resolveTranscriptRollCalls>[0][number][],
  signal?: AbortSignal,
) {
  return withWorkflow(
    createMockContext(signal === undefined ? {} : { signal }),
    async (workflow) => ({
      result: await resolveTranscriptRollCalls(passages, 'fr', workflow),
      sources: workflow.sources.map((source) => source.url),
    }),
  );
}

it('deduplicates passage keys and refuses to cross session or council boundaries', async () => {
  http = parliamentHttp((request) => {
    const url = new URL(request.url);
    expect(url.searchParams.get('$select')).toBe('ID,Language,IdSession,RegistrationNumber');
    expect(url.searchParams.get('$filter')).toBe(
      "Language eq 'FR' and ((IdSession eq 5202 and (RegistrationNumber eq 28507 or RegistrationNumber eq 28508)) or (IdSession eq 5113 and (RegistrationNumber eq 28507)))",
    );
    return Response.json({
      d: {
        results: [rollCall, { ...rollCall, IdSession: 5113, ID: 28507 }],
        __count: '2',
      },
    });
  });
  const result = await lookup([
    announcement,
    { ...announcement, transcriptId: '336842' },
    { ...announcement, transcriptId: '336843', council: 'S' },
    { ...announcement, transcriptId: '336844', council: undefined },
    { ...announcement, transcriptId: '336845', sessionId: '0061' },
    { ...announcement, transcriptId: '336846', type: 3 },
    { ...announcement, transcriptId: '336847', registrationNumber: 28508 },
    { ...announcement, transcriptId: '336848', sessionId: '5113' },
  ]);
  expect(result).toEqual({
    result: {
      status: 'resolved',
      value: new Map([
        ['336841', '32247'],
        ['336842', '32247'],
        ['336848', '28507'],
      ]),
    },
    sources: [http.calls[0]?.request.url],
  });
  expect(http.calls).toHaveLength(1);
});

it('establishes ambiguity across source pages without discarding unique matches', async () => {
  http = parliamentHttp((request) => {
    const url = new URL(request.url);
    const offset = Number(url.searchParams.get('$skip'));
    return Response.json({
      d: {
        results:
          offset === 0
            ? [rollCall]
            : [
                { ...rollCall, ID: 32248 },
                { ...rollCall, ID: 32249, RegistrationNumber: 28508 },
              ],
        __count: '3',
      },
    });
  });
  const { result, sources } = await lookup([
    announcement,
    { ...announcement, transcriptId: '336842', registrationNumber: 28508 },
  ]);
  expect(result).toEqual({ status: 'resolved', value: new Map([['336842', '32249']]) });
  expect(sources.map((source) => new URL(source).searchParams.get('$skip'))).toEqual(['0', '1']);
});

it('splits a maximum-size delivered page without exceeding the source query limit', async () => {
  const passages = Array.from({ length: 100 }, (_, index) => ({
    ...announcement,
    transcriptId: String(5000 + index),
    sessionId: String(2_147_483_647 - index),
    registrationNumber: 2_147_483_547 + index,
  }));
  const requestedPairs: string[] = [];
  http = parliamentHttp((request) => {
    const url = new URL(request.url);
    url.searchParams.set('$skip', '2147483647');
    expect(url.search.length - 1).toBeLessThanOrEqual(2048);
    const pairs = [
      ...(url.searchParams.get('$filter') ?? '').matchAll(
        /IdSession eq (\d+) and \(RegistrationNumber eq (\d+)\)/g,
      ),
    ];
    requestedPairs.push(...pairs.map((pair) => `${pair[1]}/${pair[2]}`));
    return Response.json({ d: [] });
  });
  expect((await lookup(passages)).result).toEqual({ status: 'resolved', value: new Map() });
  expect(requestedPairs).toEqual(passages.map((p) => `${p.sessionId}/${p.registrationNumber}`));
  expect(http.calls.length).toBeGreaterThan(1);
  expect(http.calls.length).toBeLessThan(6);
});

it.each([null, 'DE'])(
  'degrades when a returned roll call has invalid identity %s',
  async (value) => {
    http = parliamentHttp(() =>
      Response.json({
        d: {
          results: [
            { ...rollCall, ...(value === null ? { IdSession: value } : { Language: value }) },
          ],
        },
      }),
    );
    expect((await lookup([announcement])).result).toEqual({
      status: 'unavailable',
      reason: 'unexpected_response',
    });
  },
);

it('propagates caller cancellation without starting a retry', async () => {
  const controller = new AbortController();
  const reason = new DOMException('Stop the roll-call lookup', 'AbortError');
  http = parliamentHttp(() => {
    controller.abort(reason);
    return new Response('', { status: 503 });
  });
  await expect(lookup([announcement], controller.signal)).rejects.toBe(reason);
  expect(http.calls).toHaveLength(1);
});

it('does not dispatch when the lookup has no remaining time of its own', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  http = parliamentHttp(() => {
    throw new Error('Unexpected roll-call request');
  });
  const result = await withWorkflow(createMockContext(), (workflow) => {
    vi.advanceTimersByTime(44_000);
    return resolveTranscriptRollCalls([announcement], 'fr', workflow);
  });
  expect(result).toEqual({ status: 'unavailable', reason: 'bound_expired' });
  expect(http.calls).toHaveLength(0);
});

it('skips a pending optional retry when a required request observes a 429', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  let attempts = 0;
  http = parliamentHttp((request) => {
    const path = new URL(request.url).pathname;
    if (path === '/odata.svc/Vote') {
      attempts++;
      return attempts === 1
        ? new Response(null, { status: 503, headers: { 'Retry-After': '1' } })
        : Response.json({ d: [rollCall] });
    }
    if (path.startsWith('/odata.svc/Transcript('))
      return new Response(null, { status: 429, headers: { 'Retry-After': '3' } });
    throw new Error(`Unexpected path ${path}`);
  });
  const pending = lookup([announcement]);
  await vi.advanceTimersByTimeAsync(0);
  expect(attempts).toBe(1);

  // A 503 retains the optional retry policy and does not shed a different call.
  expect((await lookup([announcement])).result).toEqual({
    status: 'resolved',
    value: new Map([['336841', '32247']]),
  });
  await expect(
    withWorkflow(createMockContext(), (workflow) => getTranscript('336841', 'fr', false, workflow)),
  ).rejects.toMatchObject({ data: { status: 429, reason: 'upstream_rate_limited' } });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await pending).toEqual({
    result: { status: 'unavailable', reason: 'rate_limit_cooldown' },
    sources: [],
  });
  expect(attempts).toBe(2);
});
