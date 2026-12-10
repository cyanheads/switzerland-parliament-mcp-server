/**
 * @fileoverview Transcript query and roll-call enrichment through the normal MCP contract.
 * @module tests/mcp-server/tools/transcript-enrichment.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { searchTranscriptsTool } from '@/mcp-server/tools/definitions/search-transcripts.tool.js';
import { decodeParliamentMarkdown, parliamentHttp, textContent } from '../../helpers/parliament.js';

if (!searchTranscriptsTool.enrichment)
  throw new Error('Transcript enrichment contract must be declared.');
const WireSchema = searchTranscriptsTool.output.extend(searchTranscriptsTool.enrichment);

const announcement = {
  ID: '336841',
  Language: 'DE',
  Type: 2,
  IdSession: '5202',
  MeetingCouncilAbbreviation: 'N',
  VoteId: '28507',
  VoteBusinessNumber: 20230073,
  Text: '<pd_text><p>Schlussabstimmung</p></pd_text>',
};

let http: ReturnType<typeof parliamentHttp> | undefined;
afterEach(() => {
  http?.restore();
  vi.useRealTimers();
});

it('keeps source vote registration and text size on a query page in debate order', async () => {
  http = parliamentHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname === '/odata.svc/Vote') return Response.json({ d: [] });
    expect(url.pathname).toBe('/odata.svc/Transcript');
    expect(url.searchParams.get('$filter')).toContain("substringof('schluss',Text)");
    expect(url.searchParams.get('$orderby')).toBe(
      'MeetingDate asc,MeetingVerbalixOid asc,IdSubject asc,SortOrder asc,ID asc',
    );
    return Response.json({ d: { results: [announcement], __count: '2' } });
  });
  const result = await runToolContract(searchTranscriptsTool, {
    sessionId: '5202',
    query: 'schluss',
    limit: 1,
  });
  expect(result.structuredContent).toMatchObject({
    transcripts: [{ transcriptId: '336841', voteId: '28507', textSizeBytes: 43 }],
    nextOffset: 1,
    totalCount: 2,
  });
  expect(WireSchema.parse(result.structuredContent).transcripts[0]?.text).toBeUndefined();
  expect(textContent(result)).toContain('28507');
});

it('resolves an exact Nationalrat announcement to its Vote ID on both surfaces', async () => {
  http = parliamentHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/odata.svc/Transcript('))
      return Response.json({ d: announcement });
    expect(url.pathname).toBe('/odata.svc/Vote');
    expect(url.searchParams.get('$filter')).toBe(
      "Language eq 'DE' and ((IdSession eq 5202 and (RegistrationNumber eq 28507)))",
    );
    return Response.json({
      d: { results: [{ ID: 32247, Language: 'DE', IdSession: 5202, RegistrationNumber: 28507 }] },
    });
  });
  const result = await runToolContract(searchTranscriptsTool, { transcriptId: '336841' });
  expect(result.structuredContent).toMatchObject({
    found: true,
    transcripts: [{ voteId: '28507', registrationNumber: 28507, rollCallVoteId: '32247' }],
  });
  expect(textContent(result)).toContain('registrationNumber');
  expect(textContent(result)).toContain('32247');
});

it('adds a visible search match without changing the original source projection', async () => {
  http = parliamentHttp((request) => {
    const url = new URL(request.url);
    expect(url.pathname).toBe('/odata.svc/Transcript');
    expect(url.searchParams.get('$select')?.split(',')).toContain('Text');
    return Response.json({
      d: {
        results: [
          {
            ID: '419557',
            Language: 'DE',
            Text: '<pd_text><p>Bei 2 Enthaltungen ge<b>fass</b>t &amp; sehr gefasst.</p></pd_text>',
          },
        ],
        __count: '1',
      },
    });
  });
  const result = await runToolContract(searchTranscriptsTool, {
    sessionId: '5215',
    query: 'Efas',
  });
  expect(result.structuredContent).toMatchObject({
    transcripts: [{ match: { excerpt: 'Bei 2 Enthaltungen gefasst & sehr gefasst.', count: 2 } }],
    totalCount: 1,
  });
  expect(textContent(result)).toContain('Bei 2 Enthaltungen gefasst & sehr gefasst.');
});

it('keeps a bounded Unicode preview around the first hit and counts hits outside it', async () => {
  const before = '😺'.repeat(200);
  const after = '🦉'.repeat(200);
  http = parliamentHttp(() =>
    Response.json({
      d: [{ ID: '419557', Language: 'DE', Text: `<p>${before} a.b É ${after} A.B é</p>` }],
    }),
  );
  const result = await runToolContract(searchTranscriptsTool, {
    sessionId: '5215',
    query: 'a.b é',
  });
  const parsed = searchTranscriptsTool.output.parse(result.structuredContent);
  expect(parsed.transcripts[0]?.match).toEqual({
    excerpt: `…${'😺'.repeat(75)} a.b É ${'🦉'.repeat(76)}…`,
    count: 2,
  });
  const preview = parsed.transcripts[0]?.match?.excerpt ?? '';
  expect(Array.from(preview)).toHaveLength(160);
  expect(textContent(result)).toContain(preview);
});

it('omits previews on full text, markup-only hits, and absent source text', async () => {
  const text = '<p data-value="pd_text > demo">As published</p>';
  const rows = [text, null, ''].map((Text, index) => ({
    ID: String(index + 1),
    Language: 'DE',
    Text,
  }));
  http = parliamentHttp(() => Response.json({ d: { results: rows, __count: '3' } }));
  const meta = await runToolContract(searchTranscriptsTool, {
    sessionId: '5215',
    query: 'pd_text',
  });
  const notices = searchTranscriptsTool.output.parse(meta.structuredContent);
  expect(notices.transcripts.map((row) => row.match)).toEqual([undefined, undefined, undefined]);
  expect(notices.transcripts.map((row) => row.textSizeBytes)).toEqual([47, undefined, 0]);
  expect(textContent(meta)).not.toContain('excerpt');
  const full = await runToolContract(searchTranscriptsTool, {
    sessionId: '5215',
    query: 'published',
    includeText: true,
  });
  const fullRows = searchTranscriptsTool.output.parse(full.structuredContent).transcripts;
  expect(fullRows.map((row) => row.match)).toEqual([undefined, undefined, undefined]);
  expect(fullRows.map((row) => row.text)).toEqual([text, undefined, '']);
  expect(decodeParliamentMarkdown(textContent(full)).strings).toContain(text);
  expect(http.calls).toHaveLength(2);
});

it('enriches only the delivered page and preserves an empty past-end page', async () => {
  const rows = [announcement, { ...announcement, ID: '336842', VoteId: '28508' }];
  http = parliamentHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname === '/odata.svc/Vote') {
      expect(url.searchParams.get('$filter')).toContain('RegistrationNumber eq 28508');
      expect(url.searchParams.get('$filter')).not.toContain('28507');
      return Response.json({
        d: [{ ID: 32248, Language: 'DE', IdSession: 5202, RegistrationNumber: 28508 }],
      });
    }
    expect(url.pathname).toBe('/odata.svc/Transcript');
    const offset = Number(url.searchParams.get('$skip'));
    const limit = Number(url.searchParams.get('$top'));
    return Response.json({ d: { results: rows.slice(offset, offset + limit), __count: '2' } });
  });
  const page = await runToolContract(searchTranscriptsTool, {
    sessionId: '5202',
    limit: 1,
    offset: 1,
  });
  expect(page.structuredContent).toMatchObject({
    transcripts: [{ transcriptId: '336842', registrationNumber: 28508, rollCallVoteId: '32248' }],
    returnedCount: 1,
    hasMore: false,
  });
  const end = await runToolContract(searchTranscriptsTool, {
    sessionId: '5202',
    limit: 1,
    offset: 2,
  });
  expect(end.structuredContent).toMatchObject({
    transcripts: [],
    returnedCount: 0,
    hasMore: false,
  });
  expect(textContent(end)).toContain('past the last matching passage');
  expect(http.calls).toHaveLength(3);
});

it.each([
  ['S', '28507', 28507],
  ['U', '28507', 28507],
  ['N', 'unknown', undefined],
  ['N', '2147483648', undefined],
  ['N', null, undefined],
] as const)(
  'preserves registration evidence for council %s and source %s',
  async (council, voteId, expected) => {
    http = parliamentHttp(() =>
      Response.json({
        d: { ...announcement, MeetingCouncilAbbreviation: council, VoteId: voteId },
      }),
    );
    const result = await runToolContract(searchTranscriptsTool, { transcriptId: '336841' });
    const output = WireSchema.parse(result.structuredContent);
    const [passage] = output.transcripts;
    expect(passage?.voteId).toBe(voteId ?? undefined);
    expect(passage?.registrationNumber).toBe(expected);
    expect(passage?.rollCallVoteId).toBeUndefined();
    expect(http.calls).toHaveLength(1);
  },
);

it.each(['Vote', 'SubjectBusiness'] as const)(
  'discloses an unavailable %s lookup without discarding the other enrichment',
  async (failed) => {
    http = parliamentHttp((request) => {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/odata.svc/Transcript('))
        return Response.json({ d: { ...announcement, IdSubject: '64096' } });
      if (url.pathname === `/odata.svc/${failed}`) return new Response('', { status: 403 });
      if (url.pathname === '/odata.svc/SubjectBusiness')
        return Response.json({
          d: [{ IdSubject: '64096', BusinessNumber: 20230073, Language: 'DE', SortOrder: 1 }],
        });
      if (url.pathname === '/odata.svc/Vote')
        return Response.json({
          d: [{ ID: 32247, Language: 'DE', IdSession: 5202, RegistrationNumber: 28507 }],
        });
      throw new Error(`Unexpected path ${url.pathname}`);
    });
    const result = await runToolContract(searchTranscriptsTool, { transcriptId: '336841' });
    const output = WireSchema.parse(result.structuredContent);
    const [passage] = output.transcripts;
    const notice = failed === 'Vote' ? 'rollCallVoteId is omitted' : 'subjectBusinesses is omitted';
    expect(output.notice).toContain(notice);
    expect(textContent(result)).toContain(notice);
    expect(passage?.registrationNumber).toBe(28507);
    expect(passage?.rollCallVoteId).toBe(failed === 'SubjectBusiness' ? '32247' : undefined);
    expect(output.subjectBusinesses).toEqual(
      failed === 'Vote'
        ? [{ subjectId: '64096', businesses: [{ businessId: '20230073' }] }]
        : undefined,
    );
    expect(http.calls).toHaveLength(3);
  },
);

it('runs both optional reads concurrently and records their sources in a stable order', async () => {
  const subject = Promise.withResolvers<Response>();
  const voteStarted = Promise.withResolvers<void>();
  http = parliamentHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/odata.svc/Transcript('))
      return Response.json({ d: { ...announcement, IdSubject: '64096' } });
    if (url.pathname === '/odata.svc/SubjectBusiness') return subject.promise;
    if (url.pathname === '/odata.svc/Vote') {
      voteStarted.resolve();
      return Response.json({
        d: [{ ID: 32247, Language: 'DE', IdSession: 5202, RegistrationNumber: 28507 }],
      });
    }
    throw new Error(`Unexpected path ${url.pathname}`);
  });
  const pending = runToolContract(searchTranscriptsTool, { transcriptId: '336841' });
  await voteStarted.promise;
  subject.resolve(
    Response.json({
      d: [{ IdSubject: '64096', BusinessNumber: 20230073, Language: 'DE', SortOrder: 1 }],
    }),
  );
  const result = await pending;
  const output = searchTranscriptsTool.output.parse(result.structuredContent);
  expect(output.provenance.sources.map(({ url }) => new URL(url).pathname)).toEqual([
    "/odata.svc/Transcript(ID=336841L,Language='DE')",
    '/odata.svc/SubjectBusiness',
    '/odata.svc/Vote',
  ]);
  expect(output.transcripts[0]?.rollCallVoteId).toBe('32247');
});

it('sheds only optional Vote requests across calls during the origin cooldown', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2026-12-10T08:00:00Z'));
  const paths: string[] = [];
  let limitedEntity: 'SubjectBusiness' | 'Vote' | undefined;
  let retryAfter = '3';
  http = parliamentHttp((request) => {
    const url = new URL(request.url);
    const entity = url.pathname.split('/').at(-1)?.split('(')[0];
    if (!entity) throw new Error(`Unexpected path ${url.pathname}`);
    paths.push(entity);
    if (entity === limitedEntity) {
      limitedEntity = undefined;
      return new Response(null, { status: 429, headers: { 'Retry-After': retryAfter } });
    }
    if (entity === 'Transcript') {
      const isAnnouncement = url.pathname.includes('336841');
      return Response.json({
        d: {
          ...announcement,
          ID: isAnnouncement ? '336841' : '336842',
          IdSubject: '64096',
          MeetingCouncilAbbreviation: isAnnouncement ? 'N' : 'S',
        },
      });
    }
    if (entity === 'SubjectBusiness')
      return Response.json({
        d: [{ IdSubject: '64096', BusinessNumber: 20230073, Language: 'DE', SortOrder: 1 }],
      });
    if (entity === 'Vote')
      return Response.json({
        d: [{ ID: 32247, Language: 'DE', IdSession: 5202, RegistrationNumber: 28507 }],
      });
    throw new Error(`Unexpected path ${url.pathname}`);
  });
  const call = (transcriptId = '336841') =>
    runToolContract(searchTranscriptsTool, { transcriptId });
  expect(WireSchema.parse((await call()).structuredContent).transcripts[0]?.rollCallVoteId).toBe(
    '32247',
  );
  expect(paths).toEqual(['Transcript', 'SubjectBusiness', 'Vote']);

  // A real 429 from another entity is enough to protect subsequent requests.
  limitedEntity = 'SubjectBusiness';
  const seed = await call('336842');
  expect(WireSchema.parse(seed.structuredContent).notice).toContain('subjectBusinesses is omitted');
  expect(paths).toHaveLength(5);
  await vi.advanceTimersByTimeAsync(2_999);
  for (const result of await Promise.all([call(), call()])) {
    const output = WireSchema.parse(result.structuredContent);
    expect(output.transcripts[0]?.registrationNumber).toBe(28507);
    expect(output.transcripts[0]?.rollCallVoteId).toBeUndefined();
    expect(output.subjectBusinesses).toHaveLength(1);
    expect(output.provenance.sources.map(({ url }) => new URL(url).pathname)).toEqual([
      "/odata.svc/Transcript(ID=336841L,Language='DE')",
      '/odata.svc/SubjectBusiness',
    ]);
    expect(output.notice).toContain('rollCallVoteId is omitted');
    expect(output.notice).toContain('cooldown');
    expect(textContent(result)).toContain(output.notice);
  }
  expect(paths.slice(5).sort()).toEqual([
    'SubjectBusiness',
    'SubjectBusiness',
    'Transcript',
    'Transcript',
  ]);
  await vi.advanceTimersByTimeAsync(1);

  // An HTTP-date header also controls expiry, without retrying the optional 429 itself.
  retryAfter = new Date(Date.now() + 1_000).toUTCString();
  limitedEntity = 'Vote';
  let first: Awaited<ReturnType<typeof call>> | undefined;
  const optional = call().then((result) => {
    first = result;
  });
  await vi.advanceTimersByTimeAsync(999);
  expect(first).toBeDefined();
  await optional;
  if (!first) throw new Error('Expected the optional lookup to settle without a retry.');
  expect(WireSchema.parse(first.structuredContent).notice).toContain('was rate-limited');
  expect(paths.slice(9)).toEqual(['Transcript', 'SubjectBusiness', 'Vote']);
  const cooled = await call();
  expect(WireSchema.parse(cooled.structuredContent).notice).toContain('cooldown');
  expect(paths.slice(12)).toEqual(['Transcript', 'SubjectBusiness']);
  await vi.advanceTimersByTimeAsync(1);
  const resumed = await call();
  expect(WireSchema.parse(resumed.structuredContent).transcripts[0]?.rollCallVoteId).toBe('32247');
  expect(paths.slice(14)).toEqual(['Transcript', 'SubjectBusiness', 'Vote']);
});
