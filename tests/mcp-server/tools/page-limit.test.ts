/**
 * @fileoverview Page-limit JSON Schema emission, clamping, telemetry, and strict pre-I/O rejection.
 * @module tests/mcp-server/tools/page-limit.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetServerConfig } from '@/config/server-config.js';
import { initParliamentService } from '@/services/parliament/parliament-service.js';
import {
  inputSchemaProperties,
  parliamentHttp,
  textContent,
  validationErrorSurfaces,
} from '../../helpers/parliament.js';

const counterTelemetry = vi.hoisted(() => {
  const created: Array<{ name: string; description: string; unit: string | undefined }> = [];
  const recorded: Array<{
    name: string;
    value: number;
    attributes: Record<string, unknown> | undefined;
  }> = [];
  return { created, recorded };
});

vi.mock('@cyanheads/mcp-ts-core/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@cyanheads/mcp-ts-core/utils')>();
  return {
    ...actual,
    createCounter(name: string, description: string, unit?: string) {
      counterTelemetry.created.push({ name, description, unit });
      const inner = actual.createCounter(name, description, unit);
      return {
        add(value: number, attributes?: Record<string, unknown>) {
          counterTelemetry.recorded.push({ name, value, attributes });
          inner.add(value, attributes);
        },
      };
    },
  };
});

import { getBusinessTool } from '@/mcp-server/tools/definitions/get-business.tool.js';
import { getMemberTool } from '@/mcp-server/tools/definitions/get-member.tool.js';
import { getVotesTool } from '@/mcp-server/tools/definitions/get-votes.tool.js';
import { listReferenceTool } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { searchBusinessTool } from '@/mcp-server/tools/definitions/search-business.tool.js';
import { searchMembersTool } from '@/mcp-server/tools/definitions/search-members.tool.js';
import { searchTranscriptsTool } from '@/mcp-server/tools/definitions/search-transcripts.tool.js';
import {
  LIMIT_CLAMPED_METRIC,
  PARLIAMENT_MAX_PAGE_SIZE,
  pageLimitSchema,
  resolvePageLimit,
} from '@/mcp-server/tools/page-limit.js';

const ALL_TOOLS = [
  { tool: searchBusinessTool, defaultLimit: 20 },
  { tool: getBusinessTool, defaultLimit: undefined },
  { tool: getVotesTool, defaultLimit: undefined },
  { tool: searchTranscriptsTool, defaultLimit: undefined },
  { tool: searchMembersTool, defaultLimit: 20 },
  { tool: getMemberTool, defaultLimit: undefined },
  { tool: listReferenceTool, defaultLimit: 50 },
] as const;

let http: ReturnType<typeof parliamentHttp> | undefined;

beforeAll(() => {
  initParliamentService();
});

beforeEach(() => {
  counterTelemetry.recorded.length = 0;
  resetServerConfig();
});

afterEach(() => {
  http?.restore();
  http = undefined;
  vi.unstubAllEnvs();
  resetServerConfig();
});

describe('tools/list JSON Schema emission for limit', () => {
  it('omits maximum on all seven tools when CHPARL_CLAMP_LIMITS is unset or true, and advertises 1000 when false', () => {
    for (const { tool, defaultLimit } of ALL_TOOLS) {
      const limitProp = inputSchemaProperties(tool.input).limit;
      expect(limitProp, `${tool.name} clamp=true`).toMatchObject({
        type: 'integer',
        minimum: 1,
      });
      expect(limitProp, `${tool.name} clamp=true`).not.toHaveProperty('maximum');
      if (defaultLimit === undefined) expect(limitProp).not.toHaveProperty('default');
      else expect(limitProp?.default).toBe(defaultLimit);
    }

    vi.stubEnv('CHPARL_CLAMP_LIMITS', 'false');
    resetServerConfig();
    for (const { tool } of ALL_TOOLS) {
      const limitProp = inputSchemaProperties(tool.input).limit;
      expect(limitProp, `${tool.name} clamp=false`).toMatchObject({
        type: 'integer',
        minimum: 1,
        maximum: PARLIAMENT_MAX_PAGE_SIZE,
      });
    }

    vi.stubEnv('CHPARL_CLAMP_LIMITS', 'true');
    resetServerConfig();
    for (const { tool } of ALL_TOOLS) {
      expect(inputSchemaProperties(tool.input).limit).not.toHaveProperty('maximum');
    }
  });

  it('preserves offset and textLength JSON Schema bounds unchanged', () => {
    for (const tool of [
      getBusinessTool,
      getVotesTool,
      searchTranscriptsTool,
      searchMembersTool,
      getMemberTool,
      listReferenceTool,
    ]) {
      expect(inputSchemaProperties(tool.input).offset).toMatchObject({
        type: 'integer',
        minimum: 0,
        maximum: Number.MAX_SAFE_INTEGER,
      });
    }
    expect(inputSchemaProperties(getBusinessTool.input).textLength).toMatchObject({
      type: 'integer',
      exclusiveMinimum: 0,
      maximum: Number.MAX_SAFE_INTEGER,
    });
  });
});

describe('pageLimitSchema runtime validation', () => {
  it('accepts integers above Number.MAX_SAFE_INTEGER when clamping is enabled', () => {
    const schema = pageLimitSchema();
    expect(schema.parse(1)).toBe(1);
    expect(schema.parse(1000)).toBe(1000);
    expect(schema.parse(10_001)).toBe(10_001);
    expect(schema.parse(1e20)).toBe(1e20);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'rejects invalid limit %p in both clamping and strict modes',
    (invalid) => {
      const schema = pageLimitSchema();
      expect(schema.safeParse(invalid).success).toBe(false);

      vi.stubEnv('CHPARL_CLAMP_LIMITS', 'false');
      resetServerConfig();
      expect(schema.safeParse(invalid).success).toBe(false);
    },
  );

  it('rejects values above maxCap with a too_big issue naming the cap in strict mode', () => {
    vi.stubEnv('CHPARL_CLAMP_LIMITS', 'false');
    resetServerConfig();
    const schema = pageLimitSchema(1000);

    expect(schema.parse(1000)).toBe(1000);
    for (const overCap of [1001, 10_001, 1e20]) {
      const parsed = schema.safeParse(overCap);
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues[0]).toMatchObject({
          code: 'too_big',
          maximum: 1000,
          message: expect.stringContaining('1000'),
        });
      }
    }
  });
});

describe('resolvePageLimit', () => {
  it('registers the chparl.limit.clamped OTel counter with unit {calls}', () => {
    expect(counterTelemetry.created).toContainEqual(
      expect.objectContaining({ name: LIMIT_CLAMPED_METRIC, unit: '{calls}' }),
    );
  });

  it('returns default or in-range limits without logging, notice, or counter increments', () => {
    const ctx = createMockContext();
    const logInfo = vi.spyOn(ctx.log, 'info');
    expect(resolvePageLimit(ctx, 'chparl_search_members', undefined, 1000, 20)).toEqual({
      limit: 20,
    });
    expect(resolvePageLimit(ctx, 'chparl_search_members', 1000, 1000, 20)).toEqual({
      limit: 1000,
    });
    expect(logInfo).not.toHaveBeenCalled();
    expect(counterTelemetry.recorded).toEqual([]);
  });

  it.each([10_001, 1e20])(
    'clamps %p to cap, logs structured context, and increments the bounded counter',
    (requested) => {
      const ctx = createMockContext();
      const logInfo = vi.spyOn(ctx.log, 'info');
      const resolved = resolvePageLimit(ctx, 'chparl_search_members', requested, 1000, 20);

      expect(resolved).toEqual({
        limit: 1000,
        notice: `Requested limit ${requested} was clamped to 1000.`,
      });
      expect(logInfo).toHaveBeenCalledTimes(1);
      expect(logInfo).toHaveBeenCalledWith(`Clamped requested limit ${requested} to 1000.`, {
        tool: 'chparl_search_members',
        requestedLimit: requested,
        appliedLimit: 1000,
      });
      expect(counterTelemetry.recorded).toEqual([
        {
          name: LIMIT_CLAMPED_METRIC,
          value: 1,
          attributes: { 'mcp.tool.name': 'chparl_search_members' },
        },
      ]);
    },
  );

  it('throws ValidationError naming the cap without logging or incrementing when CHPARL_CLAMP_LIMITS=false', () => {
    vi.stubEnv('CHPARL_CLAMP_LIMITS', 'false');
    resetServerConfig();
    const ctx = createMockContext();
    const logInfo = vi.spyOn(ctx.log, 'info');

    expect(() => resolvePageLimit(ctx, 'chparl_search_business', 101, 100, 20)).toThrow(
      expect.objectContaining({
        code: JsonRpcErrorCode.ValidationError,
        message: expect.stringContaining('100'),
      }),
    );
    expect(logInfo).not.toHaveBeenCalled();
    expect(counterTelemetry.recorded).toEqual([]);
  });
});

describe('tool-level clamping and strict pre-I/O rejection', () => {
  it('clamps 10001 and 1e20 on chparl_list_reference and reports the notice on both MCP surfaces', async () => {
    for (const requested of [10_001, 1e20]) {
      counterTelemetry.recorded.length = 0;
      const result = await runToolContract(listReferenceTool, {
        topic: 'languages',
        limit: requested,
      });
      expect(result.isError).toBeUndefined();
      const structured = result.structuredContent as {
        effectiveLimit: number;
        effectiveFilters: { limit: number };
        notice?: string;
      };
      const expectedNotice = `Requested limit ${requested} was clamped to 1000.`;
      expect(structured.effectiveLimit).toBe(1000);
      expect(structured.effectiveFilters.limit).toBe(1000);
      expect(structured.notice).toBe(expectedNotice);
      expect(textContent(result)).toContain(expectedNotice);
      expect(counterTelemetry.recorded).toEqual([
        {
          name: LIMIT_CLAMPED_METRIC,
          value: 1,
          attributes: { 'mcp.tool.name': 'chparl_list_reference' },
        },
      ]);
    }
  });

  it('keeps chparl_search_business hydrated routes at 100 and rejects 101 pre-I/O in strict mode', async () => {
    http = parliamentHttp(() => Response.json({ d: { results: [], __count: '0' } }));
    vi.stubEnv('CHPARL_CLAMP_LIMITS', 'false');
    resetServerConfig();

    for (const extra of [{ author: 'Keller' }, { committeeId: '10' }, { personNumber: '91' }]) {
      const result = await runToolContract(searchBusinessTool, { ...extra, limit: 101 });
      expect(result.isError).toBe(true);
      const err = validationErrorSurfaces(result);
      expect(err.code).toBe(JsonRpcErrorCode.ValidationError);
      expect(err.message).toContain('100');
      expect(err.text).toContain('100');
    }
    expect(http.calls).toHaveLength(0);

    // Direct business search allows up to 1000 in strict mode.
    const allowed = await runToolContract(searchBusinessTool, { query: 'Klima', limit: 1000 });
    expect(allowed.isError).toBeUndefined();
    expect(new URL(http.calls[0]?.request.url ?? '').searchParams.get('$top')).toBe('1000');
  });

  it('rejects includeText limit 301 pre-I/O in strict mode and clamps it to 300 in clamp mode', async () => {
    http = parliamentHttp(() => Response.json({ d: { results: [], __count: '0' } }));

    const clamped = await runToolContract(searchTranscriptsTool, {
      sessionId: '5202',
      includeText: true,
      limit: 301,
    });
    expect(clamped.isError).toBeUndefined();
    expect((clamped.structuredContent as { effectiveLimit: number }).effectiveLimit).toBe(300);
    expect((clamped.structuredContent as { notice?: string }).notice).toContain(
      'Requested limit 301 was clamped to 300.',
    );
    expect(textContent(clamped)).toContain('Requested limit 301 was clamped to 300.');
    expect(new URL(http.calls[0]?.request.url ?? '').searchParams.get('$top')).toBe('300');

    vi.stubEnv('CHPARL_CLAMP_LIMITS', 'false');
    resetServerConfig();
    const rejected = await runToolContract(searchTranscriptsTool, {
      sessionId: '5202',
      includeText: true,
      limit: 301,
    });
    expect(rejected.isError).toBe(true);
    const err = validationErrorSurfaces(rejected);
    expect(err.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(err.message).toContain('300');
    expect(http.calls).toHaveLength(1);
  });

  it('rejects over-cap limits before parent lookups in get_business, get_member, and get_votes under strict mode', async () => {
    http = parliamentHttp(() => Response.json({ d: null }));
    vi.stubEnv('CHPARL_CLAMP_LIMITS', 'false');
    resetServerConfig();

    const cases = [
      runToolContract(getBusinessTool, {
        businessId: '20230073',
        section: 'roles',
        limit: 1001,
      }),
      runToolContract(getMemberTool, {
        personNumber: '91',
        section: 'committees',
        limit: 1001,
      }),
      runToolContract(getVotesTool, {
        mode: 'votes',
        sessionId: '5202',
        limit: 1001,
      }),
    ];

    for (const result of await Promise.all(cases)) {
      expect(result.isError).toBe(true);
      const err = validationErrorSurfaces(result);
      expect(err.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(err.message).toContain('1000');
      expect(err.text).toContain('1000');
    }
    expect(http.calls).toHaveLength(0);
  });

  it('keeps incompatible_fields errors for limit on overview, texts, groups, and exact transcriptId', async () => {
    http = parliamentHttp(() => Response.json({ d: null }));
    for (const clampMode of ['true', 'false']) {
      vi.stubEnv('CHPARL_CLAMP_LIMITS', clampMode);
      resetServerConfig();
      const results = await Promise.all([
        runToolContract(getBusinessTool, {
          businessId: '20230073',
          section: 'overview',
          limit: 20,
        }),
        runToolContract(getBusinessTool, {
          businessId: '20230073',
          section: 'texts',
          limit: 20,
        }),
        runToolContract(getMemberTool, {
          personNumber: '91',
          section: 'overview',
          limit: 20,
        }),
        runToolContract(getVotesTool, {
          mode: 'groups',
          voteId: '123',
          limit: 20,
        }),
        runToolContract(searchTranscriptsTool, {
          transcriptId: '123',
          limit: 20,
        }),
      ]);
      for (const result of results) {
        expect(result.isError).toBe(true);
        const error = (result.structuredContent as { error?: { data?: { reason?: string } } })
          ?.error;
        expect(error?.data?.reason).toBe('incompatible_fields');
      }
    }
    expect(http.calls).toHaveLength(0);
  });
});
