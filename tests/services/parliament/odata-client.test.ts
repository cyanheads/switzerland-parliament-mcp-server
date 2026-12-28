/**
 * @fileoverview Real OData fetch/body/paging behavior against a synthetic network boundary.
 * @module tests/services/parliament/odata-client.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, type McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildODataUrl,
  MAX_SOURCE_SKIP,
  ODataClient,
  type ODataQuery,
} from '@/services/parliament/odata-client.js';
import { withWorkflow } from '@/services/parliament/workflow.js';
import { parliamentHttp } from '../../helpers/parliament.js';

const query = {
  entity: 'Session',
  language: 'fr',
  select: ['ID', 'Language', 'SessionName'],
  orderBy: [{ field: 'ID', direction: 'asc' }],
  filter: "substringof('L''école & été',SessionName)",
} satisfies ODataQuery;
const row = z.object({ ID: z.number().int() });
let http: ReturnType<typeof parliamentHttp>;

beforeEach(() => {
  http = parliamentHttp(() => {
    throw new Error('Unexpected request.');
  });
});
afterEach(() => {
  http.restore();
  vi.useRealTimers();
});

function respond(factory: (request: Request) => Response | Promise<Response>) {
  http.reset();
  http.route({
    match: (request) => new URL(request.url).origin === 'https://ws.parlament.ch',
    respond: factory,
  });
}

function collection(limit = 3, offset = 0, signal = new AbortController().signal) {
  return withWorkflow(createMockContext({ signal }), async (workflow) => ({
    page: await new ODataClient().collection(query, row, { limit, offset }, workflow),
    sources: workflow.sources,
  }));
}

describe('OData request and complete pages', () => {
  it('omits optional counts through recursive count-free source continuations', async () => {
    respond((request) => {
      const url = new URL(request.url);
      const skip = Number(url.searchParams.get('$skip'));
      const next = new URL(url);
      next.searchParams.set('$skip', String(skip + 1));
      return Response.json({
        d: {
          results: [{ ID: skip + 1 }],
          ...(skip < 2 && { __next: next.href }),
        },
      });
    });
    const result = await withWorkflow(createMockContext(), (workflow) =>
      new ODataClient().collection(
        { ...query, includeCount: false },
        row,
        { limit: 4, offset: 0 },
        workflow,
      ),
    );
    expect(result).toEqual({ items: [{ ID: 1 }, { ID: 2 }, { ID: 3 }], hasMore: false });
    expect(
      http.calls.map(({ request }) => {
        const url = new URL(request.url);
        return [
          url.searchParams.get('$skip'),
          url.searchParams.get('$top'),
          url.searchParams.has('$inlinecount'),
        ];
      }),
    ).toEqual([
      ['0', '4', false],
      ['1', '3', false],
      ['2', '2', false],
    ]);
  });

  it('rejects a continuation that introduces a count into a count-free query', async () => {
    respond((request) => {
      const next = new URL(request.url);
      next.searchParams.set('$skip', '1');
      next.searchParams.set('$inlinecount', 'allpages');
      return Response.json({ d: { results: [{ ID: 1 }], __next: next.href } });
    });
    await expect(
      withWorkflow(createMockContext(), (workflow) =>
        new ODataClient().collection(
          { ...query, includeCount: false },
          row,
          { limit: 3, offset: 0 },
          workflow,
        ),
      ),
    ).rejects.toMatchObject({ code: JsonRpcErrorCode.SerializationError });
    expect(http.calls).toHaveLength(1);
  });

  it('builds an encoded fixed-origin language-constrained query', () => {
    const url = buildODataUrl(query, 3, 9);
    expect(url.origin).toBe('https://ws.parlament.ch');
    expect(url.pathname).toBe('/odata.svc/Session');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      $format: 'json',
      $filter: "Language eq 'FR' and (substringof('L''école & été',SessionName))",
      $select: 'ID,Language,SessionName',
      $orderby: 'ID asc',
      $inlinecount: 'allpages',
      $top: '3',
      $skip: '9',
    });
    expect(() => buildODataUrl({ ...query, select: ['ID&$filter=bad'] }, 1, 0)).toThrow();
    expect(() => buildODataUrl({ ...query, orderBy: [] }, 1, 0)).toThrow();
  });

  it('limits wildcard selection to the compact Bulletin projection', () => {
    const select = ['*', 'Subjects/Meetings/PublicationStatus'];
    expect(() => buildODataUrl({ ...query, select }, 1, 0)).toThrow();
    const bulletin = { ...query, entity: 'Transcript', select } as const;
    expect(buildODataUrl(bulletin, 1, 0).searchParams.get('$select')).toBe(
      '*,Subjects/Meetings/PublicationStatus',
    );
    expect(() => buildODataUrl({ ...bulletin, select: ['*'] }, 1, 0)).toThrow();
    expect(() => buildODataUrl({ ...bulletin, select: [...select, 'ID'] }, 1, 0)).toThrow();
    expect(() => buildODataUrl({ ...bulletin, expand: ['*'] }, 1, 0)).toThrow();
    expect(() =>
      buildODataUrl({ ...bulletin, orderBy: [{ field: '*', direction: 'desc' }] }, 1, 0),
    ).toThrow();
  });

  it('accepts verbose bare arrays and strips additive upstream properties', async () => {
    respond(() =>
      Response.json({
        d: [
          {
            ID: 1,
            AddedLater: 'ignored',
            Navigation: { __deferred: { uri: 'https://example.test/' } },
          },
        ],
      }),
    );
    const result = await collection();
    expect(result.page).toEqual({ items: [{ ID: 1 }], hasMore: false });
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toEqual({
      url: http.calls[0]?.request.url,
      retrievedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
  });

  it('fills count-backed pages without __next and advances by actual source rows', async () => {
    respond((request) => {
      const url = new URL(request.url);
      const skip = url.searchParams.get('$skip');
      return Response.json({
        d: { results: skip === '5' ? [{ ID: 6 }] : [{ ID: 7 }, { ID: 8 }], __count: '12' },
      });
    });
    expect((await collection(3, 5)).page).toEqual({
      items: [{ ID: 6 }, { ID: 7 }, { ID: 8 }],
      totalCount: 12,
      hasMore: true,
      nextOffset: 8,
    });
    expect(
      http.calls.map(({ request }) => {
        const url = new URL(request.url);
        return [url.searchParams.get('$skip'), url.searchParams.get('$top')];
      }),
    ).toEqual([
      ['5', '3'],
      ['6', '2'],
    ]);
  });

  it('retains opaque skiptoken bytes and every semantic query option across source pages', async () => {
    const token = "opaque,+/=é'";
    respond((request) => {
      const url = new URL(request.url);
      if (url.searchParams.has('$skiptoken'))
        return Response.json({ d: { results: [{ ID: 2 }, { ID: 3 }], __count: '3' } });
      url.pathname = '/OData.svc/Session';
      url.searchParams.set('$skiptoken', token);
      return Response.json({ d: { results: [{ ID: 1 }], __count: '3', __next: url.href } });
    });
    expect((await collection()).page).toEqual({
      items: [{ ID: 1 }, { ID: 2 }, { ID: 3 }],
      totalCount: 3,
      hasMore: false,
    });
    const first = new URL(http.calls[0]?.request.url ?? '');
    const second = new URL(http.calls[1]?.request.url ?? '');
    expect(second.searchParams.get('$skiptoken')).toBe(token);
    expect(second.searchParams.get('$top')).toBe('2');
    for (const key of ['$format', '$filter', '$select', '$orderby', '$inlinecount'])
      expect(second.searchParams.get(key)).toBe(first.searchParams.get(key));
  });

  it.each([
    { count: '0', offset: 0 },
    { count: '4', offset: 4 },
    { count: '4', offset: 8 },
  ])('keeps empty and past-end totals honest (%o)', async ({ count, offset }) => {
    respond(() => Response.json({ d: { results: [], __count: count } }));
    expect((await collection(3, offset)).page).toEqual({
      items: [],
      hasMore: false,
      totalCount: Number(count),
    });
  });

  it.each(['host', 'entity', 'language', 'option', 'fragment', 'duplicate', 'cycle'])(
    'rejects %s continuations even beyond the caller page',
    async (attack) => {
      respond((request) => {
        const next = new URL(request.url);
        next.searchParams.set('$skip', '1');
        if (attack === 'host') next.hostname = 'ws.parlament.ch.example.test';
        if (attack === 'entity') next.pathname = '/odata.svc/Person';
        if (attack === 'language') next.searchParams.set('$filter', "Language eq 'DE'");
        if (attack === 'option') next.searchParams.set('$danger', '1');
        if (attack === 'fragment') next.hash = 'secret';
        if (attack === 'duplicate') next.searchParams.append('$top', '1');
        if (attack === 'cycle') next.searchParams.set('$skip', '0');
        return Response.json({ d: { results: [{ ID: 1 }], __next: next.href } });
      });
      await expect(collection(1)).rejects.toMatchObject({
        code: JsonRpcErrorCode.SerializationError,
      });
      expect(http.calls).toHaveLength(1);
    },
  );

  it('rejects repeated opaque tokens and source pages that stop making progress', async () => {
    respond((request) => {
      const next = new URL(request.url);
      next.searchParams.set('$skiptoken', 'same');
      return Response.json({ d: { results: [{ ID: http.calls.length }], __next: next.href } });
    });
    await expect(collection()).rejects.toMatchObject({ code: JsonRpcErrorCode.SerializationError });
    expect(http.calls).toHaveLength(2);
    respond(() => Response.json({ d: { results: [], __count: '3' } }));
    await expect(collection()).rejects.toMatchObject({ code: JsonRpcErrorCode.SerializationError });
  });

  it('validates keyed entity ranges and distinguishes explicit null from missing paths', async () => {
    respond(() => Response.json({ d: { ID: 7, Ignored: 'extra' } }));
    await expect(
      withWorkflow(createMockContext(), (workflow) =>
        new ODataClient().entity(
          { entity: 'Transcript', id: '9007199254740993', language: 'fr', select: ['ID'] },
          row,
          workflow,
        ),
      ),
    ).resolves.toEqual({ ID: 7 });
    expect(decodeURIComponent(new URL(http.calls[0]?.request.url ?? '').pathname)).toBe(
      "/odata.svc/Transcript(ID=9007199254740993L,Language='FR')",
    );
    respond(() => Response.json({ d: null }));
    await expect(
      withWorkflow(createMockContext(), (workflow) =>
        new ODataClient().entity(
          { entity: 'Vote', id: '7', language: 'de', select: ['ID'] },
          row,
          workflow,
        ),
      ),
    ).resolves.toBeUndefined();
  });

  it('tracks source continuation through three partial pages to the 1000-row maximum', async () => {
    respond((request) => {
      const url = new URL(request.url);
      const skip = Number(url.searchParams.get('$skip'));
      const size = Math.min(400, 1000 - skip);
      const next = new URL(url);
      next.searchParams.set('$skip', String(skip + size));
      return Response.json({
        d: {
          results: Array.from({ length: size }, (_, index) => ({ ID: skip + index + 1 })),
          __count: '1000',
          ...(skip + size < 1000 && { __next: next.href }),
        },
      });
    });
    const result = await collection(1000);
    expect(result.page.items).toHaveLength(1000);
    expect(result.page.items[999]).toEqual({ ID: 1000 });
    expect(result.page.hasMore).toBe(false);
    expect(result.sources).toHaveLength(3);
    expect(http.calls.map(({ request }) => new URL(request.url).searchParams.get('$skip'))).toEqual(
      ['0', '400', '800'],
    );
  });

  it.each(['changed-count', 'too-many', 'beyond-total', 'invalid-count'])(
    'rejects inconsistent %s pagination',
    async (failure) => {
      respond(() => {
        if (failure === 'too-many')
          return Response.json({ d: [{ ID: 1 }, { ID: 2 }, { ID: 3 }, { ID: 4 }] });
        return Response.json({
          d: {
            results: [{ ID: http.calls.length }],
            __count:
              failure === 'invalid-count'
                ? '9007199254740992'
                : failure === 'beyond-total'
                  ? '0'
                  : http.calls.length === 1
                    ? '3'
                    : '4',
          },
        });
      });
      await expect(collection()).rejects.toMatchObject({
        code: JsonRpcErrorCode.SerializationError,
      });
    },
  );

  it('maps keyed 404 to missing with provenance but rejects collection 404', async () => {
    respond(() => Response.json({ error: { innererror: 'do not publish' } }, { status: 404 }));
    const result = await withWorkflow(createMockContext(), async (workflow) => ({
      item: await new ODataClient().entity(
        { entity: 'Vote', id: '7', language: 'de', select: ['ID'] },
        row,
        workflow,
      ),
      sources: workflow.sources,
    }));
    expect(result.item).toBeUndefined();
    expect(result.sources).toHaveLength(1);
    await expect(collection()).rejects.toMatchObject({
      code: JsonRpcErrorCode.InternalError,
      data: { status: 404 },
    });
  });
});

describe('OData request length', () => {
  /** The test query padded so its URL-encoded query string is exactly `bytes` long. */
  function sizedQuery(bytes: number, character: 'a' | 'é', limit = 3, offset = 0): ODataQuery {
    const padded = (text: string) => ({ ...query, filter: `substringof('${text}',SessionName)` });
    const length = (text: string) => buildODataUrl(padded(text), limit, offset).search.length - 1;
    const repeated = character.repeat(
      Math.floor((bytes - length('')) / (length(character) - length(''))),
    );
    return padded(repeated + 'a'.repeat(bytes - length(repeated)));
  }

  /** The source answers an over-long query string with an IIS HTML page, never JSON. */
  function respondLikeSource(body: unknown) {
    respond((request) =>
      new URL(request.url).search.length - 1 > 2048
        ? new Response(
            '<!DOCTYPE html><html><head><title>404 - File or directory not found.</title></head></html>',
            { status: 404, headers: { 'Content-Type': 'text/html' } },
          )
        : Response.json(body),
    );
  }

  it('dispatches a query string of exactly 2048 encoded bytes', async () => {
    respondLikeSource({ d: { results: [{ ID: 1 }], __count: '1' } });
    const result = await withWorkflow(createMockContext(), (workflow) =>
      new ODataClient().collection(sizedQuery(2048, 'a'), row, { limit: 3, offset: 0 }, workflow),
    );
    expect(result).toEqual({ items: [{ ID: 1 }], totalCount: 1, hasMore: false });
    expect(http.calls).toHaveLength(1);
    expect(new URL(http.calls[0]?.request.url ?? '').search.length - 1).toBe(2048);
  });

  it.each(['a', 'é'] as const)(
    'refuses a %s-padded query string one encoded byte over the limit before dispatch',
    async (character) => {
      vi.useFakeTimers();
      respondLikeSource({ d: [] });
      const sized = sizedQuery(2049, character);
      const encoded = buildODataUrl(sized, 3, 0).search.slice(1);
      expect(encoded).toHaveLength(2049);
      if (character === 'é')
        expect(decodeURIComponent(encoded.replaceAll('+', ' ')).length).toBeLessThan(800);
      // No timer is advanced: a retry backoff or deadline wait would leave this pending.
      const result = await withWorkflow(createMockContext(), async (workflow) => ({
        error: await new ODataClient()
          .collection(sized, row, { limit: 3, offset: 0 }, workflow)
          .catch((caught: unknown) => caught),
        sources: workflow.sources,
      }));
      expect(result.error).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        message:
          'The text filters make the Parliament request 2049 bytes after URL encoding; the service accepts at most 2048.',
        data: { reason: 'request_too_long' },
      });
      expect(http.calls).toHaveLength(0);
      expect(result.sources).toEqual([]);
    },
  );

  it('checks every source page a collection dispatches, not only the first', async () => {
    respondLikeSource({ d: { results: [{ ID: 10 }], __count: '12' } });
    const error = await withWorkflow(createMockContext(), (workflow) =>
      new ODataClient().collection(
        sizedQuery(2048, 'a', 3, 9),
        row,
        { limit: 3, offset: 9 },
        workflow,
      ),
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      message: expect.stringContaining('2049 bytes'),
      data: { reason: 'request_too_long' },
    });
    expect(
      http.calls.map(({ request }) => {
        const url = new URL(request.url);
        return [url.searchParams.get('$skip'), url.search.length - 1];
      }),
    ).toEqual([['9', 2048]]);
  });

  it('refuses an over-limit keyed lookup instead of reading the source page as a miss', async () => {
    respondLikeSource({ d: { ID: 7 } });
    const error = await withWorkflow(createMockContext(), (workflow) =>
      new ODataClient().entity(
        { entity: 'Vote', id: '7', language: 'de', select: ['ID', `A${'a'.repeat(2100)}`] },
        row,
        workflow,
      ),
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'request_too_long' },
    });
    expect(http.calls).toHaveLength(0);
  });
});

