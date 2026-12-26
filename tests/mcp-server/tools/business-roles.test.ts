/**
 * @fileoverview Published business roles and group affiliation at submission.
 * @module tests/mcp-server/tools/business-roles.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetServerConfig } from '@/config/server-config.js';
import { getBusinessTool } from '@/mcp-server/tools/definitions/get-business.tool.js';
import { businessRow, expectBusinessParity } from '../../helpers/business.js';
import { parliamentHttp, textContent, validationErrorSurfaces } from '../../helpers/parliament.js';

let http: ReturnType<typeof parliamentHttp>;
beforeEach(() => {
  resetServerConfig();
  http = parliamentHttp(() => {
    throw new Error('Unexpected Parliament request.');
  });
  http.reset();
});
afterEach(() => {
  http.restore();
  vi.unstubAllEnvs();
  resetServerConfig();
});

const sampleGuid = '688f782e-4f68-47a4-88ae-afcf0103bfbe';
const businessId = '20991234';
const baseRole = {
  ID: sampleGuid,
  Language: 'DE',
  Role: 7,
  RoleName: 'Urheber(-in)',
  BusinessNumber: 20991234,
  MembersCouncil: null,
  Committees: null,
  ParlGroups: null,
  Cantons: null,
  Externals: null,
};

function roleId(index: number): string {
  return `688f782e-4f68-47a4-88ae-${String(index).padStart(12, '0')}`;
}

function group(person: number, number: number, name: string) {
  return {
    ID: roleId(person),
    Language: 'DE',
    PersonNumber: person,
    ParlGroupNumber: number,
    ParlGroupName: name,
  };
}

describe('business roles', () => {
  it('returns a committee author with its published name and role provenance', async () => {
    http.route({
      match: () => true,
      respond: ({ url }) => {
        const path = new URL(url).pathname;
        return Response.json(
          path.includes('/Business(')
            ? { d: businessRow }
            : {
                d: {
                  results: [
                    {
                      ...baseRole,
                      CommitteeNumber: 12,
                      Committees: {
                        Language: 'DE',
                        CommitteeNumber: 12,
                        CommitteeName: 'Kommission für Rechtsfragen Nationalrat',
                      },
                    },
                  ],
                  __count: '1',
                },
              },
        );
      },
    });
    const result = await runToolContract(getBusinessTool, { businessId, section: 'roles' });
    expect(result.structuredContent).toMatchObject({
      found: true,
      roles: [
        {
          id: sampleGuid,
          roleId: 7,
          roleName: 'Urheber(-in)',
          committeeId: '12',
          committeeName: 'Kommission für Rechtsfragen Nationalrat',
          sourceUrl: `https://ws.parlament.ch/odata.svc/BusinessRole(ID=guid'${sampleGuid}',Language='DE')`,
        },
      ],
      totalCount: 1,
      hasMore: false,
    });
    expect(http.calls).toHaveLength(2);
    expectBusinessParity(result);
  });

  it('pages all actor shapes and scopes group history to the delivered members', async () => {
    const rows = [
      {
        ...baseRole,
        ID: roleId(1),
        Role: 2,
        RoleName: 'Sprecher(-in)',
        MemberCouncilNumber: 1138,
        MembersCouncil: {
          Language: 'DE',
          PersonNumber: 1138,
          FirstName: 'Martin',
          LastName: 'Bäumle',
        },
      },
      { ...baseRole, ID: roleId(2), Role: 3, MemberCouncilNumber: 4058 },
      { ...baseRole, ID: roleId(3), Role: 3, MemberCouncilNumber: 7 },
      {
        ...baseRole,
        ID: roleId(4),
        ParlGroupNumber: 1,
        ParlGroups: { Language: 'DE', ParlGroupNumber: 1, ParlGroupName: 'FDP-Liberale Fraktion' },
      },
      {
        ...baseRole,
        ID: roleId(5),
        CantonNumber: 17,
        Cantons: { Language: 'DE', CantonNumber: 17, CantonName: 'St. Gallen' },
      },
      {
        ...baseRole,
        ID: roleId(6),
        IdExternal: roleId(90),
        Externals: { Language: 'DE', ID: roleId(90), Name: 'Fluglärmopfergemeinschaft' },
      },
      { ...baseRole, ID: roleId(7), RoleName: null },
    ];
    http.route({
      match: () => true,
      respond: ({ url }) => {
        const request = new URL(url);
        if (request.pathname.includes('/Business(')) return Response.json({ d: businessRow });
        const offset = Number(request.searchParams.get('$skip'));
        const top = Number(request.searchParams.get('$top'));
        if (request.pathname.endsWith('/MemberParlGroupHistory')) {
          const filter = request.searchParams.get('$filter');
          expect(filter).toContain(
            '(PersonNumber eq 1138 or PersonNumber eq 4058 or PersonNumber eq 7)',
          );
          expect(filter).toContain("DateJoining le datetime'1970-01-01T23:59:59.999'");
          expect(filter).toContain(
            "DateLeaving ge datetime'1970-01-01T00:00:00' or DateLeaving eq null",
          );
          return Response.json({
            d: {
              results: [
                group(1138, 6, 'Grüne Fraktion'),
                group(4058, 2, 'S'),
                group(4058, 3, 'CE'),
              ],
            },
          });
        }
        expect(request.searchParams.get('$orderby')).toBe('Role asc,ID asc');
        expect(request.searchParams.get('$expand')).toBe(
          'MembersCouncil,Committees,ParlGroups,Cantons,Externals',
        );
        return Response.json({ d: { results: rows.slice(offset, offset + top), __count: '7' } });
      },
    });
    const call = (offset: number) =>
      runToolContract(getBusinessTool, { businessId, section: 'roles', limit: 3, offset });
    const first = await call(0);
    expect(first.structuredContent).toMatchObject({
      roles: [
        {
          id: roleId(1),
          roleId: 2,
          personNumber: '1138',
          firstName: 'Martin',
          lastName: 'Bäumle',
          memberGroupAtSubmission: { groupId: '6', groupName: 'Grüne Fraktion' },
        },
        { id: roleId(2), personNumber: '4058' },
        { id: roleId(3), personNumber: '7' },
      ],
      totalCount: 7,
      nextOffset: 3,
    });
    const firstRoles = getBusinessTool.output.parse(first.structuredContent).roles;
    expect(firstRoles?.[1]).not.toHaveProperty('memberGroupAtSubmission');
    expect(firstRoles?.[1]).not.toHaveProperty('firstName');
    expect(firstRoles?.[2]).not.toHaveProperty('memberGroupAtSubmission');
    expect(getBusinessTool.output.parse(first.structuredContent).provenance.sources).toHaveLength(
      3,
    );
    expectBusinessParity(first);

    const second = await call(3);
    expect(second.structuredContent).toMatchObject({
      roles: [
        { id: roleId(4), groupId: '1', groupName: 'FDP-Liberale Fraktion' },
        { id: roleId(5), cantonId: '17', cantonName: 'St. Gallen' },
        { id: roleId(6), externalId: roleId(90), externalName: 'Fluglärmopfergemeinschaft' },
      ],
      totalCount: 7,
      nextOffset: 6,
    });
    expectBusinessParity(second);
    const third = await call(6);
    expect(third.structuredContent).toMatchObject({
      roles: [{ id: roleId(7) }],
      hasMore: false,
      totalCount: 7,
    });
    expect(getBusinessTool.output.parse(third.structuredContent).roles?.[0]).not.toHaveProperty(
      'roleName',
    );
    expect(third.structuredContent).not.toHaveProperty('nextOffset');
    expectBusinessParity(third);
    expect(http.calls).toHaveLength(7);
  });

  it('bounds maximum-width member joins across a clamped role page and follows source continuations', async () => {
    const people = Array.from({ length: 100 }, (_, index) => 2_147_483_647 - index);
    const rows = people.map((number, index) => ({
      ...baseRole,
      ID: roleId(index),
      MemberCouncilNumber: number,
    }));
    const requests: number[][] = [];
    const historyOffsets: number[] = [];
    http.route({
      match: () => true,
      respond: ({ url }) => {
        const request = new URL(url);
        if (request.pathname.includes('/Business(')) return Response.json({ d: businessRow });
        const offset = Number(request.searchParams.get('$skip'));
        if (request.pathname.endsWith('/BusinessRole')) {
          if (offset === 0) {
            request.searchParams.set('$skip', '60');
            request.searchParams.delete('$top');
            return Response.json({
              d: { results: rows.slice(0, 60), __count: '100', __next: request.href },
            });
          }
          expect(request.searchParams.get('$top')).toBe('940');
          return Response.json({ d: { results: rows.slice(60), __count: '100' } });
        }
        expect(request.search.length - 1).toBeLessThanOrEqual(2048);
        const filter = request.searchParams.get('$filter') ?? '';
        const ids = Array.from(filter.matchAll(/PersonNumber eq (\d+)/g), ([, value]) =>
          Number(value),
        );
        historyOffsets.push(offset);
        if (offset === 0) requests.push(ids);
        const history = ids.map((id) => group(id, 2, 'S'));
        if (ids[0] === 2_147_483_647 && offset === 0) {
          request.searchParams.set('$skip', '25');
          request.searchParams.delete('$top');
          return Response.json({ d: { results: history.slice(0, 25), __next: request.href } });
        }
        return Response.json({ d: { results: history.slice(offset) } });
      },
    });
    const result = await runToolContract(getBusinessTool, {
      businessId,
      section: 'roles',
      limit: 10_001,
    });
    expect(result.structuredContent).toMatchObject({
      returnedCount: 100,
      effectiveLimit: 1000,
      totalCount: 100,
      hasMore: false,
      notice: 'Requested limit 10001 was clamped to 1000.',
    });
    expect(requests.map((ids) => ids.length)).toEqual([40, 40, 20]);
    expect(requests.flat()).toEqual(people);
    expect(historyOffsets).toEqual([0, 25, 0, 0]);
    expect(
      getBusinessTool.output
        .parse(result.structuredContent)
        .roles?.map((row) => row.memberGroupAtSubmission?.groupId),
    ).toEqual(Array.from({ length: 100 }, () => '2'));
    expect(textContent(result)).toContain('Requested limit 10001 was clamped to 1000.');
    expectBusinessParity(result);
  });

  it('clamps 1e20 on roles and rejects over-cap limits pre-I/O when CHPARL_CLAMP_LIMITS=false', async () => {
    http.route({
      match: () => true,
      respond: ({ url }) =>
        Response.json({
          d: new URL(url).pathname.includes('/Business(')
            ? businessRow
            : { results: [{ ...baseRole }], __count: '1' },
        }),
    });
    const clamped = await runToolContract(getBusinessTool, {
      businessId,
      section: 'roles',
      limit: 1e20,
    });
    expect(clamped.isError).not.toBe(true);
    const expectedNotice = `Requested limit ${1e20} was clamped to 1000.`;
    expect(clamped.structuredContent).toMatchObject({
      effectiveLimit: 1000,
      notice: expectedNotice,
    });
    expect(textContent(clamped)).toContain(expectedNotice);
    expectBusinessParity(clamped);

    vi.stubEnv('CHPARL_CLAMP_LIMITS', 'false');
    resetServerConfig();
    const callsBefore = http.calls.length;
    const rejected = await runToolContract(getBusinessTool, {
      businessId: '99999999',
      section: 'roles',
      limit: 1001,
    });
    expect(rejected.isError).toBe(true);
    const err = validationErrorSurfaces(rejected);
    expect(err.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(err.message).toContain('1000');
    expect(err.text).toContain('1000');
    expect(http.calls).toHaveLength(callsBefore);
  });

  it.each([
    { offset: 0, totalCount: 0, message: 'no published records in this section' },
    { offset: 100, totalCount: 2, message: 'offset is past the last relationship record' },
  ])('reports an empty page at offset $offset', async ({ offset, totalCount, message }) => {
    http.route({
      match: () => true,
      respond: ({ url }) =>
        Response.json({
          d: new URL(url).pathname.includes('/Business(')
            ? businessRow
            : { results: [], __count: String(totalCount) },
        }),
    });
    const result = await runToolContract(getBusinessTool, { businessId, section: 'roles', offset });
    expect(result.structuredContent).toMatchObject({
      found: true,
      roles: [],
      returnedCount: 0,
      totalCount,
      hasMore: false,
    });
    expect(http.calls).toHaveLength(2);
    expect(textContent(result)).toContain(message);
    expectBusinessParity(result);
  });

  it.each([null, { ...businessRow, SubmissionDate: null }])(
    'skips history when the parent or date is missing',
    async (parent) => {
      http.route({
        match: () => true,
        respond: ({ url }) =>
          Response.json({
            d: new URL(url).pathname.includes('/Business(')
              ? parent
              : { results: [{ ...baseRole, MemberCouncilNumber: 4058 }], __count: '1' },
          }),
      });
      const result = await runToolContract(getBusinessTool, { businessId, section: 'roles' });
      expect(result.structuredContent).toMatchObject({ found: parent !== null });
      if (parent !== null)
        expect(
          getBusinessTool.output.parse(result.structuredContent).roles?.[0],
        ).not.toHaveProperty('memberGroupAtSubmission');
      else expect(result.structuredContent).not.toHaveProperty('roles');
      expect(http.calls).toHaveLength(parent === null ? 1 : 2);
      expectBusinessParity(result);
    },
  );

  it('rejects text selection on roles and keeps recovery on both surfaces', async () => {
    const result = await runToolContract(getBusinessTool, {
      businessId,
      section: 'roles',
      textFields: ['description'],
    });
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'incompatible_fields',
          recovery: { hint: expect.stringContaining('section texts') },
        },
      },
    });
    expect(textContent(result)).toContain('section texts');
    expect(http.calls).toHaveLength(0);
  });

  it('cancels during the history join', async () => {
    const controller = new AbortController();
    http.route({
      match: () => true,
      respond: ({ url, signal }) => {
        const { pathname } = new URL(url);
        if (pathname.includes('/Business(')) return Response.json({ d: businessRow });
        if (pathname.endsWith('/BusinessRole')) {
          return Response.json({
            d: { results: [{ ...baseRole, MemberCouncilNumber: 4058 }], __count: '1' },
          });
        }
        controller.abort(new DOMException('Cancel the group lookup.', 'AbortError'));
        return Promise.reject(signal.reason);
      },
    });
    const result = await runToolContract(
      getBusinessTool,
      { businessId, section: 'roles' },
      {
        context: { signal: controller.signal },
      },
    );
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled, message: 'Cancel the group lookup.' },
    });
    expect(textContent(result)).toContain('Cancel the group lookup.');
    expect(http.calls).toHaveLength(3);
  });
});
