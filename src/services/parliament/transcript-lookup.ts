/**
 * @fileoverview Bounded, best-effort enrichment for delivered Bulletin passages.
 * @module services/parliament/transcript-lookup
 */

import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { remainingWorkflowMs, type WorkflowContext } from './workflow.js';

const LOOKUP_BOUND_MS = 10_000;
const WORKFLOW_MARGIN_MS = 1_000;

/** A completed enrichment, or the reason the source could not supply it. */
export type TranscriptLookup<T> =
  | { readonly status: 'resolved'; readonly value: T }
  | { readonly status: 'unavailable'; readonly reason: TranscriptLookupUnavailableReason };

/** Upstream failures that leave the primary passage response usable. */
export type TranscriptLookupUnavailableReason =
  | 'rate_limited'
  | 'rate_limit_cooldown'
  | 'upstream_unavailable'
  | 'unexpected_response'
  | 'bound_expired';

/** Bound optional enrichment to 10 s, finishing at least 1 s before the parent deadline. */
export async function boundedTranscriptLookup<T>(
  label: string,
  workflow: WorkflowContext,
  operation: (lookup: WorkflowContext) => Promise<T>,
): Promise<TranscriptLookup<T>> {
  const deadlineAt = Math.min(
    performance.now() + LOOKUP_BOUND_MS,
    workflow.deadlineAt - WORKFLOW_MARGIN_MS,
  );
  const bound = new AbortController();
  const timer = setTimeout(
    () => bound.abort(new DOMException('Bulletin enrichment bound exceeded.', 'TimeoutError')),
    Math.max(0, deadlineAt - performance.now()),
  );
  try {
    const value = await operation({
      ...workflow,
      deadlineAt,
      signal: AbortSignal.any([workflow.signal, bound.signal]),
    });
    return { status: 'resolved', value };
  } catch (error) {
    remainingWorkflowMs(workflow);
    const reason = unavailableReason(error, bound.signal.aborted);
    if (reason === undefined) throw error;
    workflow.request.log.warning(`${label} lookup unavailable; omitting it.`, { reason });
    return { status: 'unavailable', reason };
  } finally {
    clearTimeout(timer);
  }
}

function unavailableReason(
  error: unknown,
  boundExpired: boolean,
): TranscriptLookupUnavailableReason | undefined {
  if (boundExpired) return 'bound_expired';
  if (!(error instanceof McpError)) return undefined;
  const status = error.data?.status;
  if (status === 429) return 'rate_limited';
  if (error.data?.reason === 'optional_lookup_rate_limit_cooldown') return 'rate_limit_cooldown';
  if (error.code === JsonRpcErrorCode.SerializationError) return 'unexpected_response';
  // A timeout without an HTTP status comes from the lookup's own deadline.
  if (error.code === JsonRpcErrorCode.Timeout && typeof status !== 'number') return 'bound_expired';
  return 'upstream_unavailable';
}
