/**
 * @fileoverview Roll-call workflows at the HTTP boundary and both MCP consumption surfaces.
 * @module tests/mcp-server/tools/votes.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetServerConfig } from '@/config/server-config.js';
import { getVotesTool } from '@/mcp-server/tools/definitions/get-votes.tool.js';
import {
  inputSchemaProperties,
  parliamentHttp,
  resultBytes,
  textContent,
  validationErrorSurfaces,
} from '../../helpers/parliament.js';
import { expectVoteParity, voteRow, voteSummary, votingRow } from '../../helpers/vote-fixtures.js';

if (!getVotesTool.enrichment) throw new Error('Vote enrichment contract must be declared.');
const WireSchema = getVotesTool.output.extend(getVotesTool.enrichment);

let http: ReturnType<typeof parliamentHttp>;
let members: Record<string, unknown>[];
let votes: Record<string, unknown>[];
beforeEach(() => {
  resetServerConfig();
  members = [];
  votes = [voteRow];
  http = parliamentHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/odata.svc/Business('))
      return Response.json({ d: { ID: 20991234, Language: 'DE', SubmissionCouncil: 2 } });
    if (url.pathname.startsWith('/odata.svc/Vote(')) return Response.json({ d: voteRow });
    const rows = url.pathname === '/odata.svc/Vote' ? votes : members;
    if (!['/odata.svc/Vote', '/odata.svc/Voting'].includes(url.pathname))
      throw new Error(`Unexpected path ${url.pathname}`);
    const offset = Number(url.searchParams.get('$skip'));
    const top = Number(url.searchParams.get('$top'));
    return Response.json({
      d: { results: rows.slice(offset, offset + top), __count: String(rows.length) },
    });
  });
});
afterEach(() => {
  http.restore();
  vi.unstubAllEnvs();
  resetServerConfig();
});

describe('chparl_get_votes', () => {
  it('filters a selected vote before paging and counts only the delivered decisions', async () => {
    members = Array.from({ length: 1001 }, (_, i) => ({
      ...votingRow(i + 1),
      ParlGroupCode: 'M-E',
      Decision: 2,
      DecisionText: 'Nein',
    }));
    const input = {
      mode: 'members',
      voteId: '500',
      groupCode: ' m-e ',
      decisionCode: 2,
      limit: 1001,
    } as const;
    const first = await runToolContract(getVotesTool, input);
    expect(first.structuredContent).toMatchObject({
      effectiveFilters: { groupCode: 'M-E', decisionCode: 2 },
      totalCount: 1001,
      returnedCount: 1000,
      effectiveLimit: 1000,
      nextOffset: 1000,
      notice: 'Requested limit 1001 was clamped to 1000.',
      decisionCounts: {
        scope: 'page',
        counts: [{ decisionCode: 2, count: 1000, decisionTexts: ['Nein'] }],
      },
    });
    expect(textContent(first)).toContain('Requested limit 1001 was clamped to 1000.');
    expect(textContent(first)).toContain('Synthetic 1');
    expect(textContent(first)).toContain('Synthetic 1000');
    const last = await runToolContract(getVotesTool, { ...input, offset: 1000 });
    expect(last.structuredContent).toMatchObject({
      returnedCount: 1,
      totalCount: 1001,
      hasMore: false,
    });
    expectVoteParity(last);
    const past = await runToolContract(getVotesTool, { ...input, offset: 1001 });
    expect(textContent(past)).toContain('past the last matching member decision');
    expectVoteParity(past);
    const reads = http.calls.filter((c) => c.request.url.includes('/Voting?'));
    expect(reads).toHaveLength(3);
    for (const call of reads)
      expect(new URL(call.request.url).searchParams.get('$filter')).toBe(
        "Language eq 'DE' and (IdVote eq 500 and ParlGroupCode eq 'M-E' and Decision eq 2)",
      );
  });

  it.each(['-', "A'B"])(
    'combines group %s with a person and escapes the literal',
    async (groupCode) => {
      members = [{ ...votingRow(1), ParlGroupCode: groupCode }];
      const result = await runToolContract(getVotesTool, {
        mode: 'members',
        voteId: '500',
        personNumber: '1001',
        groupCode,
      });
      expect(result.structuredContent).toMatchObject({
        members: [{ groupCode }],
        effectiveFilters: { groupCode },
      });
      expect(new URL(http.calls[1]?.request.url ?? '').searchParams.get('$filter')).toBe(
        `Language eq 'DE' and (IdVote eq 500 and PersonNumber eq 1001 and ParlGroupCode eq '${groupCode === '-' ? '-' : "A''B"}')`,
      );
      expectVoteParity(result);
    },
  );

  it.each([-2147483648, 0, 2147483647])(
    'keeps open history decision %i with business and session',
    async (decisionCode) => {
      members = [
        {
          ...votingRow(1),
          Decision: decisionCode,
          IdSession: 5107,
          BusinessNumber: 20991234,
          Subject: 'History',
        },
      ];
      const result = await runToolContract(getVotesTool, {
        mode: 'members',
        personNumber: '1001',
        decisionCode,
        sessionId: '5107',
        businessId: '20991234',
        groupCode: ' ',
      });
      expect(result.structuredContent).toMatchObject({
        members: [{ subject: 'History', decisionCode }],
        effectiveFilters: { decisionCode },
      });
      expect(WireSchema.parse(result.structuredContent).effectiveFilters).not.toHaveProperty(
        'groupCode',
      );
      expect(new URL(http.calls[1]?.request.url ?? '').searchParams.get('$filter')).toBe(
        `Language eq 'DE' and (PersonNumber eq 1001 and BusinessNumber eq 20991234 and IdSession eq 5107 and Decision eq ${decisionCode})`,
      );
      expectVoteParity(result);
    },
  );

  it.each([
    { groupCode: 'V' },
    { decisionCode: 0 },
    { groupCode: 'V', decisionCode: 2, personNumber: '1001' },
  ])('reports a filtered miss without a second Voting query (%o)', async (filters) => {
    const result = await runToolContract(getVotesTool, {
      mode: 'members',
      voteId: '500',
      ...filters,
    });
    expect(result.structuredContent).toMatchObject({
      found: true,
      totalCount: 0,
      members: [],
      notice: expect.stringContaining('No member decisions matched'),
    });
    expect(textContent(result)).not.toContain('unavailable');
    expect(http.calls).toHaveLength(2);
    expectVoteParity(result);
  });

  it('keeps the published dash distinct from an absent parliamentary group', async () => {
    members = [
      { ...votingRow(1), ParlGroupCode: '-' },
      { ...votingRow(2), ParlGroupCode: null },
    ];
    const result = await runToolContract(getVotesTool, { mode: 'members', voteId: '500' });
    const page = WireSchema.parse(result.structuredContent);
    expect(page.members?.[0]?.groupCode).toBe('-');
    expect(page.members?.[1]).not.toHaveProperty('groupCode');
    expectVoteParity(result);
  });

  it.each([false, true])(
    'reports stable vote seconds from headers, discovery and history (cached=%s)',
    async (cached) => {
      const end = {
        VoteEnd: '/Date(1608281107869)/',
        VoteEndWithTimezone: cached ? '/Date(1608281107000+0060)/' : '/Date(1608281107870+0060)/',
      };
      votes = [{ ...voteRow, IdSession: 5107, ...end }];
      members = [{ ...votingRow(1), ...end }];
      const expected = '2020-12-18T09:45:07.000+01:00';
      const discovery = await runToolContract(getVotesTool, { sessionId: '5107' });
      const history = await runToolContract(getVotesTool, {
        mode: 'members',
        personNumber: '1001',
      });
      http.reset();
      http.route({
        match: () => true,
        respond: (request) =>
          Response.json({
            d: new URL(request.url).pathname.startsWith('/odata.svc/Vote(')
              ? votes[0]
              : { results: members, __count: '1' },
          }),
      });
      const groups = await runToolContract(getVotesTool, { mode: 'groups', voteId: '500' });
      expect([
        WireSchema.parse(discovery.structuredContent).votes?.[0]?.endTime,
        WireSchema.parse(history.structuredContent).members?.[0]?.endTime,
        WireSchema.parse(groups.structuredContent).vote?.endTime,
      ]).toEqual([expected, expected, expected]);
      for (const result of [discovery, history, groups]) expectVoteParity(result);
    },
  );

  it('keeps selected-vote member projections lean while retaining context in the vote header', async () => {
    members = [
      {
        ...votingRow(1),
        BusinessNumber: 20991234,
        BusinessShortNumber: '99.1234',
        BusinessTitle: ' Original ',
        BillTitle: ' Bill ',
        RegistrationNumber: 33231,
        IdSession: 5107,
        Subject: 'Classement',
        MeaningYes: 'Oui',
        MeaningNo: '',
        VoteEndWithTimezone: '/Date(0+0120)/',
        CantonID: 23,
        Canton: 'VD',
      },
    ];
    http.reset();
    http.route({
      match: () => true,
      respond: (request) =>
        Response.json({
          d: new URL(request.url).pathname.startsWith('/odata.svc/Vote(')
            ? { ...voteRow, IdSession: 5107 }
            : { results: members, __count: '1' },
        }),
    });
    const result = await runToolContract(getVotesTool, { mode: 'members', voteId: '500' });
    expect(result.structuredContent).toMatchObject({
      vote: { ...voteSummary, sessionId: '5107' },
      members: [{ votingId: '1', cantonId: '22', votingCantonId: '23', decisionText: 'Oui' }],
      decisionCounts: {
        scope: 'page',
        counts: [{ decisionCode: 1, count: 1, decisionTexts: ['Oui'] }],
      },
    });
    const output = getVotesTool.output.parse(result.structuredContent);
    for (const field of [
      'voteId',
      'businessId',
      'businessShortNumber',
      'businessTitle',
      'billTitle',
      'registrationNumber',
      'sessionId',
      'subject',
      'meaningYes',
      'meaningNo',
      'endTime',
    ])
      expect(output.members?.[0]).not.toHaveProperty(field);
    expect(new URL(http.calls[1]?.request.url ?? '').searchParams.get('$select')).toBe(
      'ID,Language,IdVote,PersonNumber,FirstName,LastName,CantonID,Canton,CantonName,ParlGroupCode,ParlGroupName,Decision,DecisionText',
    );
    expect(http.calls).toHaveLength(2);
    expectVoteParity(result);
  });

  it('characterizes published context on history rows without a selected-vote header', async () => {
    members = [
      {
        ...votingRow(1),
        BusinessNumber: 20991234,
        BusinessShortNumber: '99.1234',
        BusinessTitle: ' Original ',
        BillTitle: ' Bill [b] \\ *x* ',
        RegistrationNumber: 33231,
        IdSession: 5107,
        Subject: '<p>Original\r\nsubject</p>',
        MeaningYes: 'Proposition de la majorité (ne pas donner suite)',
        MeaningNo: 'Proposition de la minorité Dünki-Bättig (donner suite)',
        VoteEndWithTimezone: '/Date(0+0120)/',
      },
    ];
    const result = await runToolContract(getVotesTool, { mode: 'members', personNumber: '1001' });
    expect(result.structuredContent).toMatchObject({
      members: [
        {
          voteId: '500',
          businessId: '20991234',
          businessShortNumber: '99.1234',
          businessTitle: ' Original ',
          billTitle: ' Bill [b] \\ *x* ',
          registrationNumber: 33231,
          sessionId: '5107',
          subject: '<p>Original\r\nsubject</p>',
          meaningYes: 'Proposition de la majorité (ne pas donner suite)',
          meaningNo: 'Proposition de la minorité Dünki-Bättig (donner suite)',
          endTime: '1970-01-01T02:00:00.000+02:00',
        },
      ],
    });
    // History context sits in VoteSummary's relative order, between businessTitle and endTime.
    const [row] = (result.structuredContent as { members: Record<string, unknown>[] }).members;
    expect(Object.keys(row ?? {})).toEqual([
      'votingId',
      'voteId',
      'businessId',
      'businessShortNumber',
      'businessTitle',
      'billTitle',
      'registrationNumber',
      'sessionId',
      'subject',
      'meaningYes',
      'meaningNo',
      'endTime',
      'personNumber',
      'firstName',
      'lastName',
      'groupCode',
      'groupName',
      'decisionCode',
      'decisionText',
    ]);
    expect(result.structuredContent).not.toHaveProperty('vote');
    expect(http.calls).toHaveLength(1);
    const url = new URL(http.calls[0]?.request.url ?? '');
    expect(url.pathname).toBe('/odata.svc/Voting');
    expect(url.searchParams.get('$select')).toBe(
      'ID,Language,IdVote,PersonNumber,FirstName,LastName,CantonID,Canton,CantonName,ParlGroupCode,ParlGroupName,Decision,DecisionText,BusinessNumber,BusinessShortNumber,BusinessTitle,BillTitle,RegistrationNumber,IdSession,Subject,MeaningYes,MeaningNo,VoteEnd,VoteEndWithTimezone',
    );
    expect(expectVoteParity(result).strings).toContain('members[0].registrationNumber: 33231');
  });

  it('keeps empty published history context strings and omits null ones', async () => {
    members = [
      {
        ID: 1,
        Language: 'DE',
        IdVote: 367,
        PersonNumber: 1109,
        BillTitle: '',
        RegistrationNumber: 12,
        Subject: '',
        MeaningYes: '',
        MeaningNo: '',
      },
      {
        ID: 2,
        Language: 'DE',
        IdVote: 366,
        PersonNumber: 1109,
        BillTitle: null,
        RegistrationNumber: null,
        Subject: null,
        MeaningYes: null,
        MeaningNo: null,
      },
    ];
    const result = await runToolContract(getVotesTool, { mode: 'members', personNumber: '1109' });
    expect(getVotesTool.output.parse(result.structuredContent).members).toEqual([
      {
        votingId: '1',
        voteId: '367',
        billTitle: '',
        registrationNumber: 12,
        subject: '',
        meaningYes: '',
        meaningNo: '',
        personNumber: '1109',
      },
      { votingId: '2', voteId: '366', personNumber: '1109' },
    ]);
    expect(http.calls).toHaveLength(1);
    // content[] carries each empty string as a present, empty field and omits the null ones.
    const lines = expectVoteParity(result).strings.map((line) => line.trimEnd());
    for (const field of ['billTitle', 'subject', 'meaningYes', 'meaningNo'])
      expect(lines).toContain(`members[0].${field}:`);
    expect(lines.filter((line) => line.startsWith('members[1].'))).toEqual([
      'members[1].votingId: 2',
      'members[1].voteId: 366',
      'members[1].personNumber: 1109',
    ]);
  });

  it('publishes canonical canton IDs separately from raw Voting IDs on both surfaces', async () => {
    members = [
      { ...votingRow(1), CantonID: 23, Canton: 'VD', CantonName: ' Vaud ' },
      { ...votingRow(2), CantonID: 21, Canton: 'TI' },
      { ...votingRow(3), CantonID: 999, Canton: 'unknown', CantonName: '' },
      { ...votingRow(4), CantonID: 26 },
    ];
    const result = await runToolContract(getVotesTool, { mode: 'members', voteId: '500' });
    const output = getVotesTool.output.parse(result.structuredContent);
    expect(output.members).toMatchObject([
      { cantonId: '22', votingCantonId: '23', cantonCode: 'VD', cantonName: ' Vaud ' },
      { cantonId: '27', votingCantonId: '21', cantonCode: 'TI' },
      { votingCantonId: '999', cantonCode: 'unknown', cantonName: '' },
      { votingCantonId: '26' },
    ]);
    expect(output.members?.[2]).not.toHaveProperty('cantonId');
    expect(output.members?.[3]).not.toHaveProperty('cantonId');
    expect(http.calls).toHaveLength(2);
    expect(output.provenance.sources.filter((source) => source.url.includes('/Canton?'))).toEqual([
      {
        url: 'https://ws.parlament.ch/odata.svc/Canton?%24format=json&%24filter=Language+eq+%27DE%27&%24select=ID%2CLanguage%2CCantonNumber%2CCantonAbbreviation%2CCantonName&%24top=100&%24orderby=CantonNumber+asc%2CID+asc&%24inlinecount=allpages',
        retrievedAt: '2026-10-26',
      },
    ]);
    expectVoteParity(result);
  });

  it.each(['members', 'groups'] as const)(
    'retains distinct verbatim labels by code in %s counts',
    async (mode) => {
      members = [
        { ...votingRow(1), Decision: 5, DecisionText: 'Hat nicht teilgenommen' },
        { ...votingRow(2), Decision: 5, DecisionText: '' },
        { ...votingRow(3), Decision: 5, DecisionText: 'Hat nicht teilgenommen' },
        { ...votingRow(4), Decision: 5, DecisionText: null },
        { ...votingRow(5), Decision: 4, DecisionText: 'Anwesend' },
        { ...votingRow(6), Decision: 8, DecisionText: 'Demissioniert' },
        { ...votingRow(7), Decision: 999, DecisionText: 'Original [x] \\ label' },
        { ID: 8, Language: 'DE', IdVote: 500, DecisionText: '' },
        { ID: 9, Language: 'DE', IdVote: 500, Decision: null, DecisionText: 'Unknown original' },
        { ID: 10, Language: 'DE', IdVote: 500, Decision: 123 },
      ];
      const result = await runToolContract(getVotesTool, { mode, voteId: '500' });
      expect(getVotesTool.output.parse(result.structuredContent).decisionCounts?.counts).toEqual([
        { decisionCode: 4, count: 1, decisionTexts: ['Anwesend'] },
        { decisionCode: 5, count: 4, decisionTexts: ['Hat nicht teilgenommen', ''] },
        { decisionCode: 8, count: 1, decisionTexts: ['Demissioniert'] },
        { decisionCode: 123, count: 1 },
        { decisionCode: 999, count: 1, decisionTexts: ['Original [x] \\ label'] },
        { count: 2, decisionTexts: ['', 'Unknown original'] },
      ]);
      expectVoteParity(result);
    },
  );

  it('discovers session roll calls with one direct query and optional business conjunction', async () => {
    votes = [{ ...voteRow, IdSession: 5107 }];
    for (const businessId of [undefined, '20991234']) {
      const before = http.calls.length;
      const result = await runToolContract(getVotesTool, { sessionId: '5107', businessId });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        found: true,
        votes: [{ sessionId: '5107' }],
        effectiveFilters: { sessionId: '5107' },
      });
      const calls = http.calls.slice(before);
      expect(calls).toHaveLength(businessId === undefined ? 1 : 2);
      expect(new URL(calls.at(-1)?.request.url ?? '').searchParams.get('$filter')).toBe(
        businessId === undefined
          ? "Language eq 'DE' and (IdSession eq 5107)"
          : "Language eq 'DE' and (BusinessNumber eq 20991234 and IdSession eq 5107)",
      );
      expectVoteParity(result);
    }
  });

  it('pages member history directly with source context and no per-row joins', async () => {
    members = [
      {
        ...votingRow(1),
        BusinessNumber: 20991234,
        BusinessShortNumber: '99.1234',
        BusinessTitle: ' Original ',
        IdSession: 5107,
        VoteEnd: '/Date(0)/',
        VoteEndWithTimezone: '/Date(0+0120)/',
      },
    ];
    const result = await runToolContract(getVotesTool, {
      mode: 'members',
      personNumber: '1001',
      sessionId: '5107',
      businessId: '20991234',
      limit: 1,
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      found: true,
      members: [
        {
          voteId: '500',
          businessId: '20991234',
          businessShortNumber: '99.1234',
          businessTitle: ' Original ',
          sessionId: '5107',
          endTime: '1970-01-01T02:00:00.000+02:00',
        },
      ],
      decisionCounts: {
        scope: 'page',
        counts: [{ decisionCode: 1, count: 1, decisionTexts: ['Oui'] }],
      },
      effectiveFilters: { personNumber: '1001', sessionId: '5107', businessId: '20991234' },
    });
    expect(result.structuredContent).not.toHaveProperty('vote');
    expect(http.calls).toHaveLength(2);
    const url = new URL(http.calls[1]?.request.url ?? '');
    expect(url.pathname).toBe('/odata.svc/Voting');
    expect(url.searchParams.get('$filter')).toBe(
      "Language eq 'DE' and (PersonNumber eq 1001 and BusinessNumber eq 20991234 and IdSession eq 5107)",
    );
    expect(url.searchParams.get('$orderby')).toBe('IdVote desc,ID desc');
    expect(url.searchParams.get('$select')).toContain('VoteEndWithTimezone');
    expectVoteParity(result);
  });

  it.each([
    { mode: 'members', personNumber: '1001', sessionId: '5107' },
    { mode: 'votes', sessionId: '5107' },
  ] as const)('keeps empty and past-end unkeyed $mode searches successful', async (input) => {
    members = [];
    votes = [];
    const empty = await runToolContract(getVotesTool, input);
    expect(empty.structuredContent).toMatchObject({
      found: true,
      [input.mode]: [],
      totalCount: 0,
      returnedCount: 0,
      hasMore: false,
    });
    expect(empty.structuredContent).not.toHaveProperty('vote');
    expect(empty.structuredContent).not.toHaveProperty('nextOffset');
    expectVoteParity(empty);
    members = [{ ...votingRow(1), IdSession: 5107 }];
    votes = [{ ...voteRow, IdSession: 5107 }];
    const past = await runToolContract(getVotesTool, { ...input, offset: 1 });
    expect(past.structuredContent).toMatchObject({
      found: true,
      [input.mode]: [],
      totalCount: 1,
      hasMore: false,
    });
    expect(textContent(past)).toContain('past the last matching');
    expect(past.structuredContent).not.toHaveProperty('nextOffset');
    expect(http.calls).toHaveLength(2);
    expectVoteParity(past);
  });

  it('keeps sparse history metadata unknown and falls back only to a published VoteEnd', async () => {
    members = [
      { ID: 1, Language: 'DE', IdVote: 500, PersonNumber: 1001 },
      {
        ID: 2,
        Language: 'DE',
        IdVote: 499,
        PersonNumber: 1001,
        VoteEnd: '/Date(0)/',
        VoteEndWithTimezone: null,
      },
    ];
    const result = await runToolContract(getVotesTool, { mode: 'members', personNumber: '1001' });
    expect(getVotesTool.output.parse(result.structuredContent).members).toEqual([
      { votingId: '1', voteId: '500', personNumber: '1001' },
      { votingId: '2', voteId: '499', personNumber: '1001', endTime: '1970-01-01T00:00:00.000' },
    ]);
    expect(http.calls).toHaveLength(1);
    expectVoteParity(result);
  });

  it('continues full member-history pages of large rows across source pages and recounts every delivered label', async () => {
    members = Array.from({ length: 8 }, (_, index) => ({
      ...votingRow(index + 1),
      PersonNumber: 1001,
      IdVote: 500 - index,
      Decision: 5,
      DecisionText: ` ${index} ${'原'.repeat(1000)} `,
    }));
    http.reset();
    http.route({
      match: () => true,
      respond: (request) => {
        const url = new URL(request.url);
        expect(url.pathname).toBe('/odata.svc/Voting');
        expect(url.searchParams.get('$filter')).toBe("Language eq 'DE' and (PersonNumber eq 1001)");
        const offset = Number(url.searchParams.get('$skip'));
        const top = Math.min(3, Number(url.searchParams.get('$top')));
        return Response.json({ d: { results: members.slice(offset, offset + top), __count: '8' } });
      },
    });
    const deliveredIds: string[] = [];
    const pageSizes: number[] = [];
    let offset = 0;
    // Eight rows at limit 5: one full page, then a short final page.
    for (let call = 0; call < 2; call++) {
      const result = await runToolContract(getVotesTool, {
        mode: 'members',
        personNumber: '1001',
        limit: 5,
        offset,
      });
      expect(result.isError).not.toBe(true);
      const output = getVotesTool.output.parse(result.structuredContent);
      const page = output.members ?? [];
      const published = members.slice(offset, offset + page.length).map((row) => row.DecisionText);
      expect(page.map((row) => row.decisionText)).toEqual(published);
      expect(output.decisionCounts?.counts).toEqual([
        { decisionCode: 5, count: page.length, decisionTexts: published },
      ]);
      const wire = WireSchema.parse(result.structuredContent);
      expect(wire).toMatchObject({ effectiveLimit: 5, totalCount: 8, returnedCount: page.length });
      expect(wire.notice).toBeUndefined();
      if (call === 0) expect(resultBytes(result)).toBeGreaterThan(24_000);
      expectVoteParity(result);
      deliveredIds.push(...page.map((row) => row.votingId));
      pageSizes.push(page.length);
      offset += page.length;
      if (!wire.hasMore) {
        expect(result.structuredContent).not.toHaveProperty('nextOffset');
        break;
      }
      expect(wire.nextOffset).toBe(offset);
    }
    expect(pageSizes).toEqual([5, 3]);
    expect(deliveredIds).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    const past = await runToolContract(getVotesTool, {
      mode: 'members',
      personNumber: '1001',
      limit: 5,
      offset: 8,
    });
    expect(past.structuredContent).toMatchObject({ members: [], totalCount: 8, hasMore: false });
    expect(past.structuredContent).not.toHaveProperty('nextOffset');
    expect(textContent(past)).toContain('past the last matching member decision');
    expect(http.calls.map((call) => new URL(call.request.url).searchParams.get('$skip'))).toEqual([
      '0',
      '3',
      '5',
      '8',
    ]);
  });

  it('preserves a supplied history business miss without querying unrelated votes', async () => {
    http.reset();
    http.route({ match: () => true, respond: Response.json({ d: null }) });
    const result = await runToolContract(getVotesTool, {
      mode: 'members',
      personNumber: '1001',
      businessId: '20991234',
    });
    expect(result.structuredContent).toMatchObject({ found: false, mode: 'members' });
    expect(result.structuredContent).not.toHaveProperty('members');
    expect(http.calls).toHaveLength(1);
    expectVoteParity(result);
  });

  it('finds Nationalrat votes on a Ständerat-first business without loading member rows', async () => {
    const result = await runToolContract(getVotesTool, {
      businessId: ' 20991234 ',
      language: ' DE ',
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      found: true,
      mode: 'votes',
      votes: [voteSummary],
      coverage: { council: 'N', memberRollCallsSince: '2003-winter-session' },
      effectiveFilters: {
        mode: 'votes',
        businessId: '20991234',
        language: 'de',
        limit: 10,
        offset: 0,
      },
      returnedCount: 1,
      effectiveLimit: 10,
      totalCount: 1,
      hasMore: false,
    });
    const urls = http.calls.map((call) => new URL(call.request.url));
    expect(urls).toHaveLength(2);
    expect(urls[1]?.searchParams.get('$filter')).toBe(
      "Language eq 'DE' and (BusinessNumber eq 20991234)",
    );
    expect(urls[1]?.searchParams.get('$orderby')).toBe('ID desc');
    expect(urls[1]?.searchParams.get('$select')).not.toContain('Decision');
    expectVoteParity(result);
  });

  it.each([
    ['votes', 'businessId', 1000],
    ['members', 'voteId', 1000],
  ] as const)(
    'requests the %s maximum and continues full clamped pages of large records to a short last page',
    async (mode, field, max) => {
      const large = `<p>${'原'.repeat(20)}</p>`;
      votes = Array.from({ length: max + 10 }, (_, i) => ({
        ID: 2000 - i,
        Language: 'DE',
        BusinessNumber: 20991234,
        BusinessTitle: `${large} ${i}`,
      }));
      members = Array.from({ length: max + 10 }, (_, i) => ({
        ID: i + 1,
        Language: 'DE',
        IdVote: 500,
        DecisionText: `${large} ${i}`,
      }));
      const input = { mode, [field]: field === 'businessId' ? '20991234' : '500', limit: 10_001 };
      const first = await runToolContract(getVotesTool, input);
      expect(first.structuredContent).toMatchObject({
        effectiveLimit: max,
        returnedCount: max,
        totalCount: max + 10,
        hasMore: true,
        nextOffset: max,
        notice: `Requested limit 10001 was clamped to ${max}.`,
      });
      expect(resultBytes(first)).toBeGreaterThan(24_000);
      expect(new URL(http.calls[1]?.request.url ?? '').searchParams.get('$top')).toBe(String(max));
      const firstText = textContent(first);
      expect(firstText).toContain(`Requested limit 10001 was clamped to ${max}.`);
      expect(firstText).toContain(`${large} 0`);
      expect(firstText).toContain(`${large} ${max - 1}`);
      const last = await runToolContract(getVotesTool, { ...input, offset: max });
      expect(last.structuredContent).toMatchObject({
        effectiveLimit: max,
        returnedCount: 10,
        totalCount: max + 10,
        hasMore: false,
      });
      expect(last.structuredContent).not.toHaveProperty('nextOffset');
      expectVoteParity(last);
      const ids = [first, last].flatMap((result) => {
        const output = getVotesTool.output.parse(result.structuredContent);
        return mode === 'votes'
          ? (output.votes ?? []).map((vote) => vote.voteId)
          : (output.members ?? []).map((member) => member.votingId);
      });
      expect(ids).toEqual(
        Array.from({ length: max + 10 }, (_, i) => String(mode === 'votes' ? 2000 - i : i + 1)),
      );
    },
  );

  it('enumerates 200 members across caller and source pages and counts only the delivered page', async () => {
    members = Array.from({ length: 200 }, (_, i) => votingRow(i + 1));
    http.reset();
    http.route({
      match: () => true,
      respond: (request) => {
        const url = new URL(request.url);
        if (url.pathname.startsWith('/odata.svc/Vote(')) return Response.json({ d: voteRow });
        const offset = Number(url.searchParams.get('$skip'));
        const top = Math.min(37, Number(url.searchParams.get('$top')));
        return Response.json({
          d: { results: members.slice(offset, offset + top), __count: '200' },
        });
      },
    });
    const ids: string[] = [];
    let offset = 0;
    for (;;) {
      const result = await runToolContract(getVotesTool, {
        mode: 'members',
        voteId: '500',
        limit: 100,
        offset,
      });
      expect(result.isError).not.toBe(true);
      const output = getVotesTool.output.parse(result.structuredContent);
      const page = output.members ?? [];
      ids.push(...page.map((row) => row.votingId));
      expect(output.decisionCounts?.scope).toBe('page');
      expect(output.decisionCounts?.counts.reduce((sum, count) => sum + count.count, 0)).toBe(
        page.length,
      );
      expect(WireSchema.parse(result.structuredContent).totalCount).toBe(200);
      expectVoteParity(result);
      const wire = WireSchema.parse(result.structuredContent);
      if (!wire.hasMore) break;
      expect(wire.nextOffset).toBe(offset + page.length);
      offset = Number(wire.nextOffset);
    }
    expect(ids).toEqual(Array.from({ length: 200 }, (_, i) => String(i + 1)));
    const calls = http.calls
      .map((call) => new URL(call.request.url))
      .filter((url) => url.pathname === '/odata.svc/Voting');
    expect(calls.length).toBeGreaterThan(2);
    expect(calls[0]?.searchParams.get('$orderby')).toBe('PersonNumber asc,ID asc');
  });

  it('counts page buckets over every row of a large selected-vote page without shortening original decision strings', async () => {
    members = Array.from({ length: 12 }, (_, i) => ({
      ...votingRow(i + 1),
      DecisionText: `<p>${'原'.repeat(1000)}\r\n${i}</p>`,
    }));
    const result = await runToolContract(getVotesTool, {
      mode: 'members',
      voteId: '500',
      limit: 10,
      offset: 0,
    });
    const output = getVotesTool.output.parse(result.structuredContent);
    expect(output.members?.map((row) => row.decisionText)).toEqual(
      members.slice(0, 10).map((row) => row.DecisionText),
    );
    expect(output.decisionCounts).toEqual({
      scope: 'page',
      counts: [
        {
          decisionCode: 1,
          count: 5,
          decisionTexts: members.filter((_, i) => i < 10 && i % 2 === 0).map((r) => r.DecisionText),
        },
        {
          decisionCode: 2,
          count: 5,
          decisionTexts: members.filter((_, i) => i < 10 && i % 2 === 1).map((r) => r.DecisionText),
        },
      ],
    });
    expect(result.structuredContent).toMatchObject({
      returnedCount: 10,
      effectiveLimit: 10,
      nextOffset: 10,
      totalCount: 12,
      hasMore: true,
    });
    expect(result.structuredContent).not.toHaveProperty('notice');
    expect(resultBytes(result)).toBeGreaterThan(24_000);
    expectVoteParity(result);
  });

  it('retains unknown and missing decisions and group identities in complete aggregates', async () => {
    members = [
      { ID: 1, IdVote: 500, Language: 'DE', Decision: 999, ParlGroupCode: 'A' },
      {
        ID: 2,
        IdVote: 500,
        Language: 'DE',
        Decision: null,
        ParlGroupCode: 'A',
        ParlGroupName: 'Original A',
      },
      { ID: 3, IdVote: 500, Language: 'DE', Decision: 1 },
      { ID: 4, IdVote: 500, Language: 'DE', ParlGroupCode: null, ParlGroupName: null },
    ];
    const result = await runToolContract(getVotesTool, { mode: 'groups', voteId: '500' });
    expect(result.structuredContent).toMatchObject({
      found: true,
      vote: voteSummary,
      returnedCount: 2,
      hasMore: false,
      effectiveFilters: { mode: 'groups', voteId: '500', language: 'de' },
      decisionCounts: {
        scope: 'vote',
        complete: true,
        memberRowCount: 4,
        counts: [{ decisionCode: 1, count: 1 }, { decisionCode: 999, count: 1 }, { count: 2 }],
      },
      groups: [
        {
          groupCode: 'A',
          groupName: 'Original A',
          memberRowCount: 2,
          counts: [{ decisionCode: 999, count: 1 }, { count: 1 }],
        },
        { memberRowCount: 2, counts: [{ decisionCode: 1, count: 1 }, { count: 1 }] },
      ],
    });
    expect(result.structuredContent).not.toHaveProperty('effectiveLimit');
    expect(WireSchema.parse(result.structuredContent).effectiveFilters).not.toHaveProperty('limit');
    expectVoteParity(result);
  });

  it.each(['members', 'groups'] as const)(
    'keeps an empty %s source distinct from complete zero-vote totals',
    async (mode) => {
      const result = await runToolContract(getVotesTool, { mode, voteId: '500' });
      expect(result.structuredContent).toMatchObject({
        found: true,
        [mode]: [],
        returnedCount: 0,
        hasMore: false,
      });
      if (mode === 'groups') expect(result.structuredContent).not.toHaveProperty('decisionCounts');
      expect(textContent(result)).toContain('No complete zero-vote totals can be inferred');
      expectVoteParity(result);
    },
  );

  it('distinguishes filtered person miss from a past-end page and preserves the exact filter total', async () => {
    const missing = await runToolContract(getVotesTool, {
      mode: 'members',
      voteId: '500',
      personNumber: '1001',
    });
    expect(missing.structuredContent).toMatchObject({
      found: true,
      members: [],
      totalCount: 0,
      hasMore: false,
    });
    expect(textContent(missing)).toContain('chparl_search_members');
    expect(new URL(http.calls[1]?.request.url ?? '').searchParams.get('$filter')).toBe(
      "Language eq 'DE' and (IdVote eq 500 and PersonNumber eq 1001)",
    );
    members = [votingRow(1)];
    const past = await runToolContract(getVotesTool, { mode: 'members', voteId: '500', offset: 1 });
    expect(past.structuredContent).toMatchObject({ members: [], totalCount: 1, hasMore: false });
    expect(past.structuredContent).not.toHaveProperty('nextOffset');
    expect(textContent(past)).toContain('past the last matching member decision');
    expectVoteParity(missing);
    expectVoteParity(past);
  });

  it('distinguishes a found business with no roll calls from an absent parent', async () => {
    votes = [];
    const empty = await runToolContract(getVotesTool, { businessId: '20991234' });
    expect(empty.structuredContent).toMatchObject({
      found: true,
      votes: [],
      totalCount: 0,
      returnedCount: 0,
      hasMore: false,
    });
    expect(textContent(empty)).toContain('does not include Ständerat member votes');
    http.reset();
    http.route({ match: () => true, respond: Response.json({ d: null }) });
    const missing = await runToolContract(getVotesTool, { businessId: '20991234' });
    expect(missing.structuredContent).toMatchObject({
      found: false,
      effectiveFilters: { limit: 10, offset: 0 },
    });
    expect(missing.structuredContent).not.toHaveProperty('votes');
    expect(missing.structuredContent).not.toHaveProperty('returnedCount');
    expect(textContent(missing)).toContain('chparl_search_business');
    expectVoteParity(empty);
    expectVoteParity(missing);
  });

  it.each([404, 200])('returns a selected keyed vote miss for HTTP %i', async (status) => {
    http.reset();
    http.route({
      match: () => true,
      respond: Response.json(status === 404 ? {} : { d: null }, { status }),
    });
    const result = await runToolContract(getVotesTool, { mode: 'members', voteId: '500' });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ found: false, mode: 'members' });
    expect(textContent(result)).toContain('No roll call matched this voteId');
    expect(result.structuredContent).not.toHaveProperty('members');
    expectVoteParity(result);
  });

  it.each([
    {},
    { mode: 'members' },
    { mode: 'groups' },
    { businessId: '20991234', voteId: '500' },
    { businessId: '20991234', personNumber: '1' },
    { mode: 'members', voteId: '500', businessId: '20991234' },
    { mode: 'groups', voteId: '500', personNumber: '1' },
    { mode: 'groups', voteId: '500', limit: 1 },
    { mode: 'groups', voteId: '500', offset: 0 },
    { mode: 'members', sessionId: '5107' },
    { mode: 'members', personNumber: '1001', voteId: '500', sessionId: '5107' },
    { mode: 'groups', voteId: '500', sessionId: '5107' },
    { mode: 'groups', personNumber: '1001', businessId: '20991234' },
    { mode: 'votes', sessionId: '5107', personNumber: '1001' },
    { mode: 'votes', sessionId: '5107', decisionCode: 0 },
    { mode: 'votes', sessionId: '5107', groupCode: 'V' },
    { mode: 'groups', voteId: '500', decisionCode: 1 },
    { mode: 'groups', voteId: '500', groupCode: 'V' },
    { mode: 'members', personNumber: '1001', groupCode: 'V' },
  ] as const)('rejects incompatible mode fields before I/O (%o)', async (input) => {
    const result = await runToolContract(getVotesTool, input);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'incompatible_fields',
          recovery: { hint: expect.stringContaining('mode votes') },
        },
      },
    });
    expect(textContent(result)).toContain('Recovery:');
    expect(textContent(result)).toContain('incompatible_fields');
    expect(http.calls).toHaveLength(0);
  });

  it.each([
    { mode: 'members', voteId: '2147483648' },
    { mode: 'members', voteId: '0' },
    { businessId: '20991234', limit: 0 },
    { businessId: '20991234', limit: -1 },
    { businessId: '20991234', limit: 1.5 },
    { businessId: '20991234', offset: -1 },
    { businessId: '20991234', offset: Number.MAX_SAFE_INTEGER + 1 },
    { sessionId: '2147483648' },
    { sessionId: '0' },
    { mode: 'members', personNumber: '0' },
    { mode: 'members', personNumber: '1001', sessionId: '-1' },
    { mode: 'members', voteId: '500', decisionCode: 2147483648 },
    { mode: 'members', voteId: '500', decisionCode: -2147483649 },
    { mode: 'members', voteId: '500', decisionCode: 1.5 },
    { mode: 'members', voteId: '500', groupCode: 'X'.repeat(21) },
  ] as const)('validates numeric boundaries before I/O (%o)', async (input) => {
    const result = await runToolContract(getVotesTool, input);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams },
    });
    expect(http.calls).toHaveLength(0);
  });

  it('resolves blank optional fields before mode validation and applies member paging defaults', async () => {
    members = Array.from({ length: 30 }, (_, i) => votingRow(i + 1));
    const result = await runToolContract(getVotesTool, {
      mode: 'members',
      voteId: '500',
      businessId: ' ',
      personNumber: '',
      language: ' DE ',
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      effectiveFilters: { mode: 'members', voteId: '500', language: 'de', limit: 25, offset: 0 },
      effectiveLimit: 25,
      returnedCount: 25,
      totalCount: 30,
      hasMore: true,
      nextOffset: 25,
    });
    expect(result.structuredContent).not.toHaveProperty('notice');
    expect(new URL(http.calls[1]?.request.url ?? '').searchParams.get('$top')).toBe('25');
    expect(WireSchema.parse(result.structuredContent).effectiveFilters).not.toHaveProperty(
      'personNumber',
    );
    expectVoteParity(result);
  });

  it('returns a member decision larger than 24,000 bytes whole on a limit 1 page without a size notice', async () => {
    const original = `<p>${'原é'.repeat(8000)}\r\n</p>`;
    members = [{ ...votingRow(1), DecisionText: original }];
    const result = await runToolContract(getVotesTool, {
      mode: 'members',
      voteId: '500',
      personNumber: '1001',
      limit: 1,
    });
    expect(result.structuredContent).toMatchObject({
      members: [{ decisionText: original }],
      returnedCount: 1,
      effectiveLimit: 1,
      hasMore: false,
      decisionCounts: { scope: 'page', counts: [{ decisionCode: 1, count: 1 }] },
    });
    expect(result.structuredContent).not.toHaveProperty('notice');
    expect(resultBytes(result)).toBeGreaterThan(24_000);
    expectVoteParity(result);
  });

  it('retains every group in an oversized indivisible complete aggregate', async () => {
    members = Array.from({ length: 30 }, (_, i) => ({
      ...votingRow(i + 1),
      ParlGroupCode: String(i).padStart(2, '0'),
      ParlGroupName: `<p>${'原'.repeat(500)} ${i}</p>`,
    }));
    const result = await runToolContract(getVotesTool, { mode: 'groups', voteId: '500' });
    expect(result.structuredContent).toMatchObject({
      returnedCount: 30,
      hasMore: false,
      decisionCounts: { scope: 'vote', complete: true, memberRowCount: 30 },
      notice: expect.stringContaining('all groups and counts are retained'),
    });
    expect(
      getVotesTool.output.parse(result.structuredContent).groups?.map((group) => group.groupName),
    ).toEqual(members.map((row) => row.ParlGroupName));
    expectVoteParity(result);
  });

  it('keeps past-end votes distinct from a business with no published roll calls', async () => {
    const result = await runToolContract(getVotesTool, {
      businessId: '20991234',
      offset: 1,
      limit: 10_000,
    });
    expect(result.structuredContent).toMatchObject({
      found: true,
      votes: [],
      totalCount: 1,
      hasMore: false,
    });
    expect(result.structuredContent).not.toHaveProperty('nextOffset');
    expect(textContent(result)).toContain('past the last matching vote');
    expect(textContent(result)).toContain('clamped to 1000');
    expectVoteParity(result);
  });

  it('clamps 10001 and 1e20 on paged modes and enforces strict schema and pre-I/O rejection under CHPARL_CLAMP_LIMITS=false', async () => {
    const limitSchema = () => inputSchemaProperties(getVotesTool.input).limit;

    expect(limitSchema()).toMatchObject({ type: 'integer', minimum: 1 });
    expect(limitSchema()).not.toHaveProperty('maximum');

    members = [votingRow(1)];
    for (const input of [
      { mode: 'votes' as const, businessId: '20991234', limit: 10_001 },
      { mode: 'votes' as const, businessId: '20991234', limit: 1e20 },
      { mode: 'members' as const, voteId: '500', limit: 10_001 },
      { mode: 'members' as const, voteId: '500', limit: 1e20 },
    ]) {
      const result = await runToolContract(getVotesTool, input);
      expect(result.isError).not.toBe(true);
      const expectedNotice = `Requested limit ${input.limit} was clamped to 1000.`;
      expect(result.structuredContent).toMatchObject({
        effectiveLimit: 1000,
        notice: expectedNotice,
      });
      expect(textContent(result)).toContain(expectedNotice);
    }

    vi.stubEnv('CHPARL_CLAMP_LIMITS', 'false');
    resetServerConfig();
    expect(limitSchema()).toMatchObject({ type: 'integer', minimum: 1, maximum: 1000 });

    const callsBefore = http.calls.length;
    for (const input of [
      { mode: 'votes' as const, businessId: '99999999', limit: 1001 },
      { mode: 'members' as const, voteId: '999999', limit: 1001 },
    ]) {
      const rejected = await runToolContract(getVotesTool, input);
      expect(rejected.isError).toBe(true);
      const err = validationErrorSurfaces(rejected);
      expect(err.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(err.message).toContain('1000');
      expect(err.text).toContain('1000');
    }
    const groupsLimit = await runToolContract(getVotesTool, {
      mode: 'groups',
      voteId: '500',
      limit: 20,
    });
    expect(groupsLimit.structuredContent).toMatchObject({
      error: { data: { reason: 'incompatible_fields' } },
    });
    expect(http.calls).toHaveLength(callsBefore);
  });

  it('publishes short-number ambiguity and rate limiting with their declared recoveries', async () => {
    http.reset();
    http.route({
      match: () => true,
      respond: Response.json({
        d: {
          results: [
            { ID: 20991234, Language: 'DE' },
            { ID: 19991234, Language: 'DE' },
          ],
          __count: '2',
        },
      }),
    });
    const ambiguous = await runToolContract(getVotesTool, { businessId: '99.1234' });
    expect(ambiguous.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'ambiguous_business_number',
          recovery: { hint: expect.stringContaining('chparl_search_business') },
        },
      },
    });
    expect(textContent(ambiguous)).toContain('chparl_search_business');
    http.reset();
    http.route({
      match: () => true,
      respond: Response.json(
        { innererror: 'private-stack' },
        { status: 429, headers: { 'Retry-After': '999' } },
      ),
    });
    const limited = await runToolContract(getVotesTool, { mode: 'groups', voteId: '500' });
    expect(limited.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.RateLimited,
        data: {
          reason: 'upstream_rate_limited',
          retryAfter: 999,
          recovery: { hint: expect.stringContaining('topic coverage') },
        },
      },
    });
    expect(textContent(limited)).toContain('topic coverage');
    expect(JSON.stringify(limited)).not.toContain('private-stack');
    expect(http.calls).toHaveLength(1);
  });

  it('explains malformed vote and business IDs without regex syntax and keeps JSON Schema patterns', async () => {
    const cases = [
      {
        input: { businessId: '23-073' },
        expected:
          'Use an eight-digit business ID (such as 20230073) or a published short number (such as 23.073); use chparl_search_business to find one.',
      },
      {
        input: { mode: 'groups', voteId: 'abc' },
        expected: 'Use a positive numeric ID without leading zeros.',
      },
      {
        input: { mode: 'members', personNumber: '01' },
        expected: 'Use a positive numeric ID without leading zeros.',
      },
      {
        input: { sessionId: 'S5202' },
        expected: 'Use a positive numeric ID without leading zeros.',
      },
    ] as const;
    for (const { input, expected } of cases) {
      const result = await runToolContract(getVotesTool, input);
      const surfaces = validationErrorSurfaces(result);
      expect(surfaces.code).toBe(JsonRpcErrorCode.InvalidParams);
      for (const surface of [surfaces.text, surfaces.message, surfaces.hint]) {
        expect(surface).toContain(expected);
        expect(surface).not.toContain('must match pattern');
        expect(surface).not.toMatch(/\/\^/);
      }
    }
    const properties = inputSchemaProperties(getVotesTool.input);
    expect(properties.businessId?.pattern).toBe('^(?:[1-9]\\d{7}|\\d{2}\\.\\d{3,4})$');
    for (const key of ['voteId', 'personNumber', 'sessionId']) {
      expect(properties[key]?.pattern, key).toBe('^[1-9]\\d*$');
    }
    expect(http.calls).toHaveLength(0);
  });

  it('retains the limit clamp notice on missing business and missing voteId lookups', async () => {
    http.reset();
    http.route({ match: () => true, respond: Response.json({ d: null }) });
    const missingBusiness = await runToolContract(getVotesTool, {
      businessId: '20991234',
      limit: 10_001,
    });
    expect(missingBusiness.isError).not.toBe(true);
    expect(missingBusiness.structuredContent).toMatchObject({
      found: false,
      mode: 'votes',
      effectiveFilters: { limit: 1000, offset: 0 },
      notice: 'Requested limit 10001 was clamped to 1000.',
    });
    expect(textContent(missingBusiness)).toContain('Requested limit 10001 was clamped to 1000.');
    expectVoteParity(missingBusiness);

    http.reset();
    http.route({ match: () => true, respond: Response.json({ d: null }) });
    const missingVote = await runToolContract(getVotesTool, {
      mode: 'members',
      voteId: '500',
      limit: 10_001,
    });
    expect(missingVote.isError).not.toBe(true);
    expect(missingVote.structuredContent).toMatchObject({
      found: false,
      mode: 'members',
      effectiveFilters: { limit: 1000, offset: 0 },
      notice: 'Requested limit 10001 was clamped to 1000.',
    });
    expect(textContent(missingVote)).toContain('Requested limit 10001 was clamped to 1000.');
    expectVoteParity(missingVote);
  });

  it('treats blank mode as omitted while rejecting whitespace and unknown modes', async () => {
    http.reset();
    http.route({
      match: () => true,
      respond: (request) => {
        const path = new URL(request.url).pathname;
        if (path.startsWith('/odata.svc/Business('))
          return Response.json({
            d: { ID: 20991234, Language: 'DE', BusinessShortNumber: '99.1234' },
          });
        return Response.json({ d: { results: [], __count: '0' } });
      },
    });
    const omitted = await runToolContract(getVotesTool, { businessId: '20991234' });
    const blank = await runToolContract(getVotesTool, {
      businessId: '20991234',
      mode: '' as never,
    });
    expect(blank.isError).not.toBe(true);
    expect(blank.structuredContent).toMatchObject({
      found: true,
      mode: 'votes',
      effectiveFilters: {
        mode: 'votes',
        language: 'de',
        businessId: '20991234',
        limit: 10,
        offset: 0,
      },
    });
    const stripProvenance = (result: typeof omitted) => ({
      ...(result.structuredContent as Record<string, unknown>),
      provenance: undefined,
    });
    expect(stripProvenance(blank)).toEqual(stripProvenance(omitted));
    expectVoteParity(blank);

    http.reset();
    for (const input of [
      { businessId: '20991234', mode: ' ' },
      { businessId: '20991234', mode: 'unknown' },
    ]) {
      const rejected = await runToolContract(getVotesTool, input as never);
      expect(rejected.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams },
      });
    }
    expect(http.calls).toHaveLength(0);
    expect(inputSchemaProperties(getVotesTool.input).mode).toMatchObject({
      default: 'votes',
      enum: ['votes', 'members', 'groups'],
    });
  });
});
