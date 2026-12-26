/**
 * @fileoverview Shared page-limit input schema, per-call cap clamping/rejection, and telemetry.
 * @module mcp-server/tools/page-limit
 */

import { type Context, z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { ATTR_MCP_TOOL_NAME, createCounter } from '@cyanheads/mcp-ts-core/utils';
import { getServerConfig } from '@/config/server-config.js';
import { clampNotice } from './parliament-format.js';

/** Parliament OData v2 maximum rows returned per collection page. */
export const PARLIAMENT_MAX_PAGE_SIZE = 1000;

/**
 * Per-call cap for `chparl_search_business` routes that hydrate summaries in 50-ID batches
 * (`author`, `committeeId`, `personNumber`), keeping hydration within the 45-second deadline.
 */
export const HYDRATED_BUSINESS_MAX_PAGE_SIZE = 100;

/** Per-call cap for `chparl_search_transcripts` with `includeText: true`, keeping pages near 1 MB. */
export const FULL_TEXT_TRANSCRIPT_MAX_PAGE_SIZE = 300;

/** OpenTelemetry counter name recorded when a requested `limit` is clamped. */
export const LIMIT_CLAMPED_METRIC = 'chparl.limit.clamped';

const limitClampedCounter = createCounter(
  LIMIT_CLAMPED_METRIC,
  'Number of tool calls whose requested limit was clamped to the per-call cap.',
  '{calls}',
);

/** Resolved effective page limit and optional clamp disclosure notice. */
export interface ResolvedPageLimit {
  readonly limit: number;
  readonly notice?: string;
}

/**
 * Build a positive-integer `limit` input schema without Zod `.int()`'s `Number.MAX_SAFE_INTEGER`
 * bound. In JSON Schema (`tools/list` and server manifest), advertises `"type": "integer"` and
 * `"minimum": 1`, omitting `"maximum"` when `CHPARL_CLAMP_LIMITS` is enabled and advertising
 * `maxCap` when `CHPARL_CLAMP_LIMITS=false`, evaluated lazily on each serialization.
 */
export function pageLimitSchema(maxCap: number = PARLIAMENT_MAX_PAGE_SIZE) {
  return z
    .number()
    .min(1)
    .check((ctx) => {
      if (!Number.isInteger(ctx.value)) {
        ctx.issues.push({
          code: 'invalid_type',
          expected: 'int',
          input: ctx.value,
          message: 'Invalid input: expected int, received number',
        });
        return;
      }
      if (!getServerConfig().clampLimits && ctx.value > maxCap) {
        ctx.issues.push({
          code: 'too_big',
          origin: 'number',
          maximum: maxCap,
          inclusive: true,
          input: ctx.value,
          message: `Too big: expected number to be <=${maxCap}`,
        });
      }
    })
    .meta({
      type: 'integer',
      get maximum() {
        return getServerConfig().clampLimits ? undefined : maxCap;
      },
    });
}

/**
 * Resolve a tool's requested page limit against its per-call cap before any upstream I/O.
 *
 * When `requested` exceeds `cap`:
 * - With `CHPARL_CLAMP_LIMITS=false`, throws `ValidationError` naming `cap`.
 * - With `CHPARL_CLAMP_LIMITS=true` (default), clamps to `cap`, logs via `ctx.log.info`,
 *   increments the lazy `chparl.limit.clamped` counter with `{ 'mcp.tool.name': toolName }`,
 *   and returns the clamp disclosure notice.
 *
 * @throws {McpError} With `ValidationError` when `CHPARL_CLAMP_LIMITS=false` and `requested > cap`.
 */
export function resolvePageLimit(
  ctx: Pick<Context, 'log'>,
  toolName: string,
  requested: number | undefined,
  cap: number,
  defaultLimit: number,
): ResolvedPageLimit {
  const effectiveRequested = requested ?? defaultLimit;
  if (effectiveRequested <= cap) return { limit: effectiveRequested };
  if (!getServerConfig().clampLimits) {
    throw validationError(
      `Requested limit ${effectiveRequested} exceeds the maximum of ${cap} for ${toolName}.`,
      {
        field: 'limit',
        requestedLimit: effectiveRequested,
        maxLimit: cap,
        tool: toolName,
        recovery: {
          hint: `Use limit <= ${cap}, or unset CHPARL_CLAMP_LIMITS to clamp larger requests.`,
        },
      },
    );
  }
  ctx.log.info(`Clamped requested limit ${effectiveRequested} to ${cap}.`, {
    tool: toolName,
    requestedLimit: effectiveRequested,
    appliedLimit: cap,
  });
  limitClampedCounter.add(1, { [ATTR_MCP_TOOL_NAME]: toolName });
  const notice = clampNotice(effectiveRequested, cap);
  return {
    limit: cap,
    ...(notice !== undefined && { notice }),
  };
}