describe('OData source skip range', () => {
  /** The source parses `$skip` as a signed Int32 and answers a larger value with HTTP 400. */
  function respondLikeInt32Source(page: (skip: number) => unknown) {
    respond((request) => {
      const skip = Number(new URL(request.url).searchParams.get('$skip'));
      return skip > 2_147_483_647
        ? Response.json(
            {
              error: {
                code: '',
                message: { lang: 'de-CH', value: `Incorrect format for $skip argument '${skip}'.` },
              },
            },
            { status: 400 },
          )
        : Response.json(page(skip));
    });
  }

  const sentSkips = () =>
    http.calls.map(({ request }) => new URL(request.url).searchParams.get('$skip'));

  it.each([
    [0, '0'],
    [2_147_483_646, '2147483646'],
    [2_147_483_647, '2147483647'],
    [2_147_483_648, '2147483647'],
    [Number.MAX_SAFE_INTEGER, '2147483647'],
  ])('sends offset %i as $skip %s', (offset, skip) => {
    expect(buildODataUrl(query, 3, offset).searchParams.get('$skip')).toBe(skip);
  });

  it('rejects an offset beyond the safe integer range before building a request', () => {
    expect(() => buildODataUrl(query, 3, Number.MAX_SAFE_INTEGER + 1)).toThrow();
    expect(MAX_SOURCE_SKIP).toBe(2_147_483_647);
  });

  it.each([2_147_483_647, 2_147_483_648, Number.MAX_SAFE_INTEGER])(
    'answers offset %i with the empty counted page of the largest source skip',
    async (offset) => {
      respondLikeInt32Source(() => ({ d: { results: [], __count: '185' } }));
      const result = await collection(3, offset);
      expect(result.page).toEqual({ items: [], hasMore: false, totalCount: 185 });
      expect(sentSkips()).toEqual(['2147483647']);
      expect(result.sources).toEqual([
        { url: http.calls[0]?.request.url, retrievedAt: expect.any(String) },
      ]);
    },
  );

  it('measures rows beyond the total from the caller offset, not the capped skip', async () => {
    // The capped skip reads the last of 2^31 rows; from the caller's offset it lies past the end.
    respondLikeInt32Source((skip) => ({
      d: { results: [{ ID: skip + 1 }], __count: '2147483648' },
    }));
    await expect(collection(3, 2_147_483_648)).rejects.toMatchObject({
      code: JsonRpcErrorCode.SerializationError,
      message: 'Parliament returned rows beyond the advertised total.',
    });
    expect(sentSkips()).toEqual(['2147483647']);
  });
});

describe('OData failures and resilience', () => {
  it.each([400, 401, 403, 404])('never retries HTTP %i or exposes .NET bodies', async (status) => {
    respond(() => Response.json({ error: { innererror: 'private-dotnet-stack' } }, { status }));
    const error = await collection().catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code:
        status === 401 || status === 403
          ? JsonRpcErrorCode.ServiceUnavailable
          : JsonRpcErrorCode.InternalError,
      message: `Parliament Session request failed with HTTP ${status}.`,
    });
    expect((error as McpError).data).toEqual({ status, endpoint: 'Session', retryable: false });
    expect(http.calls).toHaveLength(1);
  });

  it('reports a proxy HTML error page by its bare status, never its markup', async () => {
    vi.useFakeTimers();
    respond(
      () =>
        new Response(
          '<!doctype html><html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>',
          { status: 502, headers: { 'Content-Type': 'text/html' } },
        ),
    );
    const pending = collection().catch((caught: unknown) => caught);
    await vi.runAllTimersAsync();
    const error = await pending;
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      message: 'Parliament Session request failed with HTTP 502. (failed after 2 attempts)',
      data: { status: 502, endpoint: 'Session', retryable: true },
    });
    expect(JSON.stringify((error as McpError).data)).not.toMatch(/<|nginx|Bad Gateway/);
    expect(http.calls).toHaveLength(2);
  });

  it.each(['{broken', '{"d":{"results":[{"ID":"wrong"}]}}'])(
    'never retries completed invalid payload %s',
    async (body) => {
      respond(() => new Response(body));
      await expect(collection()).rejects.toMatchObject({
        code: JsonRpcErrorCode.SerializationError,
      });
      expect(http.calls).toHaveLength(1);
    },
  );

  it('retries a failed body stream once and records only the contributing response', async () => {
    vi.useFakeTimers();
    respond(() =>
      http.calls.length === 1
        ? new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('{"d":'));
                controller.error(new TypeError('connection reset'));
              },
            }),
          )
        : Response.json({ d: [{ ID: 1 }] }),
    );
    const pending = collection();
    const assertion = expect(pending).resolves.toMatchObject({
      page: { items: [{ ID: 1 }] },
      sources: [{ url: expect.any(String), retrievedAt: expect.any(String) }],
    });
    await vi.runAllTimersAsync();
    await assertion;
    expect(http.calls).toHaveLength(2);
  });

  it('reports a body stream that fails on every attempt as a retryable source stream failure', async () => {
    vi.useFakeTimers();
    respond(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"d":'));
              controller.error(new TypeError('connection reset'));
            },
          }),
        ),
    );
    const pending = collection().catch((caught: unknown) => caught);
    await vi.runAllTimersAsync();
    const error = await pending;
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      message: 'Parliament Session response stream failed. (failed after 2 attempts)',
      data: { endpoint: 'Session', retryable: true, retryAttempts: 2 },
    });
    expect(http.calls).toHaveLength(2);
  });

  it.each([503, 429, 'html'] as const)('retries transient %s once', async (failure) => {
    vi.useFakeTimers();
    respond(() =>
      http.calls.length === 1
        ? failure === 'html'
          ? new Response('<!doctype html><html>Gateway</html>')
          : new Response('', { status: failure, headers: { 'Retry-After': '1' } })
        : Response.json({ d: [] }),
    );
    const pending = collection();
    const assertion = expect(pending).resolves.toMatchObject({
      page: { items: [], hasMore: false },
    });
    await vi.runAllTimersAsync();
    await assertion;
    expect(http.calls).toHaveLength(2);
  });

  it('stops cancellation during fetch and never starts a second request', async () => {
    const controller = new AbortController();
    const reason = new DOMException('Research cancelled.', 'AbortError');
    respond(
      (request) =>
        new Promise((_resolve, reject) => {
          request.signal.addEventListener('abort', () => reject(request.signal.reason), {
            once: true,
          });
          controller.abort(reason);
        }),
    );
    await expect(collection(3, 0, controller.signal)).rejects.toBe(reason);
    expect(http.calls).toHaveLength(1);
  });

  it('cancels during retry backoff without another fetch', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const reason = new DOMException('Stop retrying.', 'AbortError');
    respond(() => new Response('', { status: 503 }));
    const pending = collection(3, 0, controller.signal);
    const assertion = expect(pending).rejects.toBe(reason);
    await vi.advanceTimersByTimeAsync(0);
    controller.abort(reason);
    await assertion;
    expect(http.calls).toHaveLength(1);
  });

  it('stops cancellation while consuming a response body', async () => {
    const controller = new AbortController();
    const reason = new DOMException('Stop reading response.', 'AbortError');
    let bodyStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      bodyStarted = resolve;
    });
    respond(
      (request) =>
        new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue(new TextEncoder().encode('{"d":'));
              request.signal.addEventListener('abort', () => stream.error(request.signal.reason), {
                once: true,
              });
              bodyStarted?.();
            },
          }),
        ),
    );
    const pending = collection(3, 0, controller.signal);
    const assertion = expect(pending).rejects.toBe(reason);
    await started;
    controller.abort(reason);
    await assertion;
    expect(http.calls).toHaveLength(1);
  });

  it('shares the remaining deadline with a second page and its body read', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    respond(
      (request) =>
        new Response(
          new ReadableStream({
            start(stream) {
              request.signal.addEventListener('abort', () => stream.error(request.signal.reason), {
                once: true,
              });
              if (http.calls.length === 1) {
                setTimeout(() => {
                  stream.enqueue(
                    new TextEncoder().encode('{"d":{"results":[{"ID":1}],"__count":"3"}}'),
                  );
                  stream.close();
                }, 20_000);
              }
            },
          }),
        ),
    );
    const pending = collection();
    const assertion = expect(pending).rejects.toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'workflow_deadline_exceeded' },
    });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(http.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(25_000);
    await assertion;
    expect(http.calls).toHaveLength(2);
  });

  it('retries only classified network failures and exhausts after one retry', async () => {
    vi.useFakeTimers();
    respond(() => {
      throw new TypeError('fetch failed');
    });
    const pending = collection();
    const assertion = expect(pending).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { retryable: true },
    });
    await vi.runAllTimersAsync();
    await assertion;
    expect(http.calls).toHaveLength(2);
    respond(() => {
      throw new Error('Programmer mistake');
    });
    await expect(collection()).rejects.toMatchObject({
      code: JsonRpcErrorCode.InternalError,
      data: { retryable: false },
    });
    expect(http.calls).toHaveLength(1);
  });

  it.each([
    { header: '999', expected: 999 },
    { header: '3', expected: 3 },
  ])(
    'fails fast on HTTP 429 with Retry-After: $header past the retry cap and keeps numeric retryAfter',
    async ({ header, expected }) => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      respond(() => new Response('', { status: 429, headers: { 'Retry-After': header } }));
      const error = await collection().catch((caught: unknown) => caught);
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.RateLimited,
        data: {
          status: 429,
          endpoint: 'Session',
          retryable: true,
          reason: 'upstream_rate_limited',
          retryAfter: expected,
        },
      });
      expect(typeof (error as McpError).data?.retryAfter).toBe('number');
      expect(http.calls).toHaveLength(1);
    },
  );

  it('waits out a Retry-After within the retry cap before retrying once', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    respond(() =>
      http.calls.length === 1
        ? new Response('', { status: 429, headers: { 'Retry-After': '1' } })
        : Response.json({ d: [{ ID: 1 }] }),
    );
    const pending = collection();
    await vi.advanceTimersByTimeAsync(999);
    expect(http.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toMatchObject({ page: { items: [{ ID: 1 }], hasMore: false } });
    expect(http.calls).toHaveLength(2);
  });

  it('bounds optional-read cooldown from numeric Retry-After (0, missing fallback, and 10 s cap)', async () => {
    // Advance fake performance past any cooldown set by earlier 429 tests in this file.
    const priorNow = Math.ceil(performance.now());
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
    vi.advanceTimersByTime(priorNow + 10_001);
    const optionalCollection = () =>
      withWorkflow(createMockContext(), (workflow) =>
        new ODataClient({ shedDuringRateLimit: true }).collection(
          query,
          row,
          { limit: 1, offset: 0 },
          workflow,
        ),
      );

    // Retry-After: 0 sets a 0 ms cooldown, so the next optional read dispatches immediately.
    respond(() =>
      http.calls.length === 1
        ? new Response('', { status: 429, headers: { 'Retry-After': '0' } })
        : Response.json({ d: [{ ID: 1 }] }),
    );
    await expect(optionalCollection()).rejects.toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: { reason: 'upstream_rate_limited', retryAfter: 0 },
    });
    expect(http.calls).toHaveLength(1);
    await expect(optionalCollection()).resolves.toMatchObject({ items: [{ ID: 1 }] });
    expect(http.calls).toHaveLength(2);

    // Absent Retry-After falls back to the 2-second default cooldown.
    respond(() =>
      http.calls.length === 1
        ? new Response('', { status: 429 })
        : Response.json({ d: [{ ID: 2 }] }),
    );
    await expect(optionalCollection()).rejects.toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: { reason: 'upstream_rate_limited' },
    });
    expect(http.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_999);
    await expect(optionalCollection()).rejects.toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: { reason: 'optional_lookup_rate_limit_cooldown' },
    });
    expect(http.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(optionalCollection()).resolves.toMatchObject({ items: [{ ID: 2 }] });
    expect(http.calls).toHaveLength(2);

    // Retry-After above 10 seconds caps the optional cooldown at 10 seconds.
    respond(() =>
      http.calls.length === 1
        ? new Response('', { status: 429, headers: { 'Retry-After': '999' } })
        : Response.json({ d: [{ ID: 3 }] }),
    );
    await expect(optionalCollection()).rejects.toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: { reason: 'upstream_rate_limited', retryAfter: 999 },
    });
    expect(http.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(9_999);
    await expect(optionalCollection()).rejects.toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: { reason: 'optional_lookup_rate_limit_cooldown' },
    });
    expect(http.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(optionalCollection()).resolves.toMatchObject({ items: [{ ID: 3 }] });
    expect(http.calls).toHaveLength(2);
  });
});
